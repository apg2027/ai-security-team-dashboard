import Darwin
import Foundation

/// Runs the bundled Piper voice engine as a managed child.
///
/// - Starts only on a port from the packaged voice range. If the whole range is busy, nothing is started and
///   the backend is told there is no owned voice engine (fail closed). It never reuses a configured default
///   port that belongs to someone else.
/// - Sends its launch token over the child's private stdin, then verifies identity with a fresh challenge
///   against the port it chose before reporting the engine as up.
/// - Records a kernel identity (pid, start time, argv) and stops only that process; stale records are acted on
///   only after the identity check passes (see ProcessIdentity.swift).
@MainActor
final class VoiceSupervisor: ObservableObject {
    @Published private(set) var status = "not started"
    /// Port the owned voice child listens on, when verified. Nil means no owned voice engine.
    @Published private(set) var verifiedPort: Int?
    private(set) var voiceToken: String?

    private var child: Process?
    private var childPID: pid_t = 0
    private var logHandle: FileHandle?
    private var identity: ChildIdentity?
    private var pidFileURL: URL { AppPaths.supportDirectory.appendingPathComponent("voice.pid.json") }

    /// Starts the voice engine from the bundle. Returns after the start attempt; `verifiedPort` is set only
    /// when the child answered the identity challenge.
    func start(config: BackendConfig) async {
        guard child == nil, let runtime = config.runtimeRoot else { return }
        let server = runtime.appendingPathComponent("backend/voice/voice-server.py")
        guard FileManager.default.fileExists(atPath: server.path) else {
            status = "the voice engine is not in this bundle"
            return
        }
        _ = StaleChild.reapIfOwned(recordFile: pidFileURL)

        guard let port = PortRange.firstFree(BackendConfig.packagedVoicePorts) else {
            // Fail closed: every voice port is busy. Nothing is started and nothing is reused.
            status = "no free voice port in \(BackendConfig.packagedVoicePorts) (fail closed)"
            verifiedPort = nil
            return
        }

        do {
            try AppPaths.ensureDirectories()
            let logURL = AppPaths.logsDirectory.appendingPathComponent("voice.log")
            if !FileManager.default.fileExists(atPath: logURL.path) {
                FileManager.default.createFile(atPath: logURL.path, contents: nil)
            }
            let handle = try FileHandle(forWritingTo: logURL)
            try handle.seekToEnd()

            let process = Process()
            let python = runtime.appendingPathComponent("python/bin/python3.14")
            process.executableURL = python
            process.arguments = ["-I", server.path]
            process.currentDirectoryURL = server.deletingLastPathComponent()
            var env = childEnvironment(config: config, runtime: runtime)
            env["MPA_VOICE_PORT"] = String(port)
            process.environment = env
            process.standardOutput = handle
            process.standardError = handle
            let channel = Pipe()
            process.standardInput = channel
            try process.run()

            let token = Identity.newToken()
            voiceToken = token
            child = process
            childPID = process.processIdentifier
            logHandle = handle
            identity = ChildIdentity.capture(pid: childPID, executable: python.path,
                                             argv: ["-I", server.path])
            if let identity {
                try StaleChild.writeRecord(identity, to: pidFileURL)
            }
            let payload = try JSONSerialization.data(withJSONObject: ["voiceToken": token])
            try? channel.fileHandleForWriting.write(contentsOf: payload)
            try? channel.fileHandleForWriting.close()

            await verifyWhenReady(port: port)
        } catch {
            status = "the voice engine could not start: \(error.localizedDescription)"
            verifiedPort = nil
        }
    }

    /// Waits for the child to answer a fresh challenge on the port it chose. Times out to a fail-closed state.
    private func verifyWhenReady(port: Int) async {
        let deadline = Date().addingTimeInterval(45)
        let base = URL(string: "http://127.0.0.1:\(port)")!
        while Date() < deadline {
            guard child != nil, let token = voiceToken else { return }
            if await Identity.verify(base: base, token: token, scope: "voice", expectedPID: childPID) {
                verifiedPort = port
                status = "running on port \(port)"
                return
            }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        status = "the voice engine on port \(port) did not prove its identity (fail closed)"
        verifiedPort = nil
    }

    /// Stops only the voice child this supervisor started, only while it is still the owned process.
    func stopForQuit() {
        guard childPID > 0 else { return }
        let pid = childPID
        // Ownership is checked before every signal, and again before escalation.
        let owned = identity?.isOwned() == true
        if owned {
            kill(pid, SIGTERM)
            var status: Int32 = 0
            var reaped = false
            for _ in 0..<30 {
                if waitpid(pid, &status, WNOHANG) == pid || kill(pid, 0) != 0 {
                    reaped = true
                    break
                }
                usleep(100_000)
            }
            if !reaped, identity?.isOwned() == true {
                kill(pid, SIGKILL)
                _ = waitpid(pid, &status, 0)
            }
        }
        child = nil
        childPID = 0
        identity = nil
        verifiedPort = nil
        voiceToken = nil
        try? logHandle?.close()
        logHandle = nil
        try? FileManager.default.removeItem(at: pidFileURL)
        status = "stopped"
    }

    /// The voice server's own environment: bundled Python only, its models and cache under Application Support.
    private func childEnvironment(config: BackendConfig, runtime: URL) -> [String: String] {
        let base = ProcessInfo.processInfo.environment
        var env: [String: String] = [:]
        for key in ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE"] {
            if let value = base[key] { env[key] = value }
        }
        let voiceRoot = runtime.appendingPathComponent("backend/voice")
        env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        env["PYTHONNOUSERSITE"] = "1"
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        env["PYTHONUNBUFFERED"] = "1"
        env["MPA_RUNTIME_ROOT"] = runtime.path   // the voice server adds the bundled site-packages itself
        env["MPA_CHANNEL"] = "stdin"
        env["PIPER_MODEL_DIR"] = voiceRoot.appendingPathComponent("models").path
        env["PIPER_MODEL"] = voiceRoot.appendingPathComponent("models/en_GB-alan-medium.onnx").path
        env["PIPER_CACHE_DIR"] = AppPaths.supportDirectory.appendingPathComponent("voice-cache").path
        let bundledEspeak = runtime.appendingPathComponent("site-packages/piper/espeak-ng-data", isDirectory: true)
        env["PIPER_ESPEAK_DATA_DIR"] = shortEspeakDataLink(target: bundledEspeak)?.path ?? ""
        return env
    }

    /// Creates or refreshes ~/Library/Application Support/My Personal Assistant/voice/espeak-ng-data as a symlink to the
    /// bundled espeak data. Only a symlink is replaced; nothing else is deleted.
    private func shortEspeakDataLink(target: URL) -> URL? {
        let fm = FileManager.default
        let link = AppPaths.supportDirectory.appendingPathComponent("voice/espeak-ng-data", isDirectory: true)
        try? fm.createDirectory(at: link.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard fm.fileExists(atPath: target.path) else { return nil }
        if let existing = try? fm.destinationOfSymbolicLink(atPath: link.path), existing == target.path {
            return link
        }
        if (try? fm.destinationOfSymbolicLink(atPath: link.path)) != nil {
            try? fm.removeItem(at: link)   // a stale symlink from an earlier bundle location
        }
        do {
            try fm.createSymbolicLink(at: link, withDestinationURL: target)
            return link
        } catch {
            return nil
        }
    }
}
