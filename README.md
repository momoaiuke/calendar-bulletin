# 日曆公告網頁系統 (`calendar-bulletin`)

用 **Google 日曆**當後台、**Google Apps Script** 當 JSON API、**GitHub Pages** 當前台的零維護資訊公告網頁系統，支援 **手機 PWA 安裝** 與 **LINE 雙模式分享**。

- 線上網頁（GitHub Pages）：`https://momoaiuke.github.io/calendar-bulletin/`
- 專屬公告 Google 日曆名稱：**資訊公告專用日曆**
- 專屬公告 Google 日曆 ID：
  ```text
  c_af1e049cbb22136945b2591950b320633380ac77262b624ffbb450cb6e1ac5df@group.calendar.google.com
  ```

---

## 功能特色

1. **Google 日曆即後台（`Code.gs`）**
   - 自動讀取專屬日曆「**7 天前**」至「**未來 90 天**」所有活動，依置頂優先、開始時間升冪排序。
   - 標題支援 `[分類]` / `【分類】` 前綴（例如 `[行政]`、`[重要]`、`[活動]`、`[研習]`），自動拆出 `category` 與純淨標題；未標記分類預設為 `一般`。
   - 標題包含 `[置頂]` 或 `【置頂】` 時自動設為 `isPinned: true` 並置頂高亮顯示。
   - 完整保留 `description` 長文段落與換行（同時自動處理 Google 日曆富文本 HTML），並自動萃取所有網址至 `extractedUrls` 陣列。
2. **行動優先與 PWA 手機安裝**
   - 內建 `manifest.webmanifest`、`sw.js`（Service Worker）與 iOS / Android 圖示，支援離線開啟與加入手機主畫面。
3. **LINE 雙模式分享**
   - **模式一（分享公告連結）**：精簡摘要＋該則公告直達深層連結（`?id=...`），點開直接閱讀全文與相關連結卡片，清爽不洗版。
   - **模式二（分享完整純文字）**：將完整公告長文與整理後的網址直接送進 LINE 對話框；遇超長公告時自動偵測 URL 長度上限並提供「一鍵複製全文並開啟 LINE」。
4. **深層連結與行事曆匯出**
   - 每則公告皆有獨立網址 `?id=<eventId>`，並提供一鍵下載 `.ics` 檔加入個人行事曆。

---

## 快速啟用步驟（只需 2 分鐘）

### 步驟 1：部署 Google Apps Script 後端 (`Code.gs`)

> `Code.gs` 已預先填入您的專屬公告日曆 ID，直接複製貼上即可。

1. 前往 [Google Apps Script](https://script.google.com/)，點選「**新專案**」。
2. 將本儲存庫中的 [`Code.gs`](./Code.gs) 全部程式碼複製貼上覆蓋預設內容，按 `Ctrl+S` 儲存。
3. （選用）上方函式下拉選擇 `testGetBulletin` 並點「**執行**」，首次執行會要求授權存取 Google 日曆，允許後可在執行記錄看到您日曆中的公告 JSON。
4. 點選右上角「**部署**」→「**新增部署作業**」：
   - 選取類型：**網頁應用程式**
   - 執行身分：**我**
   - 誰可以存取：**所有人**
5. 點選「**部署**」，複製產生的 **網頁應用程式網址**（結尾為 `/exec`）。

### 步驟 2：填入前端 `config.js`

1. 編輯本儲存庫的 [`config.js`](./config.js)，將 `API_URL` 改為剛剛複製的 `/exec` 網址：
   ```javascript
   API_URL: 'https://script.google.com/macros/s/你的部署ID/exec',
   ```
2. 儲存並推送（或直接在 GitHub 網頁版編輯 `config.js` 並 Commit），等待約 30 秒，重新整理 GitHub Pages 即可看到即時同步的日曆公告！

> **想先快速測試？** 您也可以先打開網頁，點選右上角齒輪「後端連線設定」，貼上 `/exec` 網址即時預覽效果。

---

## 在 Google 日曆發布公告的寫法

直接在 Google 日曆切換到「**資訊公告專用日曆**」新增活動即可：

| 活動標題範例 | 解析分類 (`category`) | 置頂 (`isPinned`) | 網頁顯示標題 |
| --- | --- | --- | --- |
| `[置頂][重要] 系統維護通知` | `重要` | `true` | `系統維護通知` |
| `[行政] 期末行政會議通知` | `行政` | `false` | `期末行政會議通知` |
| `[研習] AI 行政實作工作坊` | `研習` | `false` | `AI 行政實作工作坊` |
| `[活動] 校慶運動會流程` | `活動` | `false` | `校慶運動會流程` |
| `校務表單補填提醒` | `一般` | `false` | `校務表單補填提醒` |

- **長文與網址**：直接在活動的「說明」欄位輸入多段文字與 `https://...` 連結（或直接貼上超連結），系統會完整保留換行並在公告下方自動列出可點擊的連結卡片。

---

## 檔案結構

```text
calendar-bulletin/
├── Code.gs                # Google Apps Script 後端（已填入專屬日曆 ID）
├── config.js              # 前端設定檔（填入部署後的 /exec 網址）
├── index.html             # 主頁面（含全文閱讀、LINE 雙模式分享、PWA 引導彈窗）
├── styles.css             # 響應式樣式與設計系統
├── app.js                 # 前端邏輯（同步、篩選、深層連結、LINE 分享、ICS、PWA）
├── manifest.webmanifest   # PWA 安裝設定檔
├── sw.js                  # Service Worker（離線快取支援）
├── .nojekyll              # 停用 GitHub Pages Jekyll 處理
└── icons/                 # SVG 與各尺寸 PNG App 圖示
```
