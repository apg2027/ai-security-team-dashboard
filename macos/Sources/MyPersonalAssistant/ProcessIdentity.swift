import Darwin
import Foundation

/// Ownership of a process, decided from kernel data, never from a substring of `ps` output.
///
/// When the app starts a child it records a `ChildIdentity`: pid, the kernel start time, and the exact
/// argv it launched. Later, before any signal (including the stale-pidfile path), `isOwned` requires all of:
///   - the pid still exists,
///   - its kernel start time equals the recorded one (so a reused pid is a different process),
///   - its argv is exactly the recorded argv (not merely "contains the script path"),
///   - its executable is the bundled interpreter.
/// Anything else is unrelated and is left alone.
struct ChildIdentity: Codable, Equatable {
    let pid: pid_t
    let startSeconds: Int64
    let startMicros: Int64
    let executable: String
    let argv: [String]

    /// Kernel start time and argv for a live pid, or nil when the pid is gone or not readable.
    static func read(pid: pid_t) -> (start: (Int64, Int64), executable: String, argv: [String])? {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
        guard sysctl(&mib, 4, &info, &size, nil, 0) == 0, size > 0,
              info.kp_proc.p_pid == pid else { return nil }
        let start = (Int64(info.kp_proc.p_starttime.tv_sec), Int64(info.kp_proc.p_starttime.tv_usec))

        // argv comes from KERN_PROCARGS2: argc, executable path, then NUL-separated arguments.
        var argsMib: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
        var length = 0
        guard sysctl(&argsMib, 3, nil, &length, nil, 0) == 0, length > 4 else { return nil }
        var buffer = [UInt8](repeating: 0, count: length)
        guard sysctl(&argsMib, 3, &buffer, &length, nil, 0) == 0 else { return nil }
        var argc: Int32 = 0
        withUnsafeMutableBytes(of: &argc) { $0.copyBytes(from: buffer[0..<4]) }
        var cursor = 4
        // Executable path, terminated by NUL, then padding NULs.
        let exeStart = cursor
        while cursor < length && buffer[cursor] != 0 { cursor += 1 }
        let executable = String(decoding: buffer[exeStart..<cursor], as: UTF8.self)
        while cursor < length && buffer[cursor] == 0 { cursor += 1 }
        var argv: [String] = []
        for _ in 0..<Int(argc) {
            let start = cursor
            while cursor < length && buffer[cursor] != 0 { cursor += 1 }
            argv.append(String(decoding: buffer[start..<cursor], as: UTF8.self))
            cursor += 1
        }
        return (start, executable, argv)
    }

    /// Records the identity of a child this process just started.
    /// Records what the kernel reports for this pid right now, so the later comparison is between two kernel
    /// readings, not between a kernel reading and the argument list the caller passed to Process (which the
    /// kernel does not reproduce exactly). `expectedArguments` must be a suffix of the live argv, or nil is returned:
    /// the child is not the process we started.
    static func capture(pid: pid_t, expectedArguments: [String]) -> ChildIdentity? {
        guard let live = read(pid: pid) else { return nil }
        guard live.argv.count >= expectedArguments.count,
              Array(live.argv.suffix(expectedArguments.count)) == expectedArguments else { return nil }
        return ChildIdentity(pid: pid, startSeconds: live.start.0, startMicros: live.start.1,
                             executable: live.executable, argv: live.argv)
    }

    /// True only when the live process at `pid` is exactly the one recorded here.
    func isOwned() -> Bool {
        guard kill(pid, 0) == 0, let live = ChildIdentity.read(pid: pid) else { return false }
        return live.start.0 == startSeconds
            && live.start.1 == startMicros
            && live.executable == executable
            && live.argv == argv
    }
}

/// Stale-pid handling for a child recorded in a pidfile from an earlier run. The record is a JSON
/// `ChildIdentity`; a bare-number pidfile from an older build is never trusted to signal anything.
enum StaleChild {
    /// Signals a recorded child only after the identity check passes, re-checking right before escalation.
    /// Returns true when it acted (the child was ours and was stopped), false when it left the process alone.
    static func reapIfOwned(recordFile: URL) -> Bool {
        guard let data = try? Data(contentsOf: recordFile),
              let identity = try? JSONDecoder().decode(ChildIdentity.self, from: data) else {
            try? FileManager.default.removeItem(at: recordFile)
            return false
        }
        guard identity.isOwned() else {
            try? FileManager.default.removeItem(at: recordFile)
            return false
        }
        kill(identity.pid, SIGTERM)
        for _ in 0..<30 {
            if kill(identity.pid, 0) != 0 { break }
            usleep(100_000)
        }
        // Escalate only if it is still the same owned process, not a pid that was reused meanwhile.
        if kill(identity.pid, 0) == 0, identity.isOwned() {
            kill(identity.pid, SIGKILL)
        }
        try? FileManager.default.removeItem(at: recordFile)
        return true
    }

    static func writeRecord(_ identity: ChildIdentity, to url: URL) throws {
        let data = try JSONEncoder().encode(identity)
        try data.write(to: url, options: .atomic)
    }
}
