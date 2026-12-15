import SwiftUI
import WebKit

let site = URL(string: "https://petercttseng-ux.github.io/taiwan-sst-dashboard/")!

@main
struct TaiwanSSTApp: App {
    var body: some Scene {
        WindowGroup {
            TabView {
                Dashboard(url: site)
                    .tabItem { Label("即時海溫", systemImage: "water.waves") }
                ForecastView()
                    .tabItem { Label("七日預報", systemImage: "calendar") }
                Dashboard(url: site.appendingPathComponent("analysis.html"))
                    .tabItem { Label("歷史分析", systemImage: "chart.xyaxis.line") }
            }
            .tint(.blue)
        }
    }
}

struct Dashboard: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator(url) }

    func makeUIView(context: Context) -> WKWebView {
        let view = WKWebView()
        view.navigationDelegate = context.coordinator
        view.allowsBackForwardNavigationGestures = true
        let refresh = UIRefreshControl()
        refresh.addTarget(context.coordinator, action: #selector(Coordinator.refresh), for: .valueChanged)
        view.scrollView.refreshControl = refresh
        context.coordinator.view = view
        view.load(URLRequest(url: url))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        let root: URL
        weak var view: WKWebView?
        init(_ root: URL) { self.root = root }

        @objc func refresh() {
            view?.load(URLRequest(url: root, cachePolicy: .reloadIgnoringLocalCacheData))
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { decisionHandler(.cancel); return }
            if url.scheme == "https", url.host == site.host, url.path.hasPrefix(site.path) {
                decisionHandler(.allow)
            } else {
                decisionHandler(.cancel)
                if action.navigationType == .linkActivated && url.scheme == "https" {
                    UIApplication.shared.open(url)
                }
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            webView.scrollView.refreshControl?.endRefreshing()
            webView.viewWithTag(710)?.removeFromSuperview()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            if (error as NSError).code == NSURLErrorCancelled { return }
            webView.scrollView.refreshControl?.endRefreshing()
            let retry = UIButton(type: .system)
            retry.backgroundColor = .systemBackground
            retry.setTitle("無法載入海溫資料，點此重試", for: .normal)
            retry.addTarget(self, action: #selector(refresh), for: .touchUpInside)
            retry.frame = webView.bounds
            retry.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            retry.tag = 710
            webView.viewWithTag(710)?.removeFromSuperview()
            webView.addSubview(retry)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            self.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
        }
    }
}
