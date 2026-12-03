import CryptoKit
import Darwin
import Foundation

/// The desktop window uses the same source dashboard as http://localhost:8898.
/// It never starts the bundled backend, voice service, or Hermes gateway.
@MainActor
final class SourceDashboardSupervisor: ObservableObject {
    @Published private(set) var state: BackendState = .starting
    @Published private(set) var lastMessage: String?
    @Published private(set) var dashboardURL: URL?
    @Published private(set) var generation = 0

    private let port = 8898
    private var timer: Timer?
    private var child: Process?
    private var logHandle: FileHandle?
    private var launchTime: Date?
    private var nextAttempt = Date.distantPast
    private var checking = false
    private var stopping = false

    private var repository: URL {
        if let override = ProcessInfo.processInfo.environment["MPA_BACKEND_ROOT"], !override.isEmpty {
            return URL(fileURLWithPath: override, isDirectory: true).resolvingSymlinksInPath()
        }
        let desktop = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Desktop", isDirectory: true)
        let current = desktop.appendingPathComponent("ai-security-team-dashboard", isDirectory: true)
        let legacy = desktop.appendingPathComponent("my-personal-assistant", isDirectory: true)
        if FileManager.default.fileExists(atPath: legacy.appendingPathComponent("app/server.py").path),
           !FileManager.default.fileExists(atPath: current.appendingPathComponent("app/server.py").path) {
            return legacy.resolvingSymlinksInPath()
        }
        return current.resolvingSymlinksInPath()
    }

    private var url: URL { URL(string: "http://127.0.0.1:\(port)/")! }

    func start() {
        guard timer == nil else { return }
        stopping = false
        state = .starting
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.check() }
        }
        Task { await check() }
    }

    /// Rechecks the source server and reloads the window. An attached process is never killed.
    func restart() {
        generation += 1
        Task { await check() }
    }

    func stopForQuit() {
        stopping = true
        timer?.invalidate()
        timer = nil
        guard let child else { return }
        // Only a process launched by this app is stopped. A terminal-owned 8898 survives app quit.
        if child.isRunning {
            child.terminate()
            for _ in 0..<50 where child.isRunning { usleep(100_000) }
            if child.isRunning { kill(child.processIdentifier, SIGKILL) }
        }
        self.child = nil
        try? logHandle?.close()
        logHandle = nil
    }

    private func check() async {
        guard !checking, !stopping else { return }
        checking = true
        defer { checking = false }

        if await sourceIsHealthy() {
            if dashboardURL == nil { generation += 1 }
            dashboardURL = url
            state = .running(adopted: child == nil)
            lastMessage = nil
            return
        }

        dashboardURL = nil
        if let child, child.isRunning {
            if let launchTime, Date().timeIntervalSince(launchTime) > 90 {
                state = .failed("The source dashboard did not become ready on port 8898. Check the source log.")
            } else {
                state = .starting
                lastMessage = "Starting the source dashboard on port 8898…"
            }
            return
        }
        if child != nil {
            self.child = nil
            try? logHandle?.close()
            logHandle = nil
        }
        guard PortProbe.isFree(port) else {
            state = .failed("Port 8898 is in use by a different service. The desktop app will not replace it.")
            return
        }
        guard Date() >= nextAttempt else { return }
        let script = repository.appendingPathComponent("scripts/run-local-dev.sh")
        let server = repository.appendingPathComponent("app/server.py")
        guard FileManager.default.fileExists(atPath: server.path),
              FileManager.default.fileExists(atPath: script.path) else {
            state = .failed("Source dashboard not found at \(repository.path). Set MPA_BACKEND_ROOT to its folder.")
            return
        }
        nextAttempt = Date().addingTimeInterval(15)
        do {
            try AppPaths.ensureDirectories()
            let log = AppPaths.logsDirectory.appendingPathComponent("source-dashboard.log")
            if !FileManager.default.fileExists(atPath: log.path) {
                FileManager.default.createFile(atPath: log.path, contents: nil)
            }
            let handle = try FileHandle(forWritingTo: log)
            try handle.seekToEnd()
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/bin/bash")
            process.arguments = [script.path]
            process.currentDirectoryURL = repository
            process.environment = ProcessInfo.processInfo.environment.merging(["JMC_PORT": String(port)]) { _, new in new }
            process.standardOutput = handle
            process.standardError = handle
            try process.run()
            child = process
            logHandle = handle
            launchTime = Date()
            state = .starting
            lastMessage = "Starting the source dashboard on port 8898…"
        } catch {
            state = .failed("Could not start the source dashboard: \(error.localizedDescription)")
        }
    }

    private func sourceIsHealthy() async -> Bool {
        var request = URLRequest(url: url.appendingPathComponent("healthz"), timeoutInterval: 2)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let response = response as? HTTPURLResponse, response.statusCode == 200,
                  let body = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  body["ok"] as? Bool == true, body["runtime"] as? String == "source" else { return false }
            let home = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".my-personal-assistant/hermes", isDirectory: true)
            let dataDirectory = repository.appendingPathComponent("app/data", isDirectory: true)
            return body["homeFingerprint"] as? String == fingerprint(home)
                && body["dataFingerprint"] as? String == fingerprint(dataDirectory)
        } catch {
            return false
        }
    }

    private func fingerprint(_ url: URL) -> String {
        SHA256.hash(data: Data(url.resolvingSymlinksInPath().path.utf8))
            .map { String(format: "%02x", $0) }.joined().prefix(16).description
    }
}
