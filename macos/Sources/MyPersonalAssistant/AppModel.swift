import AppKit
import Foundation
import ServiceManagement

/// App-wide state for the single source dashboard and login item.
@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    let supervisor = SourceDashboardSupervisor()
    @Published private(set) var launchAtLogin = LaunchAtLogin.isEnabled
    @Published private(set) var loginItemMessage: String?

    /// Runs after launch. Idempotent, so it is safe to call more than once.
    func bootstrap() {
        supervisor.start()
    }

    func setLaunchAtLogin(_ enabled: Bool) {
        do {
            try LaunchAtLogin.set(enabled)
            loginItemMessage = nil
        } catch {
            loginItemMessage = error.localizedDescription
        }
        launchAtLogin = LaunchAtLogin.isEnabled
    }

    /// Stops the managed children this app started. Adopted backends are left alone.
    func stopForQuit() {
        supervisor.stopForQuit()
    }
}

/// Launch at login through SMAppService. It only works for an app that is installed
/// and signed, so failures are shown to the user instead of hidden.
enum LaunchAtLogin {
    static var isEnabled: Bool {
        SMAppService.mainApp.status == .enabled
    }

    static func set(_ enabled: Bool) throws {
        if enabled {
            try SMAppService.mainApp.register()
        } else {
            try SMAppService.mainApp.unregister()
        }
    }
}
