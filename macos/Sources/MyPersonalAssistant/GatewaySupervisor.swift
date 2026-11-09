import Darwin
import Foundation

/// Runs the app's own Hermes gateway, which carries Telegram and scheduled jobs, as a managed child.
///
/// - Off until `macos/scripts/set-telegram-token.py` has stored a new bot and switched it on, so a token copied
///   from another Hermes install is never used here.
/// - Uses the bundled runtime and the app's own Hermes home, and stops with the app.
/// - Restarts after a crash with backoff. Hermes' in-chat restart also exits back to this supervisor.
/// - Records a kernel identity and stops only that process; stale records are acted on only after the identity
///   check passes (see ProcessIdentity.swift).
@MainActor
final class GatewaySupervisor: ObservableObject {
    @Published private(set) var status = "not enabled"

    private var config: BackendConfig?
    private var child: Process?
    private var childPID: pid_t = 0
    private var identity: ChildIdentity?
    private var logHandle: FileHandle?
    private var startedAt: Date?
    private var backoff: TimeInterval = 2
    private var pendingRestart: Task<Void, Never>?
    private var stopping = false

    private let maxBackoff: TimeInterval = 60
    private let maxLogBytes = 5_000_000

    private var recordsDirectory: URL { AppPaths.supportDirectory.appendingPathComponent("gateway-children", isDirectory: true) }

    /// The marker holds "1" once the owner has set up a bot for this app.
    nonisolated static var isEnabled: Bool {
        let text = try? String(contentsOf: AppPaths.gatewayMarker, encoding: .utf8)
        return text?.trimmingCharacters(in: .whitespacesAndNewlines) == "1"
    }

    func start(config: BackendConfig) {
        guard Self.isEnabled, config.runtimeRoot != nil, child == nil else { return }
        self.config = config
        stopping = false
        try? FileManager.default.createDirectory(at: recordsDirectory, withIntermediateDirectories: true)
        for record in (try? FileManager.default.contentsOfDirectory(at: recordsDirectory, includingPropertiesForKeys: nil)) ?? [] {
            _ = StaleChild.reapIfOwned(recordFile: record)
        }
        launch()
    }

    private func launch() {
        guard !stopping, child == nil, let config, let runtime = config.runtimeRoot else { return }
        let hermes = runtime.appendingPathComponent("backend/hermes-agent/hermes")
        // --force skips the attach-to-a-host-gateway decision: this home is served by this process alone.
        let arguments = ["-B", hermes.path, "gateway", "run", "--force", "--external-supervisor", "--accept-hooks"]
        do {
            try AppPaths.ensureDirectories()
            let logURL = AppPaths.logsDirectory.appendingPathComponent("gateway.log")
            if !FileManager.default.fileExists(atPath: logURL.path) {
                FileManager.default.createFile(atPath: logURL.path, contents: nil)
            }
            let handle = try FileHandle(forWritingTo: logURL)
            if let size = try? handle.seekToEnd(), size > UInt64(maxLogBytes) {
                try handle.truncate(atOffset: 0)
            }

            var environment = config.childEnvironment()
            environment["PYTHONPATH"] = [runtime.appendingPathComponent("site-packages").path,
                                         runtime.appendingPathComponent("backend/hermes-agent").path].joined(separator: ":")
            environment["HERMES_ACCEPT_HOOKS"] = "1"

            let process = Process()
            process.executableURL = runtime.appendingPathComponent("python/bin/python3.14")
            process.arguments = arguments
            process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
            process.environment = environment
            process.standardInput = FileHandle.nullDevice
            process.standardOutput = handle
            process.standardError = handle
            process.terminationHandler = { [weak self] exited in
                let pid = exited.processIdentifier
                Task { @MainActor in self?.childExited(pid: pid) }
            }
            try process.run()

            child = process
            childPID = process.processIdentifier
            logHandle = handle
            startedAt = Date()
            identity = ChildIdentity.capture(pid: childPID, expectedArguments: arguments)
            if let identity {
                try StaleChild.writeRecord(identity, to: recordURL(childPID))
            }
            status = "running"
        } catch {
            status = "the gateway could not start: \(error.localizedDescription)"
            scheduleRestart()
        }
    }

    private func childExited(pid: pid_t) {
        guard pid == childPID else { return }
        let uptime = startedAt.map { Date().timeIntervalSince($0) } ?? 0
        try? FileManager.default.removeItem(at: recordURL(pid))
        release()
        guard !stopping else { return }
        if uptime > 60 { backoff = 2 }
        status = "the gateway stopped; restarting"
        scheduleRestart()
    }

    private func scheduleRestart() {
        guard !stopping else { return }
        let delay = backoff
        backoff = min(backoff * 2, maxBackoff)
        pendingRestart?.cancel()
        pendingRestart = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.launch()
        }
    }

    /// Stops only the gateway this supervisor started. The record is removed only once the process is confirmed
    /// gone; otherwise it stays so the next launch reaps it.
    func stopForQuit() {
        stopping = true
        pendingRestart?.cancel()
        pendingRestart = nil
        guard childPID > 0 else { return }
        let pid = childPID
        let record = recordURL(pid)
        if identity?.isOwned() == true {
            kill(pid, SIGTERM)
            var exitStatus: Int32 = 0
            for _ in 0..<80 {
                if waitpid(pid, &exitStatus, WNOHANG) == pid || kill(pid, 0) != 0 { break }
                usleep(100_000)
            }
            if kill(pid, 0) == 0, identity?.isOwned() == true {
                kill(pid, SIGKILL)
                for _ in 0..<20 where kill(pid, 0) == 0 {
                    usleep(100_000)
                    _ = waitpid(pid, &exitStatus, WNOHANG)
                }
            }
        }
        let gone = kill(pid, 0) != 0
        release()
        if gone {
            try? FileManager.default.removeItem(at: record)
            status = "stopped"
        } else {
            status = "the gateway (pid \(pid)) did not stop; it will be reaped on the next launch"
        }
    }

    private func release() {
        child = nil
        childPID = 0
        identity = nil
        startedAt = nil
        try? logHandle?.close()
        logHandle = nil
    }

    private func recordURL(_ pid: pid_t) -> URL {
        recordsDirectory.appendingPathComponent("\(pid).json")
    }
}
