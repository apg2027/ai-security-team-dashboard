import Foundation

/// Locations the app owns. Persistent app state lives under Application Support,
/// resolved through Foundation so it follows the user's domain.
enum AppPaths {
    static let displayName = "My Personal Assistant"
    static let bundleIdentifier = "local.mypersonalassistant.app"

    static var supportDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent(displayName, isDirectory: true)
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
