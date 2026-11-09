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
        case "--bridge-selftest":
            BridgeSelfTest.run(options)
            return nil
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

    private static func emit<T: Encodable>(_ value: T) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(value), let text = String(data: data, encoding: .utf8) {
            print(text)
        }
    }
}
