/**
 * 日曆公告網頁系統 — 前端設定檔 (config.js)
 *
 * 部署完 Code.gs 成為「網頁應用程式」後，請將產生的 /exec 網址貼到下方 API_URL。
 * 在尚未填入 API_URL 前，網頁會自動以示範公告資料運作，並提供介面快速測試連線。
 */
window.BULLETIN_CONFIG = {
  // Google Apps Script 部署後的網頁應用程式網址
  API_URL: 'https://script.google.com/macros/s/AKfycbwDh0n07AMc8HI0sYgyQ1ZB4EiJ9sxDqB3xz6qbK4Vu-o_1TOKcFvAEq1SIulhT9d9o/exec',

  // 網站顯示名稱與副標題
  SITE_TITLE: '資訊公告欄',
  SITE_SUBTITLE: '即時同步 Google 日曆・重要通知、行政事務與活動研習一覽',
  ORG_NAME: '資訊公告專用日曆',

  // 對應的 Google 日曆 ID（供系統資訊與管理參考）
  CALENDAR_ID: 'c_af1e049cbb22136945b2591950b320633380ac77262b624ffbb450cb6e1ac5df@group.calendar.google.com',

  // 預設常見分類排序（未列出的自訂分類會自動接續顯示）
  PREFERRED_CATEGORIES: ['重要', '行政', '活動', '研習', '一般'],

  // LINE URL 分享安全長度上限（超過時自動提醒並提供「複製全文並開啟 LINE」）
  LINE_SHARE_SAFE_CHARS: 1000,
};
