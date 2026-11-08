import Foundation

enum BackendConfigError: LocalizedError {
    case serverNotFound
    case pythonNotFound

    var errorDescription: String? {
        switch self {
        case .serverNotFound:
            return "The assistant backend (app/server.py) was not found. Set MPA_BACKEND_ROOT or reinstall the app."
        case .pythonNotFound:
            return "No Python 3 interpreter was found. Set MPA_PYTHON to one."
        }
    }
}

/// Everything the managed backend needs, resolved without a shell, dotfiles, or Terminal.
/// `MPA_*` environment variables override the defaults for development.
struct BackendConfig {
    /// Port the supervisor wants. A different free port is used only when this one is busy.
    let requestedPort: Int
    /// Port the backend is actually listening on for this run.
    var port: Int
    let backendRoot: URL
    let pythonExecutable: URL
    let hermesHome: URL
    let hermesPython: URL?
    let developmentDirectory: URL
    let voicePort: Int

    var appDirectory: URL { backendRoot.appendingPathComponent("app", isDirectory: true) }
    var serverScript: URL { appDirectory.appendingPathComponent("server.py") }
    var localBinDirectory: URL { backendRoot.appendingPathComponent("scripts/local-bin", isDirectory: true) }

    func dashboardURL(port: Int) -> URL {
        URL(string: "http://127.0.0.1:\(port)/")!
    }

    func healthURL(port: Int) -> URL {
        URL(string: "http://127.0.0.1:\(port)/healthz")!
    }

    var dashboardURL: URL { dashboardURL(port: port) }
    var healthURL: URL { healthURL(port: port) }

    static func resolve(
        environment env: [String: String] = ProcessInfo.processInfo.environment,
        bundleResources: URL? = Bundle.main.resourceURL,
        fileManager fm: FileManager = .default
    ) throws -> BackendConfig {
        let home = fm.homeDirectoryForCurrentUser

        // Development fallback: the source checkout. Removed once the backend ships inside the bundle.
        let rootCandidates: [URL?] = [
            env["MPA_BACKEND_ROOT"].map { URL(fileURLWithPath: $0, isDirectory: true) },
            bundleResources?.appendingPathComponent("backend", isDirectory: true),
            home.appendingPathComponent("Desktop/my-personal-assistant", isDirectory: true),
        ]
        guard let root = rootCandidates.compactMap({ $0 }).first(where: {
            fm.fileExists(atPath: $0.appendingPathComponent("app/server.py").path)
        }) else {
            throw BackendConfigError.serverNotFound
        }

        let pythonCandidates = [env["MPA_PYTHON"], "/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"]
        guard let python = pythonCandidates.compactMap({ $0 }).first(where: { fm.isExecutableFile(atPath: $0) }) else {
            throw BackendConfigError.pythonNotFound
        }

        let hermesHome = env["HERMES_HOME"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? home.appendingPathComponent(".my-personal-assistant/hermes", isDirectory: true)
        let hermesVenvPython = hermesHome.appendingPathComponent("hermes-agent/venv/bin/python")
        let hermesPython: URL? = env["JMC_HERMES_PYTHON"].map { URL(fileURLWithPath: $0) }
            ?? (fm.isExecutableFile(atPath: hermesVenvPython.path) ? hermesVenvPython : nil)

        let developmentDirectory = env["JMC_DEVELOPMENT_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? home.appendingPathComponent(".local/share/my-personal-assistant/development", isDirectory: true)

        let port = Int(env["MPA_PORT"] ?? "") ?? 8898
        let voicePort = Int(env["MPA_VOICE_PORT"] ?? env["JMC_VOICE_PORT"] ?? "") ?? 8768

        return BackendConfig(
            requestedPort: port,
            port: port,
            backendRoot: root,
            pythonExecutable: URL(fileURLWithPath: python),
            hermesHome: hermesHome,
            hermesPython: hermesPython,
            developmentDirectory: developmentDirectory,
            voicePort: voicePort
        )
    }

    /// Environment for the backend child. Built from an explicit allow-list so the app
    /// does not inherit whatever a Finder launch happens to carry.
    func childEnvironment(base: [String: String] = ProcessInfo.processInfo.environment) -> [String: String] {
        var env: [String: String] = [:]
        for key in ["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE"] {
            if let value = base[key] { env[key] = value }
        }
        let home = base["HOME"] ?? NSHomeDirectory()
        let localBin = localBinDirectory.path
        env["PATH"] = [localBin, "\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
            .joined(separator: ":")
        env["PYTHONUNBUFFERED"] = "1"
        env["HERMES_HOME"] = hermesHome.path
        env["HERMES_SOURCE"] = hermesHome.appendingPathComponent("hermes-agent").path
        env["JMC_HERMES_BIN"] = localBin + "/hermes"
        env["JMC_LOCAL_BIN"] = localBin
        env["JMC_REPOSITORY_PATH"] = backendRoot.path
        env["JMC_DEVELOPMENT_DIR"] = developmentDirectory.path
        env["JMC_PORT"] = String(port)
        env["JMC_VOICE_PORT"] = String(voicePort)
        env["JMC_BIND"] = "127.0.0.1"
        env["JMC_NO_TELEGRAM"] = "1"
        env["ZDOTDIR"] = backendRoot.appendingPathComponent("scripts/shell").path
        if let hermesPython { env["JMC_HERMES_PYTHON"] = hermesPython.path }
        return env
    }
}
