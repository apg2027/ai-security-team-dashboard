import CryptoKit
import Foundation

/// Challenge-response identity for the packaged backend and voice child. The app sends a fresh nonce to the
/// port it chose, and the listener must answer HMAC-SHA256(token, "nonce|pid|scope") with the pid of the
/// child the app started. A static or captured answer cannot match a new nonce, and redirects are refused.
enum Identity {
    /// Fresh per launch; sent to the child over its private stdin channel, never in argv or the environment.
    static func newToken() -> String {
        (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    }

    static func newNonce() -> String {
        (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    }

    static func mac(token: String, nonce: String, pid: Int32, scope: String) -> String {
        let key = SymmetricKey(data: Data(token.utf8))
        let message = Data("\(nonce)|\(pid)|\(scope)".utf8)
        return HMAC<SHA256>.authenticationCode(for: message, using: key)
            .map { String(format: "%02x", $0) }.joined()
    }

    /// Verifies the listener at `base` is the child with `expectedPID`, for `scope`, using `token`.
    /// Fails closed: any error, redirect, non-200, mismatched nonce, pid, or MAC is a failure.
    static func verify(base: URL, token: String, scope: String, expectedPID: Int32, timeout: TimeInterval = 2) async -> Bool {
        let nonce = newNonce()
        var components = URLComponents(url: base.appendingPathComponent("_mpa/identity"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "nonce", value: nonce)]
        guard let url = components.url else { return false }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { return false }
            guard let body = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  body["nonce"] as? String == nonce,
                  body["scope"] as? String == scope,
                  let pid = body["pid"] as? Int, Int32(pid) == expectedPID,
                  let answer = body["mac"] as? String else { return false }
            return answer == mac(token: token, nonce: nonce, pid: expectedPID, scope: scope)
        } catch {
            return false
        }
    }
}

/// Refuses every redirect: the identity answer must come from the URL that was challenged.
private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// Port selection that fails closed: a port is returned only when it is free right now, and the caller must
/// treat a bind race (the port taken after this check) as a launch failure, not a reason to use another process.
enum PortRange {
    static func firstFree(_ range: Range<Int>, excluding: Set<Int> = []) -> Int? {
        range.first { !excluding.contains($0) && PortProbe.isFree($0) }
    }
}
