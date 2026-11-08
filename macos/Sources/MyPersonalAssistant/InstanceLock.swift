import Darwin
import Foundation

/// Exclusive flock held for the life of the process. A second copy of the app fails to
/// acquire it and hands focus to the first one instead of starting another backend.
final class InstanceLock {
    private var descriptor: Int32 = -1

    /// Returns true when this process now owns the lock.
    func acquire(at url: URL) -> Bool {
        try? FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        descriptor = open(url.path, O_RDWR | O_CREAT, 0o600)
        guard descriptor >= 0 else { return false }
        if flock(descriptor, LOCK_EX | LOCK_NB) == 0 {
            return true
        }
        close(descriptor)
        descriptor = -1
        return false
    }
}
