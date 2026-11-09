import CryptoKit
import Darwin
import Foundation

enum BackendState: Equatable {
    case stopped
    case starting
    /// Kept for the status view. The supervisor no longer adopts a backend it did not start, so this is always false.
    case running(adopted: Bool)
    case failed(String)
}

/// Owns the Python backend lifecycle.
///
/// - Never adopts. Every backend it uses is one this process started, from the bundle, on a port from the
///   app's own range (8911-8920 packaged). Port 8898 and any other listener are never touched.
/// - Readiness requires identity: `/healthz` must return `runtime: packaged`, the expected Hermes home
///   fingerprint, and the instance proof derived from a token that was sent only over the child's stdin.
///   A compatible listener that lacks the token is rejected.
/// - Secrets (instance token, ElevenLabs key) go over a private stdin pipe, never argv, environment, or files.
/// - Records only its own child pid (`backend.pid`). A stale pidfile is acted on only when that pid still runs
///   this bundle's `server.py`. A reused pid is left alone.
/// - Restarts a crashed or unresponsive child with exponential backoff; stops only its own child on quit.
@MainActor
final class BackendSupervisor: ObservableObject {
    @Published private(set) var state: BackendState = .stopped
    @Published private(set) var lastMessage: String?
    @Published private(set) var dashboardURL: URL?
    /// Increments whenever the dashboard should load again (new backend, or after a restart).
    @Published private(set) var generation = 0
    /// The configuration of the backend this supervisor started (ports resolved). Nil until launch.
    private(set) var activeConfig: BackendConfig?

    private var config: BackendConfig?
    private var child: Process?
    private var childPID: pid_t = 0
    private var logHandle: FileHandle?
    private var startedAt: Date?
    private var backoff: TimeInterval = 1
    private var healthFailures = 0
    private var watchdog: Timer?
    private var pendingRestart: Task<Void, Never>?
    private var stopping = false
    private var instanceToken: String?
    private var pendingVoice: (port: Int, token: String)?

    private let readinessTimeout: TimeInterval = 90
    private let maxBackoff: TimeInterval = 30

    var isManagingChild: Bool { child != nil }

    // MARK: - Public control

    /// `voice` is the voice engine this app verified (port and launch token), or nil when no owned voice
    /// engine exists. The backend is given nothing it could use to reach an unrelated voice listener.
    func start(voice: (port: Int, token: String)?) {
        pendingVoice = voice
        start()
    }

    /// Starts with the voice engine already on record, so a restart keeps voice working.
    func start() {
        switch state {
        case .starting, .running:
            return
        case .stopped, .failed:
            break
        }
        stopping = false
        pendingRestart?.cancel()
        pendingRestart = nil
        state = .starting
        Task { await launch() }
    }

    func restart() {
        Task {
            await stop()
            start()
        }
    }

    /// Stops the child this app started.
    func stop() async {
        stopping = true
        pendingRestart?.cancel()
        pendingRestart = nil
        watchdog?.invalidate()
        watchdog = nil
        await terminateChild(grace: 5)
        state = .stopped
        lastMessage = nil
    }

    /// Synchronous stop for quit. AppKit's terminate flow does not reliably drain Swift
    /// concurrency tasks, so quit cannot depend on `stop()`. This waits on the child directly
    /// (SIGTERM, then SIGKILL after a grace period) and reaps it.
    func stopForQuit() {
        stopping = true
        pendingRestart?.cancel()
        pendingRestart = nil
        watchdog?.invalidate()
        watchdog = nil
        state = .stopped
        lastMessage = nil
        guard childPID > 0 else { return }

        let pid = childPID
        kill(pid, SIGTERM)
        var status: Int32 = 0
        var reaped = false
        for _ in 0..<50 {
            let result = waitpid(pid, &status, WNOHANG)
            if result == pid || result == -1 {
                reaped = true
                break
            }
            usleep(100_000)
        }
        if !reaped {
            kill(pid, SIGKILL)
            _ = waitpid(pid, &status, 0)
        }
        releaseChild()
    }

    /// Called after the Mac wakes. A sleeping laptop can leave the child unresponsive.
    func handleWake() {
        guard !stopping else { return }
        Task {
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard let config, !stopping else { return }
            if case .starting = state { return }
            if await verifyOwnBackend(config) {
                if case .running = state { return }
                start()
                return
            }
            if isManagingChild {
                await terminateChild(grace: 3)
            }
            state = .failed("Reconnecting after sleep.")
            start()
        }
    }

    // MARK: - Launch

    private func launch() async {
        do {
            var resolved = try BackendConfig.resolve()
            config = resolved
            try AppPaths.ensureDirectories()
            reapOrphan(for: resolved)
            if stopping { return }

            if resolved.isPackaged {
                try await ensurePackagedHome()
            }
            if stopping { return }

            // Fail closed: a packaged backend only ever uses a port from its own range. If the whole range is
            // busy the launch fails; the configured default (8898) and any other listener are never reused.
            guard let port = Self.candidatePorts(for: resolved).first(where: PortProbe.isFree) else {
                fail("Every port in the assistant's range (\(BackendConfig.packagedBackendPorts)) is busy. Nothing was started.")
                return
            }
            resolved.port = port
            if resolved.isPackaged, let voice = pendingVoice {
                resolved.voicePort = voice.port
            }
            config = resolved
            activeConfig = resolved

            let token = Self.randomToken()
            instanceToken = token
            if stopping { return }
            try spawn(resolved, token: token)
            await waitForReady(resolved)
        } catch {
            fail(error.localizedDescription)
        }
    }

    /// Ports the app may use for the backend, in order. Packaged: only its own range. Source: a short run from the requested port.
    static func candidatePorts(for cfg: BackendConfig) -> [Int] {
        if cfg.isPackaged { return Array(BackendConfig.packagedBackendPorts) }
        return (0..<10).map { cfg.requestedPort + $0 }
    }

    /// Packaged first launch. The app's own Hermes home is used directly. If a committed migration
    /// exists, it is already there. If the legacy home exists and nothing was migrated yet, the copy is
    /// NOT made here: that is an explicit user action (Settings or CLI, see --migrate-hermes), so a
    /// double-click never reads or writes the legacy data. The legacy home is never run or written.
    private func ensurePackagedHome() async throws {
        let home = AppPaths.supportDirectory.appendingPathComponent("hermes", isDirectory: true)
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: home.path)
    }

    private func spawn(_ cfg: BackendConfig, token: String) throws {
        rotateLogIfNeeded()
        let logPath = AppPaths.backendLog.path
        if !FileManager.default.fileExists(atPath: logPath) {
            FileManager.default.createFile(atPath: logPath, contents: nil)
        }
        let handle = try FileHandle(forWritingTo: AppPaths.backendLog)
        try handle.seekToEnd()
        let banner = "\n--- \(ISO8601DateFormatter().string(from: Date())) starting backend on port \(cfg.port)\n"
        try handle.write(contentsOf: Data(banner.utf8))

        let process = Process()
        process.executableURL = cfg.pythonExecutable
        process.arguments = [cfg.serverScript.path]
        process.currentDirectoryURL = cfg.appDirectory
        process.environment = cfg.childEnvironment()
        process.standardOutput = handle
        process.standardError = handle
        let channel = Pipe()
        process.standardInput = channel
        process.terminationHandler = { [weak self] exited in
            let pid = exited.processIdentifier
            Task { @MainActor in self?.childExited(pid: pid) }
        }
        try process.run()

        child = process
        childPID = process.processIdentifier
        logHandle = handle
        startedAt = Date()
        writePidFile(childPID)

        // The private launch channel: one JSON document, then EOF. The token authenticates this
        // backend to the app; the key (if stored) is held in the backend's memory only.
        var payload: [String: String] = ["instanceToken": token]
        if let voice = pendingVoice {
            payload["voiceToken"] = voice.token
        }
        if let key = (try? KeychainStore(service: "local.mypersonalassistant.app").get(account: "elevenlabs")) ?? nil,
           !key.isEmpty {
            payload["elevenlabsKey"] = key
        }
        let data = try JSONSerialization.data(withJSONObject: payload)
        do {
            try channel.fileHandleForWriting.write(contentsOf: data)
        } catch {
            process.terminate()
            throw error
        }
        try? channel.fileHandleForWriting.close()
    }

    private func waitForReady(_ cfg: BackendConfig) async {
        let deadline = Date().addingTimeInterval(readinessTimeout)
        while Date() < deadline {
            if stopping || child == nil { return }
            if await verifyOwnBackend(cfg) {
                dashboardURL = cfg.dashboardURL
                state = .running(adopted: false)
                lastMessage = nil
                healthFailures = 0
                generation += 1
                startWatchdog()
                return
            }
            try? await Task.sleep(nanoseconds: 300_000_000)
        }
        guard child != nil else { return }
        await terminateChild(grace: 3)
        scheduleRestart(reason: "The backend did not become ready within \(Int(readinessTimeout)) seconds.")
    }

    /// True only for the backend this app launched: right runtime, expected Hermes home, and the
    /// instance proof for this run's token. Source runs (no token) use the plain health check.
    private func verifyOwnBackend(_ cfg: BackendConfig) async -> Bool {
        guard cfg.isPackaged else {
            return await PortProbe.isHealthy(cfg.healthURL(port: cfg.port))
        }
        // Identity by challenge on the port we chose, and the pid of the child we started. /healthz alone is
        // never enough: it proves liveness, not who answered.
        guard let token = instanceToken, childPID > 0 else { return false }
        let base = URL(string: "http://127.0.0.1:\(cfg.port)")!
        return await Identity.verify(base: base, token: token, scope: "backend:" + Self.fingerprint(cfg.hermesHome),
                                     expectedPID: childPID)
    }

    /// Matches the backend's `_fingerprint`: first 16 hex digits of SHA-256 of the resolved path.
    static func fingerprint(_ url: URL) -> String {
        let digest = SHA256.hash(data: Data(url.resolvingSymlinksInPath().path.utf8))
        return digest.map { String(format: "%02x", $0) }.joined().prefix(16).description
    }

    static func randomToken() -> String {
        (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    }

    // MARK: - Child lifecycle

    private func childExited(pid: pid_t) {
        guard child != nil, pid == childPID else { return }
        let status = child?.terminationStatus ?? -1
        let uptime = startedAt.map { Date().timeIntervalSince($0) } ?? 0
        releaseChild()
        watchdog?.invalidate()
        watchdog = nil
        guard !stopping else {
            state = .stopped
            return
        }
        if uptime > 60 { backoff = 1 }
        scheduleRestart(reason: "The backend exited unexpectedly (status \(status)).")
    }

    private func terminateChild(grace: TimeInterval) async {
        guard let process = child else { return }
        let pid = childPID
        process.terminate()
        var waited: TimeInterval = 0
        while process.isRunning && waited < grace {
            try? await Task.sleep(nanoseconds: 100_000_000)
            waited += 0.1
        }
        if process.isRunning {
            kill(pid, SIGKILL)
            try? await Task.sleep(nanoseconds: 300_000_000)
        }
        releaseChild()
    }

    private func releaseChild() {
        child = nil
        childPID = 0
        startedAt = nil
        try? logHandle?.close()
        logHandle = nil
        removePidFile()
    }

    private func scheduleRestart(reason: String) {
        guard !stopping else { return }
        let delay = backoff
        backoff = min(backoff * 2, maxBackoff)
        state = .failed(reason)
        lastMessage = "\(reason) Retrying in \(Int(delay)) s."
        pendingRestart?.cancel()
        pendingRestart = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.start()
        }
    }

    private func fail(_ message: String) {
        state = .failed(message)
        lastMessage = message
    }

    // MARK: - Health watchdog

    private func startWatchdog() {
        watchdog?.invalidate()
        watchdog = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.healthTick() }
        }
    }

    private func healthTick() async {
        guard let cfg = config, !stopping, case .running = state else { return }
        if await verifyOwnBackend(cfg) {
            healthFailures = 0
            return
        }
        healthFailures += 1
        guard healthFailures >= 3 else { return }
        healthFailures = 0
        watchdog?.invalidate()
        watchdog = nil
        if isManagingChild {
            await terminateChild(grace: 3)
            scheduleRestart(reason: "The backend stopped answering health checks.")
        } else {
            scheduleRestart(reason: "The backend is not running.")
        }
    }

    // MARK: - Pidfile and orphan recovery

    /// Terminates a backend a previous run of this app started and then lost track of, but only when the
    /// pid still runs this bundle's server script. A reused pid, or any other process, is left alone.
    private func reapOrphan(for cfg: BackendConfig) {
        defer { removePidFile() }
        guard let text = try? String(contentsOf: AppPaths.backendPidFile, encoding: .utf8),
              let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)),
              pid > 1 else { return }
        guard kill(pid, 0) == 0, commandLine(of: pid).contains(cfg.serverScript.path) else { return }
        kill(pid, SIGTERM)
        for _ in 0..<30 {
            if kill(pid, 0) != 0 { return }
            usleep(100_000)
        }
        kill(pid, SIGKILL)
    }

    private func commandLine(of pid: pid_t) -> String {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/ps")
        process.arguments = ["-p", String(pid), "-o", "command="]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            return ""
        }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return String(data: data, encoding: .utf8) ?? ""
    }

    private func writePidFile(_ pid: pid_t) {
        try? "\(pid)\n".write(to: AppPaths.backendPidFile, atomically: true, encoding: .utf8)
    }

    private func removePidFile() {
        try? FileManager.default.removeItem(at: AppPaths.backendPidFile)
    }

    private func rotateLogIfNeeded() {
        let fm = FileManager.default
        let attributes = try? fm.attributesOfItem(atPath: AppPaths.backendLog.path)
        let size = (attributes?[.size] as? NSNumber)?.intValue ?? 0
        guard size > 5_000_000 else { return }
        let previous = AppPaths.logsDirectory.appendingPathComponent("backend.previous.log")
        try? fm.removeItem(at: previous)
        try? fm.moveItem(at: AppPaths.backendLog, to: previous)
    }
}
