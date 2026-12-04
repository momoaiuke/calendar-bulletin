# 日曆公告網頁系統 (`calendar-bulletin`)

用 **Google 日曆**當後台、**Google Apps Script** 當 JSON API、**GitHub Pages** 當前台的零維護資訊公告網頁系統，支援 **入口密碼驗證**、**防搜尋引擎收錄 (`noindex`)**、**手機 PWA 安裝** 與 **LINE 雙模式分享**。

---

## 功能特色

1. **Google 日曆即後台（`Code.gs`）**
   - 自動讀取專屬日曆「**7 天前**」至「**未來 90 天**」所有活動，依置頂優先、開始時間升冪排序。
   - 標題支援 `[分類]` / `【分類】` 前綴（例如 `[行政]`、`[重要]`、`[活動]`、`[研習]`），自動拆出 `category` 與純淨標題；未標記分類預設為 `一般`。
   - 標題包含 `[置頂]` 或 `【置頂】` 時自動設為 `isPinned: true` 並置頂高亮顯示。
   - 完整保留 `description` 長文段落與換行（同時相容 Google 日曆富文本 HTML），並自動萃取所有網址至 `extractedUrls` 陣列。
2. **存取保護與防搜尋收錄**
   - 網頁內建 `noindex, nofollow, noarchive` 標籤，避免搜尋引擎收錄。
   - 支援前後端雙層簡易存取密鑰驗證（前端入口密碼鎖 ＋ Apps Script 端 `ACCESS_KEY` 驗證）。
3. **行動優先與 PWA 手機安裝**
   - 內建 `manifest.webmanifest`、`sw.js`（Service Worker）與 iOS / Android 圖示，支援加入手機主畫面與離線快取。
4. **LINE 雙模式分享**
   - **模式一（分享公告連結）**：精簡摘要＋該則公告直達深層連結（`?id=...`），群組內不洗版。
   - **模式二（分享完整純文字）**：將完整公告長文與整理後的網址直接送進 LINE 對話框；遇超長公告時自動偵測 URL 長度上限並提供「一鍵複製全文並開啟 LINE」。

---

## 部署步驟

### 步驟 1：設定並部署 Google Apps Script 後端 (`Code.gs`)

1. 前往 [Google Apps Script](https://script.google.com/) 開啟專案，貼上 [`Code.gs`](./Code.gs) 內容。
2. 在「專案設定 → 指令碼屬性」新增以下屬性（或直接填入專案內的 `CONFIG`）：
   - `CALENDAR_ID`：您的專屬公告 Google 日曆 ID
   - `ACCESS_KEY`：您的存取密碼（選填；設定後未帶正確 `?key=` 的請求將被後端拒絕）
3. 點選右上角「**部署**」→「**新增部署作業**」（更新請選「管理部署作業 → 編輯 → 新版本」）：
   - 類型：**網頁應用程式**
   - 執行身分：**我**
   - 誰可以存取：**所有人**
4. 複製產生的 `/exec` 網址填入 [`config.js`](./config.js) 的 `API_URL`。

---

## 在 Google 日曆發布公告的寫法

| 活動標題範例 | 解析分類 (`category`) | 置頂 (`isPinned`) | 網頁顯示標題 |
| --- | --- | --- | --- |
| `[置頂][重要] 系統維護通知` | `重要` | `true` | `系統維護通知` |
| `[行政] 期末行政會議通知` | `行政` | `false` | `期末行政會議通知` |
| `[研習] AI 行政實作工作坊` | `研習` | `false` | `AI 行政實作工作坊` |
| `[活動] 校慶運動會流程` | `活動` | `false` | `校慶運動會流程` |
| `校務表單補填提醒` | `一般` | `false` | `校務表單補填提醒` |

---

## 檔案結構

```text
calendar-bulletin/
├── Code.gs                # Google Apps Script 後端範本（支援存取密鑰驗證）
├── config.js              # 前端設定檔
├── index.html             # 主頁面（含入口驗證、全文閱讀、LINE 雙模式分享、PWA 引導）
├── styles.css             # 響應式樣式與設計系統
├── app.js                 # 前端主邏輯
├── manifest.webmanifest   # PWA 安裝設定檔
├── sw.js                  # Service Worker
├── .nojekyll              # 停用 GitHub Pages Jekyll 處理
└── icons/                 # SVG 與各尺寸 PNG App 圖示
```
