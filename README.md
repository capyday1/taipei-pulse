# TP·PULSE｜雙北實體大型活動搜尋器（本地試做版）

極簡冷白／蘋果液態玻璃風（支援一鍵切換深夜黑玻璃），手機優先設計、**零安裝依賴**（免裝 Node.js、免裝 Python），直接使用 Windows 內建 PowerShell 進行零 Token 增量更新。

## 快速開始

1. **直接打開網頁**：
   * 雙擊 `index.html` 即可在瀏覽器離線預覽；或雙擊 `啟動本地伺服器.bat` 在 `http://localhost:8088/` 完整預覽。
   * 建議按 `F12` → 切換「手機裝置模擬（Mobile View）」體驗最佳手機操作感。
2. **手動刷新最新雙北公開活動**：
   * 雙擊 `刷新活動資料.bat`。
   * 規則：**重複活動不動**（保留原有 ID 與討論串）、**新增活動自動加入並標示 NEW**、**已結束活動自動歸檔**。
3. **設定每週自動刷新（0 AI Token）**：
   * 在 PowerShell 執行 `scripts/setup_weekly_task.ps1`，即可自動建立 Windows 每週一早上 09:00 的定時刷新排程。

## 如何不定時新增活動資訊來源網址？

打開 `config/sources.json`，在 `sources` 陣列裡新增一筆即可，例如：

```json
{
  "id": "my-new-venue",
  "name": "臺北大巨蛋",
  "type": "generic_jsonld_html",
  "url": "https://www.taipeidome.com.tw/",
  "defaultCity": "台北市",
  "defaultDistrict": "信義區",
  "defaultVenue": "臺北大巨蛋",
  "defaultCategory": "音樂演唱會",
  "priority": 95,
  "enabled": true,
  "note": "大型演唱會與棒球賽事"
}
```

新增後雙擊 `刷新活動資料.bat` 測試；若某網站沒有標準 JSON-LD 結構化標籤（顯示「待補解析規則」），再把該網址貼給我，花 1 分鐘補上專屬解析規則即可，之後每週照樣 0 Token 自動抓。

## 未來正式上線（第三階段）升級路徑
* **免費託管**：直接將此資料夾部署到 Cloudflare Pages / Vercel / GitHub Pages。
* **每週雲端刷新**：透過 GitHub Actions 每週定時跑爬蟲並自動更新 `data/events.json`。
* **線上匿名討論區 & Google 登入收藏**：將 `js/app.js` 中 `localStorage` 的留言與收藏函式換成 **Supabase**（免費方案）即完成多人即時互動。
