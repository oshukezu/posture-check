# 姿勢量測

在瀏覽器上拍攝站姿或坐姿，標出關鍵點、計算角度，並產生報告卡。
影像只在裝置上處理。報告卡與數值會存在該瀏覽器 30 天，原始照片不保存。

本工具僅供姿勢影像紀錄與角度量測輔助，非醫療診斷。

## 啟動

需要 [Node.js](https://nodejs.org)，不必安裝其他 npm 套件。

- **Mac**：雙擊 `start-mac.command`
- **Windows**：雙擊 `start-windows.bat`

沒有安裝 mkcert 時，只能在該電腦以 `http://localhost:8080` 使用。

## 在手機或平板使用

瀏覽器只允許 HTTPS 網頁使用相機與動作感測器。以下兩種方式擇一。

### 方式 A：GitHub Pages（測試用）

將 `app/` 資料夾的內容發布到 GitHub Pages，用手機開啟網址即可，不需設定憑證。
網站是公開的，測試時只拍自己或已同意的同事，不要用於病患。

### 方式 B：診所內網

1. 安裝 mkcert。Mac：`brew install mkcert`；Windows：`winget install FiloSottile.mkcert`
2. 重新執行啟動檔，會自動產生憑證，並顯示手機要開的網址。
3. 執行 `mkcert -CAROOT` 找到憑證資料夾，只把 `rootCA.pem` 傳到手機。
   - **iPhone／iPad**：安裝描述檔，再到「設定 → 一般 → 關於本機 → 憑證信任設定」開啟完全信任。
   - **Android**：在「設定」搜尋「CA 憑證」並安裝，再用 Chrome 開啟網址。
4. 手機與電腦連同一個 Wi-Fi，開啟畫面上的網址。

`rootCA-key.pem` 是私鑰，**不可傳給任何人**。

連不上時，請確認沒有使用訪客 Wi-Fi、電腦防火牆允許 Node.js 連入、電腦沒有睡眠。
電腦的內網 IP 改變後，重新執行啟動檔即可；建議在路由器替電腦固定 IP。

若由 NAS 或既有伺服器提供，將 `app/` 內容放到任一 HTTPS 靜態網站即可。`.wasm` 的 Content-Type 須為 `application/wasm`。

## 量測定義

左右一律以受檢者為準。

| 視角 | 指標 | 定義 |
|---|---|---|
| 正面 | 雙肩／骨盆傾斜角、頭部側傾角 | 左右兩點連線與水平線的夾角 |
| 側面 | 頭部前傾角 | 肩→耳連線與鉛錘線的夾角 |
| 側面 | 軀幹傾角（駝背參考） | 髖→肩連線與鉛錘線的夾角；反映軀幹前傾，無法量出胸椎後凸 |
| 側面 | 頭頸角 CVA（選用） | C7→耳連線與水平線的夾角；C7 須人工標定 |

- AI 模型標出的是耳朵、肩關節與髖關節的估計位置，不等於耳垂、肩峰或骨盆的體表標記，每次都應人工確認。
- 水平校準不會修正照片角度，只記錄拍攝當下是否在 ±2° 內。

## 開發

- 測試：`npm test`
- 改接地端 AI：見 `app/js/detector.js` 開頭說明。
- `app/vendor/mediapipe` 來自 `@mediapipe/tasks-vision` 1.5.0（Apache-2.0）。原套件會將使用統計傳給 Google，已由 `tools/vendor-mediapipe.mjs` 移除；頁面的 CSP 也禁止連往外部主機。升級套件時必須重新執行該腳本。
