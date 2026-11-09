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
    }
}
