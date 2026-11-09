import AppKit
import Foundation
import WebKit

/// Drives the real NativeBridge inside a WKWebView, from two origins. Used by the verification
/// script; it never runs in the normal app. Results are printed as JSON lines and the process exits.
@MainActor
enum BridgeSelfTest {
    static func run(_ options: [String: String]) {
        // Dashboard mode: load the real dashboard page on its own origin and drive the UI helpers.
        if let dashboard = options["dashboard-url"], let url = URL(string: dashboard) {
            DashboardSelfTestDriver.start(url: url, remove: options["remove"] == "true")
            return
        }
        let trustedPort = Int(options["trusted-port"] ?? "") ?? 8890
        let fixtures = URL(fileURLWithPath: options["fixtures"] ?? "")
        let trustedBase = URL(string: "http://127.0.0.1:\(trustedPort)/")!

        // A tiny loopback server serves the two fixtures on different origins.
        let server = FixtureServer(root: fixtures, port: trustedPort)
        server.start()

        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let delegate = SelfTestDriver(trustedBase: trustedBase, fixtures: fixtures, port: trustedPort)
        app.delegate = delegate
        app.run()
    }
}

/// Serves ./trusted.html on the trusted port and ./other.html on a different port (other origin).
final class FixtureServer {
    let root: URL
    let port: Int
    private var listener: Process?

    init(root: URL, port: Int) {
        self.root = root
        self.port = port
    }

    func start() {
        // Python's http.server handles the two origins (ports) without any new dependency.
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        process.currentDirectoryURL = root
        process.arguments = ["-m", "http.server", String(port), "--bind", "127.0.0.1"]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try? process.run()
        listener = process
        let otherProcess = Process()
        otherProcess.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        otherProcess.currentDirectoryURL = root
        otherProcess.arguments = ["-m", "http.server", String(port + 1), "--bind", "127.0.0.1"]
        otherProcess.standardOutput = FileHandle.nullDevice
        otherProcess.standardError = FileHandle.nullDevice
        try? otherProcess.run()
        otherListener = otherProcess
        usleep(600_000)
    }

    private var otherListener: Process?

    func stop() {
        listener?.terminate()
        otherListener?.terminate()
    }
}

/// Runs the scenarios in order and prints one JSON line per result.
@MainActor
final class SelfTestDriver: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    let trustedBase: URL
    let fixtures: URL
    let port: Int
    private var window: NSWindow?
    private var webView: WKWebView?
    private var bridge: NativeBridge?
    private var results: [[String: Any]] = []

    init(trustedBase: URL, fixtures: URL, port: Int) {
        self.trustedBase = trustedBase
        self.fixtures = fixtures
        self.port = port
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        let bridge = NativeBridge(trustedOrigin: trustedBase)
        bridge.install(into: configuration)
        self.bridge = bridge
        let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 400, height: 300), configuration: configuration)
        web.navigationDelegate = self
        let win = NSWindow(contentRect: web.frame, styleMask: [], backing: .buffered, defer: false)
        win.contentView = web
        self.window = win
        self.webView = web
        web.load(URLRequest(url: trustedBase.appendingPathComponent("trusted.html")))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let currentURL = webView.url?.absoluteString ?? ""
        if currentURL.contains("trusted.html") {
            runTrustedScenarios()
        } else {
            runOtherOriginScenario()
        }
    }

    /// Calls every native action from the trusted origin and records the reply.
    private func runTrustedScenarios() {
        let calls: [(String, String)] = [
            ("platform", "{}"),
            ("clipboard.write", #"{"text":"mpa-selftest-clipboard"}"#),
            ("clipboard.read", "{}"),
            ("keychain.set", #"{"account":"selftest","value":"s3cret-value-123"}"#),
            ("keychain.get", #"{"account":"selftest"}"#),
            ("keychain.delete", #"{"account":"selftest"}"#),
            ("keychain.get", #"{"account":"selftest"}"#),
            ("not.a.real.action", "{}"),
            ("clipboard.write", #"{"text":42}"#),
            ("notify", #"{"title":"My Personal Assistant","body":"Bridge self-test notification"}"#),
        ]
        let script = calls.map { action, args in
            "window.mpa.call(\(jsString(action)), \(args)).then(function(v){return {ok:true,action:\(jsString(action)),value:v}}, function(e){return {ok:false,action:\(jsString(action)),error:String(e && e.message || e)}})"
        }
        // Bounded: the notification action waits on a system permission prompt that may never be answered
        // in an automated run. A timeout is recorded as a result instead of hanging the self-test.
        let chain = "Promise.race([Promise.all([" + script.joined(separator: ",") + "]), new Promise(function(r){setTimeout(function(){r('timeout-after-20s')},20000)})])"
        webView?.callAsyncJavaScript("return await \(chain);", arguments: [:], in: nil, in: .page) { [weak self] result in
            switch result {
            case .success(let value):
                self?.emit(scenario: "trusted-origin", value: value)
            case .failure(let error):
                self?.emit(scenario: "trusted-origin", value: ["jsError": error.localizedDescription])
            }
            self?.loadOther()
        }
    }

    private func loadOther() {
        let other = URL(string: "http://127.0.0.1:\(port + 1)/other.html")!
        webView?.load(URLRequest(url: other))
    }

    /// The other origin must not reach the bridge at all: no mpa object and no message handler.
    private func runOtherOriginScenario() {
        // 1) Surface: the page-side object must not exist here.
        // 2) Attack: call the raw handler directly and try a privileged action. Swift must refuse it.
        let probe = """
        (function () {
          var surface = typeof window.mpa + ' / ' + typeof (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.mpa);
          if (!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.mpa)) {
            return Promise.resolve({ surface: surface, raw: 'no handler' });
          }
          return window.webkit.messageHandlers.mpa.postMessage({ action: 'clipboard.write', args: { text: 'OTHER-ORIGIN-WROTE-THIS' } })
            .then(function (v) { return { surface: surface, raw: 'accepted', value: v }; },
                  function (e) { return { surface: surface, raw: 'refused', error: String(e && e.message || e) }; });
        })()
        """
        webView?.callAsyncJavaScript("return await (\(probe));", arguments: [:], in: nil, in: .page) { [weak self] result in
            switch result {
            case .success(let value): self?.emit(scenario: "other-origin", value: value)
            case .failure(let error): self?.emit(scenario: "other-origin", value: ["jsError": error.localizedDescription])
            }
            self?.finish()
        }
    }

    private func emit(scenario: String, value: Any?) {
        let line: [String: Any] = ["scenario": scenario, "result": value ?? NSNull()]
        if let data = try? JSONSerialization.data(withJSONObject: line, options: [.sortedKeys]),
           let text = String(data: data, encoding: .utf8) {
            print(text)
            fflush(stdout)
        }
    }

    private func finish() {
        NSApp.terminate(nil)
    }

    private func jsString(_ value: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [value])) ?? Data("[\"\"]".utf8)
        let text = String(data: data, encoding: .utf8) ?? "[\"\"]"
        return String(text.dropFirst().dropLast())
    }
}

/// Loads the real dashboard on its own origin, then runs the dashboard's native helpers
/// (copyText, mpaCall) and reads the real clipboard and Keychain afterwards.
@MainActor
final class DashboardSelfTestDriver: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    static var retained: DashboardSelfTestDriver?
    private let url: URL
    private var window: NSWindow?
    private var webView: WKWebView?
    private var bridge: NativeBridge?
    var removeMode = false

    private init(url: URL) { self.url = url }

    static func start(url: URL, remove: Bool) {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let driver = DashboardSelfTestDriver(url: url)
        driver.removeMode = remove
        retained = driver
        app.delegate = driver
        app.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        let bridge = NativeBridge(trustedOrigin: url)
        bridge.install(into: configuration)
        self.bridge = bridge
        let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 800), configuration: configuration)
        web.navigationDelegate = self
        let win = NSWindow(contentRect: web.frame, styleMask: [], backing: .buffered, defer: false)
        win.contentView = web
        window = win
        webView = web
        web.load(URLRequest(url: url))
    }

    private var ran = false
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !ran else { return }
        ran = true
        // Give the dashboard's own scripts a moment to define their helpers.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.runUIChecks() }
    }

    private func runUIChecks() {
        let js = """
        return await (async function () {
          var out = {};
          out.mpaPresent = typeof window.mpa === 'object';
          out.helpersPresent = typeof copyText === 'function' && typeof mpaCall === 'function' && typeof notifyUser === 'function';
          try { await copyText('ui-copy-test'); out.copyText = 'ok'; } catch (e) { out.copyText = 'error: ' + (e && e.message || e); }
          try { var s = await mpaCall('keychain.set', { account: 'elevenlabs', value: 'fake-key-for-injection-test' }); out.keychainSet = s; }
          catch (e) { out.keychainSet = 'error: ' + (e && e.message || e); }
          try { var n = await notifyUser('dashboard self-test', 'notify path'); out.notifyResult = n === null ? 'null (refused, caught by helper)' : n; }
          catch (e) { out.notifyResult = 'error: ' + (e && e.message || e); }
          if (\(removeMode ? "true" : "false")) {
            try { out.keychainDelete = await mpaCall('keychain.delete', { account: 'elevenlabs' }); }
            catch (e) { out.keychainDelete = 'error: ' + (e && e.message || e); }
          }
          return out;
        })();
        """
        webView?.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [weak self] result in
            var report: [String: Any] = [:]
            switch result {
            case .success(let value): report["ui"] = value ?? NSNull()
            case .failure(let error): report["jsError"] = error.localizedDescription
            }
            report["clipboardAfter"] = NSPasteboard.general.string(forType: .string) ?? ""
            if let data = try? JSONSerialization.data(withJSONObject: report, options: [.sortedKeys]),
               let text = String(data: data, encoding: .utf8) {
                print(text)
                fflush(stdout)
            }
            NSApp.terminate(nil)
            self?.window = nil
        }
    }
}
