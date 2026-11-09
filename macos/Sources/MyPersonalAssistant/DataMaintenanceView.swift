import AppKit
import SwiftUI

/// Data maintenance UI: backup, restore, rollback, and diagnostics. Reached from the app menu
/// ("Data" menu) and the menu bar. Every destructive action asks for confirmation first, and results
/// are shown in the window, not only in a log.
@MainActor
final class DataMaintenanceModel: ObservableObject {
    @Published var message: String = "Your assistant's data is backed up, restored, or rolled back here. Backups include saved credentials, so keep them private."
    @Published var isWorking = false
    @Published var lastResultOK: Bool?
    @Published var backupsFolder: URL = DataMaintenance.defaultBackupsFolder(DataLocations())

    private let loc = DataLocations()

    func backUp() {
        run("Backing up…") {
            try DataMaintenance.backup(self.loc, to: self.backupsFolder, commit: BuildInfo.commit).path
        } success: { path in
            "Backup saved to \(path). It includes saved credentials; keep it private."
        }
    }

    func restore(from folder: URL) {
        runWithServicesStopped("Restoring…") {
            try DataMaintenance.restore(from: folder, into: self.loc,
                                        options: MaintenanceOptions(ignoreAppRunning: true)).message
        }
    }

    func rollBack() {
        let alert = NSAlert()
        alert.messageText = "Undo the last restore?"
        alert.informativeText = "The assistant stops while this runs and starts again afterwards."
        alert.addButton(withTitle: "Roll Back")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        runWithServicesStopped("Rolling back…") {
            try DataMaintenance.rollBack(self.loc, options: MaintenanceOptions(ignoreAppRunning: true)).message
        }
    }

    /// The backend, voice engine and gateway are using the data being replaced, so they stop first.
    /// They start again whether or not the operation worked.
    private func runWithServicesStopped(_ label: String, _ work: @escaping () throws -> String) {
        guard !isWorking else { return }
        AppModel.shared.stopForQuit()
        run(label, work, success: { $0 }, finally: { AppModel.shared.bootstrap() })
    }

    func saveDiagnostics() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "MPA-Diagnostics-\(Int(Date().timeIntervalSince1970)).json"
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let url = panel.url else { return }
        run("Collecting diagnostics…") {
            let data = try DataMaintenance.diagnosticsData(self.loc, commit: BuildInfo.commit)
            try data.write(to: url, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
            return "Diagnostics saved to \(url.path). Credentials and chat content are excluded."
        } success: { $0 }
    }

    /// Runs one operation off the main thread, serialized by the maintenance lock inside DataMaintenance.
    private func run(_ label: String, _ work: @escaping () throws -> String, success: @escaping (String) -> String,
                     finally: @escaping @MainActor () -> Void = {}) {
        guard !isWorking else { return }
        isWorking = true
        message = label
        Task.detached {
            do {
                let text = try work()
                await MainActor.run {
                    self.message = success(text)
                    self.lastResultOK = true
                    self.isWorking = false
                    finally()
                }
            } catch {
                await MainActor.run {
                    self.message = error.localizedDescription
                    self.lastResultOK = false
                    self.isWorking = false
                    finally()
                }
            }
        }
    }

    /// Asks the user to choose a backup folder, then confirms before replacing the data.
    func chooseAndRestore() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.message = "Choose a backup folder (mpa-backup-…)."
        guard panel.runModal() == .OK, let folder = panel.url else { return }
        let alert = NSAlert()
        alert.messageText = "Replace the current assistant data with this backup?"
        alert.informativeText = "The current data is kept as a rollback point, so you can undo this. The assistant stops while this runs and starts again afterwards."
        alert.addButton(withTitle: "Restore")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        restore(from: folder)
    }

    func chooseBackupsFolder() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let url = panel.url else { return }
        backupsFolder = url
    }
}

struct DataMaintenanceView: View {
    @StateObject private var model = DataMaintenanceModel()

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Data")
                .font(.title2.weight(.semibold))
            Text(model.message)
                .font(.callout)
                .foregroundStyle(model.lastResultOK == false ? .red : .primary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
            Divider()
            HStack {
                Text("Backups folder:")
                Text(model.backupsFolder.path)
                    .font(.caption.monospaced())
                    .lineLimit(1)
                    .truncationMode(.middle)
                Spacer()
                Button("Change…") { model.chooseBackupsFolder() }
                    .disabled(model.isWorking)
            }
            HStack(spacing: 10) {
                Button("Back Up Now") { model.backUp() }
                    .keyboardShortcut("b", modifiers: [.command, .shift])
                Button("Restore from Backup…") { model.chooseAndRestore() }
                Button("Roll Back Last Restore") { model.rollBack() }
                Spacer()
                Button("Save Diagnostics…") { model.saveDiagnostics() }
            }
            .disabled(model.isWorking)
            if model.isWorking {
                ProgressView().controlSize(.small)
            }
            Text("Diagnostics exclude passwords, tokens, the ElevenLabs key, chat text, and personal files. They include file counts, database health, and recent startup errors.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding(22)
        .frame(width: 620)
    }
}
