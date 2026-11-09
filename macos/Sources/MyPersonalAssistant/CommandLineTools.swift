import Foundation

/// Non-GUI entry points on the same binary. Used by the test scripts and for support.
/// Each returns a process exit code. None of them starts the backend or a window.
@MainActor
enum CommandLineTools {
    static func handle(_ arguments: [String]) -> Int32? {
        guard let command = arguments.dropFirst().first else { return nil }
        let options = parseOptions(Array(arguments.dropFirst(2)))
        switch command {
        case "--migrate-hermes":
            return migrate(options, mode: .migrate)
        case "--sync-hermes":
            return migrate(options, mode: .sync)
        case "--plan-hermes":
            return plan(options)
        case "--ownership-selftest":
            return OwnershipSelfTest.run(options)
        case "--bridge-selftest":
            BridgeSelfTest.run(options)
            return nil
        case "--backup-data":
            return dataCommand("backup") { loc in
                let destination = options["dest"].map { URL(fileURLWithPath: $0, isDirectory: true) }
                    ?? DataMaintenance.defaultBackupsFolder(loc)
                let folder = try DataMaintenance.backup(loc, to: destination, commit: BuildInfo.commit)
                return OperationResult(operation: "backup", ok: true,
                                       message: "Backup saved. It contains your assistant's data, including saved credentials. Keep it private.",
                                       path: folder.path, rollbackPoint: nil, entries: nil)
            }(options)
        case "--restore-data":
            return dataCommand("restore") { loc in
                guard let from = options["from"] else { throw DataError.invalidBackup("pass --from <backup folder>") }
                return try DataMaintenance.restore(from: URL(fileURLWithPath: from, isDirectory: true), into: loc,
                                                   options: maintenanceOptions(options))
            }(options)
        case "--rollback-data":
            return dataCommand("rollback") { loc in
                try DataMaintenance.rollBack(loc, options: maintenanceOptions(options))
            }(options)
        case "--recover-data":
            return dataCommand("recover") { loc in
                let note = DataMaintenance.recoverIfNeeded(loc)
                return OperationResult(operation: "recover", ok: true,
                                       message: note ?? "Nothing to recover.", path: nil, rollbackPoint: nil, entries: nil)
            }(options)
        case "--diagnostics":
            let loc = dataLocations(options)
            do {
                let data = try DataMaintenance.diagnosticsData(loc, commit: BuildInfo.commit)
                if let out = options["out"] {
                    let url = URL(fileURLWithPath: out)
                    try data.write(to: url, options: .atomic)
                    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
                    emit(OperationResult(operation: "diagnostics", ok: true,
                                         message: "Diagnostics written. Credentials and chat content are excluded.",
                                         path: url.path, rollbackPoint: nil, entries: nil))
                } else {
                    print(String(decoding: data, as: UTF8.self))
                }
                return 0
            } catch {
                emit(OperationResult(operation: "diagnostics", ok: false, message: error.localizedDescription,
                                     path: nil, rollbackPoint: nil, entries: nil))
                return 1
            }
        default:
            return nil
        }
    }

    private static func parseOptions(_ args: [String]) -> [String: String] {
        var result: [String: String] = [:]
        var index = 0
        while index < args.count {
            let key = args[index]
            if key.hasPrefix("--"), index + 1 < args.count, !args[index + 1].hasPrefix("--") {
                result[String(key.dropFirst(2))] = args[index + 1]
                index += 2
            } else {
                result[String(key.dropFirst(2))] = "true"
                index += 1
            }
        }
        return result
    }

    private static func migrate(_ options: [String: String], mode: HermesMigration.Mode) -> Int32 {
        let legacy = options["legacy"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? HermesMigration.defaultLegacyHome
        let support = options["support"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? AppPaths.supportDirectory
        var migration = HermesMigration(legacyHome: legacy, supportRoot: support, failAt: options["fail-at"])
        migration.mode = mode
        let legacyPort = Int(options["legacy-port"] ?? "") ?? 8898
        migration.legacyIsLive = { PortProbe.isListening(legacyPort) }
        do {
            let report = try migration.run()
            emit(report)
            return report.status == "busy" || report.status == "legacy-running" ? 75 : 0
        } catch {
            fputs("migration failed: \(error.localizedDescription)\n", stderr)
            return 1
        }
    }

    /// Lists exactly what the migrator would copy. Read-only; used to audit the file set.
    private static func plan(_ options: [String: String]) -> Int32 {
        let legacy = options["legacy"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? HermesMigration.defaultLegacyHome
        let migration = HermesMigration(legacyHome: legacy, supportRoot: legacy, failAt: nil)
        do {
            let files = try migration.planFiles()
            files.forEach { print($0) }
            fputs("planned \(files.count) file(s)\n", stderr)
            return 0
        } catch {
            fputs("plan failed: \(error.localizedDescription)\n", stderr)
            return 1
        }
    }

    private static func dataLocations(_ options: [String: String]) -> DataLocations {
        DataLocations(support: options["support"].map { URL(fileURLWithPath: $0, isDirectory: true) }
                      ?? AppPaths.supportDirectory)
    }

    private static func maintenanceOptions(_ options: [String: String]) -> MaintenanceOptions {
        MaintenanceOptions(failAt: options["fail-at"], ignoreAppRunning: false)
    }

    /// Runs one maintenance operation and prints a JSON result. Exit code 0 only when the operation succeeded.
    private static func dataCommand(_ name: String, _ work: @escaping (DataLocations) throws -> OperationResult)
        -> ([String: String]) -> Int32? {
        return { options in
            let loc = dataLocations(options)
            do {
                let result = try work(loc)
                emit(result)
                return result.ok ? 0 : 1
            } catch {
                emit(OperationResult(operation: name, ok: false, message: error.localizedDescription,
                                     path: nil, rollbackPoint: nil, entries: nil))
                return 1
            }
        }
    }

    private static func emit<T: Encodable>(_ value: T) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(value), let text = String(data: data, encoding: .utf8) {
            print(text)
        }
    }
}
