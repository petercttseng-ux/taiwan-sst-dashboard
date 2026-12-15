# 臺灣海溫 Android 測試版

支援 Android 8.0 以上，建議更新 Android System WebView。只使用網路權限。

## 手機安裝

下載 TaiwanSST.apk。如果下載的是 GitHub Actions 壓縮檔，先解壓縮。核對同包的 SHA256SUMS 後點選 APK。若系統要求，可僅允許目前使用的檔案管理員安裝此來源的 App，完成後關閉授權。不要略過 Play Protect 的安全警告。

此為測試用 debug 簽章。不同 CI 建置可能使用不同的簽章，若版本衝突，移除舊測試版會清除預報快取和偏好。正式發行前需使用固定且妥善保管的發行金鑰，並確認標誌授權、資料來源及隱私權說明。

## 功能

- 即時海溫和歷史分析使用 WebView 連線至原網站。按右下角重新整理可重載目前分頁。
- 七日預報使用網站的 data/forecast.json，記住上次測點。預報頁在前景每 15 分鐘檢查，離線時只顯示仍在有效日期內的快取。以臺灣日期判定。
- [Open-Meteo Marine API](https://open-meteo.com/en/docs/marine-weather-api) 提供 Météo-France SST，網站計算每日最低、平均、最高海溫。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。Generated using E.U. Copernicus Marine Service Information ([MOI-00017](https://doi.org/10.48670/moi-00017), [MOI-00016](https://doi.org/10.48670/moi-00016))。

## 建置

以 Android Studio 開啟 android 資料夾。使用 JDK 17、Gradle 8.11.1、Android SDK 36。在此目錄執行 `gradle assembleDebug`。安裝檔位於 app/build/outputs/apk/debug/app-debug.apk。自動建置設定見 .github/workflows/android.yml。
