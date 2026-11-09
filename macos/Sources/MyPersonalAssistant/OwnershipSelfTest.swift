import Darwin
import Foundation

/// Regression checks for the launch review findings. Run as `MyPersonalAssistant --ownership-selftest`.
/// Each case prints one JSON line with `pass` true or false. Nothing here touches 8898 or any other process
/// the test did not start itself.
enum OwnershipSelfTest {
    static func run(_ options: [String: String]) -> Int32 {
        var failures = 0
        func report(_ name: String, _ pass: Bool, _ detail: String) {
            if !pass { failures += 1 }
            print("{\"case\":\"\(name)\",\"pass\":\(pass),\"detail\":\"\(detail)\"}")
            fflush(stdout)
        }
        let work = URL(fileURLWithPath: options["work"] ?? NSTemporaryDirectory()).appendingPathComponent("mpa-ownership-\(getpid())")
        try? FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)

        // 1) Fake listener that never answers the challenge, on a port the test chose.
        let fakePort = options["fake-port"].flatMap(Int.init) ?? 8931
        let fake = startFakeListener(port: fakePort, mode: "silent", work: work)
        usleep(400_000)
        let silentOK = runAsync { await Identity.verify(base: URL(string: "http://127.0.0.1:\(fakePort)")!,
                                                       token: "t", scope: "voice", expectedPID: fake) }
        report("fake-listener-silent-rejected", !silentOK, silentOK ? "accepted an unrelated listener" : "refused")
        kill(fake, SIGTERM)

        // 2) Fake listener that replays a fixed answer (a captured response).
        let replayPort = fakePort + 1
        let replay = startFakeListener(port: replayPort, mode: "replay", work: work)
        usleep(400_000)
        let replayOK = runAsync { await Identity.verify(base: URL(string: "http://127.0.0.1:\(replayPort)")!,
                                                       token: "t", scope: "voice", expectedPID: replay) }
        report("replayed-static-answer-rejected", !replayOK, replayOK ? "accepted a replayed answer" : "refused")
        kill(replay, SIGTERM)

        // 3) Stale record pointing at an unrelated process whose argv CONTAINS the script path.
        let decoy = startDecoy(work: work)
        usleep(300_000)
        let decoyRecord = work.appendingPathComponent("decoy.pid.json")
        if let live = ChildIdentity.read(pid: decoy) {
            let identity = ChildIdentity(pid: decoy, startSeconds: live.start.0, startMicros: live.start.1,
                                         executable: "/bin/sh", argv: ["-c", "sleep 60 # voice-server.py"])
            try? StaleChild.writeRecord(identity, to: decoyRecord)
        }
        let acted = StaleChild.reapIfOwned(recordFile: decoyRecord)
        let decoyAlive = kill(decoy, 0) == 0
        report("substring-match-decoy-left-alone", !acted && decoyAlive,
               "acted=\(acted) decoyAlive=\(decoyAlive)")
        kill(decoy, SIGKILL)
        var status: Int32 = 0
        waitpid(decoy, &status, 0)

        // 4) Reused pid: the recorded start time does not match the live process.
        let reusedPid = startDecoy(work: work)
        usleep(300_000)
        let reusedRecord = work.appendingPathComponent("reused.pid.json")
        if let live = ChildIdentity.read(pid: reusedPid) {
            let wrongStart = ChildIdentity(pid: reusedPid, startSeconds: live.start.0 - 999,
                                           startMicros: live.start.1,
                                           executable: live.executable, argv: live.argv)
            try? StaleChild.writeRecord(wrongStart, to: reusedRecord)
        }
        let reusedActed = StaleChild.reapIfOwned(recordFile: reusedRecord)
        let reusedAlive = kill(reusedPid, 0) == 0
        report("reused-pid-left-alone", !reusedActed && reusedAlive,
               "acted=\(reusedActed) alive=\(reusedAlive)")
        kill(reusedPid, SIGKILL)
        waitpid(reusedPid, &status, 0)

        // 5) A real owned child IS reaped: the positive control, so the negative cases mean something.
        // The child is a Python interpreter running a fixed script, so its live argv is stable and matches
        // what the app recorded when it started it.
        let ownedScript = work.appendingPathComponent("owned-child.py")
        try? "import time\ntime.sleep(60)\n".write(to: ownedScript, atomically: true, encoding: .utf8)
        let owned = spawnPython(script: ownedScript)
        usleep(400_000)
        let ownedRecord = work.appendingPathComponent("owned.pid.json")
        if let live = ChildIdentity.read(pid: owned) {
            let identity = ChildIdentity(pid: owned, startSeconds: live.start.0, startMicros: live.start.1,
                                         executable: live.executable, argv: live.argv)
            try? StaleChild.writeRecord(identity, to: ownedRecord)
        }
        let ownedActed = StaleChild.reapIfOwned(recordFile: ownedRecord)
        waitpid(owned, &status, 0)
        report("owned-stale-child-reaped", ownedActed, "acted=\(ownedActed)")

        try? FileManager.default.removeItem(at: work)
        print("{\"summary\":\"\(failures == 0 ? "all passed" : "\(failures) failed")\"}")
        return failures == 0 ? 0 : 1
    }

    /// Runs an async check from the synchronous self-test driver.
    private static func runAsync<T>(_ body: @escaping () async -> T) -> T {
        var result: T?
        let done = DispatchSemaphore(value: 0)
        Task.detached {
            result = await body()
            done.signal()
        }
        done.wait()
        return result!
    }

    /// A python listener on a loopback port. "silent" accepts and never answers; "replay" answers
    /// every request with the same fixed JSON, which cannot match a fresh nonce.
    private static func startFakeListener(port: Int, mode: String, work: URL) -> pid_t {
        let script = work.appendingPathComponent("fake-\(mode)-\(port).py")
        let body: String
        if mode == "replay" {
            body = """
            import http.server, json, os
            class H(http.server.BaseHTTPRequestHandler):
                def log_message(self, *a): pass
                def do_GET(self):
                    data = json.dumps({"pid": 1, "scope": "voice", "nonce": "00", "mac": "00"}).encode()
                    self.send_response(200); self.send_header("Content-Length", str(len(data))); self.end_headers()
                    self.wfile.write(data)
            http.server.ThreadingHTTPServer(("127.0.0.1", \(port)), H).serve_forever()
            """
        } else {
            body = """
            import socket, time
            s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(("127.0.0.1", \(port))); s.listen(8)
            while True:
                c, _ = s.accept(); c.recv(1024); time.sleep(60)
            """
        }
        try? body.write(to: script, atomically: true, encoding: .utf8)
        return spawnPython(script: script)
    }

    /// An unrelated process: /bin/sh with a comment that contains the voice-server path.
    private static func startDecoy(work: URL) -> pid_t {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", "sleep 60 # voice-server.py"]
        try? process.run()
        return process.processIdentifier
    }

    private static func spawnPython(script: URL) -> pid_t {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        process.arguments = [script.path]
        try? process.run()
        return process.processIdentifier
    }
}
