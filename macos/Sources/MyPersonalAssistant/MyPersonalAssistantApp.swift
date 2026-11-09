import AppKit
import SwiftUI
import Darwin

@main
struct MyPersonalAssistantApp: App {
    init() {
        // Command-line tools run and exit here, before any window or backend starts.
        if let code = CommandLineTools.handle(CommandLine.arguments) {
            exit(code)
        }
    }

    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @ObservedObject private var model = AppModel.shared

    var body: some Scene {
        WindowGroup("My Personal Assistant", id: "main") {
            RootView(supervisor: model.supervisor)
        }
        .defaultSize(width: 1280, height: 860)
        .commands {
            ShowAssistantCommands()
        }

        Window("Data", id: "data") {
            DataMaintenanceView()
        }
        .windowResizability(.contentSize)

        MenuBarExtra {
            MenuBarContent(model: model, supervisor: model.supervisor)
        } label: {
            Image(systemName: "sparkles")
        }
    }
}

/// Keyboard shortcut to bring the assistant forward from anywhere in the app.
private struct ShowAssistantCommands: Commands {
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        CommandGroup(after: .windowArrangement) {
            Button("Show Assistant") {
                openWindow(id: "main")
                NSApp.activate(ignoringOtherApps: true)
            }
            .keyboardShortcut("o", modifiers: [.command, .shift])
        }
        CommandMenu("Data") {
            Button("Back Up Now…") { openWindow(id: "data") }
                .keyboardShortcut("b", modifiers: [.command, .shift])
            Button("Restore from Backup…") { openWindow(id: "data") }
            Button("Roll Back Last Restore…") { openWindow(id: "data") }
            Divider()
            Button("Save Diagnostics…") { openWindow(id: "data") }
            Button("Show Backups in Finder") {
                let folder = DataMaintenance.defaultBackupsFolder(DataLocations())
                try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                NSWorkspace.shared.open(folder)
            }
        }
    }
}
