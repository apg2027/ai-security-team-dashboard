import CryptoKit
import Darwin
import Foundation

/// Loopback probes used for readiness, identity, and port selection.
enum PortProbe {
    /// True only when `/healthz` proves the backend is the one this app launched: `runtime` is `packaged`,
    /// `homeFingerprint` is the app's own Hermes home, and `instanceProof` equals the digest of this run's
    /// token. A listener that lacks the token, or serves another home, is rejected.
    static func isOwnBackend(_ url: URL, token: String, expectedHomeFingerprint: String) async -> Bool {
        var request = URLRequest(url: url, timeoutInterval: 2)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { return false }
            guard let body = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
            guard (body["ok"] as? Bool) == true, (body["runtime"] as? String) == "packaged",
                  (body["homeFingerprint"] as? String) == expectedHomeFingerprint,
                  let proof = body["instanceProof"] as? String else { return false }
            let expected = SHA256.hash(data: Data(("mpa-health:" + token).utf8))
                .map { String(format: "%02x", $0) }.joined()
            return proof == expected
        } catch {
            return false
        }
    }

    /// True when the dashboard's health route answers 200 with `ok: true`.
    static func isHealthy(_ url: URL) async -> Bool {
        var request = URLRequest(url: url, timeoutInterval: 2)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { return false }
            let body = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            return (body?["ok"] as? Bool) == true
        } catch {
            return false
        }
    }

    /// True when this process can bind 127.0.0.1:port, meaning nothing is listening there.
    static func isFree(_ port: Int) -> Bool {
        guard (1...65535).contains(port) else { return false }
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        // Match the server's own bind: a port whose old connections are in TIME_WAIT is still bindable
        // with SO_REUSEADDR, and must not be reported busy.
        var reuse: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))

        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = UInt16(port).bigEndian
        address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

        let result = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return result == 0
    }

    /// True when something accepts TCP connections on 127.0.0.1:port. Used to detect a live writer
    /// on a Hermes home before sync. A connect succeeding is enough; no request is sent.
    static func isListening(_ port: Int) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = UInt16(port).bigEndian
        address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        var timeout = timeval(tv_sec: 1, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        let result = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return result == 0
    }
}
