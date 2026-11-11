import CryptoKit
import Darwin
import Foundation
import SQLite3

/// App-owned data locations. Every maintenance operation works on these, never on the legacy Hermes home.
struct DataLocations {
    let support: URL

    init(support: URL = AppPaths.supportDirectory) {
        self.support = support
    }

    var hermes: URL { support.appendingPathComponent("hermes", isDirectory: true) }
    var data: URL { support.appendingPathComponent("data", isDirectory: true) }
    var maintenance: URL { support.appendingPathComponent("maintenance", isDirectory: true) }
    var lockFile: URL { maintenance.appendingPathComponent("maintenance.lock") }
    var journalFile: URL { maintenance.appendingPathComponent("restore-journal.json") }
    var instanceLockFile: URL { support.appendingPathComponent("instance.lock") }
    var migrationJournal: URL { support.appendingPathComponent("migration/journal.json") }

    func root(_ area: String) -> URL { area == "hermes" ? hermes : data }
    static let areas = ["hermes", "data"]
}

enum DataError: LocalizedError {
    case invalidBackup(String)
    case unsafePath(String)
    case busy(String)
    case nothingToRollBack
    case activationFailed(String)
    case sqlite(String)

    var errorDescription: String? {
        switch self {
        case .invalidBackup(let detail):
            return "The backup was rejected and nothing was changed: \(detail)."
        case .unsafePath(let path):
            return "The backup lists an unsafe path (\(path)), so it was rejected. Nothing was changed."
        case .busy(let detail):
            return detail
        case .nothingToRollBack:
            return "There is no earlier copy of the assistant's data to roll back to."
        case .activationFailed(let detail):
            return detail
        case .sqlite(let detail):
            return "A database operation failed: \(detail)."
        }
    }
}

/// Exclusive lock for maintenance (backup, restore, rollback). Held for the whole operation.
final class MaintenanceLock {
    private var descriptor: Int32 = -1

    func acquire(_ url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let fd = open(url.path, O_CREAT | O_RDWR, 0o600)
        guard fd >= 0 else { throw DataError.busy("Could not open the maintenance lock.") }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
            close(fd)
            throw DataError.busy("Another backup, restore, or rollback is already running.")
        }
        descriptor = fd
    }

    func release() {
        guard descriptor >= 0 else { return }
        flock(descriptor, LOCK_UN)
        close(descriptor)
        descriptor = -1
    }

    deinit { release() }
}

/// Options shared by the app and the CLI. The failure points exist so the test script can exercise recovery.
struct MaintenanceOptions {
    /// "after-swap": fail inside activation after the live data moved aside (exercises rollback).
    /// "crash-after-swap": exit inside activation, leaving the journal at "swapping" (exercises recovery).
    var failAt: String?
    /// The app itself holds the instance lock while it runs maintenance on its own data.
    var ignoreAppRunning = false
}

/// Machine-readable result for the CLI and for the UI messages.
struct OperationResult: Codable {
    let operation: String
    let ok: Bool
    let message: String
    var path: String?
    var rollbackPoint: String?
    var entries: Int?
}

enum DataMaintenance {
    static let backupFormat = "mpa-backup/1"

    struct Entry: Codable {
        let area: String
        let path: String
        let bytes: Int
        let sha256: String
        let mode: Int
        let sqlite: Bool
        let tableRows: [String: Int]?
    }

    struct Manifest: Codable {
        let format: String
        let createdAt: Date
        let commit: String
        let entries: [Entry]
    }

    struct Journal: Codable {
        var phase: String
        var updatedAt: Date
        var source: String?
        var previous: String?
        var detail: String?
    }

    // MARK: - Shared helpers

    static func stamp() -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyyMMdd-HHmmss-SSS"
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        let suffix = String(format: "%04x", UInt16.random(in: 0...UInt16.max))
        return formatter.string(from: Date()) + "-" + suffix
    }

    static func isSecret(_ relative: String) -> Bool {
        (relative as NSString).lastPathComponent == ".jmc-token" || HermesMigration.isSecret(relative)
    }

    /// A relative path that cannot leave its area: no absolute path, no "..", no empty or "." parts.
    static func safeRelativePath(_ path: String) -> Bool {
        guard !path.isEmpty, !path.hasPrefix("/") else { return false }
        return path.split(separator: "/", omittingEmptySubsequences: false)
            .allSatisfy { !$0.isEmpty && $0 != "." && $0 != ".." }
    }

    static func sha256(_ url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    static func fileMode(_ url: URL) -> Int {
        let mode = ((try? FileManager.default.attributesOfItem(atPath: url.path)[.posixPermissions]) as? NSNumber)?.intValue
        return mode ?? 0o600
    }

    static func fileSize(_ url: URL) -> Int {
        ((try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? NSNumber)?.intValue ?? 0
    }

    /// Regular files under an area, sorted. Symbolic links are never followed or copied. Runtime state
    /// (locks, sockets, WAL/SHM sidecars, logs) is excluded, and so are the dependency trees that migration
    /// also excludes. Database files are included and snapshotted with the SQLite backup API.
    static func listFiles(in root: URL, area: String) throws -> [String] {
        let fm = FileManager.default
        guard let enumerator = fm.enumerator(at: root,
                                             includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
                                             options: [], errorHandler: nil) else { return [] }
        var files: [String] = []
        let base = root.standardizedFileURL.path
        for case let url as URL in enumerator {
            let full = url.standardizedFileURL.path
            guard full.hasPrefix(base + "/") else { continue }
            let relative = String(full.dropFirst(base.count + 1))
            let parts = relative.split(separator: "/").map(String.init)
            if area == "hermes", let top = parts.first, HermesMigration.skippedTopLevel.contains(top) {
                enumerator.skipDescendants()
                continue
            }
            if parts.contains("node_modules") {
                enumerator.skipDescendants()
                continue
            }
            let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            if values?.isSymbolicLink == true { continue }
            if values?.isDirectory == true { continue }
            if HermesMigration.isRuntimeArtifact(url.lastPathComponent) { continue }
            files.append(relative)
        }
        return files.sorted()
    }

    // MARK: - SQLite

    enum SQLiteOps {
        /// Consistent copy of a live database through the SQLite online backup API. Readers see one snapshot,
        /// including committed WAL content, and the source is never written.
        static func snapshot(from source: URL, to destination: URL) throws {
            try copyDatabase(from: source, to: destination)
            // SQLite can leave the -shm index of the temporary copy behind after it leaves WAL mode. The copy
            // was created by this function a moment ago, so its own sidecars are removed; the source is never touched.
            for suffix in ["-wal", "-shm"] {
                let sidecar = URL(fileURLWithPath: destination.path + suffix)
                if FileManager.default.fileExists(atPath: sidecar.path) { try? FileManager.default.removeItem(at: sidecar) }
            }
        }

        private static func copyDatabase(from source: URL, to destination: URL) throws {
            try? FileManager.default.removeItem(at: destination)
            try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
            var src: OpaquePointer?
            guard sqlite3_open_v2(source.path, &src, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK, let s = src else {
                sqlite3_close(src)
                throw DataError.sqlite("open \(source.lastPathComponent)")
            }
            defer { sqlite3_close(s) }
            sqlite3_exec(s, "PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;", nil, nil, nil)
            var dst: OpaquePointer?
            guard sqlite3_open_v2(destination.path, &dst, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nil) == SQLITE_OK,
                  let d = dst else {
                sqlite3_close(dst)
                throw DataError.sqlite("create copy of \(source.lastPathComponent)")
            }
            defer { sqlite3_close(d) }
            guard let backup = sqlite3_backup_init(d, "main", s, "main") else {
                throw DataError.sqlite("backup init \(source.lastPathComponent)")
            }
            let step = sqlite3_backup_step(backup, -1)
            sqlite3_backup_finish(backup)
            guard step == SQLITE_DONE else { throw DataError.sqlite("backup step \(step) \(source.lastPathComponent)") }
            // One self-contained file: no -wal/-shm sidecars are left next to the copy.
            guard sqlite3_exec(d, "PRAGMA journal_mode = DELETE;", nil, nil, nil) == SQLITE_OK else {
                throw DataError.sqlite("journal mode \(destination.lastPathComponent)")
            }
        }

        static func withReadOnly<T>(_ url: URL, _ body: (OpaquePointer) throws -> T) throws -> T {
            var db: OpaquePointer?
            guard sqlite3_open_v2(url.path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK, let handle = db else {
                sqlite3_close(db)
                throw DataError.sqlite("open \(url.lastPathComponent)")
            }
            defer { sqlite3_close(handle) }
            return try body(handle)
        }

        static func integrityOK(_ url: URL) throws -> Bool {
            try withReadOnly(url) { db in
                var st: OpaquePointer?
                defer { sqlite3_finalize(st) }
                guard sqlite3_prepare_v2(db, "PRAGMA integrity_check", -1, &st, nil) == SQLITE_OK,
                      sqlite3_step(st) == SQLITE_ROW, let text = sqlite3_column_text(st, 0) else { return false }
                return String(cString: text) == "ok"
            }
        }

        /// Row count per user table. Derived full-text shadow tables are skipped.
        static func tableRows(_ url: URL) throws -> [String: Int] {
            try withReadOnly(url) { db in
                var names: [String] = []
                var list: OpaquePointer?
                defer { sqlite3_finalize(list) }
                let query = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%'"
                guard sqlite3_prepare_v2(db, query, -1, &list, nil) == SQLITE_OK else { throw DataError.sqlite("list tables") }
                while sqlite3_step(list) == SQLITE_ROW {
                    if let text = sqlite3_column_text(list, 0) { names.append(String(cString: text)) }
                }
                var counts: [String: Int] = [:]
                for name in names {
                    var st: OpaquePointer?
                    defer { sqlite3_finalize(st) }
                    let quoted = "\"" + name.replacingOccurrences(of: "\"", with: "\"\"") + "\""
                    if sqlite3_prepare_v2(db, "SELECT COUNT(*) FROM \(quoted)", -1, &st, nil) == SQLITE_OK,
                       sqlite3_step(st) == SQLITE_ROW {
                        counts[name] = Int(sqlite3_column_int64(st, 0))
                    }
                }
                return counts
            }
        }
    }

    // MARK: - Backup

    /// Writes a complete backup under `destinationRoot` and returns its folder. The folder appears only when it
    /// is complete: everything is written to a hidden `.partial-` folder first, then renamed (atomic on one volume).
    /// Live data may be written by the backend while this runs. Databases are consistent snapshots, and other
    /// files are copied as they are at the moment of the copy. Their hashes in the manifest match the copies.
    static func backup(_ loc: DataLocations, to destinationRoot: URL, commit: String) throws -> URL {
        let lock = MaintenanceLock()
        try lock.acquire(loc.lockFile)
        defer { lock.release() }
        let fm = FileManager.default
        try fm.createDirectory(at: destinationRoot, withIntermediateDirectories: true)
        let name = "mpa-backup-" + stamp()
        let staging = destinationRoot.appendingPathComponent(".partial-" + name, isDirectory: true)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: staging.path)
        var entries: [Entry] = []
        do {
            for area in DataLocations.areas {
                let root = loc.root(area)
                guard fm.fileExists(atPath: root.path) else { continue }
                for relative in try listFiles(in: root, area: area) {
                    let source = root.appendingPathComponent(relative)
                    let target = staging.appendingPathComponent(area).appendingPathComponent(relative)
                    try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                    let database = HermesMigration.isSQLite((relative as NSString).lastPathComponent)
                    if database {
                        try SQLiteOps.snapshot(from: source, to: target)
                    } else {
                        try fm.copyItem(at: source, to: target)
                    }
                    let mode = isSecret(relative) ? 0o600 : fileMode(source) & 0o777
                    try fm.setAttributes([.posixPermissions: mode], ofItemAtPath: target.path)
                    var rows: [String: Int]?
                    if database {
                        guard try SQLiteOps.integrityOK(target) else {
                            throw DataError.sqlite("integrity check failed for \(relative)")
                        }
                        rows = try SQLiteOps.tableRows(target)
                    }
                    entries.append(Entry(area: area, path: relative, bytes: fileSize(target),
                                         sha256: try sha256(target), mode: mode, sqlite: database, tableRows: rows))
                }
            }
            let manifest = Manifest(format: backupFormat, createdAt: Date(), commit: commit, entries: entries)
            let manifestURL = staging.appendingPathComponent("MANIFEST.json")
            try JSONEncoder.migration.encode(manifest).write(to: manifestURL, options: .atomic)
            try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: manifestURL.path)
            let final = destinationRoot.appendingPathComponent(name, isDirectory: true)
            try fm.moveItem(at: staging, to: final)
            try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: final.path)
            return final
        } catch {
            try? fm.removeItem(at: staging)
            throw error
        }
    }

    // MARK: - Validation (nothing on the live data is touched here)

    /// Accepts an archive only if its manifest is exactly its contents: every listed file exists as a plain
    /// file with the recorded size and SHA-256, databases pass integrity and match their recorded row counts,
    /// paths stay inside their area, and no unlisted file or link is present.
    static func validate(_ archive: URL) throws -> Manifest {
        let fm = FileManager.default
        guard let data = try? Data(contentsOf: archive.appendingPathComponent("MANIFEST.json")) else {
            throw DataError.invalidBackup("MANIFEST.json is missing")
        }
        let manifest: Manifest
        do {
            manifest = try JSONDecoder.migration.decode(Manifest.self, from: data)
        } catch {
            throw DataError.invalidBackup("MANIFEST.json is unreadable")
        }
        guard manifest.format == backupFormat else { throw DataError.invalidBackup("unsupported format \(manifest.format)") }
        var listed = Set<String>()
        for entry in manifest.entries {
            guard DataLocations.areas.contains(entry.area) else { throw DataError.invalidBackup("unknown area \(entry.area)") }
            guard safeRelativePath(entry.path) else { throw DataError.unsafePath(entry.path) }
            guard listed.insert(entry.area + "/" + entry.path).inserted else {
                throw DataError.invalidBackup("duplicate entry \(entry.path)")
            }
            let file = archive.appendingPathComponent(entry.area).appendingPathComponent(entry.path)
            // attributesOfItem does not follow links, so a symbolic link fails the type check.
            let attributes = try? fm.attributesOfItem(atPath: file.path)
            guard attributes?[.type] as? FileAttributeType == .typeRegular else {
                throw DataError.invalidBackup("\(entry.path) is missing or is not a plain file")
            }
            guard (attributes?[.size] as? NSNumber)?.intValue == entry.bytes else {
                throw DataError.invalidBackup("\(entry.path) has the wrong size")
            }
            guard try sha256(file) == entry.sha256 else { throw DataError.invalidBackup("\(entry.path) fails its checksum") }
            if entry.sqlite {
                guard try SQLiteOps.integrityOK(file) else {
                    throw DataError.invalidBackup("\(entry.path) fails the database integrity check")
                }
                guard try SQLiteOps.tableRows(file) == (entry.tableRows ?? [:]) else {
                    throw DataError.invalidBackup("\(entry.path) row counts differ from the manifest")
                }
            }
        }
        for area in DataLocations.areas {
            let root = archive.appendingPathComponent(area, isDirectory: true)
            guard fm.fileExists(atPath: root.path),
                  let enumerator = fm.enumerator(at: root, includingPropertiesForKeys: nil, options: [], errorHandler: nil) else { continue }
            let base = root.standardizedFileURL.path
            for case let url as URL in enumerator {
                let type = (try? fm.attributesOfItem(atPath: url.path))?[.type] as? FileAttributeType
                if type == .typeDirectory { continue }
                guard type == .typeRegular else {
                    throw DataError.invalidBackup("\(url.lastPathComponent) is a link or special file")
                }
                let relative = String(url.standardizedFileURL.path.dropFirst(base.count + 1))
                guard listed.contains(area + "/" + relative) else { throw DataError.invalidBackup("unexpected file \(relative)") }
            }
        }
        return manifest
    }

    // MARK: - Activation (journaled, reversible)

    static func persist(_ loc: DataLocations, _ journal: Journal) throws {
        try FileManager.default.createDirectory(at: loc.maintenance, withIntermediateDirectories: true)
        try JSONEncoder.migration.encode(journal).write(to: loc.journalFile, options: .atomic)
    }

    static func readJournal(_ loc: DataLocations) -> Journal? {
        guard let data = try? Data(contentsOf: loc.journalFile) else { return nil }
        return try? JSONDecoder.migration.decode(Journal.self, from: data)
    }

    /// Moves the live areas aside into `previous`, moves the areas of `source` into place, and journals each step.
    /// On any failure the previous areas are put back and the attempted copies return to `source`.
    static func activate(source: URL, into loc: DataLocations, previous: URL, options: MaintenanceOptions) throws {
        let fm = FileManager.default
        guard DataLocations.areas.contains(where: { fm.fileExists(atPath: source.appendingPathComponent($0).path) }) else {
            throw DataError.activationFailed("That copy holds no data, so it was not used. Nothing was changed.")
        }
        try fm.createDirectory(at: previous, withIntermediateDirectories: true)
        try persist(loc, Journal(phase: "swapping", updatedAt: Date(), source: source.path, previous: previous.path, detail: nil))
        var movedAside: [String] = []
        var moved: [String] = []
        do {
            for area in DataLocations.areas where fm.fileExists(atPath: loc.root(area).path) {
                try fm.moveItem(at: loc.root(area), to: previous.appendingPathComponent(area, isDirectory: true))
                movedAside.append(area)
            }
            if options.failAt == "crash-after-swap" { exit(9) }
            if options.failAt == "after-swap" { throw DataError.activationFailed("injected failure (test)") }
            try persist(loc, Journal(phase: "activating", updatedAt: Date(), source: source.path, previous: previous.path, detail: nil))
            for area in DataLocations.areas where fm.fileExists(atPath: source.appendingPathComponent(area).path) {
                try fm.moveItem(at: source.appendingPathComponent(area, isDirectory: true), to: loc.root(area))
                moved.append(area)
            }
            try persist(loc, Journal(phase: "committed", updatedAt: Date(), source: nil, previous: previous.path, detail: nil))
        } catch {
            for area in moved {
                try? fm.moveItem(at: loc.root(area), to: source.appendingPathComponent(area, isDirectory: true))
            }
            for area in movedAside {
                try? fm.moveItem(at: previous.appendingPathComponent(area, isDirectory: true), to: loc.root(area))
            }
            if (try? fm.contentsOfDirectory(atPath: previous.path))?.isEmpty == true {
                try? fm.removeItem(at: previous)
            }
            try? persist(loc, Journal(phase: "rolled-back", updatedAt: Date(), source: nil, previous: nil,
                                      detail: error.localizedDescription))
            throw DataError.activationFailed("The change was not applied, and the previous data was put back. (\(error.localizedDescription))")
        }
    }

    /// Repairs an activation that a crash or power loss interrupted. Idempotent: running it again changes nothing.
    /// The copy that was live at the time is kept in `interrupted-<stamp>`, never deleted.
    @discardableResult
    static func recoverIfNeeded(_ loc: DataLocations) -> String? {
        guard let journal = readJournal(loc), journal.phase == "swapping" || journal.phase == "activating",
              let previousPath = journal.previous else { return nil }
        let fm = FileManager.default
        let previous = URL(fileURLWithPath: previousPath, isDirectory: true)
        let interrupted = loc.maintenance.appendingPathComponent("interrupted-" + stamp(), isDirectory: true)
        for area in DataLocations.areas {
            let live = loc.root(area)
            let saved = previous.appendingPathComponent(area, isDirectory: true)
            guard fm.fileExists(atPath: saved.path) else { continue }
            if fm.fileExists(atPath: live.path) {
                try? fm.createDirectory(at: interrupted, withIntermediateDirectories: true)
                try? fm.moveItem(at: live, to: interrupted.appendingPathComponent(area, isDirectory: true))
            }
            try? fm.moveItem(at: saved, to: live)
        }
        if (try? fm.contentsOfDirectory(atPath: previous.path))?.isEmpty != false {
            try? fm.removeItem(at: previous)
        }
        try? persist(loc, Journal(phase: "recovered", updatedAt: Date(), source: nil, previous: nil, detail: nil))
        return "Recovered from an interrupted change; the previous data is back in place."
    }

    /// True when another process (the app) holds the instance lock.
    static func appIsRunning(_ loc: DataLocations) -> Bool {
        let fd = open(loc.instanceLockFile.path, O_RDWR | O_CREAT, 0o600)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        if flock(fd, LOCK_EX | LOCK_NB) == 0 {
            flock(fd, LOCK_UN)
            return false
        }
        return true
    }

    // MARK: - Restore and rollback

    static func restore(from archive: URL, into loc: DataLocations, options: MaintenanceOptions) throws -> OperationResult {
        let lock = MaintenanceLock()
        try lock.acquire(loc.lockFile)
        defer { lock.release() }
        if !options.ignoreAppRunning, appIsRunning(loc) {
            throw DataError.busy("The app is running. Quit \(AppPaths.displayName) before restoring, so nothing writes to the data while it is replaced.")
        }
        recoverIfNeeded(loc)
        let manifest = try validate(archive)
        let fm = FileManager.default
        let stampValue = stamp()
        let staging = loc.maintenance.appendingPathComponent("staging-" + stampValue, isDirectory: true)
        let previous = loc.maintenance.appendingPathComponent("previous-" + stampValue, isDirectory: true)
        do {
            try fm.createDirectory(at: staging, withIntermediateDirectories: true)
            for entry in manifest.entries {
                let source = archive.appendingPathComponent(entry.area).appendingPathComponent(entry.path)
                let target = staging.appendingPathComponent(entry.area).appendingPathComponent(entry.path)
                try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                try fm.copyItem(at: source, to: target)
                try fm.setAttributes([.posixPermissions: isSecret(entry.path) ? 0o600 : entry.mode & 0o777],
                                     ofItemAtPath: target.path)
                guard try sha256(target) == entry.sha256 else {
                    throw DataError.invalidBackup("\(entry.path) changed while being staged")
                }
            }
            try activate(source: staging, into: loc, previous: previous, options: options)
        } catch {
            try? fm.removeItem(at: staging)
            throw error
        }
        try? fm.removeItem(at: staging)
        return OperationResult(operation: "restore", ok: true,
                               message: "Restored \(manifest.entries.count) files from the backup. The data that was replaced is kept as a rollback point.",
                               path: archive.path, rollbackPoint: previous.path, entries: manifest.entries.count)
    }

    /// Swaps the most recent rollback point back into place. The data it replaces becomes the new rollback point,
    /// so a rollback can itself be undone.
    static func rollBack(_ loc: DataLocations, options: MaintenanceOptions) throws -> OperationResult {
        let lock = MaintenanceLock()
        try lock.acquire(loc.lockFile)
        defer { lock.release() }
        if !options.ignoreAppRunning, appIsRunning(loc) {
            throw DataError.busy("The app is running. Quit \(AppPaths.displayName) before rolling back.")
        }
        recoverIfNeeded(loc)
        let fm = FileManager.default
        let candidates = ((try? fm.contentsOfDirectory(at: loc.maintenance, includingPropertiesForKeys: nil)) ?? [])
            .filter { $0.lastPathComponent.hasPrefix("previous-") }
            .filter { folder in DataLocations.areas.contains { fm.fileExists(atPath: folder.appendingPathComponent($0).path) } }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        guard let source = candidates.last else { throw DataError.nothingToRollBack }
        let newPrevious = loc.maintenance.appendingPathComponent("previous-" + stamp(), isDirectory: true)
        try activate(source: source, into: loc, previous: newPrevious, options: options)
        try? fm.removeItem(at: source)
        return OperationResult(operation: "rollback", ok: true,
                               message: "Rolled back to the earlier data. The data it replaced is kept, so this can be undone.",
                               path: source.path, rollbackPoint: newPrevious.path, entries: nil)
    }

    // MARK: - Diagnostics (no credentials, no chat content, no personal file contents)

    static func diagnostics(_ loc: DataLocations, commit: String) -> [String: Any] {
        let fm = FileManager.default
        var report: [String: Any] = [:]
        report["generatedAt"] = ISO8601DateFormatter().string(from: Date())
        report["app"] = [
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "",
            "commit": commit,
            "packaged": Bundle.main.bundleURL.pathExtension == "app",
            "bundlePath": Redactor.clean(Bundle.main.bundleURL.path),
        ]
        report["system"] = [
            "macOS": ProcessInfo.processInfo.operatingSystemVersionString,
            "architecture": {
                #if arch(arm64)
                return "arm64"
                #else
                return "x86_64"
                #endif
            }(),
        ]
        var runtime: [String: Any] = ["bundled": false]
        if let resources = Bundle.main.resourceURL {
            let root = resources.appendingPathComponent("runtime", isDirectory: true)
            runtime["bundled"] = fm.fileExists(atPath: root.appendingPathComponent("python/bin/python3.14").path)
            if let data = try? Data(contentsOf: root.appendingPathComponent("MANIFEST.json")),
               let object = try? JSONSerialization.jsonObject(with: data) {
                runtime["manifest"] = object
            }
        }
        report["runtime"] = runtime

        var areas: [String: Any] = [:]
        for area in DataLocations.areas {
            let root = loc.root(area)
            var summary: [String: Any] = ["present": fm.fileExists(atPath: root.path)]
            var files = 0
            var bytes = 0
            var databases: [[String: Any]] = []
            if fm.fileExists(atPath: root.path) {
                let relatives = (try? listFiles(in: root, area: area)) ?? []
                for relative in relatives {
                    files += 1
                    bytes += fileSize(root.appendingPathComponent(relative))
                }
                for relative in relatives where HermesMigration.isSQLite((relative as NSString).lastPathComponent) {
                    // Count rows from a snapshot in the maintenance folder, so the live database is never opened here.
                    let temp = loc.maintenance.appendingPathComponent("diagnostics-" + stamp() + ".db")
                    var row: [String: Any] = ["name": relative]
                    do {
                        try SQLiteOps.snapshot(from: root.appendingPathComponent(relative), to: temp)
                        row["integrity"] = try SQLiteOps.integrityOK(temp) ? "ok" : "failed"
                        row["tables"] = try SQLiteOps.tableRows(temp)
                    } catch {
                        row["integrity"] = "unreadable"
                    }
                    try? fm.removeItem(at: temp)
                    databases.append(row)
                }
            }
            summary["files"] = files
            summary["bytes"] = bytes
            summary["databases"] = databases
            areas[area] = summary
        }
        report["data"] = areas

        report["migration"] = [
            "phase": (try? JSONSerialization.jsonObject(with: Data(contentsOf: loc.migrationJournal)) as? [String: Any])?["phase"] as? String ?? "none",
        ]
        report["dataChange"] = [
            "lastPhase": readJournal(loc)?.phase ?? "none",
        ]
        let backups = ((try? fm.contentsOfDirectory(atPath: loc.backupsRootPath)) ?? []).filter { $0.hasPrefix("mpa-backup-") }
        report["backupsFound"] = backups.count

        report["credentials"] = [
            "elevenLabsKeyInKeychain": keychainItemExists(account: "elevenlabs"),
            "note": "Presence only. Values are never included.",
        ]
        report["processes"] = [
            "backendPidRecorded": fm.fileExists(atPath: AppPaths.backendPidFile.path),
            "voiceChildOwnedByThisApp": voiceChildOwned(loc),
        ]
        report["ports"] = [
            "backendRangeBusy": BackendConfig.packagedBackendPorts.filter { !PortProbe.isFree($0) }.count,
            "backendRangeSize": BackendConfig.packagedBackendPorts.count,
            "voiceRangeBusy": BackendConfig.packagedVoicePorts.filter { !PortProbe.isFree($0) }.count,
            "voiceRangeSize": BackendConfig.packagedVoicePorts.count,
            "sourceDashboard8898Answering": PortProbe.isListening(8898),
        ]
        report["recentBackendLog"] = recentLogLines(maxLines: 40)
        report["excluded"] = [
            "chat messages and session contents",
            "credential values (.env, auth.json, Keychain items, tokens)",
            "personal documents and connection data",
        ]
        return report
    }

    static func diagnosticsData(_ loc: DataLocations, commit: String) throws -> Data {
        let object = diagnostics(loc, commit: commit)
        return try JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys])
    }

    static func keychainItemExists(account: String) -> Bool {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                    kSecAttrService as String: "local.mypersonalassistant.app",
                                    kSecAttrAccount as String: account,
                                    kSecReturnAttributes as String: true,
                                    kSecMatchLimit as String: kSecMatchLimitOne]
        return SecItemCopyMatching(query as CFDictionary, nil) == errSecSuccess
    }

    static func voiceChildOwned(_ loc: DataLocations) -> Bool {
        let record = AppPaths.supportDirectory.appendingPathComponent("voice.pid.json")
        guard let data = try? Data(contentsOf: record),
              let identity = try? JSONDecoder().decode(ChildIdentity.self, from: data) else { return false }
        return identity.isOwned()
    }

    /// Only lines about startup, errors, and exits. Request lines and chat text are never included.
    static func recentLogLines(maxLines: Int) -> [String] {
        guard let handle = try? FileHandle(forReadingFrom: AppPaths.backendLog) else { return [] }
        defer { try? handle.close() }
        let size = (try? handle.seekToEnd()) ?? 0
        try? handle.seek(toOffset: size > 200_000 ? size - 200_000 : 0)
        let text = String(decoding: (try? handle.readToEnd()) ?? Data(), as: UTF8.self)
        let keep = text.split(separator: "\n").map(String.init).filter {
            ($0.contains("starting backend") || $0.contains("Traceback") || $0.contains("Error")
                || $0.contains("error") || $0.contains("exited") || $0.contains("failed"))
                && !$0.contains("chat send")
        }
        return keep.suffix(maxLines).map { Redactor.clean($0) }
    }
}

private extension DataLocations {
    var backupsRootPath: String { support.appendingPathComponent("Backups").path }
}

extension DataMaintenance {
    /// Where backups are written by default, shown to the user in the UI and in CLI output.
    static func defaultBackupsFolder(_ loc: DataLocations) -> URL {
        loc.support.appendingPathComponent("Backups", isDirectory: true)
    }
}

/// Removes things that look like credentials, personal addresses, and home paths from text that leaves the app.
enum Redactor {
    private static let rules: [(NSRegularExpression, String)] = {
        let patterns: [(String, String)] = [
            (#"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"#, "<email>"),
            (#"(?i)(api[_-]?key|token|secret|password|passwd|authorization|bearer)(\s*[:=]\s*|\s+)\S+"#, "$1=<redacted>"),
            (#"\b(sk|xi|pk|ghp|gho|AKIA)[-_A-Za-z0-9]{12,}\b"#, "<redacted>"),
            (#"[A-Za-z0-9_\-]{32,}"#, "<redacted-long>"),
        ]
        return patterns.compactMap { pattern, template in
            (try? NSRegularExpression(pattern: pattern)).map { ($0, template) }
        }
    }()

    static func clean(_ text: String) -> String {
        var result = text.replacingOccurrences(of: NSHomeDirectory(), with: "~")
        for (regex, template) in rules {
            let range = NSRange(result.startIndex..., in: result)
            result = regex.stringByReplacingMatches(in: result, range: range, withTemplate: template)
        }
        return result
    }
}

/// Build identity embedded in the bundle by build-app.sh (MPAGitCommit). The CLI reports "unbundled".
enum BuildInfo {
    static var commit: String {
        Bundle.main.object(forInfoDictionaryKey: "MPAGitCommit") as? String ?? "unbundled"
    }
}
