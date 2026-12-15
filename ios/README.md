# 臺灣海溫

支援 iOS 與 iPadOS 16 以上。即時海溫及歷史分析使用 WKWebView 載入 [網站](https://petercttseng-ux.github.io/taiwan-sst-dashboard/)，需要網路。七日預報使用 SwiftUI，會記住測點並快取最近取得的有效預報。下拉可重新整理。預報頁在前景時每 15 分鐘檢查一次。網站的每小時排程獨立運作。

## 在 Mac 上執行

1. 使用 Xcode 16 或更新版本，開啟 TaiwanSST.xcodeproj。
2. 選擇 TaiwanSST 與 iPhone 或 iPad 模擬器，按 ⌘R。
3. 如需安裝到自己的 iPhone，在 Xcode Settings 的 Accounts 加入 Apple 帳號，於專案 TaiwanSST target 的 Signing & Capabilities 選擇自己的 Team，保留 Automatically manage signing。若識別碼被占用，在 App.xcconfig 更改 PRODUCT_BUNDLE_IDENTIFIER。
4. 連接 iPhone，信任這台 Mac，依系統提示開啟開發者模式。選擇該手機並按 ⌘R。

若下載 GitHub Actions 模擬器成品，解壓縮至 TaiwanSST.app 後拖入已開啟的相容 iOS 模擬器。此成品無法直接安裝在實體手機。

## 發行前

TestFlight 或 App Store 發行需 Apple Developer Program、簽署與 App Store Connect 設定。發行前請確認標誌使用授權、資料授權、隱私權說明及實機測試。專案沿用網站水試所圖示。預報資料由 [Open-Meteo](https://open-meteo.com/en/docs/marine-weather-api) 提供，網站計算逐日統計，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。Generated using E.U. Copernicus Marine Service Information ([MOI-00017](https://doi.org/10.48670/moi-00017), [MOI-00016](https://doi.org/10.48670/moi-00016))。
