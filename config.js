/**
 * 日曆公告網頁系統 — 前端設定檔 (config.js)
 */
window.BULLETIN_CONFIG = {
  // Google Apps Script 部署後的網頁應用程式網址
  API_URL: 'https://script.google.com/macros/s/AKfycbwRHVLXn6n5FENjR86_rpy2iQ8nesLIuWC7EA_Fjc0lyvmIYX4Ex4Qx9N6k8Lgg5Fsc/exec',

  // 網站顯示名稱與副標題
  SITE_TITLE: '資訊公告欄',
  SITE_SUBTITLE: '即時同步 Google 日曆・重要通知、行政事務與活動研習一覽',

  // 入口存取密碼驗證（以加鹽 SHA-256 雜湊比對，並同步傳送至後端 ?key= 驗證）
  REQUIRE_ACCESS_KEY: true,
  ACCESS_KEY_SALT: 'cb-gate-2026:',
  ACCESS_KEY_HASH: 'df360f2bfde4f697faa0910aa461e77ae21c2d280d8c1857182e1afc9c7ccf76',

  // 預設常見分類排序（未列出的自訂分類會自動接續顯示）
  PREFERRED_CATEGORIES: ['重要', '行政', '活動', '研習', '一般'],

  // LINE URL 分享安全長度上限（超過時自動提醒並提供「複製全文並開啟 LINE」）
  LINE_SHARE_SAFE_CHARS: 1000,
};
