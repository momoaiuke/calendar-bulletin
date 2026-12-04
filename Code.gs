/**
 * 日曆公告網頁系統 — Google Apps Script 後端 (Code.gs)
 *
 * 功能：
 * 1. 讀取指定 Google 日曆「7 天前」至「未來 90 天」內所有活動。
 * 2. 支援存取密鑰驗證（ACCESS_KEY / 指令碼屬性），未提供正確密鑰時拒絕回傳公告資料。
 * 3. 自動解析標題中的 [置頂]（或 【置頂】）與 [分類名稱]（或 【分類名稱】）前綴；
 *    無分類前綴時預設為「一般」。
 * 4. 完整保留說明欄（description）長文換行與分段，同時處理 Google 日曆富文本 HTML，
 *    並自動萃取所有超連結至 extractedUrls 陣列（去重、清理尾端標點）。
 * 5. 依置頂優先、再依開始時間由近到遠排序，回傳標準 JSON（不外洩日曆 ID 與參與者信箱）。
 *
 * 部署方式：
 * 1. 前往 https://script.google.com/ 建立或開啟專案，貼上本檔全部內容。
 * 2. 填入下方 CONFIG.CALENDAR_ID 與 CONFIG.ACCESS_KEY（或設於「專案設定 → 指令碼屬性」）。
 * 3. 點選右上角「部署」→「管理部署作業」→ 編輯並選「新版本」→ 點選「部署」。
 */

const CONFIG = {
  // 專屬公告 Google 日曆 ID（亦可在 Apps Script「專案設定 → 指令碼屬性」新增 CALENDAR_ID）
  CALENDAR_ID: '請填入您的專屬公告日曆ID',

  // 存取密鑰／入口密碼（留空字串 '' 表示不啟用後端密碼驗證；亦可設於指令碼屬性 ACCESS_KEY）
  ACCESS_KEY: '',

  // 讀取時間範圍：7 天前 ～ 未來 90 天
  DAYS_BEFORE: 7,
  DAYS_AFTER: 90,

  // 預設分類名稱
  DEFAULT_CATEGORY: '一般',

  // 伺服器端快取秒數（前端帶 ?refresh=1 可強制略過快取）
  CACHE_SECONDS: 60,
  CACHE_KEY: 'CALENDAR_BULLETIN_EVENTS_V2',
};

/**
 * 讀取設定值（優先讀取 Apps Script 指令碼屬性，其次使用 CONFIG 預設值）
 */
function getRuntimeSetting(propName, fallbackValue) {
  try {
    const val = PropertiesService.getScriptProperties().getProperty(propName);
    if (val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  } catch (ignore) {
    // 非 Apps Script 環境（例如本機測試）略過
  }
  return String(fallbackValue || '').trim();
}

/**
 * Web App GET 入口
 * 支援參數：
 *   - key=       存取密鑰（當後端有設定 ACCESS_KEY 時必填）
 *   - refresh=1  強制略過快取重新讀取日曆
 *   - callback=  可選 JSONP 回呼函式名稱
 */
function doGet(e) {
  const params = (e && e.parameter) ? e.parameter : {};
  const forceRefresh = params.refresh === '1' || params.refresh === 'true';
  const callback = sanitizeCallbackName(params.callback);

  // 伺服器端存取密鑰驗證
  const expectedKey = getRuntimeSetting('ACCESS_KEY', CONFIG.ACCESS_KEY);
  if (expectedKey) {
    const providedKey = String(params.key || '').trim();
    if (!timingSafeEqual(providedKey, expectedKey)) {
      return buildJsonResponse(
        {
          ok: false,
          authRequired: true,
          error: '存取密碼不正確或尚未輸入，請重新驗證。',
          updatedAt: new Date().toISOString(),
          events: [],
        },
        callback
      );
    }
  }

  try {
    const payload = getBulletinPayload(forceRefresh);
    return buildJsonResponse(payload, callback);
  } catch (err) {
    const errorPayload = {
      ok: false,
      error: err && err.message ? err.message : String(err),
      updatedAt: new Date().toISOString(),
      events: [],
    };
    return buildJsonResponse(errorPayload, callback);
  }
}

/**
 * 常數時間字串比對，降低時序探測風險
 */
function timingSafeEqual(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  const len = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < len; i++) {
    diff |= (strA.charCodeAt(i) || 0) ^ (strB.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/**
 * 取得公告 JSON 資料（含快取）
 */
function getBulletinPayload(forceRefresh) {
  const cache = CacheService.getScriptCache();

  if (!forceRefresh && CONFIG.CACHE_SECONDS > 0) {
    const cached = cache.get(CONFIG.CACHE_KEY);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch (ignore) {
        // 快取格式異常時重新讀取
      }
    }
  }

  const calendarId = getRuntimeSetting('CALENDAR_ID', CONFIG.CALENDAR_ID);
  if (!calendarId || calendarId === '請填入您的專屬公告日曆ID') {
    throw new Error('尚未設定專屬日曆 ID，請於 Code.gs 或指令碼屬性填入 CALENDAR_ID。');
  }

  let calendar = CalendarApp.getCalendarById(calendarId);
  if (!calendar) {
    try {
      calendar = CalendarApp.subscribeToCalendar(calendarId);
    } catch (ignore) {}
  }
  if (!calendar) {
    const byName = CalendarApp.getOwnedCalendarsByName('資訊公告專用日曆');
    if (byName && byName.length > 0) {
      calendar = byName[0];
    }
  }
  if (!calendar) {
    throw new Error(
      '找不到指定的 Google 日曆，請確認 CALENDAR_ID 正確且 Apps Script 執行帳號為該日曆擁有者。'
    );
  }

  const timeZone = calendar.getTimeZone() || Session.getScriptTimeZone() || 'Asia/Taipei';
  const now = new Date();

  const rangeStart = new Date(now.getTime() - CONFIG.DAYS_BEFORE * 24 * 60 * 60 * 1000);
  rangeStart.setHours(0, 0, 0, 0);

  const rangeEnd = new Date(now.getTime() + CONFIG.DAYS_AFTER * 24 * 60 * 60 * 1000);
  rangeEnd.setHours(23, 59, 59, 999);

  const rawEvents = calendar.getEvents(rangeStart, rangeEnd);

  const events = rawEvents.map(function (ev) {
    return serializeEvent(ev, timeZone);
  });

  // 排序：置頂優先，其次依開始時間升冪排序；同時間再依標題穩定排序
  events.sort(function (a, b) {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    const startDiff = new Date(a.start).getTime() - new Date(b.start).getTime();
    if (startDiff !== 0) {
      return startDiff;
    }
    return a.title.localeCompare(b.title, 'zh-Hant');
  });

  const payload = {
    ok: true,
    calendarName: calendar.getName(),
    timezone: timeZone,
    updatedAt: formatIsoDate(now, timeZone),
    range: {
      from: formatIsoDate(rangeStart, timeZone),
      to: formatIsoDate(rangeEnd, timeZone),
      daysBefore: CONFIG.DAYS_BEFORE,
      daysAfter: CONFIG.DAYS_AFTER,
    },
    count: events.length,
    events: events,
  };

  if (CONFIG.CACHE_SECONDS > 0) {
    try {
      const serialized = JSON.stringify(payload);
      if (serialized.length < 95000) {
        cache.put(CONFIG.CACHE_KEY, serialized, CONFIG.CACHE_SECONDS);
      }
    } catch (ignore) {
      // 快取寫入失敗不影響主流程
    }
  }

  return payload;
}

/**
 * 將單一 CalendarEvent 轉換為前端所需 JSON 物件
 */
function serializeEvent(ev, timeZone) {
  const rawTitle = (ev.getTitle() || '').trim();
  const parsed = parseTitleMeta(rawTitle);

  const isAllDay = ev.isAllDayEvent();
  const startDate = isAllDay ? ev.getAllDayStartDate() : ev.getStartTime();
  const endDate = isAllDay ? ev.getAllDayEndDate() : ev.getEndTime();

  const rawDescription = ev.getDescription() || '';
  const extractedUrls = extractUrls(rawDescription);
  const cleanDescription = normalizeDescription(rawDescription);

  const baseId = (ev.getId() || '').replace(/@google\.com$/i, '');
  const instanceStamp = Utilities.formatDate(startDate, timeZone, 'yyyyMMddHHmm');
  const uniqueId = ev.isRecurringEvent() ? baseId + '_' + instanceStamp : baseId;

  return {
    id: uniqueId,
    title: parsed.title || '（無標題公告）',
    category: parsed.category,
    isPinned: parsed.isPinned,
    start: formatIsoDate(startDate, timeZone),
    end: formatIsoDate(endDate, timeZone),
    isAllDay: isAllDay,
    location: (ev.getLocation() || '').trim(),
    description: cleanDescription,
    extractedUrls: extractedUrls,
  };
}

/**
 * 解析標題前綴：
 * - 支援半形 [置頂] / [分類] 與全形 【置頂】 / 【分類】
 * - 支援任意順序，例如 "[置頂][重要] 標題" 或 "[重要][置頂] 標題"
 * - 沒有分類前綴時預設為「一般」
 */
function parseTitleMeta(rawTitle) {
  let working = String(rawTitle || '').trim();
  let isPinned = false;
  let category = '';

  const pinRegex = /[\[\【]\s*置頂\s*[\]\】]/g;
  if (pinRegex.test(working)) {
    isPinned = true;
    working = working.replace(pinRegex, '').trim();
  }

  const catMatch = working.match(/^[\[\【]\s*([^\]\】]{1,20}?)\s*[\]\】]\s*/);
  if (catMatch) {
    category = catMatch[1].trim();
    working = working.slice(catMatch[0].length).trim();
  }

  if (!isPinned && pinRegex.test(working)) {
    isPinned = true;
    working = working.replace(pinRegex, '').trim();
  }

  return {
    title: working,
    category: category || CONFIG.DEFAULT_CATEGORY,
    isPinned: isPinned,
  };
}

/**
 * 保留長文段落與換行，同時將 Google 日曆編輯器自動插入的 HTML 標籤轉回純淨可讀內文
 */
function normalizeDescription(raw) {
  if (!raw) return '';

  let text = String(raw);
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const looksLikeHtml = /<\/?(?:p|div|br|a|ul|ol|li|b|strong|i|em|u|span|font|h[1-6]|blockquote)\b/i.test(text);

  if (looksLikeHtml) {
    text = text.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, function (_, href, label) {
      const cleanHref = decodeHtmlEntities(href).trim();
      const cleanLabel = decodeHtmlEntities(stripHtmlTags(label)).trim();
      if (!cleanLabel || cleanLabel === cleanHref) {
        return cleanHref;
      }
      if (cleanLabel.indexOf('http://') === 0 || cleanLabel.indexOf('https://') === 0) {
        return cleanHref;
      }
      return cleanLabel + ' (' + cleanHref + ')';
    });

    text = text
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|blockquote)>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '・')
      .replace(/<\/li>/gi, '\n')
      .replace(/<\/(ul|ol)>/gi, '\n');

    text = stripHtmlTags(text);
    text = decodeHtmlEntities(text);
  }

  text = text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();

  return text;
}

/**
 * 自動萃取所有網址（涵蓋 HTML <a href="..."> 與純文字 http/https 連結）
 */
function extractUrls(raw) {
  if (!raw) return [];

  const source = String(raw);
  const seen = {};
  const urls = [];

  function addUrl(candidate) {
    if (!candidate) return;
    let url = decodeHtmlEntities(String(candidate)).trim();
    url = trimTrailingPunctuation(url);
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return;
    if (!seen[url]) {
      seen[url] = true;
      urls.push(url);
    }
  }

  const hrefRegex = /href=["'](https?:\/\/[^"']+)["']/gi;
  let match;
  while ((match = hrefRegex.exec(source)) !== null) {
    addUrl(match[1]);
  }

  const plain = decodeHtmlEntities(stripHtmlTags(source.replace(/<br\s*\/?>/gi, '\n')));
  const plainUrlRegex = /https?:\/\/[^\s<>"'「」『』【】（）()，。、；：！？]+(?:\([^\s<>()]*\)[^\s<>"'「」『』【】（）()，。、；：！？]*)*/gi;
  while ((match = plainUrlRegex.exec(plain)) !== null) {
    addUrl(match[0]);
  }

  return urls;
}

function trimTrailingPunctuation(url) {
  let cleaned = url;
  const trailingJunk = /[.,;:!?'"]+$/;
  while (trailingJunk.test(cleaned)) {
    cleaned = cleaned.replace(trailingJunk, '');
  }
  while (cleaned.endsWith(')') && countChar(cleaned, ')') > countChar(cleaned, '(')) {
    cleaned = cleaned.slice(0, -1);
  }
  while (cleaned.endsWith(']') && countChar(cleaned, ']') > countChar(cleaned, '[')) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

function countChar(str, ch) {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str.charAt(i) === ch) count++;
  }
  return count;
}

function stripHtmlTags(html) {
  return String(html || '').replace(/<[^>]+>/g, '');
}

function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, function (_, num) {
      return String.fromCharCode(parseInt(num, 10));
    });
}

function formatIsoDate(date, timeZone) {
  return Utilities.formatDate(date, timeZone, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function sanitizeCallbackName(name) {
  if (!name) return '';
  const trimmed = String(name).trim();
  return /^[a-zA-Z_$][0-9a-zA-Z_$.]{0,60}$/.test(trimmed) ? trimmed : '';
}

function buildJsonResponse(payload, callback) {
  const json = JSON.stringify(payload);
  if (callback) {
    return ContentService
      .createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 測試函式：可在 Apps Script 編輯器直接執行，確認執行帳號、日曆讀取與 JSON 輸出正常
 * （此函式僅供編輯器手動測試，不會對外公開）
 */
function testGetBulletin() {
  Logger.log('目前執行帳號：' + Session.getEffectiveUser().getEmail());
  const calId = getRuntimeSetting('CALENDAR_ID', CONFIG.CALENDAR_ID);
  Logger.log('設定的 CALENDAR_ID 長度：' + calId.length + '，開頭：' + calId.slice(0, 12) + '，結尾：' + calId.slice(-26));
  const allCals = CalendarApp.getAllCalendars();
  Logger.log('此帳號可存取的日曆數：' + allCals.length);
  allCals.forEach(function (c) {
    Logger.log('  - ' + c.getName() + ' | ' + c.getId());
  });

  const data = getBulletinPayload(true);
  Logger.log('日曆名稱：' + data.calendarName);
  Logger.log('公告筆數：' + data.count);
  Logger.log(JSON.stringify(data, null, 2));
}
