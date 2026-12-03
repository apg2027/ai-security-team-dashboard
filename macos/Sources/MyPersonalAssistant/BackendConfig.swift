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
///
/// Packaged (installed bundle, the default double-click path): the runtime is the bundle, the Hermes
/// home is the app's own migrated home under Application Support, and the ports are the app's own
/// loopback ports. The legacy `~/.my-personal-assistant/hermes` home and port 8898 are never used.
/// `MPA_PORT` / `MPA_VOICE_PORT` change the ports for tests; `HERMES_HOME` is honoured only in source mode.
struct BackendConfig {
    /// Packaged backend ports the app may use, in preference order. 8898 is never in this range.
    static let packagedBackendPorts = 8911..<8921
    /// Packaged voice ports, kept separate from the backend range.
    static let packagedVoicePorts = 8921..<8931

    /// First port in the preferred range; the supervisor picks the first free port from the range.
    let requestedPort: Int
    /// Port the backend is actually listening on for this run.
    var port: Int
    let backendRoot: URL
    let pythonExecutable: URL
    let hermesHome: URL
    let hermesPython: URL?
    let developmentDirectory: URL
    /// Voice port for this run. The supervisor replaces it with a free port from the voice range.
    var voicePort: Int
    /// Bundle runtime root when packaged (contains python/, site-packages/, backend/). Nil in source mode.
    let runtimeRoot: URL?
    /// Writable app data (chat connections, jev, relay, token). Passed to the backend as JMC_DATA_DIR.
    let dataDirectory: URL

    var isPackaged: Bool { runtimeRoot != nil }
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

    /// True when running from a .app bundle (installed or built), false for `swift run` / source.
    static var isBundled: Bool {
        Bundle.main.bundleURL.pathExtension == "app"
    }

    static func resolve(
        environment env: [String: String] = ProcessInfo.processInfo.environment,
        bundleResources: URL? = Bundle.main.resourceURL,
        bundled: Bool = isBundled,
        fileManager fm: FileManager = .default
    ) throws -> BackendConfig {
        let home = fm.homeDirectoryForCurrentUser
        let devSource = env["MPA_DEV_SOURCE"] == "1"
        let supportRoot = AppPaths.supportDirectory
        let packaged = bundled && !devSource

        let packagedRoot = bundleResources?.appendingPathComponent("runtime", isDirectory: true)
        let root: URL
        let runtimeRoot: URL?
        if packaged {
            guard let packagedRoot, fm.fileExists(atPath: packagedRoot.appendingPathComponent("backend/app/server.py").path) else {
                throw BackendConfigError.serverNotFound
            }
            root = packagedRoot.appendingPathComponent("backend", isDirectory: true)
            runtimeRoot = packagedRoot
        } else {
            let candidates: [URL] = [
                env["MPA_BACKEND_ROOT"].map { URL(fileURLWithPath: $0, isDirectory: true) },
                home.appendingPathComponent("Desktop/ai-security-team-dashboard", isDirectory: true),
                home.appendingPathComponent("Desktop/my-personal-assistant", isDirectory: true),
            ].compactMap { $0 }
            guard let found = candidates.first(where: { fm.fileExists(atPath: $0.appendingPathComponent("app/server.py").path) }) else {
                throw BackendConfigError.serverNotFound
            }
            root = found
            runtimeRoot = nil
        }

        // Python: the bundled pinned interpreter when packaged; a development interpreter otherwise.
        let python: URL
        if let runtimeRoot {
            let bundledPython = runtimeRoot.appendingPathComponent("python/bin/python3.14")
            guard fm.isExecutableFile(atPath: bundledPython.path) else { throw BackendConfigError.pythonNotFound }
            python = bundledPython
        } else {
            let candidates = [env["MPA_PYTHON"], "/opt/homebrew/bin/python3", "/usr/bin/python3"].compactMap { $0 }
            guard let found = candidates.first(where: { fm.isExecutableFile(atPath: $0) }) else {
                throw BackendConfigError.pythonNotFound
            }
            python = URL(fileURLWithPath: found)
        }

        // Hermes home. Packaged: always the app's own home. Source: the override, else the legacy home.
        let legacyHome = home.appendingPathComponent(".my-personal-assistant/hermes", isDirectory: true)
        let hermesHome: URL
        if packaged {
            hermesHome = supportRoot.appendingPathComponent("hermes", isDirectory: true)
        } else {
            hermesHome = env["HERMES_HOME"].map { URL(fileURLWithPath: $0, isDirectory: true) }
                ?? HermesMigration.activeHome(supportRoot: supportRoot, legacyHome: legacyHome)
        }

        let developmentDirectory = env["JMC_DEVELOPMENT_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? supportRoot.appendingPathComponent("development", isDirectory: true)

        let port = Int(env["MPA_PORT"] ?? "") ?? (packaged ? BackendConfig.packagedBackendPorts.lowerBound : 8898)
        let voicePort = Int(env["MPA_VOICE_PORT"] ?? env["JMC_VOICE_PORT"] ?? "")
            ?? (packaged ? BackendConfig.packagedVoicePorts.lowerBound : 8768)

        return BackendConfig(
            requestedPort: port,
            port: port,
            backendRoot: root,
            pythonExecutable: python,
            hermesHome: hermesHome,
            hermesPython: nil,
            developmentDirectory: developmentDirectory,
            voicePort: voicePort,
            runtimeRoot: runtimeRoot,
            dataDirectory: supportRoot.appendingPathComponent("data", isDirectory: true)
        )
    }

    /// Environment for the backend child. Built from an explicit allow-list so the app does not inherit
    /// whatever a Finder launch carries. It contains no secrets: the instance token and the ElevenLabs
    /// key travel over the private stdin channel (see BackendSupervisor).
    func childEnvironment(base: [String: String] = ProcessInfo.processInfo.environment) -> [String: String] {
        var env: [String: String] = [:]
        // Only what a process needs to run: no shell dotfiles, no inherited PATH, no Homebrew.
        for key in ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE"] {
            if let value = base[key] { env[key] = value }
        }
        let home = base["HOME"] ?? NSHomeDirectory()
        env["HOME"] = home
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONNOUSERSITE"] = "1"
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        env["HERMES_HOME"] = hermesHome.path
        env["JMC_DATA_DIR"] = dataDirectory.path
        env["JMC_REPOSITORY_PATH"] = backendRoot.path
        env["JMC_DEVELOPMENT_DIR"] = developmentDirectory.path
        env["JMC_PORT"] = String(port)
        env["JMC_VOICE_PORT"] = String(voicePort)
        env["JMC_BIND"] = "127.0.0.1"
        env["JMC_NO_TELEGRAM"] = "1"
        if let runtimeRoot {
            // Packaged: every executable comes from the bundle, and the Hermes launcher is the bundled one.
            env["MPA_RUNTIME_ROOT"] = runtimeRoot.path
            env["MPA_RUNTIME"] = "packaged"
            env["MPA_CHANNEL"] = "stdin"
            env["MPA_GATEWAY"] = GatewaySupervisor.isEnabled ? "1" : "0"
            env["HERMES_SOURCE"] = runtimeRoot.appendingPathComponent("backend/hermes-agent").path
            env["JMC_HERMES_BIN"] = runtimeRoot.appendingPathComponent("backend/bin/hermes").path
            env["JMC_HERMES_PYTHON"] = runtimeRoot.appendingPathComponent("python/bin/python3.14").path
            env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        } else {
            env["MPA_RUNTIME"] = "source"
            env["HERMES_SOURCE"] = hermesHome.appendingPathComponent("hermes-agent").path
            env["PATH"] = ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
                .joined(separator: ":")
        }
        return env
    }
}
