import Darwin
import Foundation

/// Runs the bundled Piper voice engine as a managed child. Ownership rules match the backend:
/// it starts only its own child on a free port, records only that child's pid, never adopts or
/// stops another process, and is stopped when the app quits.
@MainActor
final class VoiceSupervisor {
    private var child: Process?
    private var childPID: pid_t = 0
    private var logHandle: FileHandle?
    private var pidFileURL: URL { AppPaths.supportDirectory.appendingPathComponent("voice.pid") }

    /// Starts the voice engine from the bundle, if the bundle has one and its port is free.
    /// Failure is not fatal: the rest of the app works, and voice reports the engine as down.
    func start(config: BackendConfig) {
        guard child == nil, let runtime = config.runtimeRoot else { return }
        let server = runtime.appendingPathComponent("backend/voice/voice-server.py")
        guard FileManager.default.fileExists(atPath: server.path) else { return }
        guard PortProbe.isFree(config.voicePort) else {
            // Something else already owns the voice port. Leave it alone; voice reports what it finds.
            return
        }
        reapOrphan(server: server)

        do {
            try AppPaths.ensureDirectories()
            let logURL = AppPaths.logsDirectory.appendingPathComponent("voice.log")
            if !FileManager.default.fileExists(atPath: logURL.path) {
                FileManager.default.createFile(atPath: logURL.path, contents: nil)
            }
            let handle = try FileHandle(forWritingTo: logURL)
            try handle.seekToEnd()

            let process = Process()
            process.executableURL = runtime.appendingPathComponent("python/bin/python3.14")
            process.arguments = ["-I", server.path]
            process.currentDirectoryURL = server.deletingLastPathComponent()
            process.environment = childEnvironment(config: config, runtime: runtime)
            process.standardOutput = handle
            process.standardError = handle
            process.standardInput = FileHandle.nullDevice
            try process.run()

            child = process
            childPID = process.processIdentifier
            logHandle = handle
            try "\(childPID)\n".write(to: pidFileURL, atomically: true, encoding: .utf8)
        } catch {
            child = nil
            childPID = 0
        }
    }

    /// Stops only the voice child this supervisor started. Synchronous, for quit.
    func stopForQuit() {
        guard childPID > 0 else { return }
        let pid = childPID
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
        if !reaped {
            kill(pid, SIGKILL)
            _ = waitpid(pid, &status, 0)
        }
        child = nil
        childPID = 0
        try? logHandle?.close()
        logHandle = nil
        try? FileManager.default.removeItem(at: pidFileURL)
    }

    /// Kills a voice child a previous run started and lost, only if the pid still runs this bundle's server.
    private func reapOrphan(server: URL) {
        guard let text = try? String(contentsOf: pidFileURL, encoding: .utf8),
              let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)),
              pid > 1, kill(pid, 0) == 0 else {
            try? FileManager.default.removeItem(at: pidFileURL)
            return
        }
        let command = commandLine(of: pid)
        if command.contains(server.path) {
            kill(pid, SIGTERM)
            usleep(500_000)
            if kill(pid, 0) == 0 { kill(pid, SIGKILL) }
        }
        try? FileManager.default.removeItem(at: pidFileURL)
    }

    private func commandLine(of pid: pid_t) -> String {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/ps")
        process.arguments = ["-p", String(pid), "-o", "command="]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return "" }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return String(data: data, encoding: .utf8) ?? ""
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
        env["MPA_VOICE_PORT"] = String(config.voicePort)
        env["PIPER_MODEL_DIR"] = voiceRoot.appendingPathComponent("models").path
        env["PIPER_MODEL"] = voiceRoot.appendingPathComponent("models/en_GB-alan-medium.onnx").path
        env["PIPER_CACHE_DIR"] = AppPaths.supportDirectory.appendingPathComponent("voice-cache").path
        // espeak-ng cannot open its data through the long bundle path (~200 characters). Point the
        // engine at a short symlink in Application Support that targets the bundled data.
        let bundledEspeak = runtime.appendingPathComponent("site-packages/piper/espeak-ng-data", isDirectory: true)
        env["PIPER_ESPEAK_DATA_DIR"] = shortEspeakDataLink(target: bundledEspeak)?.path ?? ""
        return env
    }

    /// Creates or refreshes ~/Library/Application Support/My Personal Assistant/voice/espeak-ng-data
    /// as a symlink to the bundled espeak data. Only a symlink is replaced; nothing else is deleted.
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
