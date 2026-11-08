import Darwin
import Foundation

enum BackendState: Equatable {
    case stopped
    case starting
    /// `adopted` means a healthy backend was already running and is not ours to stop.
    case running(adopted: Bool)
    case failed(String)
}

/// Owns the Python backend lifecycle.
///
/// - Adopts a healthy backend already listening on the requested port instead of starting a second one.
/// - Spawns and records only the child it starts (pidfile), and reaps an orphan from a crashed run.
/// - Restarts a crashed or unresponsive child with exponential backoff.
/// - Stops only its own child, on quit.
@MainActor
final class BackendSupervisor: ObservableObject {
    @Published private(set) var state: BackendState = .stopped
    @Published private(set) var lastMessage: String?
    @Published private(set) var dashboardURL: URL?
    /// Increments whenever the dashboard should load again (new backend, or after a restart).
    @Published private(set) var generation = 0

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

    private let readinessTimeout: TimeInterval = 90
    private let maxBackoff: TimeInterval = 30

    var isManagingChild: Bool { child != nil }

    // MARK: - Public control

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

    /// Stops the child this app started. Adopted backends are left running.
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
    /// (SIGTERM, then SIGKILL after a grace period) and reaps it. Adopted backends are untouched.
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
            if await PortProbe.isHealthy(config.healthURL(port: config.port)) {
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

            if await PortProbe.isHealthy(resolved.healthURL(port: resolved.requestedPort)) {
                resolved.port = resolved.requestedPort
                config = resolved
                adopt(resolved)
                return
            }

            guard let port = (0..<10).map({ resolved.requestedPort + $0 }).first(where: PortProbe.isFree) else {
                fail("No free loopback port near \(resolved.requestedPort).")
                return
            }
            resolved.port = port
            config = resolved

            if stopping { return }
            try spawn(resolved)
            await waitForReady(resolved)
        } catch {
            fail(error.localizedDescription)
        }
    }

    private func adopt(_ cfg: BackendConfig) {
        dashboardURL = cfg.dashboardURL
        state = .running(adopted: true)
        lastMessage = "Using the assistant already running on port \(cfg.port). It keeps running when you quit."
        generation += 1
        startWatchdog()
    }

    private func spawn(_ cfg: BackendConfig) throws {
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
        process.standardInput = FileHandle.nullDevice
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
    }

    private func waitForReady(_ cfg: BackendConfig) async {
        let deadline = Date().addingTimeInterval(readinessTimeout)
        while Date() < deadline {
            if stopping || child == nil { return }
            if await PortProbe.isHealthy(cfg.healthURL(port: cfg.port)) {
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
        guard let cfg = config, !stopping, case .running(let adopted) = state else { return }
        if await PortProbe.isHealthy(cfg.healthURL(port: cfg.port)) {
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
            scheduleRestart(reason: adopted
                ? "The assistant running outside this app stopped answering."
                : "The backend is not running.")
        }
    }

    // MARK: - Pidfile and orphan recovery

    /// Terminates a backend a previous run of this app started and then lost track of,
    /// but only when the pid still runs our server script. A reused pid is left alone.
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
