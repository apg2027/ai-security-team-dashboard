import AppKit
import SwiftUI
import WebKit

/// Hosts the existing dashboard. Only the backend's own loopback origin is trusted:
/// it may use the microphone and is the only origin allowed to navigate inside the view.
/// Every other page is handed to the default browser. Native features are reachable only through
/// `NativeBridge`, which checks the trusted origin on every message.
struct DashboardWebView: NSViewRepresentable {
    let url: URL
    let generation: Int

    func makeCoordinator() -> Coordinator {
        Coordinator(trustedURL: url)
    }

    func makeNSView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // Default store keeps localStorage and cookies, so UI state survives relaunches.
        configuration.websiteDataStore = .default()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.preferences.isElementFullscreenEnabled = true
        context.coordinator.bridge.install(into: configuration)

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = false
        #if DEBUG
        if #available(macOS 13.3, *) {
            webView.isInspectable = true // Safari Web Inspector for local debugging
        }
        #endif
        context.coordinator.loadedGeneration = generation
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateNSView(_ webView: WKWebView, context: Context) {
        guard context.coordinator.loadedGeneration != generation else { return }
        context.coordinator.loadedGeneration = generation
        webView.load(URLRequest(url: url))
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
        let trustedURL: URL
        let bridge: NativeBridge
        var loadedGeneration = -1
        private var destinations: [ObjectIdentifier: URL] = [:]

        init(trustedURL: URL) {
            self.trustedURL = trustedURL
            self.bridge = NativeBridge(trustedOrigin: trustedURL)
        }

        private func isTrusted(_ url: URL?) -> Bool {
            guard let url else { return false }
            return url.scheme == trustedURL.scheme
                && url.host == trustedURL.host
                && url.port == trustedURL.port
        }

        private func isTrusted(origin: WKSecurityOrigin) -> Bool {
            origin.protocol == trustedURL.scheme
                && origin.host == trustedURL.host
                && origin.port == trustedURL.port
        }

        // MARK: WKNavigationDelegate

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            let url = navigationAction.request.url
            // Downloads from the dashboard (for example a blob: export) go to the native save panel.
            // Only a download started by the trusted origin's own page is accepted.
            if navigationAction.shouldPerformDownload,
               let source = navigationAction.sourceFrame.securityOrigin as WKSecurityOrigin?,
               isTrusted(origin: source) {
                decisionHandler(.download)
                return
            }
            if url == nil || url?.absoluteString == "about:blank" || isTrusted(url) {
                decisionHandler(.allow)
                return
            }
            // Subframes stay sandboxed inside WebKit; they get no bridge either way.
            if navigationAction.targetFrame?.isMainFrame == false {
                decisionHandler(.allow)
                return
            }
            if let url, ["http", "https", "mailto", "tel"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
            decisionHandler(.cancel)
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationResponse: WKNavigationResponse,
            decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
        ) {
            if navigationResponse.canShowMIMEType {
                decisionHandler(.allow)
            } else {
                decisionHandler(isTrusted(navigationResponse.response.url) ? .download : .cancel)
            }
        }

        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            download.delegate = self
        }

        func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
            download.delegate = self
        }

        // MARK: WKUIDelegate

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if isTrusted(navigationAction.request.url) {
                webView.load(navigationAction.request)
            } else if let url = navigationAction.request.url, ["http", "https", "mailto", "tel"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
            return nil
        }

        func webView(
            _ webView: WKWebView,
            runOpenPanelWith parameters: WKOpenPanelParameters,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping ([URL]?) -> Void
        ) {
            let panel = NSOpenPanel()
            panel.canChooseFiles = true
            panel.canChooseDirectories = parameters.allowsDirectories
            panel.allowsMultipleSelection = parameters.allowsMultipleSelection
            let finish: (NSApplication.ModalResponse) -> Void = { response in
                completionHandler(response == .OK ? panel.urls : nil)
            }
            if let window = webView.window {
                panel.beginSheetModal(for: window, completionHandler: finish)
            } else {
                finish(panel.runModal())
            }
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptAlertPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping () -> Void
        ) {
            let alert = makeAlert(message: message, buttons: ["OK"])
            present(alert, in: webView) { _ in completionHandler() }
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptConfirmPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping (Bool) -> Void
        ) {
            let alert = makeAlert(message: message, buttons: ["OK", "Cancel"])
            present(alert, in: webView) { completionHandler($0 == .alertFirstButtonReturn) }
        }

        func webView(
            _ webView: WKWebView,
            requestMediaCapturePermissionFor origin: WKSecurityOrigin,
            initiatedByFrame frame: WKFrameInfo,
            type: WKMediaCaptureType,
            decisionHandler: @escaping (WKPermissionDecision) -> Void
        ) {
            let trusted = frame.isMainFrame && isTrusted(origin: origin)
            decisionHandler(trusted ? .grant : .deny)
        }

        private func makeAlert(message: String, buttons: [String]) -> NSAlert {
            let alert = NSAlert()
            alert.messageText = message
            buttons.forEach { alert.addButton(withTitle: $0) }
            return alert
        }

        private func present(
            _ alert: NSAlert,
            in webView: WKWebView,
            completion: @escaping (NSApplication.ModalResponse) -> Void
        ) {
            if let window = webView.window {
                alert.beginSheetModal(for: window, completionHandler: completion)
            } else {
                completion(alert.runModal())
            }
        }

        // MARK: WKDownloadDelegate (save with a native panel, then reveal in Finder)

        func download(
            _ download: WKDownload,
            decideDestinationUsing response: URLResponse,
            suggestedFilename: String,
            completionHandler: @escaping (URL?) -> Void
        ) {
            let panel = NSSavePanel()
            panel.nameFieldStringValue = suggestedFilename
            panel.canCreateDirectories = true
            panel.begin { [weak self] result in
                guard result == .OK, let url = panel.url else {
                    completionHandler(nil)
                    return
                }
                self?.destinations[ObjectIdentifier(download)] = url
                completionHandler(url)
            }
        }

        func downloadDidFinish(_ download: WKDownload) {
            guard let url = destinations.removeValue(forKey: ObjectIdentifier(download)) else { return }
            NSWorkspace.shared.activateFileViewerSelecting([url])
        }

        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
            destinations.removeValue(forKey: ObjectIdentifier(download))
        }
    }
}
