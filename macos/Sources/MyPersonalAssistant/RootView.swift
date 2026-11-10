import AppKit
import SwiftUI

/// Shows the dashboard once the backend is ready, and a status panel otherwise.
struct RootView: View {
    @ObservedObject var supervisor: BackendSupervisor

    var body: some View {
        Group {
            if case .running = supervisor.state, let url = supervisor.dashboardURL {
                DashboardWebView(url: url, generation: supervisor.generation)
            } else {
                BackendStatusView(supervisor: supervisor)
            }
        }
        .frame(minWidth: 960, minHeight: 640)
    }
}

struct BackendStatusView: View {
    @ObservedObject var supervisor: BackendSupervisor

    var body: some View {
        VStack(spacing: 14) {
            if case .failed = supervisor.state {
                Image(systemName: "exclamationmark.triangle")
                    .font(.system(size: 40))
                    .foregroundStyle(.orange)
            } else {
                ProgressView()
                    .controlSize(.large)
            }
            Text(title)
                .font(.title3.weight(.semibold))
            if let message = supervisor.lastMessage {
                Text(message)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 480)
            }
            HStack(spacing: 12) {
                Button("Restart Assistant") { supervisor.restart() }
                    .keyboardShortcut(.defaultAction)
                Button("Show Log in Finder") {
                    NSWorkspace.shared.activateFileViewerSelecting([AppPaths.backendLog])
                }
            }
            .padding(.top, 6)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var title: String {
        switch supervisor.state {
        case .stopped: return "Assistant is stopped"
        case .starting: return "Starting your assistant…"
        case .running: return "Connected"
        case .failed: return "Assistant needs attention"
        }
    }
}

struct MenuBarContent: View {
    @ObservedObject var model: AppModel
    @ObservedObject var supervisor: BackendSupervisor
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Text(statusLine)
        Divider()
        Button("Show Assistant") {
            openWindow(id: "main")
            NSApp.activate(ignoringOtherApps: true)
        }
        Button("Restart Assistant") { supervisor.restart() }
        Button("Data: Backup, Restore, Diagnostics…") {
            openWindow(id: "data")
            NSApp.activate(ignoringOtherApps: true)
        }
        Button("Open Dashboard in Browser") {
            if let url = supervisor.dashboardURL { NSWorkspace.shared.open(url) }
        }
        .disabled(supervisor.dashboardURL == nil)
        Divider()
        Toggle("Open at Login", isOn: Binding(
            get: { model.launchAtLogin },
            set: { model.setLaunchAtLogin($0) }
        ))
        if let message = model.loginItemMessage {
            Text(message)
        }
        Button("Show Log in Finder") {
            NSWorkspace.shared.activateFileViewerSelecting([AppPaths.backendLog])
        }
        Divider()
        Button("Quit \(AppPaths.displayName)") { NSApp.terminate(nil) }
            .keyboardShortcut("q")
    }

    private var statusLine: String {
        switch supervisor.state {
        case .stopped: return "Assistant stopped"
        case .starting: return "Starting…"
        case .running(let adopted): return adopted ? "Running (external)" : "Running"
        case .failed(let message): return message
        }
    }
}
