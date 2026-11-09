import AppKit
import Foundation
import UserNotifications
import WebKit

/// The only JavaScript-to-native channel. Deliberately narrow:
///
/// - One message handler, `mpa`, injected into the MAIN frame only.
/// - Every request is checked against the trusted origin (the backend's loopback origin, exact
///   scheme, host, and port) before anything runs. Other frames, other origins, and any page that
///   navigates away get no bridge at all.
/// - A fixed allow-list of actions. Unknown actions are refused. Arguments are typed and size-limited.
/// - Nothing is exposed to the page as a native object: the page only sees `window.mpa.call(...)`,
///   which posts a message and receives a JSON reply.
final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let handlerName = "mpa"
    static let maxPayloadBytes = 64 * 1024

    private let trustedOrigin: URL
    private let keychain = KeychainStore(service: "local.mypersonalassistant.app")

    init(trustedOrigin: URL) {
        self.trustedOrigin = trustedOrigin
    }

    /// Script injected at document start in the main frame. Provides a Promise-based call helper.
    /// The origin is compiled in when the bridge is installed, so the script defines nothing on any
    /// other origin. Swift still checks the origin of every message; this only keeps the object off
    /// untrusted pages in the first place.
    static func bootstrapScript(trustedOrigin: String) -> String {
        """
    (function () {
      if (location.origin !== \(jsonLiteral(trustedOrigin))) return;
      if (window.mpa) return;
      window.mpa = {
        version: 1,
        call: function (action, args) {
          return window.webkit.messageHandlers.mpa.postMessage({ action: String(action), args: args || {} });
        }
      };
    })();
    """
    }

    private static func jsonLiteral(_ value: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [value])) ?? Data("[\"\"]".utf8)
        let text = String(data: data, encoding: .utf8) ?? "[\"\"]"
        return String(text.dropFirst().dropLast())
    }

    /// Origin string for `location.origin`, e.g. "http://127.0.0.1:8898".
    var trustedOriginString: String {
        var parts = "\(trustedOrigin.scheme ?? "http")://\(trustedOrigin.host ?? "127.0.0.1")"
        if let port = trustedOrigin.port { parts += ":\(port)" }
        return parts
    }

    /// Installs the bridge into a configuration. Call once per web view configuration.
    func install(into configuration: WKWebViewConfiguration) {
        let script = WKUserScript(source: Self.bootstrapScript(trustedOrigin: trustedOriginString),
                                  injectionTime: .atDocumentStart, forMainFrameOnly: true)
        configuration.userContentController.addUserScript(script)
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: Self.handlerName)
    }

    // MARK: - Origin and action checks

    /// Exact match on scheme, host, and port. Subdomains, other ports, and http/https mismatches are refused.
    func isTrusted(origin: WKSecurityOrigin) -> Bool {
        origin.protocol == trustedOrigin.scheme
            && origin.host == trustedOrigin.host
            && origin.port == (trustedOrigin.port ?? 0)
    }

    private enum Action: String, CaseIterable {
        case notify
        // Page script can store or remove a key and write the clipboard, but never read a secret or the
        // clipboard back. The app reads the Keychain itself at launch and hands the key to the backend.
        case keychainSet = "keychain.set"
        case keychainDelete = "keychain.delete"
        case clipboardWrite = "clipboard.write"
        case platform
    }

    enum BridgeError: LocalizedError {
        case untrustedOrigin
        case unknownAction(String)
        case badArguments(String)
        case tooLarge

        var errorDescription: String? {
            switch self {
            case .untrustedOrigin: return "This page is not allowed to use native features."
            case .unknownAction(let name): return "Unknown native action: \(name)"
            case .badArguments(let detail): return "Invalid arguments: \(detail)"
            case .tooLarge: return "Request is too large."
            }
        }
    }

    // MARK: - WKScriptMessageHandlerWithReply

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        // Frame and origin come from WebKit, not from the page's own payload.
        guard message.frameInfo.isMainFrame, isTrusted(origin: message.frameInfo.securityOrigin) else {
            replyHandler(nil, BridgeError.untrustedOrigin.localizedDescription)
            return
        }
        guard let body = message.body as? [String: Any],
              let name = body["action"] as? String else {
            replyHandler(nil, BridgeError.badArguments("missing action").localizedDescription)
            return
        }
        let args = (body["args"] as? [String: Any]) ?? [:]
        let argsData = (try? JSONSerialization.data(withJSONObject: args)) ?? Data()
        guard argsData.count <= Self.maxPayloadBytes else {
            replyHandler(nil, BridgeError.tooLarge.localizedDescription)
            return
        }
        guard let action = Action(rawValue: name) else {
            replyHandler(nil, BridgeError.unknownAction(name).localizedDescription)
            return
        }

        Task { @MainActor in
            do {
                let result = try await self.perform(action, args: args)
                replyHandler(result, nil)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }
        }
    }

    @MainActor
    private func perform(_ action: Action, args: [String: Any]) async throws -> Any? {
        switch action {
        case .notify:
            let title = try string(args, "title", max: 120)
            let body = try string(args, "body", max: 500)
            return try await NativeNotifier.post(title: title, body: body)

        case .keychainSet:
            let account = try keychainAccount(args)
            let value = try string(args, "value", max: 4096)
            try keychain.set(account: account, value: value)
            return ["stored": true]

        case .keychainDelete:
            let account = try keychainAccount(args)
            try keychain.delete(account: account)
            return ["deleted": true]

        case .clipboardWrite:
            let text = try string(args, "text", max: 64 * 1024)
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
            return ["written": text.count]

        case .platform:
            return [
                "app": "My Personal Assistant",
                "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
                "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "",
                "packaged": ProcessInfo.processInfo.environment["MPA_RUNTIME"] == "packaged"
                    || Bundle.main.bundleURL.pathExtension == "app",
            ]
        }
    }

    /// The dashboard only ever manages the ElevenLabs key.
    private func keychainAccount(_ args: [String: Any]) throws -> String {
        let account = try string(args, "account", max: 120)
        guard account == "elevenlabs" else { throw BridgeError.badArguments("that Keychain account is not available") }
        return account
    }

    private func string(_ args: [String: Any], _ key: String, max: Int) throws -> String {
        guard let value = args[key] as? String else { throw BridgeError.badArguments("\(key) must be a string") }
        guard value.utf8.count <= max else { throw BridgeError.badArguments("\(key) is longer than \(max) bytes") }
        return value
    }
}

/// Notifications through UNUserNotificationCenter. Needs the app to be a bundled app; from a loose
/// binary the center refuses, and the caller gets that refusal as an error.
enum NativeNotifier {
    @MainActor
    static func post(title: String, body: String) async throws -> [String: Any] {
        // A loose binary has no bundle, and UNUserNotificationCenter raises if it is asked anyway.
        guard Bundle.main.bundleURL.pathExtension == "app", Bundle.main.bundleIdentifier != nil else {
            throw NSError(domain: "MPA", code: 2, userInfo: [NSLocalizedDescriptionKey: "Notifications need the packaged app."])
        }
        let center = UNUserNotificationCenter.current()
        let granted = try await center.requestAuthorization(options: [.alert, .sound])
        guard granted else { throw NSError(domain: "MPA", code: 1, userInfo: [NSLocalizedDescriptionKey: "Notifications are not allowed for this app. Enable them in System Settings."]) }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
        try await center.add(request)
        return ["posted": true]
    }
}

/// Generic-password items in the login keychain. Values never touch the disk outside the keychain.
struct KeychainStore {
    let service: String

    func set(account: String, value: String) throws {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                   kSecAttrService as String: service,
                                   kSecAttrAccount as String: account]
        let data = Data(value.utf8)
        let update = SecItemUpdate(base as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if update == errSecItemNotFound {
            var add = base
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            let status = SecItemAdd(add as CFDictionary, nil)
            guard status == errSecSuccess else { throw KeychainError.status(status) }
        } else if update != errSecSuccess {
            throw KeychainError.status(update)
        }
    }

    func get(account: String) throws -> String? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                    kSecAttrService as String: service,
                                    kSecAttrAccount as String: account,
                                    kSecReturnData as String: true,
                                    kSecMatchLimit as String: kSecMatchLimitOne]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw KeychainError.status(status) }
        return String(data: data, encoding: .utf8)
    }

    func delete(account: String) throws {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                    kSecAttrService as String: service,
                                    kSecAttrAccount as String: account]
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError.status(status) }
    }

    enum KeychainError: LocalizedError {
        case status(OSStatus)
        var errorDescription: String? {
            switch self {
            case .status(let code):
                return (SecCopyErrorMessageString(code, nil) as String?) ?? "Keychain error \(code)"
            }
        }
    }
}
