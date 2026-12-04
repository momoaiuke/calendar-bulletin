/**
 * 日曆公告網頁系統 — 前端主程式 (app.js)
 * 支援：Google Apps Script JSON 即時同步、分類/置頂/期間/關鍵字篩選、
 * 長文閱讀與自動連結、深層連結 (?id=)、LINE 雙模式分享、ICS 匯出、PWA 離線安裝。
 */
(() => {
  'use strict';

  const CONFIG = window.BULLETIN_CONFIG || {};
  const STORAGE_KEYS = {
    API_URL: 'calendar_bulletin_api_url_override',
    CACHE: 'calendar_bulletin_cached_payload_v1',
    BANNER_DISMISSED: 'calendar_bulletin_demo_banner_dismissed',
    ACCESS_KEY: 'calendar_bulletin_access_key_v1',
  };

  const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

  // 內建分類配色（背景與文字皆符合高對比可讀性）
  const CATEGORY_PALETTE = {
    '重要': { bg: '#FDEEEB', fg: '#B83824' },
    '行政': { bg: '#EAF3F8', fg: '#1E4D6B' },
    '活動': { bg: '#EBF6F0', fg: '#22664A' },
    '研習': { bg: '#FCF4E6', fg: '#8A5311' },
    '一般': { bg: '#EFF1F3', fg: '#4A5560' },
  };

  const FALLBACK_PALETTES = [
    { bg: '#EEF1FA', fg: '#334685' },
    { bg: '#F4EEF8', fg: '#62387D' },
    { bg: '#EAF5F5', fg: '#1E5F63' },
    { bg: '#F8EFEA', fg: '#7D4226' },
    { bg: '#F2F4E8', fg: '#4B5C1E' },
  ];

  // 應用狀態
  const state = {
    events: [],
    isDemo: false,
    updatedAt: null,
    fromOfflineCache: false,
    accessKey: '',
    category: 'all', // 'all' | 'pinned' | <category name>
    timeScope: 'all', // 'all' | 'upcoming' | 'today' | 'past'
    searchQuery: '',
    activeEvent: null,
    shareMode: 'link', // 'link' | 'fulltext'
    deferredInstallPrompt: null,
    toastTimer: null,
  };

  // DOM 參照
  const dom = {};

  function cacheDom() {
    const ids = [
      // Auth Gate & Shell
      'auth-gate', 'auth-site-title', 'auth-form', 'auth-key-input',
      'btn-toggle-key-vis', 'auth-remember-check', 'auth-error', 'btn-auth-submit',
      'app-shell', 'btn-lock-app',
      'site-title', 'site-subtitle',
      'btn-refresh', 'btn-install-pwa', 'btn-open-settings',
      'demo-banner', 'btn-banner-setup', 'btn-banner-dismiss',
      'search-input', 'btn-clear-search', 'category-tabs',
      'result-summary', 'sync-status',
      'error-state', 'error-message', 'btn-retry', 'btn-error-settings',
      'loading-state', 'bulletin-list', 'empty-state', 'btn-reset-filters',
      'btn-footer-pwa', 'btn-footer-settings',
      // Detail Modal
      'detail-modal', 'detail-badges', 'detail-title', 'detail-datetime',
      'detail-location-row', 'detail-location', 'detail-description',
      'detail-urls-section', 'detail-urls-count', 'detail-urls-list',
      'btn-detail-line-share', 'btn-detail-copy-link', 'btn-detail-copy-text', 'btn-detail-ics',
      // LINE Share Modal
      'line-modal', 'mode-btn-link', 'mode-btn-text', 'line-preview-text',
      'line-char-count', 'line-length-warning', 'btn-line-send-direct',
      'btn-line-copy-open', 'btn-line-copy-only', 'btn-native-share',
      // PWA Modal
      'pwa-modal', 'pwa-native-box', 'pwa-installed-box', 'btn-trigger-pwa-install',
      // Settings Modal
      'settings-modal', 'input-api-url',
      'btn-save-api-url', 'btn-clear-api-url',
      'toast',
    ];
    ids.forEach((id) => {
      dom[id] = document.getElementById(id);
    });
  }

  /* ========================================================================
     初始化與事件綁定
     ======================================================================== */

  async function init() {
    cacheDom();
    applyBranding();
    bindEvents();
    setupPwa();
    await initAuthGate();
  }

  function applyBranding() {
    if (CONFIG.SITE_TITLE) {
      dom['site-title'].textContent = CONFIG.SITE_TITLE;
      if (dom['auth-site-title']) {
        dom['auth-site-title'].textContent = CONFIG.SITE_TITLE;
      }
      document.title = `${CONFIG.SITE_TITLE} — 日曆公告網頁系統`;
    }
    if (CONFIG.SITE_SUBTITLE) {
      dom['site-subtitle'].textContent = CONFIG.SITE_SUBTITLE;
    }
  }

  function bindEvents() {
    // 入口密碼驗證表單
    dom['auth-form'].addEventListener('submit', handleAuthSubmit);

    dom['btn-toggle-key-vis'].addEventListener('click', () => {
      const isPassword = dom['auth-key-input'].type === 'password';
      dom['auth-key-input'].type = isPassword ? 'text' : 'password';
      dom['btn-toggle-key-vis'].textContent = isPassword ? '隱藏' : '顯示';
      dom['auth-key-input'].focus();
    });

    dom['auth-key-input'].addEventListener('input', () => {
      dom['auth-error'].hidden = true;
    });

    dom['btn-lock-app'].addEventListener('click', () => {
      lockApp({ showNotice: true });
    });

    // 重新整理
    dom['btn-refresh'].addEventListener('click', () => {
      loadBulletins({ forceRefresh: true });
    });

    // 搜尋輸入
    dom['search-input'].addEventListener('input', (e) => {
      state.searchQuery = e.target.value.trim();
      dom['btn-clear-search'].hidden = !state.searchQuery;
      renderList();
    });

    dom['btn-clear-search'].addEventListener('click', () => {
      state.searchQuery = '';
      dom['search-input'].value = '';
      dom['btn-clear-search'].hidden = true;
      renderList();
      dom['search-input'].focus();
    });

    // 時間範圍篩選
    document.querySelectorAll('.time-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.timeScope = btn.dataset.time;
        document.querySelectorAll('.time-pill').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderList();
      });
    });

    // 重設篩選
    dom['btn-reset-filters'].addEventListener('click', () => {
      state.category = 'all';
      state.timeScope = 'all';
      state.searchQuery = '';
      dom['search-input'].value = '';
      dom['btn-clear-search'].hidden = true;
      document.querySelectorAll('.time-pill').forEach((b) => {
        b.classList.toggle('active', b.dataset.time === 'all');
      });
      renderCategoryTabs();
      renderList();
    });

    // 示範橫幅與錯誤重試
    dom['btn-banner-setup'].addEventListener('click', openSettingsModal);
    dom['btn-banner-dismiss'].addEventListener('click', () => {
      dom['demo-banner'].hidden = true;
      try {
        sessionStorage.setItem(STORAGE_KEYS.BANNER_DISMISSED, '1');
      } catch (_) {}
    });
    dom['btn-retry'].addEventListener('click', () => loadBulletins({ forceRefresh: true }));
    dom['btn-error-settings'].addEventListener('click', openSettingsModal);

    // PWA 與設定按鈕
    dom['btn-install-pwa'].addEventListener('click', openPwaModal);
    dom['btn-footer-pwa'].addEventListener('click', openPwaModal);
    dom['btn-open-settings'].addEventListener('click', openSettingsModal);
    dom['btn-footer-settings'].addEventListener('click', openSettingsModal);

    dom['btn-trigger-pwa-install'].addEventListener('click', triggerNativePwaInstall);

    // 設定彈窗操作

    dom['btn-save-api-url'].addEventListener('click', () => {
      const value = dom['input-api-url'].value.trim();
      if (value && !/^https:\/\/script\.google\.com\//i.test(value) && !/^https?:\/\//i.test(value)) {
        showToast('請輸入正確的 https:// 開頭網址');
        return;
      }
      try {
        if (value) {
          localStorage.setItem(STORAGE_KEYS.API_URL, value);
        } else {
          localStorage.removeItem(STORAGE_KEYS.API_URL);
        }
      } catch (_) {}
      closeModal('settings-modal');
      loadBulletins({ forceRefresh: true });
      showToast(value ? '已套用後端網址，正在同步公告…' : '已恢復使用 config.js 設定');
    });

    dom['btn-clear-api-url'].addEventListener('click', () => {
      try {
        localStorage.removeItem(STORAGE_KEYS.API_URL);
        localStorage.removeItem(STORAGE_KEYS.CACHE);
      } catch (_) {}
      dom['input-api-url'].value = CONFIG.API_URL || '';
      closeModal('settings-modal');
      loadBulletins({ forceRefresh: true });
      showToast('已清除暫存網址並恢復預設設定');
    });

    // 詳情視窗按鈕
    dom['btn-detail-line-share'].addEventListener('click', () => {
      if (state.activeEvent) openLineShareModal(state.activeEvent);
    });

    dom['btn-detail-copy-link'].addEventListener('click', () => {
      if (!state.activeEvent) return;
      copyToClipboard(buildEventDeepLink(state.activeEvent), '已複製公告直達連結');
    });

    dom['btn-detail-copy-text'].addEventListener('click', () => {
      if (!state.activeEvent) return;
      copyToClipboard(buildLineMessage(state.activeEvent, 'fulltext'), '已複製完整公告純文字');
    });

    dom['btn-detail-ics'].addEventListener('click', () => {
      if (state.activeEvent) downloadIcs(state.activeEvent);
    });

    // LINE 雙模式分享控制
    [dom['mode-btn-link'], dom['mode-btn-text']].forEach((btn) => {
      btn.addEventListener('click', () => {
        state.shareMode = btn.dataset.shareMode;
        updateLineModalPreview();
      });
    });

    dom['line-preview-text'].addEventListener('input', updateLineCharState);

    dom['btn-line-send-direct'].addEventListener('click', () => {
      const text = dom['line-preview-text'].value.trim();
      if (!text) return;
      openLineShareUrl(text, state.activeEvent);
    });

    dom['btn-line-copy-open'].addEventListener('click', async () => {
      const text = dom['line-preview-text'].value.trim();
      if (!text) return;
      await copyToClipboard(text, '已複製完整全文！請在 LINE 聊天室直接貼上');
      window.open('https://line.me/R/share?text=', '_blank', 'noopener,noreferrer');
    });

    dom['btn-line-copy-only'].addEventListener('click', () => {
      const text = dom['line-preview-text'].value.trim();
      if (!text) return;
      copyToClipboard(text, '已複製分享訊息');
    });

    if (navigator.share) {
      dom['btn-native-share'].hidden = false;
      dom['btn-native-share'].addEventListener('click', async () => {
        if (!state.activeEvent) return;
        const text = dom['line-preview-text'].value.trim();
        try {
          await navigator.share({
            title: `【${state.activeEvent.category}】${state.activeEvent.title}`,
            text,
            url: buildEventDeepLink(state.activeEvent),
          });
        } catch (err) {
          if (err && err.name !== 'AbortError') {
            showToast('無法開啟系統分享，請改用複製文字');
          }
        }
      });
    }

    // 關閉所有 Modal 的通用綁定（按鈕、背景點擊、ESC）
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          closeModal(backdrop.id);
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ['line-modal', 'detail-modal', 'pwa-modal', 'settings-modal'].forEach((id) => {
          if (!dom[id].hidden) closeModal(id);
        });
      }
    });
  }

  /* ========================================================================
     入口存取密碼驗證（前端加鹽雜湊比對 ＋ 後端 ?key= 同步驗證）
     ======================================================================== */

  function isGateEnabled() {
    return Boolean(CONFIG.REQUIRE_ACCESS_KEY);
  }

  function readStoredAccessKey() {
    try {
      const fromLocal = localStorage.getItem(STORAGE_KEYS.ACCESS_KEY);
      if (fromLocal) return fromLocal;
    } catch (_) {}
    try {
      const fromSession = sessionStorage.getItem(STORAGE_KEYS.ACCESS_KEY);
      if (fromSession) return fromSession;
    } catch (_) {}
    return '';
  }

  function saveStoredAccessKey(key, remember) {
    try {
      localStorage.removeItem(STORAGE_KEYS.ACCESS_KEY);
      sessionStorage.removeItem(STORAGE_KEYS.ACCESS_KEY);
      if (remember) {
        localStorage.setItem(STORAGE_KEYS.ACCESS_KEY, key);
      } else {
        sessionStorage.setItem(STORAGE_KEYS.ACCESS_KEY, key);
      }
    } catch (_) {}
  }

  function clearStoredAccessKey() {
    try {
      localStorage.removeItem(STORAGE_KEYS.ACCESS_KEY);
      sessionStorage.removeItem(STORAGE_KEYS.ACCESS_KEY);
    } catch (_) {}
  }

  async function verifyAccessKey(candidate) {
    const trimmed = String(candidate || '').trim();
    if (!trimmed) return false;

    const expectedHash = String(CONFIG.ACCESS_KEY_HASH || '').trim().toLowerCase();
    if (!expectedHash) return true;

    const salt = String(CONFIG.ACCESS_KEY_SALT || '');
    const digest = await sha256Hex(salt + trimmed);
    return digest === expectedHash;
  }

  async function initAuthGate() {
    if (!isGateEnabled()) {
      dom['auth-gate'].hidden = true;
      dom['app-shell'].hidden = false;
      dom['btn-lock-app'].hidden = true;
      loadBulletins({ forceRefresh: false });
      return;
    }

    dom['btn-lock-app'].hidden = false;
    const saved = readStoredAccessKey();
    if (saved && (await verifyAccessKey(saved))) {
      unlockApp(saved, { loadNow: true });
      return;
    }

    clearStoredAccessKey();
    showAuthGate('');
  }

  function showAuthGate(errorMessage) {
    dom['app-shell'].hidden = true;
    dom['auth-gate'].hidden = false;
    dom['auth-key-input'].value = '';
    dom['auth-key-input'].type = 'password';
    dom['btn-toggle-key-vis'].textContent = '顯示';

    if (errorMessage) {
      dom['auth-error'].textContent = errorMessage;
      dom['auth-error'].hidden = false;
    } else {
      dom['auth-error'].hidden = true;
    }

    setTimeout(() => {
      dom['auth-key-input'].focus();
    }, 60);
  }

  function unlockApp(key, { loadNow = true } = {}) {
    state.accessKey = key;
    dom['auth-gate'].hidden = true;
    dom['auth-error'].hidden = true;
    dom['app-shell'].hidden = false;
    if (loadNow) {
      loadBulletins({ forceRefresh: false });
    }
  }

  function lockApp({ showNotice = false, errorMessage = '' } = {}) {
    state.accessKey = '';
    state.events = [];
    state.activeEvent = null;
    clearStoredAccessKey();
    try {
      localStorage.removeItem(STORAGE_KEYS.CACHE);
    } catch (_) {}

    ['line-modal', 'detail-modal', 'pwa-modal', 'settings-modal'].forEach((id) => {
      if (dom[id] && !dom[id].hidden) closeModal(id);
    });

    showAuthGate(errorMessage);
    if (showNotice) {
      showToast('已鎖定公告並清除本機驗證狀態');
    }
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    const entered = dom['auth-key-input'].value.trim();
    if (!entered) {
      triggerAuthError('請輸入存取密碼');
      return;
    }

    dom['btn-auth-submit'].disabled = true;
    try {
      const ok = await verifyAccessKey(entered);
      if (!ok) {
        triggerAuthError('密碼不正確，請重新確認後輸入');
        return;
      }

      const remember = Boolean(dom['auth-remember-check'].checked);
      saveStoredAccessKey(entered, remember);
      unlockApp(entered, { loadNow: true });
    } finally {
      dom['btn-auth-submit'].disabled = false;
    }
  }

  function triggerAuthError(message) {
    dom['auth-error'].textContent = message;
    dom['auth-error'].hidden = false;
    const card = dom['auth-gate'].querySelector('.auth-card');
    if (card) {
      card.classList.remove('is-shaking');
      void card.offsetWidth;
      card.classList.add('is-shaking');
    }
    dom['auth-key-input'].select();
  }

  async function sha256Hex(message) {
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      const bytes = new TextEncoder().encode(message);
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    return sha256Fallback(message);
  }

  // 純 JS SHA-256 備援（供不支援 Web Crypto 的內嵌瀏覽器使用）
  function sha256Fallback(ascii) {
    const rightRotate = (value, amount) => (value >>> amount) | (value << (32 - amount));
    const maxWord = Math.pow(2, 32);
    let result = '';
    const words = [];
    const utf8 = unescape(encodeURIComponent(ascii));
    const bitLength = utf8.length * 8;
    const hash = [];
    const k = [];
    let primeCounter = 0;
    const isComposite = {};

    for (let candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
      }
    }

    const padded = utf8 + '\x80';
    let padStr = padded;
    while ((padStr.length % 64) !== 56) padStr += '\x00';
    for (let i = 0; i < padStr.length; i++) {
      const j = padStr.charCodeAt(i);
      words[i >> 2] |= j << (((3 - i) % 4) * 8);
    }
    words[words.length] = (bitLength / maxWord) | 0;
    words[words.length] = bitLength;

    for (let j = 0; j < words.length;) {
      const w = words.slice(j, (j += 16));
      const oldHash = hash.slice(0, 8);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15];
        const w2 = w[i - 2];
        const a = hash[0];
        const e = hash[4];
        const temp1 =
          hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] +
          (w[i] =
            i < 16
              ? w[i]
              : (w[i - 16] +
                  (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                  w[i - 7] +
                  (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
                0);
        const temp2 =
          (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((temp1 + temp2) | 0);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }

    for (let i = 0; i < 8; i++) {
      for (let j = 3; j + 1; j--) {
        const b = (hash[i] >> (j * 8)) & 255;
        result += (b < 16 ? '0' : '') + b.toString(16);
      }
    }
    return result;
  }

  /* ========================================================================
     資料讀取（Apps Script JSON ＋ 離線快取 ＋ 示範模式）
     ======================================================================== */

  function getEffectiveApiUrl() {
    try {
      const override = localStorage.getItem(STORAGE_KEYS.API_URL);
      if (override && override.trim()) return override.trim();
    } catch (_) {}
    return (CONFIG.API_URL || '').trim();
  }

  async function loadBulletins({ forceRefresh = false } = {}) {
    const apiUrl = getEffectiveApiUrl();
    dom['error-state'].hidden = true;
    dom['btn-refresh'].classList.add('is-loading');

    if (!apiUrl) {
      // 尚未填入 Apps Script 網址 -> 進入示範模式
      state.isDemo = true;
      state.fromOfflineCache = false;
      state.events = sortEvents(buildDemoEvents());
      state.updatedAt = new Date().toISOString();

      dom['loading-state'].hidden = true;
      dom['bulletin-list'].hidden = false;
      dom['btn-refresh'].classList.remove('is-loading');

      const dismissed = (() => {
        try { return sessionStorage.getItem(STORAGE_KEYS.BANNER_DISMISSED) === '1'; } catch (_) { return false; }
      })();
      dom['demo-banner'].hidden = dismissed;

      renderAll();
      checkDeepLinkOnLoad();
      return;
    }

    state.isDemo = false;
    dom['demo-banner'].hidden = true;

    // 先嘗試呈現本機快取，加快行動裝置開啟速度
    const cached = readCachedPayload();
    if (cached && !forceRefresh && state.events.length === 0) {
      state.events = sortEvents(cached.events || []);
      state.updatedAt = cached.updatedAt || null;
      state.fromOfflineCache = true;
      dom['loading-state'].hidden = true;
      dom['bulletin-list'].hidden = false;
      renderAll();
    } else if (state.events.length === 0) {
      dom['loading-state'].hidden = false;
      dom['bulletin-list'].hidden = true;
    }

    try {
      const url = new URL(apiUrl);
      if (state.accessKey) {
        url.searchParams.set('key', state.accessKey);
      }
      if (forceRefresh) {
        url.searchParams.set('refresh', '1');
      }

      const response = await fetch(url.toString(), {
        method: 'GET',
        cache: 'no-store',
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const payload = await response.json();
      if (payload && payload.authRequired) {
        lockApp({ errorMessage: payload.error || '後端存取密碼驗證失敗，請重新輸入。' });
        return;
      }

      if (!payload || payload.ok === false || !Array.isArray(payload.events)) {
        throw new Error((payload && payload.error) || '後端回傳格式不正確');
      }

      state.events = sortEvents(payload.events.map(normalizeClientEvent));
      state.updatedAt = payload.updatedAt || new Date().toISOString();
      state.fromOfflineCache = false;

      saveCachedPayload({
        updatedAt: state.updatedAt,
        events: state.events,
      });

      dom['loading-state'].hidden = true;
      dom['bulletin-list'].hidden = false;
      renderAll();
      checkDeepLinkOnLoad();

      if (forceRefresh) {
        showToast(`已同步最新公告（共 ${state.events.length} 則）`);
      }
    } catch (err) {
      dom['loading-state'].hidden = true;
      if (state.events.length > 0) {
        state.fromOfflineCache = true;
        renderSyncStatus();
        showToast('目前無法連線，已顯示最近一次快取公告');
      } else {
        dom['bulletin-list'].hidden = true;
        dom['empty-state'].hidden = true;
        dom['error-state'].hidden = false;
        dom['error-message'].textContent =
          `讀取失敗（${err.message || '網路錯誤'}）。請確認 Apps Script 網頁應用程式已部署為「所有人皆可存取」，且網址結尾為 /exec。`;
      }
    } finally {
      dom['btn-refresh'].classList.remove('is-loading');
    }
  }

  function normalizeClientEvent(ev) {
    return {
      id: String(ev.id || ''),
      title: String(ev.title || '（無標題公告）'),
      category: String(ev.category || '一般'),
      isPinned: Boolean(ev.isPinned),
      start: ev.start,
      end: ev.end || ev.start,
      isAllDay: Boolean(ev.isAllDay),
      location: String(ev.location || '').trim(),
      description: String(ev.description || ''),
      extractedUrls: Array.isArray(ev.extractedUrls) ? ev.extractedUrls : [],
    };
  }

  function sortEvents(list) {
    return [...list].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      const diff = new Date(a.start).getTime() - new Date(b.start).getTime();
      if (diff !== 0) return diff;
      return a.title.localeCompare(b.title, 'zh-Hant');
    });
  }

  function readCachedPayload() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CACHE);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveCachedPayload(payload) {
    try {
      localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify(payload));
    } catch (_) {}
  }

  /* ========================================================================
     篩選與畫面渲染
     ======================================================================== */

  function renderAll() {
    renderCategoryTabs();
    renderList();
    renderSyncStatus();
  }

  function getTimeFilteredEvents() {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    return state.events.filter((ev) => {
      const evStart = new Date(ev.start);
      const evEnd = getInclusiveEndDate(ev);

      if (state.timeScope === 'today') {
        return evStart <= endOfToday && evEnd >= startOfToday;
      }
      if (state.timeScope === 'upcoming') {
        return evEnd >= startOfToday;
      }
      if (state.timeScope === 'past') {
        return evEnd < startOfToday;
      }
      return true;
    });
  }

  function getFilteredEvents() {
    const q = state.searchQuery.toLowerCase();
    return getTimeFilteredEvents().filter((ev) => {
      if (state.category === 'pinned' && !ev.isPinned) return false;
      if (state.category !== 'all' && state.category !== 'pinned' && ev.category !== state.category) {
        return false;
      }
      if (!q) return true;
      const haystack = `${ev.title} ${ev.category} ${ev.location} ${ev.description}`.toLowerCase();
      return haystack.includes(q);
    });
  }

  function renderCategoryTabs() {
    const timeEvents = getTimeFilteredEvents();
    const counts = new Map();
    let pinnedCount = 0;

    timeEvents.forEach((ev) => {
      if (ev.isPinned) pinnedCount += 1;
      counts.set(ev.category, (counts.get(ev.category) || 0) + 1);
    });

    const preferred = Array.isArray(CONFIG.PREFERRED_CATEGORIES)
      ? CONFIG.PREFERRED_CATEGORIES
      : ['重要', '行政', '活動', '研習', '一般'];

    const dynamicCategories = Array.from(counts.keys()).sort((a, b) => {
      const ia = preferred.indexOf(a);
      const ib = preferred.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, 'zh-Hant');
    });

    const tabs = [
      { key: 'all', label: '全部', count: timeEvents.length },
    ];
    if (pinnedCount > 0) {
      tabs.push({ key: 'pinned', label: '置頂', count: pinnedCount });
    }
    dynamicCategories.forEach((cat) => {
      tabs.push({ key: cat, label: cat, count: counts.get(cat) });
    });

    // 若目前選取的分類在切換時間範圍後數量為 0，保持可點擊不跳走
    if (
      state.category !== 'all' &&
      state.category !== 'pinned' &&
      !dynamicCategories.includes(state.category)
    ) {
      tabs.push({ key: state.category, label: state.category, count: 0 });
    }

    dom['category-tabs'].innerHTML = '';
    tabs.forEach((tab) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cat-tab${state.category === tab.key ? ' active' : ''}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.category === tab.key));
      btn.innerHTML = `<span>${escapeHtml(tab.label)}</span><span class="cat-tab-count">${tab.count}</span>`;
      btn.addEventListener('click', () => {
        state.category = tab.key;
        renderCategoryTabs();
        renderList();
      });
      dom['category-tabs'].appendChild(btn);
    });
  }

  function renderList() {
    const filtered = getFilteredEvents();
    const total = state.events.length;

    dom['result-summary'].textContent =
      filtered.length === total
        ? `共 ${total} 則公告`
        : `顯示 ${filtered.length} / ${total} 則公告`;

    if (filtered.length === 0) {
      dom['bulletin-list'].hidden = true;
      dom['empty-state'].hidden = false;
      return;
    }

    dom['empty-state'].hidden = true;
    dom['bulletin-list'].hidden = false;
    dom['bulletin-list'].innerHTML = '';

    const frag = document.createDocumentFragment();
    filtered.forEach((ev) => {
      frag.appendChild(createBulletinCard(ev));
    });
    dom['bulletin-list'].appendChild(frag);
  }

  function createBulletinCard(ev) {
    const start = new Date(ev.start);
    const status = getEventTimeStatus(ev);
    const catColors = getCategoryStyle(ev.category);

    const card = document.createElement('article');
    card.className = `bulletin-card${ev.isPinned ? ' is-pinned' : ''}${status.kind === 'past' ? ' is-past' : ''}`;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `${ev.category}：${ev.title}`);

    const monthText = `${start.getMonth() + 1}月`;
    const dayText = String(start.getDate()).padStart(2, '0');
    const weekdayText = `週${WEEKDAYS[start.getDay()]}`;
    const timeShort = ev.isAllDay ? '全天' : formatTimeHm(start);

    const badgesHtml = [
      ev.isPinned ? '<span class="badge badge-pin">置頂</span>' : '',
      `<span class="badge" style="background:${catColors.bg};color:${catColors.fg}">${escapeHtml(ev.category)}</span>`,
      status.label ? `<span class="badge badge-status-${status.kind}">${escapeHtml(status.label)}</span>` : '',
      ev.location ? `<span class="badge badge-location">📍 ${escapeHtml(ev.location)}</span>` : '',
    ].filter(Boolean).join('');

    const excerptText = ev.description
      ? ev.description.replace(/\n{2,}/g, '\n')
      : '（無詳細說明內容）';

    const linkCountHtml = ev.extractedUrls.length > 0
      ? `<span class="indicator-pill">🔗 ${ev.extractedUrls.length} 個相關連結</span>`
      : '';

    const multiDayHint = isMultiDay(ev)
      ? `<span>${escapeHtml(formatDateRangeShort(ev))}</span>`
      : '';

    card.innerHTML = `
      <div class="card-date-col" aria-hidden="true">
        <span class="date-month">${monthText}</span>
        <span class="date-day">${dayText}</span>
        <span class="date-weekday">${weekdayText}</span>
        <span class="date-time">${escapeHtml(timeShort)}</span>
      </div>

      <div class="card-main">
        <div class="badge-row">${badgesHtml}</div>
        <h2 class="card-title">${escapeHtml(ev.title)}</h2>
        <p class="card-excerpt">${escapeHtml(excerptText)}</p>
        <div class="card-footer">
          <div class="card-indicators">
            ${linkCountHtml}
            ${multiDayHint}
          </div>
          <div class="card-actions">
            <button type="button" class="btn btn-line-subtle btn-sm js-quick-line" aria-label="分享到 LINE">
              LINE 分享
            </button>
            <button type="button" class="btn btn-secondary btn-sm js-open-detail">
              閱讀全文
            </button>
          </div>
        </div>
      </div>
    `;

    const openDetail = () => openDetailModal(ev);

    card.addEventListener('click', (e) => {
      if (e.target.closest('.js-quick-line')) {
        e.stopPropagation();
        openLineShareModal(ev);
        return;
      }
      openDetail();
    });

    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDetail();
      }
    });

    return card;
  }

  function renderSyncStatus() {
    if (state.isDemo) {
      dom['sync-status'].textContent = '示範資料模式';
      return;
    }
    if (!state.updatedAt) {
      dom['sync-status'].textContent = '';
      return;
    }
    const d = new Date(state.updatedAt);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    dom['sync-status'].textContent = state.fromOfflineCache
      ? `離線快取（${hh}:${mm}）`
      : `最後同步 ${hh}:${mm}`;
  }

  /* ========================================================================
     公告全文閱讀視窗與深層連結
     ======================================================================== */

  function openDetailModal(ev) {
    state.activeEvent = ev;
    const catColors = getCategoryStyle(ev.category);
    const status = getEventTimeStatus(ev);

    dom['detail-badges'].innerHTML = [
      ev.isPinned ? '<span class="badge badge-pin">置頂</span>' : '',
      `<span class="badge" style="background:${catColors.bg};color:${catColors.fg}">${escapeHtml(ev.category)}</span>`,
      status.label ? `<span class="badge badge-status-${status.kind}">${escapeHtml(status.label)}</span>` : '',
    ].filter(Boolean).join('');

    dom['detail-title'].textContent = ev.title;
    dom['detail-datetime'].textContent = formatFullDateTimeRange(ev);

    if (ev.location) {
      dom['detail-location-row'].hidden = false;
      dom['detail-location'].textContent = ev.location;
    } else {
      dom['detail-location-row'].hidden = true;
    }

    // 保留長文換行並自動將內文中的網址轉成安全超連結
    if (ev.description && ev.description.trim()) {
      dom['detail-description'].classList.remove('detail-description-empty');
      dom['detail-description'].innerHTML = linkifySafeText(ev.description);
    } else {
      dom['detail-description'].classList.add('detail-description-empty');
      dom['detail-description'].textContent = '此公告未填寫額外說明內文。';
    }

    // 相關連結（extractedUrls）卡片清單
    if (ev.extractedUrls && ev.extractedUrls.length > 0) {
      dom['detail-urls-section'].hidden = false;
      dom['detail-urls-count'].textContent = String(ev.extractedUrls.length);
      dom['detail-urls-list'].innerHTML = '';

      ev.extractedUrls.forEach((rawUrl) => {
        const li = document.createElement('li');
        li.className = 'url-card';

        let hostLabel = rawUrl;
        try {
          const parsed = new URL(rawUrl);
          hostLabel = parsed.hostname.replace(/^www\./, '');
        } catch (_) {}

        li.innerHTML = `
          <a href="${escapeAttr(rawUrl)}" target="_blank" rel="noopener noreferrer" class="url-card-link">
            <span class="url-card-host">${escapeHtml(hostLabel)} ↗</span>
            <span class="url-card-href">${escapeHtml(rawUrl)}</span>
          </a>
          <button type="button" class="btn btn-secondary btn-sm js-copy-url">複製</button>
        `;

        li.querySelector('.js-copy-url').addEventListener('click', () => {
          copyToClipboard(rawUrl, '已複製連結網址');
        });

        dom['detail-urls-list'].appendChild(li);
      });
    } else {
      dom['detail-urls-section'].hidden = true;
    }

    updateUrlParamId(ev.id);
    openModal('detail-modal');
  }

  function checkDeepLinkOnLoad() {
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get('id');
    if (!targetId) return;
    const found = state.events.find((ev) => ev.id === targetId);
    if (found && dom['detail-modal'].hidden) {
      openDetailModal(found);
    }
  }

  function updateUrlParamId(eventId) {
    try {
      const url = new URL(window.location.href);
      if (eventId) {
        url.searchParams.set('id', eventId);
      } else {
        url.searchParams.delete('id');
      }
      window.history.replaceState(null, '', url.toString());
    } catch (_) {}
  }

  function buildEventDeepLink(ev) {
    const url = new URL(window.location.href);
    url.hash = '';
    url.searchParams.set('id', ev.id);
    return url.toString();
  }

  /* ========================================================================
     LINE 雙模式分享（模式一：精簡連結 / 模式二：完整純文字）
     ======================================================================== */

  function openLineShareModal(ev) {
    state.activeEvent = ev;
    state.shareMode = 'link';
    updateLineModalPreview();
    openModal('line-modal');
  }

  function updateLineModalPreview() {
    if (!state.activeEvent) return;

    const isLinkMode = state.shareMode === 'link';
    dom['mode-btn-link'].classList.toggle('active', isLinkMode);
    dom['mode-btn-link'].setAttribute('aria-selected', String(isLinkMode));
    dom['mode-btn-text'].classList.toggle('active', !isLinkMode);
    dom['mode-btn-text'].setAttribute('aria-selected', String(!isLinkMode));

    dom['line-preview-text'].value = buildLineMessage(state.activeEvent, state.shareMode);
    updateLineCharState();
  }

  function updateLineCharState() {
    const text = dom['line-preview-text'].value;
    const len = text.length;
    const safeLimit = Number(CONFIG.LINE_SHARE_SAFE_CHARS) || 1000;
    const isTooLong = len > safeLimit;

    dom['line-char-count'].textContent = `${len} 字`;
    dom['line-length-warning'].hidden = !isTooLong;
    dom['btn-line-copy-open'].hidden = !isTooLong;
  }

  function buildLineMessage(ev, mode) {
    const pinPrefix = ev.isPinned ? '📌 ' : '';
    const header = `${pinPrefix}【${ev.category}】${ev.title}`;
    const timeLine = `時間：${formatFullDateTimeRange(ev)}`;
    const locLine = ev.location ? `地點：${ev.location}` : '';
    const pageUrl = buildEventDeepLink(ev);

    if (mode === 'link') {
      const lines = [header, timeLine];
      if (locLine) lines.push(locLine);

      // 若內文簡短可附 1 行精要預覽，幫助群組成員快速了解主題
      if (ev.description && ev.description.trim()) {
        const firstLine = ev.description.trim().split('\n').find((l) => l.trim()) || '';
        if (firstLine) {
          const summary = firstLine.length > 52 ? `${firstLine.slice(0, 52)}…` : firstLine;
          lines.push(`摘要：${summary}`);
        }
      }

      lines.push('', '查看完整公告與相關連結：', pageUrl);
      return lines.join('\n');
    }

    // 模式二：完整純文字
    const lines = [header, timeLine];
    if (locLine) lines.push(locLine);
    lines.push('──────────────');

    if (ev.description && ev.description.trim()) {
      lines.push(ev.description.trim());
    } else {
      lines.push('（無詳細說明）');
    }

    if (ev.extractedUrls && ev.extractedUrls.length > 0) {
      // 若內文已包含所有網址仍附上整理清單方便點擊
      lines.push('', '【相關連結整理】');
      ev.extractedUrls.forEach((u, idx) => {
        lines.push(`${idx + 1}. ${u}`);
      });
    }

    lines.push('', `公告網頁：${pageUrl}`);
    return lines.join('\n');
  }

  function openLineShareUrl(text, ev) {
    const maxDirectChars = 1400;
    let payloadText = text;
    if (payloadText.length > maxDirectChars) {
      const link = ev ? buildEventDeepLink(ev) : window.location.href;
      payloadText = `${payloadText.slice(0, maxDirectChars - 80)}\n…（內文過長已精簡，全文請見網頁）\n${link}`;
      showToast('內文超過 LINE 網址長度上限，已自動精簡並附上網頁連結');
    }

    const shareUrl = `https://line.me/R/share?text=${encodeURIComponent(payloadText)}`;
    window.open(shareUrl, '_blank', 'noopener,noreferrer');
  }

  /* ========================================================================
     PWA 安裝與 Service Worker 註冊
     ======================================================================== */

  function setupPwa() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      dom['pwa-native-box'].hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      dom['pwa-native-box'].hidden = true;
      dom['pwa-installed-box'].hidden = false;
      showToast('已成功安裝到主畫面！');
    });
  }

  function isRunningStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  function openPwaModal() {
    const standalone = isRunningStandalone();
    dom['pwa-installed-box'].hidden = !standalone;
    dom['pwa-native-box'].hidden = standalone || !state.deferredInstallPrompt;
    openModal('pwa-modal');
  }

  async function triggerNativePwaInstall() {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const choice = await state.deferredInstallPrompt.userChoice;
    if (choice && choice.outcome === 'accepted') {
      closeModal('pwa-modal');
    }
    state.deferredInstallPrompt = null;
    dom['pwa-native-box'].hidden = true;
  }

  function openSettingsModal() {
    dom['input-api-url'].value = getEffectiveApiUrl();
    openModal('settings-modal');
  }

  /* ========================================================================
     ICS 行事曆檔案匯出
     ======================================================================== */

  function downloadIcs(ev) {
    const start = new Date(ev.start);
    const end = new Date(ev.end || ev.start);
    const stamp = formatIcsUtc(new Date());

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Calendar Bulletin//TW',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      `UID:${escapeIcsText(ev.id)}@calendar-bulletin`,
      `DTSTAMP:${stamp}`,
    ];

    if (ev.isAllDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatIcsLocalDate(start)}`);
      lines.push(`DTEND;VALUE=DATE:${formatIcsLocalDate(end)}`);
    } else {
      lines.push(`DTSTART:${formatIcsUtc(start)}`);
      lines.push(`DTEND:${formatIcsUtc(end)}`);
    }

    lines.push(`SUMMARY:${escapeIcsText(`[${ev.category}] ${ev.title}`)}`);
    if (ev.location) {
      lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    }
    const descWithLink = [ev.description, '', `公告連結：${buildEventDeepLink(ev)}`]
      .filter(Boolean)
      .join('\n');
    lines.push(`DESCRIPTION:${escapeIcsText(descWithLink)}`);
    lines.push('END:VEVENT', 'END:VCALENDAR');

    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${ev.title.slice(0, 24).replace(/[\\/:*?"<>|]/g, '_') || 'bulletin'}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    showToast('已下載 .ics 行事曆檔案');
  }

  function formatIcsUtc(d) {
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }

  function formatIcsLocalDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}${m}${day}`;
  }

  function escapeIcsText(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  /* ========================================================================
     日期時間格式化與工具函式
     ======================================================================== */

  function getInclusiveEndDate(ev) {
    const start = new Date(ev.start);
    const end = new Date(ev.end || ev.start);
    if (ev.isAllDay && end.getTime() > start.getTime()) {
      return new Date(end.getTime() - 1000);
    }
    return end;
  }

  function isSameDay(a, b) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  function isMultiDay(ev) {
    return !isSameDay(new Date(ev.start), getInclusiveEndDate(ev));
  }

  function formatTimeHm(d) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function formatDateYmdW(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}/${m}/${day}（${WEEKDAYS[d.getDay()]}）`;
  }

  function formatDateRangeShort(ev) {
    const s = new Date(ev.start);
    const e = getInclusiveEndDate(ev);
    return `${s.getMonth() + 1}/${s.getDate()} – ${e.getMonth() + 1}/${e.getDate()}`;
  }

  function formatFullDateTimeRange(ev) {
    const start = new Date(ev.start);
    const end = getInclusiveEndDate(ev);

    if (ev.isAllDay) {
      if (isSameDay(start, end)) {
        return `${formatDateYmdW(start)} 全天`;
      }
      return `${formatDateYmdW(start)} ～ ${formatDateYmdW(end)}（全天）`;
    }

    if (isSameDay(start, end)) {
      return `${formatDateYmdW(start)} ${formatTimeHm(start)} – ${formatTimeHm(end)}`;
    }
    return `${formatDateYmdW(start)} ${formatTimeHm(start)} ～ ${formatDateYmdW(end)} ${formatTimeHm(end)}`;
  }

  function getEventTimeStatus(ev) {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const tomorrowEnd = new Date(todayEnd.getTime() + 24 * 60 * 60 * 1000);

    const start = new Date(ev.start);
    const end = getInclusiveEndDate(ev);

    if (end < todayStart) {
      return { kind: 'past', label: '已結束' };
    }
    if (start <= todayEnd && end >= todayStart) {
      return { kind: 'today', label: '今天' };
    }
    if (start > todayEnd && start <= tomorrowEnd) {
      return { kind: 'soon', label: '明天' };
    }
    return { kind: 'future', label: '' };
  }

  function getCategoryStyle(category) {
    if (CATEGORY_PALETTE[category]) {
      return CATEGORY_PALETTE[category];
    }
    let hash = 0;
    for (let i = 0; i < category.length; i++) {
      hash = (hash * 31 + category.charCodeAt(i)) >>> 0;
    }
    return FALLBACK_PALETTES[hash % FALLBACK_PALETTES.length];
  }

  function openModal(id) {
    dom[id].hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    dom[id].hidden = true;
    if (id === 'detail-modal') {
      updateUrlParamId(null);
    }
    const anyOpen = ['detail-modal', 'line-modal', 'pwa-modal', 'settings-modal'].some(
      (modalId) => !dom[modalId].hidden
    );
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  async function copyToClipboard(text, successMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(successMsg || '已複製到剪貼簿');
    } catch (_) {
      showToast('複製失敗，請手動選取複製');
    }
  }

  function showToast(message) {
    dom['toast'].textContent = message;
    dom['toast'].hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      dom['toast'].hidden = true;
    }, 2800);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  function linkifySafeText(raw) {
    const escaped = escapeHtml(raw);
    const urlRegex = /(https?:\/\/[^\s<>"'「」『』【】（）()，。、；：！？]+)/gi;
    return escaped.replace(urlRegex, (matched) => {
      let clean = matched;
      let trailing = '';
      while (/[.,;:!?]$/.test(clean)) {
        trailing = clean.slice(-1) + trailing;
        clean = clean.slice(0, -1);
      }
      return `<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${trailing}`;
    });
  }

  /* ========================================================================
     內建示範資料（僅於尚未設定 API_URL 時顯示）
     ======================================================================== */

  function buildDemoEvents() {
    const now = new Date();
    const dayMs = 24 * 60 * 60 * 1000;

    function localIsoDay(offsetDays, hours = 0, minutes = 0) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, hours, minutes, 0);
      const tzMin = -d.getTimezoneOffset();
      const sign = tzMin >= 0 ? '+' : '-';
      const abs = Math.abs(tzMin);
      const offH = String(Math.floor(abs / 60)).padStart(2, '0');
      const offM = String(abs % 60).padStart(2, '0');
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const da = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${y}-${mo}-${da}T${hh}:${mm}:00${sign}${offH}:${offM}`;
    }

    return [
      {
        id: 'demo-pinned-welcome',
        title: '資訊公告網頁系統正式啟用與發文格式說明',
        category: '重要',
        isPinned: true,
        start: localIsoDay(0, 0, 0),
        end: localIsoDay(1, 0, 0),
        isAllDay: true,
        location: '線上公告系統',
        description:
          '歡迎使用「日曆公告網頁系統」！\n\n' +
          '本系統直接以 Google 日曆作為後台，您只要在「資訊公告專用日曆」新增或修改活動，公告網頁就會自動同步更新。\n\n' +
          '【標題分類寫法】\n' +
          '1. 在標題開頭加上 [行政]、[重要]、[活動]、[研習] 等分類標籤，系統會自動分類。\n' +
          '2. 加上 [置頂]（例如：[置頂][重要] 標題），該則公告會優先置頂顯示。\n' +
          '3. 未加分類前綴的活動，系統會預設歸類為「一般」。\n\n' +
          '【長文與網址功能】\n' +
          '說明欄完整支援長文分段與自動網址萃取，網頁下方會整理成可直接點擊的連結卡片。\n\n' +
          '公告網頁：https://momoaiuke.github.io/calendar-bulletin/\n' +
          '程式碼與部署說明：https://github.com/momoaiuke/calendar-bulletin',
        extractedUrls: [
          'https://momoaiuke.github.io/calendar-bulletin/',
          'https://github.com/momoaiuke/calendar-bulletin',
        ],
      },
      {
        id: 'demo-admin-meeting',
        title: '115學年度第一學期期末行政會議通知',
        category: '行政',
        isPinned: false,
        start: localIsoDay(6, 9, 0),
        end: localIsoDay(6, 11, 0),
        isAllDay: false,
        location: '行政大樓二樓會議室',
        description:
          '請各處室同仁準時出席本次期末行政會議，並於會議前一日完成業務報告上傳。\n\n' +
          '【會議議程】\n' +
          '一、上次會議決議事項追蹤\n' +
          '二、各處室期末重點工作報告\n' +
          '三、寒假期間校園安全與值勤排班確認\n' +
          '四、臨時動議\n\n' +
          '請自備環保杯，相關參考資料可先於線上查閱：\n' +
          'https://calendar.google.com/',
        extractedUrls: ['https://calendar.google.com/'],
      },
      {
        id: 'demo-workshop',
        title: '數位工具與 AI 輔助行政效能實作工作坊',
        category: '研習',
        isPinned: false,
        start: localIsoDay(14, 13, 30),
        end: localIsoDay(14, 16, 30),
        isAllDay: false,
        location: '資訊教室 A',
        description:
          '本次研習將示範如何結合 Google Workspace、Apps Script 與網頁公告系統，打造高效率的數位資訊傳遞流程。\n\n' +
          '【研習須知】\n' +
          '・請攜帶個人筆電或平板\n' +
          '・全程參與者核發研習時數 3 小時\n' +
          '・歡迎事先準備日常行政流程問題於現場交流\n\n' +
          '線上報名與課程大綱：\n' +
          'https://github.com/momoaiuke/calendar-bulletin#readme',
        extractedUrls: ['https://github.com/momoaiuke/calendar-bulletin#readme'],
      },
      {
        id: 'demo-past-notice',
        title: '上週校務資料彙整表單已開放補填',
        category: '一般',
        isPinned: false,
        start: new Date(now.getTime() - 2 * dayMs).toISOString(),
        end: new Date(now.getTime() - 2 * dayMs + 2 * 60 * 60 * 1000).toISOString(),
        isAllDay: false,
        location: '',
        description: '尚未完成上週校務資料彙整填報的同仁，請於本週五下班前補填完畢，感謝配合。',
        extractedUrls: [],
      },
    ];
  }

  document.addEventListener('DOMContentLoaded', init);
})();
