import AppKit
import Dispatch
import Darwin

/// Lifecycle: single instance, keep running when the window closes, stop the managed
/// backend on quit, and turn SIGTERM/SIGINT into a normal quit.
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var instanceLock: InstanceLock?
    private var signalSources: [DispatchSourceRead] = []

    func applicationWillFinishLaunching(_ notification: Notification) {
        let lock = InstanceLock()
        guard lock.acquire(at: AppPaths.instanceLock) else {
            // Another copy owns the app. Bring it forward and exit before starting any backend.
            NSRunningApplication
                .runningApplications(withBundleIdentifier: AppPaths.bundleIdentifier)
                .first { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }?
                .activate(options: [.activateAllWindows])
            exit(0)
        }
        instanceLock = lock
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // A child that exits during the stdin handoff must not turn a write into a process-killing SIGPIPE.
        signal(SIGPIPE, SIG_IGN)
        installTerminationSignalHandlers()
        Task { @MainActor in AppModel.shared.bootstrap() }
    }

    /// Closing the window keeps the app in the menu bar, with the backend still running.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        // Synchronous on purpose: see BackendSupervisor.stopForQuit().
        MainActor.assumeIsolated { AppModel.shared.stopForQuit() }
        return .terminateNow
    }

    /// Without this, a plain `kill` or a logout would skip the backend shutdown.
    ///
    /// A DispatchSource alone is not enough: the default action of SIGTERM kills the
    /// process before the source sees it. So a real C handler writes to a self-pipe, and
    /// the main queue reads it and quits normally. Handlers reset to default on exec, so
    /// the backend child is unaffected. (SIG_IGN would be inherited, which is why it is not used.)
    private func installTerminationSignalHandlers() {
        var fds: [Int32] = [0, 0]
        guard pipe(&fds) == 0 else { return }
        signalPipeWriteEnd = fds[1]
        let readEnd = fds[0]
        _ = fcntl(readEnd, F_SETFL, fcntl(readEnd, F_GETFL) | O_NONBLOCK)

        let handler: @convention(c) (Int32) -> Void = { _ in
            var byte: UInt8 = 1
            _ = write(signalPipeWriteEnd, &byte, 1)
        }
        signal(SIGTERM, handler)
        signal(SIGINT, handler)

        let source = DispatchSource.makeReadSource(fileDescriptor: readEnd, queue: .main)
        source.setEventHandler {
            var buffer = [UInt8](repeating: 0, count: 16)
            _ = read(readEnd, &buffer, buffer.count)
            NSApp.terminate(nil)
        }
        source.resume()
        signalSources.append(source)
    }
}

/// Write end of the signal self-pipe. A C signal handler cannot capture context, so it is global.
private var signalPipeWriteEnd: Int32 = -1
