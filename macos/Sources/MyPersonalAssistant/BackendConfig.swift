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
    /// Bundle runtime root when packaged (contains python/, site-packages/, backend/). Nil in source mode.
    let runtimeRoot: URL?
    /// Writable app data (chat connections, jev, relay, token). Passed to the backend as JMC_DATA_DIR.
    let dataDirectory: URL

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

        // Installed app: the runtime is inside the bundle and is the only backend it runs.
        // Source fallback exists for development only, and is refused for an installed bundle.
        let packagedRoot = bundleResources?.appendingPathComponent("runtime", isDirectory: true)
        let root: URL
        let runtimeRoot: URL?
        if bundled && !devSource {
            guard let packagedRoot, fm.fileExists(atPath: packagedRoot.appendingPathComponent("backend/app/server.py").path) else {
                throw BackendConfigError.serverNotFound
            }
            root = packagedRoot.appendingPathComponent("backend", isDirectory: true)
            runtimeRoot = packagedRoot
        } else {
            let candidates: [URL] = [
                env["MPA_BACKEND_ROOT"].map { URL(fileURLWithPath: $0, isDirectory: true) },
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

        // Hermes home: Application Support once migrated, otherwise the legacy home as a fallback.
        let supportRoot = AppPaths.supportDirectory
        let legacyHome = home.appendingPathComponent(".my-personal-assistant/hermes", isDirectory: true)
        let hermesHome = env["HERMES_HOME"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? HermesMigration.activeHome(supportRoot: supportRoot, legacyHome: legacyHome)

        let developmentDirectory = env["JMC_DEVELOPMENT_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? supportRoot.appendingPathComponent("development", isDirectory: true)

        let port = Int(env["MPA_PORT"] ?? "") ?? 8898
        let voicePort = Int(env["MPA_VOICE_PORT"] ?? env["JMC_VOICE_PORT"] ?? "") ?? 8768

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

    /// Environment for the backend child. Built from an explicit allow-list so the app
    /// does not inherit whatever a Finder launch happens to carry.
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
        // The ElevenLabs key lives in the Keychain. It is handed to the backend in memory only, so it is
        // never written to a file by the app and is absent when nothing is stored.
        if let key = (try? KeychainStore(service: "local.mypersonalassistant.app").get(account: "elevenlabs")) ?? nil,
           !key.isEmpty {
            env["MPA_ELEVENLABS_KEY"] = key
        }
        if let runtimeRoot {
            // Packaged: every executable comes from the bundle, and the Hermes launcher is the bundled one.
            env["MPA_RUNTIME_ROOT"] = runtimeRoot.path
            env["MPA_RUNTIME"] = "packaged"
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
