/**
 * 日曆公告網頁系統 — Google Apps Script 後端 (Code.gs)
 *
 * 功能：
 * 1. 讀取指定 Google 日曆「7 天前」至「未來 90 天」內所有活動。
 * 2. 自動解析標題中的 [置頂]（或 【置頂】）與 [分類名稱]（或 【分類名稱】）前綴；
 *    無分類前綴時預設為「一般」。
 * 3. 完整保留說明欄（description）長文換行與分段，同時處理 Google 日曆富文本 HTML，
 *    並自動萃取所有超連結至 extractedUrls 陣列（去重、清理尾端標點）。
 * 4. 依置頂優先、再依開始時間由近到遠排序，回傳標準 JSON（另支援 JSONP ?callback=）。
 *
 * 部署方式：
 * 1. 前往 https://script.google.com/ 建立新專案，貼上本檔全部內容並儲存。
 * 2. 點選右上角「部署」→「新增部署作業」→ 類型選擇「網頁應用程式」。
 * 3. 「執行身分」選「我」，「誰可以存取」選「所有人」，點選「部署」。
 * 4. 複製產生的網頁應用程式網址（結尾為 /exec），貼入前端 config.js 的 API_URL。
 */

const CONFIG = {
  // 專屬公告 Google 日曆 ID（資訊公告專用日曆）
  CALENDAR_ID: 'c_af1e049cbb22136945b2591950b320633380ac77262b624ffbb450cb6e1ac5df@group.calendar.google.com',
  // 讀取時間範圍：7 天前 ～ 未來 90 天
  DAYS_BEFORE: 7,
  DAYS_AFTER: 90,
  // 預設分類名稱
  DEFAULT_CATEGORY: '一般',
  // 伺服器端快取秒數（可降低日曆讀取配額消耗；前端帶 ?refresh=1 可強制略過快取）
  CACHE_SECONDS: 60,
  CACHE_KEY: 'CALENDAR_BULLETIN_EVENTS_V1',
};

/**
 * Web App GET 入口
 * 支援參數：
 *   - refresh=1  強制略過快取重新讀取日曆
 *   - callback=  可選 JSONP 回呼函式名稱
 */
function doGet(e) {
  const params = (e && e.parameter) ? e.parameter : {};
  const forceRefresh = params.refresh === '1' || params.refresh === 'true';
  const callback = sanitizeCallbackName(params.callback);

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

  const calendar = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
  if (!calendar) {
    throw new Error(
      '找不到指定的 Google 日曆，請確認 CALENDAR_ID 正確且執行帳號具有該日曆的存取權限。'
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
    calendarId: CONFIG.CALENDAR_ID,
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
      // Apps Script CacheService 單筆上限約 100KB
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

  // 為重複性活動實例組合穩定且唯一的 URL-safe ID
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
 * - 若標題內任何位置出現 [置頂] 或 【置頂】，isPinned = true 並移除標記
 * - 沒有分類前綴時預設為「一般」
 */
function parseTitleMeta(rawTitle) {
  let working = String(rawTitle || '').trim();
  let isPinned = false;
  let category = '';

  // 先檢查標題中是否包含 [置頂] 或 【置頂】
  const pinRegex = /[\[\【]\s*置頂\s*[\]\】]/g;
  if (pinRegex.test(working)) {
    isPinned = true;
    working = working.replace(pinRegex, '').trim();
  }

  // 解析開頭的 [分類名稱] 或 【分類名稱】
  const catMatch = working.match(/^[\[\【]\s*([^\]\】]{1,20}?)\s*[\]\】]\s*/);
  if (catMatch) {
    category = catMatch[1].trim();
    working = working.slice(catMatch[0].length).trim();
  }

  // 再檢查移除分類後是否緊接另一個 [置頂]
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
  // 統一換行字元
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const looksLikeHtml = /<\/?(?:p|div|br|a|ul|ol|li|b|strong|i|em|u|span|font|h[1-6]|blockquote)\b/i.test(text);

  if (looksLikeHtml) {
    // 處理超連結：<a href="URL">文字</a> -> 若文字與網址不同則保留「文字 (URL)」，相同則保留 URL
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

    // 將區塊與換行標籤轉成實際換行
    text = text
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|blockquote)>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '・')
      .replace(/<\/li>/gi, '\n')
      .replace(/<\/(ul|ol)>/gi, '\n');

    // 移除其餘 HTML 標籤
    text = stripHtmlTags(text);
    text = decodeHtmlEntities(text);
  }

  // 移除每行尾端多餘空白，但保留段落空行（最多連續 2 個空行）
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
    // 清除結尾常見中英文標點符號或未配對括號
    url = trimTrailingPunctuation(url);
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return;
    if (!seen[url]) {
      seen[url] = true;
      urls.push(url);
    }
  }

  // 1. 先抓取 HTML <a> 標籤中的 href
  const hrefRegex = /href=["'](https?:\/\/[^"']+)["']/gi;
  let match;
  while ((match = hrefRegex.exec(source)) !== null) {
    addUrl(match[1]);
  }

  // 2. 再從移除標籤後的純文字中抓取所有網址
  const plain = decodeHtmlEntities(stripHtmlTags(source.replace(/<br\s*\/?>/gi, '\n')));
  const plainUrlRegex = /https?:\/\/[^\s<>"'「」『』【】（）()，。、；：！？]+(?:\([^\s<>()]*\)[^\s<>"'「」『』【】（）()，。、；：！？]*)*/gi;
  while ((match = plainUrlRegex.exec(plain)) !== null) {
    addUrl(match[0]);
  }

  return urls;
}

/**
 * 清理網址尾端誤抓的標點符號，並維持成對括號平衡
 */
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
 * 測試函式：可在 Apps Script 編輯器直接執行，確認日曆讀取與 JSON 輸出正常
 */
function testGetBulletin() {
  const data = getBulletinPayload(true);
  Logger.log('日曆名稱：' + data.calendarName);
  Logger.log('公告筆數：' + data.count);
  Logger.log(JSON.stringify(data, null, 2));
}
