import AppKit
import Foundation
import ServiceManagement

/// App-wide state: the backend supervisor, login item, and sleep/wake observation.
@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    let supervisor = BackendSupervisor()
    let voice = VoiceSupervisor()
    let gateway = GatewaySupervisor()
    @Published private(set) var launchAtLogin = LaunchAtLogin.isEnabled
    @Published private(set) var loginItemMessage: String?

    private var wakeObserver: NSObjectProtocol?

    /// Runs after launch. Idempotent, so it is safe to call more than once.
    func bootstrap() {
        // Voice first: the backend is handed the verified voice port and token, so it only ever calls a
        // voice engine this app started and proved. If the voice engine cannot be proved, the backend
        // is started with voice disabled, which fails closed.
        Task { @MainActor [weak self] in
            guard let self else { return }
            if let config = try? BackendConfig.resolve(), config.isPackaged {
                // A restore or rollback cut off mid-swap must be undone before anything reads the data.
                if let note = DataMaintenance.recoverIfNeeded(DataLocations()) { print(note) }
                await self.voice.start(config: config)
            }
            self.supervisor.start(voice: self.voice.verifiedPort.map { ($0, self.voice.voiceToken ?? "") })
            if let config = try? BackendConfig.resolve(), config.isPackaged {
                self.gateway.start(config: config)
            }
        }
        guard wakeObserver == nil else { return }
        wakeObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.supervisor.handleWake() }
        }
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
        gateway.stopForQuit()
        voice.stopForQuit()
        supervisor.stopForQuit()
    }

    private var backendReady: Bool {
        if case .running = supervisor.state { return true }
        return false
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
