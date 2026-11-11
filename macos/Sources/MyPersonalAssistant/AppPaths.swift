import Foundation

/// Locations the app owns. Persistent app state lives under Application Support,
/// resolved through Foundation so it follows the user's domain.
enum AppPaths {
    /// What the app is called on screen: the window title, the menu bar, the Quit item.
    static let displayName = "SCYLAX - AI Security Dashboard"
    /// The folder under Application Support that holds all the app's data. It keeps the app's first name
    /// on purpose: it is not a label, and the backend finds the same folder by this exact name
    /// (app/packaged_env.py). Renaming it would leave every existing install looking at an empty one.
    static let supportFolderName = "My Personal Assistant"
    static let bundleIdentifier = "local.mypersonalassistant.app"

    static var supportDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent(supportFolderName, isDirectory: true)
    }

    static var logsDirectory: URL {
        supportDirectory.appendingPathComponent("Logs", isDirectory: true)
    }

    static var backendLog: URL {
        logsDirectory.appendingPathComponent("backend.log")
    }

    /// Exclusive flock held for the life of the app; a second copy sees it and exits.
    static var instanceLock: URL {
        supportDirectory.appendingPathComponent("instance.lock")
    }

    /// Pid of the backend this app spawned. Adopted backends are never recorded here.
    static var backendPidFile: URL {
        supportDirectory.appendingPathComponent("backend.pid")
    }

    /// Holds "1" once a Telegram bot has been set up for this app; see GatewaySupervisor.
    static var gatewayMarker: URL {
        supportDirectory.appendingPathComponent("gateway-enabled")
    }

    static func ensureDirectories() throws {
        try FileManager.default.createDirectory(at: logsDirectory, withIntermediateDirectories: true)
    }
}
