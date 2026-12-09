(() => {
  "use strict";

  const STORAGE = {
    theme: "tppulse_theme_v1",
    user: "tppulse_user_v1",
    anon: "tppulse_anon_v1",
    savedPrefix: "tppulse_saved_v1_",
    commentsPrefix: "tppulse_comments_v1_",
    lastPostAt: "tppulse_last_post_at"
  };

  const state = {
    db: { lastUpdated: "", summary: {}, sources: [], events: [] },
    view: "list", // list | map
    query: "",
    city: "all",
    district: "all",
    category: "all",
    mrtLine: "all",
    mrtMaxWalk: 0, // 0=不限, 5/10/15 分鐘
    daytime: false,
    nighttime: false,
    indoor: false,
    outdoor: false,
    hotTop30: true,
    dateFilter: "all", // 預設不限日期＋熱門活動 TOP 30
    weekend: false,
    endingSoon: false,
    free: false,
    rainySavior: false,
    savedOnly: false,
    userPos: null, // { lat, lng } GPS 定位
    mrtPanelOpen: false,
    spacePanelOpen: false,
    catPanelOpen: false,
    flatMapOpen: false,
    sort: "crowdDesc",
    visibleCount: 24,
    activeEventId: null,
    user: null,
    anonCode: "",
    savedSet: new Set()
  };

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function cleanImgUrl(url) {
    if (!url) return "";
    return String(url).trim().replace(/^https?:\/\/[^/]+(https?:\/\/)/i, "$1");
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2300);
  }

  function getSavedKey() {
    return STORAGE.savedPrefix + (state.user ? state.user.email : "guest");
  }

  function loadSaved() {
    try {
      const raw = JSON.parse(localStorage.getItem(getSavedKey()) || "[]");
      const base = Array.isArray(raw) ? raw : [];
      if (!state.user && window.TPStore) {
        const fromCookie = TPStore.readGuestCookie("tp_guest_saved");
        state.savedSet = new Set([...base, ...fromCookie]);
      } else {
        state.savedSet = new Set(base);
      }
    } catch {
      state.savedSet = new Set();
    }
    $("savedBadge").textContent = String(state.savedSet.size);
  }

  function persistSaved() {
    const arr = [...state.savedSet];
    localStorage.setItem(getSavedKey(), JSON.stringify(arr));
    if (!state.user && window.TPStore) {
      TPStore.writeGuestCookie("tp_guest_saved", arr);
    }
    $("savedBadge").textContent = String(state.savedSet.size);
  }

  function loadComments(eventId) {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE.commentsPrefix + eventId) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function saveComments(eventId, list) {
    localStorage.setItem(STORAGE.commentsPrefix + eventId, JSON.stringify(list));
  }

  function initIdentity() {
    let code = localStorage.getItem(STORAGE.anon);
    if (!code) {
      const num = Math.floor(1000 + Math.random() * 9000);
      code = `探索者 #${num}`;
      localStorage.setItem(STORAGE.anon, code);
    }
    state.anonCode = code;
    $("anonIdentity").textContent = code;

    try {
      state.user = JSON.parse(localStorage.getItem(STORAGE.user) || "null");
    } catch {
      state.user = null;
    }
    renderAuthButton();
    loadSaved();
  }

  function renderAuthButton() {
    const dot = $("authDot");
    const label = $("authLabel");
    const adminBtn = $("btnAdminLink");
    const sourcesBtn = $("btnSources");
    if (state.user) {
      dot.classList.add("online");
      label.textContent = state.user.name;
    } else {
      dot.classList.remove("online");
      label.textContent = "登入收藏";
    }
    const isAdm = window.TPStore ? TPStore.isAdmin(state.user) : false;
    if (adminBtn) adminBtn.classList.toggle("hidden", !isAdm);
    if (sourcesBtn) sourcesBtn.classList.toggle("hidden", !isAdm);
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE.theme) || "light";
    applyTheme(saved);
  }

  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    localStorage.setItem(STORAGE.theme, mode);
    $("iconSun").classList.toggle("hidden", mode === "dark");
    $("iconMoon").classList.toggle("hidden", mode === "light");
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", mode === "dark" ? "#070b14" : "#eef2f8");
  }

  function formatIsoShort(iso) {
    if (!iso) return "尚未同步";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // 自訂日期搜尋：本地時區 YYYY-MM-DD
  function toYmd(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function todayYmd() {
    return toYmd(new Date());
  }
  function tomorrowYmd() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return toYmd(d);
  }
  // 活動檔期是否涵蓋指定日期
  function eventCoversDate(ev, ymd) {
    if (ev.permanent) return true;
    const s = ev.startDate ? new Date(ev.startDate) : null;
    if (!s || Number.isNaN(s.getTime())) return false;
    const e = ev.endDate ? new Date(ev.endDate) : s;
    const eSafe = e && !Number.isNaN(e.getTime()) ? e : s;
    return toYmd(s) <= ymd && toYmd(eSafe) >= ymd;
  }

  function syncDateUI() {
    const input = $("dateInput");
    const wrap = $("datePickWrap");
    const t = todayYmd();
    const tm = tomorrowYmd();
    input.min = t;
    input.value = state.dateFilter === "all" ? "" : state.dateFilter;
    document.querySelectorAll("#dateChips .chip").forEach((btn) => {
      const k = btn.dataset.date;
      const on = (k === "today" && state.dateFilter === t)
        || (k === "tomorrow" && state.dateFilter === tm)
        || (k === "all" && state.dateFilter === "all");
      btn.classList.toggle("active", on);
    });
    const isCustom = state.dateFilter !== "all" && state.dateFilter !== t && state.dateFilter !== tm;
    wrap.classList.toggle("active", isCustom);
  }

  // 內部熱門加權指數（收藏數、討論數、觀看數綜合加權，供「熱門活動 TOP 30」排序）
  function computeHotScore(ev) {
    const saves = Math.max(TPStore.getEventSaves(ev.id), state.savedSet.has(ev.id) ? 1 : 0);
    const comments = TPStore.getCommentCount(ev.id);
    const views = TPStore.getEventViews(ev.id);
    const likes = TPStore.getEventLikes(ev.id);
    const engagement = saves * 8 + comments * 10 + views * 1 + likes * 3;
    const crowdTieBreak = Math.log1p(estimateDailyCrowd(ev).est) * 0.25 + (cleanImgUrl(ev.image) ? 0.5 : 0);
    return engagement + crowdTieBreak;
  }

  function isThisWeekend(ev) {
    if (ev.permanent) return true;
    const now = new Date();
    const day = now.getDay(); // 0 Sun .. 6 Sat
    const satOffset = day === 0 ? -1 : 6 - day;
    const sat = new Date(now.getFullYear(), now.getMonth(), now.getDate() + satOffset, 0, 0, 0);
    const sunEnd = new Date(sat.getFullYear(), sat.getMonth(), sat.getDate() + 1, 23, 59, 59);
    const s = ev.startDate ? new Date(ev.startDate) : null;
    const e = ev.endDate ? new Date(ev.endDate) : s;
    if (!s || Number.isNaN(s.getTime())) return false;
    return s <= sunEnd && (e ? e >= sat : s >= sat);
  }

  function buildGoogleCalendarUrl(ev) {
    const fmt = (iso, fallback) => {
      const d = iso ? new Date(iso) : fallback;
      if (!d || Number.isNaN(d.getTime())) return "";
      const pad = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
    };
    const now = new Date();
    const startStr = fmt(ev.startDate, now);
    const endFallback = ev.startDate ? new Date(new Date(ev.startDate).getTime() + 2 * 3600 * 1000) : now;
    const endStr = fmt(ev.endDate, endFallback);

    const params = new URLSearchParams({
      action: "TEMPLATE",
      text: ev.title || "雙北活動",
      dates: `${startStr}/${endStr}`,
      location: `${ev.venue || ""} ${ev.address || ""}`.trim(),
      details: `${ev.summary || ""}\n\n票價：${ev.priceText || "依官網"}\n主辦：${ev.organizer || ""}\n活動連結：${ev.url || ""}`,
      ctz: "Asia/Taipei"
    });
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  }

  function buildGoogleMapsUrl(ev) {
    if (ev.mapsUrl && /^https?:\/\//i.test(String(ev.mapsUrl).trim())) {
      return String(ev.mapsUrl).trim();
    }
    const addr = String(ev.address || "").trim();
    const venue = String(ev.venue || "").trim();
    // 若有明確街道地址（含路/街/大道/段/號），優先直接以地址導航，確保 Admin 修改地址後 Google Maps 立即同步
    const hasStreetAddr = /[路街道巷弄號]/.test(addr);
    const target = hasStreetAddr ? addr : (`${venue} ${addr || ev.city || ""}`.trim());
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}`;
  }

  const DAY_MS = 86400000;
  const LONG_RUN_DAYS = 30;      // 展期超過 30 天視為長展期
  const ENDING_SOON_DAYS = 14;   // 距離結束 14 天內自動拉升排序

  function getEventTiming(ev) {
    const todayTs = new Date().setHours(0, 0, 0, 0);
    const s = ev.startDate ? new Date(ev.startDate) : null;
    const e = ev.endDate ? new Date(ev.endDate) : s;
    const sDay = s && !Number.isNaN(s.getTime()) ? new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime() : NaN;
    const eDay = e && !Number.isNaN(e.getTime()) ? new Date(e.getFullYear(), e.getMonth(), e.getDate()).getTime() : sDay;

    if (Number.isNaN(sDay)) {
      return { tier: 2, sortVal: 9e12, isLongRun: false, isEndingSoon: false, daysLeft: null, durationDays: null };
    }
    const durationDays = Math.max(1, Math.round((eDay - sDay) / DAY_MS) + 1);
    const daysToStart = Math.round((sDay - todayTs) / DAY_MS);
    const daysLeft = Math.round((eDay - todayTs) / DAY_MS);
    const isLongRun = durationDays > LONG_RUN_DAYS;
    const isOngoing = daysToStart <= 0 && daysLeft >= 0;
    const isEndingSoon = isOngoing && daysLeft <= ENDING_SOON_DAYS;

    // Tier 0: 進行中且快結束（<= 14 天，含即將收尾的長展期）→ 往上拉！
    if (isEndingSoon) {
      return { tier: 0, sortVal: daysLeft, isLongRun, isEndingSoon: true, daysLeft, durationDays };
    }
    // Tier 1: 短期／限定活動（<= 30 天，進行中或即將開跑）→ 正常依開跑時間排前段
    if (!isLongRun) {
      return { tier: 1, sortVal: Math.max(0, daysToStart) * 1000 + Math.max(0, daysLeft), isLongRun: false, isEndingSoon: false, daysLeft, durationDays };
    }
    // Tier 2: 長展期（> 30 天）且距離結束還有很久（> 14 天）→ 排到最後面（剩越久越後面）
    return { tier: 2, sortVal: Math.max(0, daysLeft), isLongRun: true, isEndingSoon: false, daysLeft, durationDays };
  }

  // 預估單日遊客人數模型（依雙北場館容量、活動類型、展期集中度、免費門檻綜合推估，0 Token）
  const VENUE_CROWD_RULES = [
    { re: /大巨蛋/, base: 32000, label: "大巨蛋級場館" },
    { re: /南港展覽館|世貿一館|台北世貿/, base: 18000, label: "大型國際展覽館" },
    { re: /小巨蛋/, base: 11000, label: "小巨蛋級場館" },
    { re: /新北市民廣場|耶誕城/, base: 20000, label: "大型開放廣場" },
    { re: /爭艷館|爭艷廣場/, base: 7500, label: "花博爭艷館展區" },
    { re: /花博|長廊廣場|環形廣場|花海廣場/, base: 4800, label: "花博公園開放園區" },
    { re: /流行音樂中心|北流/, base: 4500, label: "北流大型演藝廳" },
    { re: /故宮|科教館|臺北市立美術館|北美館|大安森林公園/, base: 2800, label: "指標大型館舍／公園" },
    { re: /新北市美術館/, base: 2200, label: "新北市美術館" },
    { re: /華山1914|華山/, base: 2400, label: "華山熱門文創園區" },
    { re: /松山文創|松菸/, base: 2400, label: "松菸熱門文創園區" },
    { re: /國家音樂廳|國家戲劇院|兩廳院|表演藝術中心|北藝|中山堂/, base: 1350, label: "國家級／大型劇院" },
    { re: /中正紀念堂|西門紅樓|空軍三重一村|新莊體育館/, base: 1600, label: "雙北指標場館" },
    { re: /博物館|文化中心|演藝廳|音樂廳/, base: 650, label: "中型藝文館廳" },
    { re: /圖書館|分館|故事屋|藝廊|畫廊|書店|工作坊|會議室|講堂|教室/, base: 140, label: "小型靜態空間" }
  ];

  function estimateDailyCrowd(ev) {
    // 自主刊登：除非 Admin 手動填寫 customCrowdText，否則預估人數留空
    if (ev.customCrowdText && String(ev.customCrowdText).trim()) {
      const txt = String(ev.customCrowdText).trim();
      const m = txt.match(/\d[\d,]*/);
      const parsedEst = m ? Number(m[0].replace(/,/g, "")) : 0;
      return {
        est: parsedEst,
        level: parsedEst >= 3000 ? 4 : parsedEst >= 900 ? 3 : parsedEst >= 300 ? 2 : 1,
        icon: "✦",
        label: txt,
        shortText: txt,
        detailText: txt
      };
    }
    if (ev.category === "自主刊登") {
      return { est: 0, level: 0, icon: "", label: "", shortText: "", detailText: "" };
    }

    const venueBlob = `${ev.venue || ""} ${ev.address || ""} ${ev.title || ""}`;
    const titleBlob = `${ev.title || ""} ${ev.summary || ""}`;
    const timing = getEventTiming(ev);

    let base = 420;
    const reasons = [];

    for (const rule of VENUE_CROWD_RULES) {
      if (rule.re.test(venueBlob)) {
        base = rule.base;
        reasons.push(rule.label);
        break;
      }
    }
    if (reasons.length === 0) reasons.push("一般雙北場地");

    let mult = 1.0;

    // 活動規模與主題熱度係數
    if (/國際.*展|博覽會|遊戲展|電玩展|動漫|漫博|旅展|寵物展|書展|美酒展/.test(titleBlob)) {
      mult *= 1.55;
      reasons.push("大型主題商展");
    } else if (/聖誕市集|耶誕|音樂祭|音樂節|跨年|煙火|燈節|嘉年華/.test(titleBlob)) {
      mult *= 1.5;
      reasons.push("大型節慶／主題市集");
    } else if (/快閃店|Hello Kitty|聯名|人氣|沉浸/.test(titleBlob)) {
      mult *= 1.35;
      reasons.push("熱門快閃／沉浸體驗");
    } else if (/農民市集|文創市集|市集/.test(titleBlob)) {
      mult *= 1.15;
      reasons.push("週末市集人流");
    } else if (/個展|攝影展|水墨|書法|雕塑|斲琴|工藝|典藏|常設展/.test(titleBlob)) {
      mult *= 0.45;
      reasons.push("靜態藝術鑑賞");
    } else if (/講座|座談|工作坊|研習|讀書會|導覽|分享會/.test(titleBlob)) {
      mult *= 0.28;
      reasons.push("小眾深度講座／工作坊");
    }

    // 票價門檻影響
    if (ev.priceType === "free") {
      mult *= 1.25;
      reasons.push("免費入場拉升人潮");
    } else if (ev.priceMin >= 1500) {
      mult *= 0.85;
    }

    // 展期長度集中／稀釋效應
    if (timing.durationDays !== null) {
      if (timing.durationDays <= 4) {
        mult *= 1.3;
        reasons.push("1–4 天短期集中效應");
      } else if (timing.durationDays > 90) {
        mult *= 0.4;
        reasons.push("長展期人流分散");
      } else if (timing.durationDays > 30) {
        mult *= 0.62;
        reasons.push("跨月展期分散");
      }
    }

    // 最後倒數 7 天看展湧入潮
    if (timing.isEndingSoon && timing.daysLeft <= 7) {
      mult *= 1.25;
      reasons.push("倒數一週收尾潮");
    }

    // 整體預估人數減半校準（避免高估）
    let raw = Math.round(base * mult * 0.5);

    // 若來源為臺北市政府大型群聚申報，依自治條例法定人數門檻校準底線
    if (ev.officialCrowdTier === "申請") {
      if (raw < 3000) raw = 3000;
      reasons.unshift("市府「申請」級（法定 3,000+ 人）");
    } else if (ev.officialCrowdTier === "備查") {
      if (raw < 1000) raw = 1000;
      reasons.unshift("市府「備查」級（法定 1,000–3,000 人）");
    }

    raw = Math.max(20, Math.min(25000, raw));
    // 四捨五入成乾淨的估算數字
    const est = raw >= 10000 ? Math.round(raw / 1000) * 1000
      : raw >= 1000 ? Math.round(raw / 100) * 100
      : raw >= 200 ? Math.round(raw / 50) * 50
      : Math.round(raw / 10) * 10;

    let level = 1, icon = "🤫", label = "安靜好逛";
    if (est >= 10000) { level = 5; icon = "🔥"; label = "爆棚超熱鬧"; }
    else if (est >= 3000) { level = 4; icon = "⚡"; label = "非常熱鬧"; }
    else if (est >= 900) { level = 3; icon = "✦"; label = "熱鬧適中"; }
    else if (est >= 300) { level = 2; icon = "🌿"; label = "悠閒舒適"; }

    const shortNum = est >= 10000 ? `${(est / 10000).toFixed(1).replace(/\.0$/, "")} 萬+`
      : est >= 1000 ? `${est.toLocaleString()}`
      : `${est}`;

    return {
      est,
      level,
      icon,
      label,
      shortText: `${icon} 約 ${shortNum} 人/日（預估人數 僅供參考）`,
      detailText: `${icon} ${label} · 預估約 ${est.toLocaleString()} 人／日（依據：${reasons.slice(0, 3).join("、")}）· 預估人數 僅供參考`
    };
  }

  // 推估「日間／夜間」（持續到 18:00 後為夜間，跨越 18:00 則兩者皆算）與「戶外／室內」屬性
  function getEventAttributes(ev) {
    const titleBlob = `${ev.title || ""} ${ev.summary || ""}`;
    const placeBlob = `${ev.venue || ""} ${ev.address || ""} ${ev.title || ""}`;

    // === 1. 日間 / 夜間（以 18:00 為界，跨界兩者皆算） ===
    let isDay = false;
    let isNight = false;

    const parseHour = (iso) => {
      if (!iso) return null;
      const m = String(iso).match(/T(\d{2}):(\d{2})/);
      if (!m) return null;
      const h = Number(m[1]), min = Number(m[2]);
      if (h === 0 && min === 0) return null; // 未標註精確時間
      return h + min / 60;
    };

    const sHr = parseHour(ev.startDate);
    const eHr = parseHour(ev.endDate);

    // 同時掃描文字中的時間區間，例如 14:00-21:00 或 10:00~19:00
    const rangeM = `${ev.timeText || ""} ${ev.summary || ""}`.match(/(\d{1,2})[:：](\d{2})\s*[-~～至]\s*(\d{1,2})[:：](\d{2})/);
    if (rangeM) {
      const sh = Number(rangeM[1]) + Number(rangeM[2]) / 60;
      const eh = Number(rangeM[3]) + Number(rangeM[4]) / 60;
      if (sh < 18) isDay = true;
      if (eh > 18 || sh >= 18) isNight = true;
    } else if (sHr !== null) {
      if (sHr < 18) isDay = true;
      if (sHr >= 18) isNight = true;
      if (eHr !== null && eHr > 18 && eHr < 23.9) isNight = true;
      // 單場晚間演出／音樂會若 17:00–17:59 開演通常持續超過 18:00
      if (sHr >= 16.5 && sHr < 18 && (ev.category === "音樂演唱會" || ev.category === "表演藝術")) {
        isNight = true;
      }
    }

    // 依活動性質與場館補充夜間／全天跨界判斷
    if (/夜光|夜間|夜晚|星光|耶誕城|聖誕市集|聖誕季|耶誕小鎮|燈節|燈會|水舞|跨年|煙火|夜市|派對|條音/.test(titleBlob)) {
      isNight = true;
      if (/耶誕城|聖誕市集|聖誕季|耶誕小鎮|夜光花園|燈節|碧潭|自來水園區/.test(titleBlob)) {
        isDay = true;
      }
    }
    if (!isDay && !isNight) {
      if (/演唱會|WORLD TOUR|Tour|LIVE|音樂會|音樂祭|音樂劇|舞台劇/.test(titleBlob) || /大巨蛋|小巨蛋|表演廳|國家音樂廳|國家戲劇院/.test(placeBlob)) {
        isNight = true;
        if (/音樂祭|拾祭|馬拉松|博覽會|市集|展覽/.test(titleBlob)) isDay = true;
      } else {
        // 多數展覽、博覽會、美術館、農民市集為日間（約 09:00–18:00）
        isDay = true;
        if (/19:00|20:00|21:00|22:00|1900|2000|2100|延長開館/.test(titleBlob)) isNight = true;
      }
    }

    // === 2. 戶外 / 室內 ===
    const outdoorRe = /戶外|廣場|公園|河濱|大道|徒步區|古道|碧潭|草地|長廊廣場|環形廣場|花海廣場|爭艷廣場|市民廣場|藝文廣場|自來水園區|官邸公園|馬拉松|路跑|煙火|芒花季|耶誕城|農民市集|聖誕市集|林森公園|大安森林|老街|淡水古蹟|平溪|貢寮|山海線/;
    const indoorRe = /展覽館|世貿一館|爭艷館|大巨蛋|小巨蛋|表演廳|文化館|美術館|博物館|紀念館|圖書館|分館|劇院|劇場|音樂廳|演藝廳|中山堂|紅樓|工作坊|講堂|教室|展廳|展覽室|展場|倉庫|中3館|東1A|芳釀所|LIVE HOUSE|體育館|藝廊|畫廊|書店|室內|VR|沉浸|大廳|故事屋|試映會/;

    let isOutdoor = outdoorRe.test(placeBlob);
    let isIndoor = indoorRe.test(placeBlob);

    if (!isOutdoor && !isIndoor) {
      if (/華山|松菸|松山文創|空軍三重一村/.test(placeBlob)) {
        isIndoor = true;
        if (/市集|草地|戶外/.test(titleBlob)) isOutdoor = true;
      } else if (ev.category === "市集" || ev.category === "節慶") {
        isOutdoor = true;
      } else {
        isIndoor = true;
      }
    }

    const dayNightLabel = isDay && isNight ? "☀☾ 日間＋夜間（跨 18:00）"
      : isNight ? "☾ 夜間（18:00 後）" : "☀ 日間（18:00 前）";
    const dayNightShort = isDay && isNight ? "☀☾ 日夜" : isNight ? "☾ 夜間" : "☀ 日間";

    const spaceLabel = isIndoor && isOutdoor ? "⌂🌿 室內＋戶外"
      : isOutdoor ? "🌿 戶外場地" : "⌂ 室內場館";
    const spaceShort = isIndoor && isOutdoor ? "⌂🌿 室內外" : isOutdoor ? "🌿 戶外" : "⌂ 室內";

    return { isDay, isNight, isIndoor, isOutdoor, dayNightLabel, dayNightShort, spaceLabel, spaceShort };
  }

  // 雙北主要捷運／車站座標與路線顏色代碼表（自動計算最近捷運站、路線顏色與步行方便度，0 Token）
  const MRT_STATIONS = [
    { name: "捷運圓山站", line: "紅線", lines: ["red"], lat: 25.0713, lng: 121.5201 },
    { name: "捷運忠孝新生站", line: "藍/橘線", lines: ["blue", "orange"], lat: 25.0424, lng: 121.5329 },
    { name: "捷運善導寺站", line: "藍線", lines: ["blue"], lat: 25.0448, lng: 121.5232 },
    { name: "捷運國父紀念館站", line: "藍線", lines: ["blue"], lat: 25.0413, lng: 121.5579 },
    { name: "捷運市政府站", line: "藍線", lines: ["blue"], lat: 25.0412, lng: 121.5652 },
    { name: "捷運台北101/世貿站", line: "紅線", lines: ["red"], lat: 25.0331, lng: 121.5637 },
    { name: "捷運南港展覽館站", line: "藍/棕線", lines: ["blue", "brown"], lat: 25.0553, lng: 121.6175 },
    { name: "捷運昆陽站", line: "藍線", lines: ["blue"], lat: 25.0505, lng: 121.5933 },
    { name: "捷運南港站", line: "藍線/台鐵", lines: ["blue", "rail"], lat: 25.0521, lng: 121.6067 },
    { name: "捷運台北小巨蛋站", line: "綠線", lines: ["green"], lat: 25.0519, lng: 121.5517 },
    { name: "捷運南京復興站", line: "綠/棕線", lines: ["green", "brown"], lat: 25.0523, lng: 121.5440 },
    { name: "捷運中正紀念堂站", line: "紅/綠線", lines: ["red", "green"], lat: 25.0327, lng: 121.5183 },
    { name: "捷運西門站", line: "藍/綠線", lines: ["blue", "green"], lat: 25.0421, lng: 121.5083 },
    { name: "捷運台北車站", line: "紅/藍/機捷", lines: ["red", "blue", "rail"], lat: 25.0478, lng: 121.5170 },
    { name: "捷運中山站", line: "紅/綠線", lines: ["red", "green"], lat: 25.0527, lng: 121.5204 },
    { name: "捷運松江南京站", line: "綠/橘線", lines: ["green", "orange"], lat: 25.0520, lng: 121.5330 },
    { name: "捷運劍潭站", line: "紅線", lines: ["red"], lat: 25.0849, lng: 121.5250 },
    { name: "捷運士林站", line: "紅線", lines: ["red"], lat: 25.0935, lng: 121.5262 },
    { name: "捷運公館站", line: "綠線", lines: ["green"], lat: 25.0149, lng: 121.5342 },
    { name: "捷運大安森林公園站", line: "紅線", lines: ["red"], lat: 25.0334, lng: 121.5356 },
    { name: "捷運大安站", line: "紅/棕線", lines: ["red", "brown"], lat: 25.0329, lng: 121.5436 },
    { name: "捷運忠孝復興站", line: "藍/棕線", lines: ["blue", "brown"], lat: 25.0416, lng: 121.5438 },
    { name: "捷運大直站", line: "棕線", lines: ["brown"], lat: 25.0795, lng: 121.5469 },
    { name: "捷運港墘站", line: "棕線", lines: ["brown"], lat: 25.0800, lng: 121.5751 },
    { name: "捷運萬芳社區/文山", line: "棕線", lines: ["brown"], lat: 24.9985, lng: 121.5681 },
    { name: "捷運北投站", line: "紅線", lines: ["red"], lat: 25.1318, lng: 121.4986 },
    { name: "捷運淡水站", line: "紅線", lines: ["red"], lat: 25.1678, lng: 121.4456 },
    { name: "捷運板橋站", line: "藍/黃/台鐵", lines: ["blue", "yellow", "rail"], lat: 25.0143, lng: 121.4637 },
    { name: "捷運府中站", line: "藍線", lines: ["blue"], lat: 25.0085, lng: 121.4594 },
    { name: "捷運新埔民生站", line: "藍/黃線", lines: ["blue", "yellow"], lat: 25.0261, lng: 121.4669 },
    { name: "捷運頭前庄站", line: "橘/黃線", lines: ["orange", "yellow"], lat: 25.0397, lng: 121.4617 },
    { name: "捷運新莊站", line: "橘線", lines: ["orange"], lat: 25.0361, lng: 121.4525 },
    { name: "機捷新莊副都心站", line: "機捷", lines: ["rail"], lat: 25.0593, lng: 121.4458 },
    { name: "捷運台北橋站", line: "橘線", lines: ["orange"], lat: 25.0630, lng: 121.5003 },
    { name: "捷運三重站", line: "橘/機捷", lines: ["orange", "rail"], lat: 25.0558, lng: 121.4847 },
    { name: "捷運景安站", line: "橘/黃線", lines: ["orange", "yellow"], lat: 24.9939, lng: 121.5050 },
    { name: "捷運大坪林站", line: "綠/黃線", lines: ["green", "yellow"], lat: 24.9829, lng: 121.5413 },
    { name: "捷運新店站", line: "綠線", lines: ["green"], lat: 24.9578, lng: 121.5376 },
    { name: "捷運永安市場站", line: "橘線", lines: ["orange"], lat: 25.0029, lng: 121.5112 },
    { name: "台鐵鶯歌站", line: "台鐵（近新美館）", lines: ["rail"], lat: 24.9545, lng: 121.3552 },
    { name: "台鐵汐止站", line: "台鐵", lines: ["rail"], lat: 25.0681, lng: 121.6612 },
    { name: "台鐵瑞芳站", line: "台鐵", lines: ["rail"], lat: 25.1090, lng: 121.8062 },
    { name: "台鐵福隆站", line: "台鐵", lines: ["rail"], lat: 25.0160, lng: 121.9447 }
  ];

  function calcDistKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function getNearestMrt(ev, filterLine = "all") {
    if (!ev.lat || !ev.lng) return null;
    const pool = filterLine && filterLine !== "all"
      ? MRT_STATIONS.filter((st) => st.lines.includes(filterLine))
      : MRT_STATIONS;
    let best = null, minKm = Infinity;
    for (const st of pool) {
      const d = calcDistKm(ev.lat, ev.lng, st.lat, st.lng);
      if (d < minKm) { minKm = d; best = st; }
    }
    if (!best || minKm > 12) return null;
    const walkMin = Math.max(2, Math.round(minKm * 15));
    const distLabel = minKm <= 1.5 ? `步行約 ${walkMin} 分鐘` : `距離約 ${minKm.toFixed(1)} km`;
    const dotsHtml = best.lines.map((c) => `<span class="mrt-dot mrt-${c}"></span>`).join("");
    return {
      station: best.name,
      line: best.line,
      lines: best.lines,
      km: minKm,
      walkMin,
      dotsHtml,
      shortText: `${best.name}（${distLabel}）`,
      detailText: `🚇 ${best.name}［${best.line}］· ${distLabel}`
    };
  }

  const SITE_ORIGIN = "https://taipeipulse.win";
  const IS_MOBILE_UA = /android|iphone|ipad|ipod/i.test(navigator.userAgent || "");

  async function copyTextReliable(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) return true;
    } catch {}
    return false;
  }

  async function shareOrCopy(text, okMsg) {
    if (IS_MOBILE_UA && navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    const copied = await copyTextReliable(text);
    if (copied) showToast(okMsg);
    else window.prompt("請手動複製以下分享訊息與連結：", text);
  }

  // 一鍵分享連結：自主刊登／手動上架活動直連 ?event=（即時顯示最新上傳圖片與修改），其餘導向獨立 SEO 活動頁
  function buildShareUrl(ev) {
    const loc = window.location;
    if (loc.protocol === "http:" || loc.protocol === "https:") {
      if (ev.category === "自主刊登" || ev.sourceId === "featured-request" || ev.sourceId === "admin-manual") {
        return `${SITE_ORIGIN}/?event=${encodeURIComponent(ev.id)}`;
      }
      return `${SITE_ORIGIN}/events/${encodeURIComponent(ev.id)}.html`;
    }
    const baseHref = loc.href.split("?")[0].split("#")[0];
    return `${baseHref}?event=${encodeURIComponent(ev.id)}`;
  }

  const SHARE_INTRO = "Hi~! 我用雙北市實體活動搜尋器找到這個活動，一起來看一下!!";

  function buildLineShareUrl(ev) {
    const shareUrl = buildShareUrl(ev);
    const bodyText = `${SHARE_INTRO}\n【${ev.title}】\n📅 ${ev.timeText || "依官網"}\n📍 ${ev.venue || ev.city}`;
    if (IS_MOBILE_UA) {
      return `https://line.me/R/share?text=${encodeURIComponent(bodyText + "\n" + shareUrl)}`;
    }
    return `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(bodyText)}`;
  }

  function getNearbyEvents(ev, limit = 4) {
    if (!ev.lat || !ev.lng) return [];
    return state.db.events
      .filter((x) => x.id !== ev.id && x.lat && x.lng)
      .map((x) => ({ ev: x, km: calcDistKm(ev.lat, ev.lng, x.lat, x.lng) }))
      .filter((x) => x.km <= 2.2)
      .sort((a, b) => a.km - b.km)
      .slice(0, limit);
  }

  // 中央氣象署 7 天預報配對（只顯示活動日期落在 7 天預報窗口內的天氣）
  function wxEmoji(wxText) {
    const s = String(wxText || "");
    if (/雷/.test(s)) return "⛈️";
    if (/大雨|豪雨|陣雨/.test(s)) return "🌧️";
    if (/雨/.test(s)) return "🌦️";
    if (/陰/.test(s)) return "☁️";
    if (/多雲時晴|晴時多雲/.test(s)) return "⛅";
    if (/多雲/.test(s)) return "🌥️";
    if (/晴/.test(s)) return "☀️";
    return "🌤️";
  }

  function getEventWeatherForecast(ev) {
    const w = state.db.weather;
    if (!w || !w.cities) return null;
    const cityDays = w.cities[ev.city] || w.cities["台北市"] || [];
    if (!cityDays.length || !ev.startDate) return null;

    const sDate = String(ev.startDate).slice(0, 10);
    const eDate = ev.endDate ? String(ev.endDate).slice(0, 10) : sDate;
    const matched = cityDays.filter((d) => d.date >= sDate && d.date <= eDate);
    if (!matched.length) return null;

    const hasRain = matched.some((d) => /雨/.test(`${d.dayWx} ${d.nightWx}`));
    return {
      publishedAt: w.publishedAt || "",
      sourceUrl: w.sourceUrl || "https://www.cwa.gov.tw/V8/C/W/week.html",
      days: matched.slice(0, 4),
      hasRain
    };
  }

  function getUserDistKm(ev) {
    if (!state.userPos || !ev.lat || !ev.lng) return null;
    return calcDistKm(state.userPos.lat, state.userPos.lng, ev.lat, ev.lng);
  }

  function formatUserDist(km) {
    if (km === null || km === undefined) return "";
    return km < 1 ? `距你 ${Math.max(50, Math.round(km * 1000))} m` : `距你 ${km.toFixed(1)} km`;
  }

  function requestNearMeLocation() {
    if (!navigator.geolocation) {
      showToast("此瀏覽器不支援 GPS 定位功能");
      return;
    }
    showToast("正在取得你的 GPS 位置…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.userPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        state.sort = "nearestMe";
        $("sortSelect").value = "nearestMe";
        state.visibleCount = 24;
        syncQuickChipUI();
        renderAll();
        showToast("已定位成功！依距你由近到遠排序 📍");
      },
      (err) => {
        const msg = err.code === 1
          ? "未允許定位權限，請於瀏覽器開啟位置存取（HTTPS 網站更穩定）"
          : "暫時無法取得定位，可先用捷運分線篩選附近活動";
        showToast(msg);
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }
    );
  }

  function getFilteredEvents() {
    const q = state.query.trim().toLowerCase();
    let list = state.db.events.filter((ev) => {
      if (state.city !== "all" && ev.city !== state.city) return false;
      if (state.district !== "all" && ev.district !== state.district) return false;
      if (state.category !== "all" && ev.category !== state.category) return false;
      if (state.free && ev.priceType !== "free") return false;
      if (state.dateFilter !== "all" && !eventCoversDate(ev, state.dateFilter)) return false;
      if (state.endingSoon) {
        const tm = getEventTiming(ev);
        if (tm.daysLeft === null || tm.daysLeft < 0 || tm.daysLeft > 7) return false;
      }
      if (state.rainySavior) {
        const attr = getEventAttributes(ev);
        const mrt = getNearestMrt(ev, state.mrtLine);
        // 雨天救星：必須是室內場館且離捷運步行 10 分鐘以內
        if (!attr.isIndoor || !mrt || mrt.walkMin > 10) return false;
      }
      if (state.savedOnly && !state.savedSet.has(ev.id)) return false;
      if (state.weekend && !isThisWeekend(ev)) return false;
      if (state.daytime || state.nighttime || state.indoor || state.outdoor) {
        const attr = getEventAttributes(ev);
        if (state.daytime && !attr.isDay) return false;
        if (state.nighttime && !attr.isNight) return false;
        if (state.indoor && !attr.isIndoor) return false;
        if (state.outdoor && !attr.isOutdoor) return false;
      }
      if (state.mrtLine !== "all" || state.mrtMaxWalk > 0) {
        const mrt = getNearestMrt(ev, state.mrtLine);
        if (!mrt) return false;
        // 指定路線時，需位於該路線站點 1.6 km（步行約 24 分／公車 1 站）以內
        if (state.mrtLine !== "all" && mrt.km > 1.6) return false;
        if (state.mrtMaxWalk > 0 && mrt.walkMin > state.mrtMaxWalk) return false;
      }
      if (q) {
        const mrt = getNearestMrt(ev);
        const hay = `${ev.title} ${ev.venue} ${ev.address} ${ev.district} ${ev.organizer} ${ev.category} ${ev.summary} ${mrt ? mrt.station + " " + mrt.line : ""} ${(ev.tags || []).join(" ")}`.toLowerCase();
        const terms = q.split(/\s+/).filter(Boolean);
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });

    list = [...list];
    if (state.hotTop30) {
      list.sort((a, b) => computeHotScore(b) - computeHotScore(a));
      return list.slice(0, 30);
    }
    const effectiveSort = state.rainySavior ? "nearestMrt" : state.sort;
    switch (effectiveSort) {
      case "featured":
        list.sort((a, b) => {
          const ta = getEventTiming(a);
          const tb = getEventTiming(b);
          // 長展期且還有很久（tier 2）一律墊後
          const aDeferred = ta.tier === 2 ? 1 : 0;
          const bDeferred = tb.tier === 2 ? 1 : 0;
          if (aDeferred !== bDeferred) return aDeferred - bDeferred;

          // 同群組內優先呈現有主視覺大圖的活動
          const ha = cleanImgUrl(a.image) ? 0 : 1;
          const hb = cleanImgUrl(b.image) ? 0 : 1;
          if (ha !== hb) return ha - hb;

          if (ta.tier !== tb.tier) return ta.tier - tb.tier;
          return ta.sortVal - tb.sortVal;
        });
        break;
      case "crowdDesc":
        list.sort((a, b) => {
          const diff = estimateDailyCrowd(b).est - estimateDailyCrowd(a).est;
          if (diff !== 0) return diff;
          const ha = cleanImgUrl(a.image) ? 0 : 1;
          const hb = cleanImgUrl(b.image) ? 0 : 1;
          if (ha !== hb) return ha - hb;
          const ta = getEventTiming(a), tb = getEventTiming(b);
          return ta.tier !== tb.tier ? ta.tier - tb.tier : ta.sortVal - tb.sortVal;
        });
        break;
      case "crowdAsc":
        list.sort((a, b) => {
          const diff = estimateDailyCrowd(a).est - estimateDailyCrowd(b).est;
          if (diff !== 0) return diff;
          const ha = cleanImgUrl(a.image) ? 0 : 1;
          const hb = cleanImgUrl(b.image) ? 0 : 1;
          if (ha !== hb) return ha - hb;
          const ta = getEventTiming(a), tb = getEventTiming(b);
          return ta.tier !== tb.tier ? ta.tier - tb.tier : ta.sortVal - tb.sortVal;
        });
        break;
      case "mostLiked":
        list.sort((a, b) => {
          const d = TPStore.getEventLikes(b.id) - TPStore.getEventLikes(a.id);
          return d !== 0 ? d : estimateDailyCrowd(b).est - estimateDailyCrowd(a).est;
        });
        break;
      case "mostViewed":
        list.sort((a, b) => {
          const d = TPStore.getEventViews(b.id) - TPStore.getEventViews(a.id);
          return d !== 0 ? d : estimateDailyCrowd(b).est - estimateDailyCrowd(a).est;
        });
        break;
      case "nearestMe":
        list.sort((a, b) => {
          const da = getUserDistKm(a) ?? 999;
          const db = getUserDistKm(b) ?? 999;
          if (Math.abs(da - db) > 0.05) return da - db;
          return estimateDailyCrowd(b).est - estimateDailyCrowd(a).est;
        });
        break;
      case "nearestMrt":
        list.sort((a, b) => {
          const ma = getNearestMrt(a, state.mrtLine);
          const mb = getNearestMrt(b, state.mrtLine);
          const da = ma ? ma.km : 999;
          const db = mb ? mb.km : 999;
          if (Math.abs(da - db) > 0.03) return da - db;
          return estimateDailyCrowd(b).est - estimateDailyCrowd(a).est;
        });
        break;
      case "newest":
        list.sort((a, b) => (b.firstSeenAt || "").localeCompare(a.firstSeenAt || ""));
        break;
      case "freeFirst":
        list.sort((a, b) => {
          const pa = a.priceType === "free" ? 0 : (a.priceMin > 0 ? a.priceMin : 999999);
          const pb = b.priceType === "free" ? 0 : (b.priceMin > 0 ? b.priceMin : 999999);
          return pa - pb;
        });
        break;
      case "mostDiscussed":
        list.sort((a, b) => loadComments(b.id).length - loadComments(a.id).length);
        break;
      default:
        // 倒數＆近期優先：快結束(0) → 短期近期(1) → 長展期還有很久(2)
        list.sort((a, b) => {
          const ta = getEventTiming(a);
          const tb = getEventTiming(b);
          if (ta.tier !== tb.tier) return ta.tier - tb.tier;
          return ta.sortVal - tb.sortVal;
        });
        break;
    }
    return list;
  }

  function renderDistrictChips() {
    const row = $("districtRow");
    const box = $("districtChips");
    if (!row || !box) return;
    if (state.city === "all") {
      row.classList.add("hidden");
      box.innerHTML = "";
      return;
    }
    const counts = new Map();
    for (const ev of state.db.events) {
      if (ev.city === state.city && ev.district) {
        counts.set(ev.district, (counts.get(ev.district) || 0) + 1);
      }
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (sorted.length === 0) {
      row.classList.add("hidden");
      return;
    }
    const items = [["all", `全部${state.city}`], ...sorted.map(([d, n]) => [d, `${d} (${n})`])];
    box.innerHTML = items.map(([val, label]) => `
      <button class="chip ${state.district === val ? "active" : ""}" data-district="${esc(val)}" type="button">${esc(label)}</button>`).join("");
    row.classList.remove("hidden");
  }

  function renderCategoryChips() {
    const counts = new Map();
    for (const ev of state.db.events) {
      counts.set(ev.category, (counts.get(ev.category) || 0) + 1);
    }
    const ordered = ["all", "自主刊登", "展覽", "市集", "音樂演唱會", "表演藝術", "節慶", "商展", "親子", "講座／手作", "其他"]
      .filter((c) => c === "all" || counts.has(c));

    const html = ordered.map((c) => {
      const label = c === "all" ? "依活動類型分類（全部）" : `${c} (${counts.get(c)})`;
      const active = state.category === c ? "active" : "";
      return `<button class="chip ${active}" data-cat="${esc(c)}" type="button">${esc(label)}</button>`;
    }).join("");
    $("categoryChips").innerHTML = html;
  }

  function renderSwipeAdSlot(slotIndex) {
    return `
      <aside class="ad-infeed-card glass-panel" aria-label="贊助商滑動廣告位">
        <div class="ad-label-row">
          <span class="ad-tag">贊助商廣告 · 滑動瀏覽</span>
          <span class="mono">AdSense In-Feed Slot #${slotIndex}</span>
        </div>
        <div class="ad-swipe-track">
          <a class="ad-slide" href="#" data-open-inbox="談合作">
            <strong>雙北熱門展覽＆早鳥購票優惠位</strong>
            <p>已預留 Google AdSense 原生資訊流版位（上線填入 Publisher ID 即自動呈現真廣告）。</p>
            <span class="ad-slide-cta">品牌合作／刊登廣告洽談 →</span>
          </a>
          <a class="ad-slide" href="#" data-open-inbox="上架活動">
            <strong>主辦單位免費申請活動置頂曝光</strong>
            <p>精準觸及雙北週末出遊、展覽與演唱會高意圖搜尋族群，立即私訊站長上架。</p>
            <span class="ad-slide-cta">免費申請活動上架 →</span>
          </a>
          <a class="ad-slide" href="./topics/taipei-weekend.html">
            <strong>本週末雙北精選活動攻略</strong>
            <p>快速瀏覽本週末台北與新北最熱鬧的實體市集、展覽與演唱會總整理。</p>
            <span class="ad-slide-cta">查看本週末精選 →</span>
          </a>
        </div>
      </aside>`;
  }

  function renderList(events) {
    const grid = $("listView");
    $("resultCount").textContent = `${events.length} 場活動`;

    if (events.length === 0) {
      grid.innerHTML = `
        <div class="empty-state glass-panel">
          <h3>目前沒有符合條件的雙北活動</h3>
          <p>${state.savedOnly ? "你目前還沒有收藏任何活動，點擊卡片右上角的 ☆ 即可加入收藏清單！" : "試著放寬關鍵字、將日期切換為「不限日期」，或點下方按鈕重設篩選。"}</p>
          <button id="btnResetFilters" class="btn-primary compact" type="button">重設所有篩選</button>
        </div>`;
      const resetBtn = $("btnResetFilters");
      if (resetBtn) resetBtn.addEventListener("click", resetFilters);
      return;
    }

    const likedEvents = TPStore.getUserLikedEvents(state.user);
    const showAds = TPStore.isAdsEnabled();
    const limit = state.hotTop30 ? 30 : state.visibleCount;
    const visibleSlice = events.slice(0, limit);
    const chunks = [];
    let adCount = 0;

    visibleSlice.forEach((ev, idx) => {
      const isSaved = state.savedSet.has(ev.id);
      const isLiked = likedEvents.has(ev.id);
      const likeCount = TPStore.getEventLikes(ev.id);
      const viewCount = TPStore.getEventViews(ev.id);
      const commentCount = TPStore.getCommentCount(ev.id);
      const imgUrl = cleanImgUrl(ev.image);
      const timing = getEventTiming(ev);
      const crowd = estimateDailyCrowd(ev);
      const attr = getEventAttributes(ev);
      const mrt = getNearestMrt(ev, state.mrtLine);
      const wx = getEventWeatherForecast(ev);
      const wxFirst = wx && wx.days.length ? wx.days[0] : null;
      const wxPillHtml = wxFirst
        ? `<span class="card-wx-pill mono" title="中央氣象署 7 天預報">${wxEmoji(wxFirst.dayWx)} ${esc(wxFirst.label.split(" ")[0])} ${esc(wxFirst.dayWx)} ${esc(wxFirst.dayTemp)}</span>`
        : "";
      const crowdChip = crowd.shortText
        ? `<span class="crowd-chip lv-${crowd.level} mono" title="${esc(crowd.detailText)}">${esc(crowd.shortText)}</span>`
        : "";
      const userKm = getUserDistKm(ev);
      const userDistPill = userKm !== null ? `<span class="user-dist-pill mono">🗺️🧍 ${esc(formatUserDist(userKm))}</span>` : "";
      const mrtLineHtml = mrt ? `<div class="card-meta-line muted mono"><span class="mrt-line-dots">${mrt.dotsHtml}</span>${esc(mrt.shortText)}</div>` : "";
      const attrRowHtml = `
        <div class="attr-row">
          ${userDistPill}
          <span class="attr-pill ${attr.isNight && !attr.isDay ? "night" : ""}">${esc(attr.dayNightShort)}</span>
          <span class="attr-pill ${attr.isOutdoor && !attr.isIndoor ? "outdoor" : ""}">${esc(attr.spaceShort)}</span>
          ${wxPillHtml}
        </div>`;
      const endingBadge = timing.isEndingSoon
        ? `<span class="badge ending mono">${timing.daysLeft === 0 ? "今日最後" : `剩 ${timing.daysLeft} 天結束`}</span>`
        : "";
      const longRunHint = timing.isLongRun && !timing.isEndingSoon && timing.daysLeft > 30
        ? ` · 長展期`
        : "";
      const badgesHtml = `
        <div class="badge-row">
          ${endingBadge}
          <span class="badge">${esc(ev.category || "活動")}</span>
          <span class="badge city">${esc(ev.city)}${ev.district ? " · " + esc(ev.district) : ""}</span>
          ${ev.isNew && !timing.isEndingSoon ? '<span class="badge new mono">NEW</span>' : ""}
          ${ev.priceType === "free" ? '<span class="badge free">免費</span>' : ""}
        </div>`;
      const saveBtnHtml = `
        <button class="bookmark-btn ${isSaved ? "saved" : ""}" data-save-id="${esc(ev.id)}" type="button" aria-label="收藏活動">
          ${isSaved ? "★" : "☆"}
        </button>`;
      const engageRowHtml = `
        <div class="card-engage-row">
          <div class="card-engage-left">
            <button class="mini-stat-btn ${isLiked ? "liked" : ""}" data-like-id="${esc(ev.id)}" type="button" aria-label="喜歡此活動">
              ${isLiked ? "❤️" : "♡"} ${likeCount}
            </button>
            <span class="view-stat mono">👁 ${viewCount}</span>
            <span class="view-stat mono">💬 ${commentCount}</span>
          </div>
          ${crowdChip}
        </div>`;

      if (imgUrl) {
        chunks.push(`
          <article class="event-card has-hero glass-panel" data-id="${esc(ev.id)}">
            <div class="card-hero">
              <img class="card-hero-img" src="${esc(imgUrl)}" alt="${esc(ev.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="const h=this.closest('.card-hero');const o=h.querySelector('.card-hero-overlay');o.className='card-top';h.nextElementSibling.prepend(o);h.remove();" />
              <div class="card-hero-overlay">
                ${badgesHtml}
                ${saveBtnHtml}
              </div>
            </div>
            <div class="card-content">
              <h2 class="card-title">${esc(ev.title)}</h2>
              ${attrRowHtml}
              <div class="card-meta">
                <div class="card-meta-line mono">◷ ${esc(ev.timeText || "依官網公告")}${longRunHint}</div>
                <div class="card-meta-line">◎ ${esc(ev.venue || ev.address || ev.city)}</div>
                ${mrtLineHtml}
              </div>
              <div class="card-footer">
                <span class="price-pill mono ${ev.priceType === "free" ? "free" : ""}">${esc(ev.priceText || "依官網公告")}</span>
              </div>
              ${engageRowHtml}
            </div>
          </article>`);
      } else {
        chunks.push(`
          <article class="event-card glass-panel" data-id="${esc(ev.id)}">
            <div class="card-content">
              <div class="card-top">
                ${badgesHtml}
                ${saveBtnHtml}
              </div>
              <h2 class="card-title">${esc(ev.title)}</h2>
              ${attrRowHtml}
              <div class="card-meta">
                <div class="card-meta-line mono">◷ ${esc(ev.timeText || "依官網公告")}${longRunHint}</div>
                <div class="card-meta-line">◎ ${esc(ev.venue || ev.address || ev.city)}</div>
                ${mrtLineHtml}
                <div class="card-meta-line muted">◈ ${esc(ev.organizer || "主辦單位見詳情")}</div>
              </div>
              <div class="card-footer">
                <span class="price-pill mono ${ev.priceType === "free" ? "free" : ""}">${esc(ev.priceText || "依官網公告")}</span>
              </div>
              ${engageRowHtml}
            </div>
          </article>`);
      }

      if (showAds && (idx + 1) % 6 === 0 && adCount < 6) {
        adCount++;
        chunks.push(renderSwipeAdSlot(adCount));
      }
    });

    if (events.length > limit) {
      const remaining = events.length - limit;
      chunks.push(`
        <div class="load-more-wrap">
          <button id="btnLoadMore" class="btn-primary" type="button">＋ 載入更多活動（還有 ${remaining} 場）</button>
          <span class="mono muted" style="font-size:0.76rem;">目前顯示 ${visibleSlice.length} / ${events.length} 場</span>
        </div>`);
    }

    grid.innerHTML = chunks.join("");
  }

  function countActiveFilters() {
    let n = 0;
    if (state.query.trim()) n++;
    if (state.city !== "all") n++;
    if (state.district !== "all") n++;
    if (state.category !== "all") n++;
    if (state.mrtLine !== "all") n++;
    if (state.mrtMaxWalk > 0) n++;
    if (state.daytime) n++;
    if (state.nighttime) n++;
    if (state.indoor) n++;
    if (state.outdoor) n++;
    if (state.dateFilter !== "all") n++;
    if (state.weekend) n++;
    if (state.endingSoon) n++;
    if (state.free) n++;
    if (state.rainySavior) n++;
    if (state.savedOnly) n++;
    if (state.sort !== "crowdDesc") n++;
    return n;
  }

  const MRT_LINE_LABELS = {
    blue: "藍線 板南", red: "紅線 淡水信義", green: "綠線 松山新店",
    orange: "橘線 中和新蘆", brown: "棕線 文湖", yellow: "黃線 環狀", rail: "機捷／台鐵"
  };

  function syncFilterStatusUI() {
    const totalActive = countActiveFilters();
    const clearBtn = $("btnClearAllFilters");
    const shareBtn = $("btnShareFilters");
    if (clearBtn) {
      clearBtn.classList.toggle("hidden", totalActive === 0);
      clearBtn.textContent = `↺ 清除條件 (${totalActive})`;
    }
    if (shareBtn) {
      shareBtn.classList.toggle("hidden", totalActive === 0);
    }

    const mrtParts = [];
    if (state.mrtLine !== "all") mrtParts.push(MRT_LINE_LABELS[state.mrtLine] || state.mrtLine);
    if (state.mrtMaxWalk > 0) mrtParts.push(`${state.mrtMaxWalk}分內`);
    const mrtBadge = $("mrtFilterBadge");
    if (mrtBadge) {
      mrtBadge.classList.toggle("hidden", mrtParts.length === 0);
      mrtBadge.textContent = mrtParts.join(" · ");
    }
    const mrtBtn = $("btnToggleMrtPanel");
    if (mrtBtn) mrtBtn.classList.toggle("has-active", mrtParts.length > 0);

    const catBadge = $("catFilterBadge");
    if (catBadge) {
      catBadge.classList.toggle("hidden", state.category === "all");
      catBadge.textContent = state.category === "all" ? "" : state.category;
    }
    const catBtn = $("btnToggleCatPanel");
    if (catBtn) catBtn.classList.toggle("has-active", state.category !== "all");

    const spaceParts = [];
    if (state.daytime) spaceParts.push("日間");
    if (state.nighttime) spaceParts.push("夜間");
    if (state.indoor) spaceParts.push("室內");
    if (state.outdoor) spaceParts.push("戶外");
    const spaceBadge = $("spaceFilterBadge");
    if (spaceBadge) {
      spaceBadge.classList.toggle("hidden", spaceParts.length === 0);
      spaceBadge.textContent = spaceParts.join("·");
    }
    const spaceBtn = $("btnToggleSpacePanel");
    if (spaceBtn) spaceBtn.classList.toggle("has-active", spaceParts.length > 0);
  }

  function syncFiltersToUrl() {
    try {
      const u = new URL(window.location.href);
      const keepEvent = u.searchParams.get("event");
      const keepPost = u.searchParams.get("post");
      const p = new URLSearchParams();
      if (keepEvent) p.set("event", keepEvent);
      if (keepPost) p.set("post", keepPost);
      if (state.city !== "all") p.set("city", state.city);
      if (state.district !== "all") p.set("dist", state.district);
      if (state.category !== "all") p.set("cat", state.category);
      if (!state.hotTop30) p.set("hot", "0");
      if (state.dateFilter !== "all") p.set("date", state.dateFilter);
      if (state.weekend) p.set("weekend", "1");
      if (state.endingSoon) p.set("ending", "1");
      if (state.free) p.set("free", "1");
      if (state.rainySavior) p.set("rainy", "1");
      if (state.daytime) p.set("day", "1");
      if (state.nighttime) p.set("night", "1");
      if (state.indoor) p.set("in", "1");
      if (state.outdoor) p.set("out", "1");
      if (state.mrtLine !== "all") p.set("mrt", state.mrtLine);
      if (state.mrtMaxWalk > 0) p.set("walk", String(state.mrtMaxWalk));
      if (state.query.trim()) p.set("q", state.query.trim());
      if (state.sort !== "crowdDesc" && state.sort !== "nearestMe") p.set("sort", state.sort);
      const qs = p.toString();
      const nextUrl = u.pathname + (qs ? `?${qs}` : "") + u.hash;
      history.replaceState(null, "", nextUrl);
    } catch {}
  }

  function restoreFiltersFromUrl() {
    try {
      const p = new URLSearchParams(window.location.search);
      if (p.get("city") === "台北市" || p.get("city") === "新北市") state.city = p.get("city");
      if (p.get("dist")) state.district = p.get("dist");
      if (p.get("cat")) state.category = p.get("cat");
      if (p.get("hot") === "0") state.hotTop30 = false;
      else if (p.get("hot") === "1") state.hotTop30 = true;
      else if (p.get("cat") || p.get("mrt") || p.get("date") || p.get("q") || p.get("weekend")) state.hotTop30 = false;
      const pd = p.get("date");
      if (pd === "all") state.dateFilter = "all";
      else if (pd && /^\d{4}-\d{2}-\d{2}$/.test(pd)) state.dateFilter = pd < todayYmd() ? todayYmd() : pd;
      if (p.get("weekend") === "1") { state.weekend = true; state.dateFilter = "all"; }
      if (p.get("ending") === "1") state.endingSoon = true;
      if (p.get("free") === "1") state.free = true;
      if (p.get("rainy") === "1") state.rainySavior = true;
      if (p.get("day") === "1") state.daytime = true;
      if (p.get("night") === "1") state.nighttime = true;
      if (p.get("in") === "1") state.indoor = true;
      if (p.get("out") === "1") state.outdoor = true;
      if (p.get("mrt")) state.mrtLine = p.get("mrt");
      if (p.get("walk")) state.mrtMaxWalk = Number(p.get("walk")) || 0;
      if (p.get("q")) {
        state.query = p.get("q");
        $("searchInput").value = state.query;
        $("btnClearSearch").classList.remove("hidden");
      }
      if (p.get("sort")) {
        const sel = $("sortSelect");
        if ([...sel.options].some((o) => o.value === p.get("sort"))) {
          state.sort = p.get("sort");
          sel.value = state.sort;
        }
      }
      if (state.mrtLine !== "all" || state.mrtMaxWalk > 0) {
        state.mrtPanelOpen = true;
        $("mrtPanel").classList.add("is-open");
        $("btnToggleMrtPanel").setAttribute("aria-expanded", "true");
        $("mrtChevron").textContent = "▴";
      }
      if (state.daytime || state.nighttime || state.indoor || state.outdoor) {
        state.spacePanelOpen = true;
        $("spacePanel").classList.add("is-open");
        $("btnToggleSpacePanel").setAttribute("aria-expanded", "true");
        $("spaceChevron").textContent = "▴";
      }
      if (state.category !== "all") {
        state.catPanelOpen = true;
        $("catPanel").classList.add("is-open");
        $("btnToggleCatPanel").setAttribute("aria-expanded", "true");
        $("catChevron").textContent = "▴";
      }
    } catch {}
  }

  // 純向量 SVG 雙北平面分區熱點圖座標配置（依真實地理方位排布，零外部資源、秒開不卡）
  const FLAT_MAP_ZONES = [
    // 北側（淡水／北投／士林／金山萬里）
    { city: "新北市", dist: "淡水區", label: "淡水", x: 108, y: 20, w: 92, h: 52 },
    { city: "台北市", dist: "北投區", label: "北投", x: 208, y: 20, w: 92, h: 52 },
    { city: "台北市", dist: "士林區", label: "士林", x: 308, y: 20, w: 96, h: 52 },
    { city: "新北市", dist: "瑞芳區", label: "瑞芳", x: 508, y: 50, w: 88, h: 52 },
    // 中北側（蘆洲／三重／大同／中山／內湖／汐止）
    { city: "新北市", dist: "蘆洲區", label: "蘆洲", x: 108, y: 80, w: 84, h: 50 },
    { city: "台北市", dist: "大同區", label: "大同", x: 200, y: 80, w: 84, h: 50 },
    { city: "台北市", dist: "中山區", label: "中山", x: 292, y: 80, w: 94, h: 50 },
    { city: "台北市", dist: "內湖區", label: "內湖", x: 394, y: 80, w: 98, h: 50 },
    { city: "新北市", dist: "汐止區", label: "汐止", x: 500, y: 110, w: 96, h: 50 },
    // 核心都會帶（新莊／三重／萬華／中正／大安／松山／信義／南港）
    { city: "新北市", dist: "新莊區", label: "新莊", x: 16,  y: 138, w: 84, h: 54 },
    { city: "新北市", dist: "三重區", label: "三重", x: 108, y: 138, w: 84, h: 54 },
    { city: "台北市", dist: "萬華區", label: "萬華", x: 200, y: 138, w: 84, h: 54 },
    { city: "台北市", dist: "中正區", label: "中正", x: 292, y: 138, w: 94, h: 54 },
    { city: "台北市", dist: "松山區", label: "松山", x: 394, y: 138, w: 98, h: 54 },
    { city: "台北市", dist: "南港區", label: "南港", x: 500, y: 168, w: 96, h: 54 },
    // 中南核心（板橋／永和／大安／信義）
    { city: "新北市", dist: "板橋區", label: "板橋", x: 108, y: 200, w: 94, h: 54 },
    { city: "新北市", dist: "永和區", label: "永和", x: 210, y: 200, w: 82, h: 54 },
    { city: "台北市", dist: "大安區", label: "大安", x: 300, y: 200, w: 92, h: 54 },
    { city: "台北市", dist: "信義區", label: "信義", x: 400, y: 200, w: 92, h: 54 },
    // 南側與西南（鶯歌／三峽／土城／中和／文山／新店）
    { city: "新北市", dist: "鶯歌區", label: "鶯歌", x: 16,  y: 262, w: 84, h: 52 },
    { city: "新北市", dist: "土城區", label: "土城", x: 108, y: 262, w: 94, h: 52 },
    { city: "新北市", dist: "中和區", label: "中和", x: 210, y: 262, w: 82, h: 52 },
    { city: "台北市", dist: "文山區", label: "文山", x: 300, y: 262, w: 92, h: 52 },
    { city: "新北市", dist: "新店區", label: "新店", x: 400, y: 262, w: 96, h: 52 },
    { city: "新北市", dist: "三峽區", label: "三峽", x: 16,  y: 322, w: 96, h: 48 }
  ];

  function renderFlatMap() {
    const wrap = $("taipeiFlatMap");
    if (!wrap || !state.flatMapOpen) return;
    // 計算各區活動數（依目前日期／免費／分類條件，不含地區本身，方便使用者橫向比較哪區最多活動）
    const distCounts = new Map();
    for (const ev of state.db.events) {
      if (state.category !== "all" && ev.category !== state.category) continue;
      if (state.free && ev.priceType !== "free") continue;
      if (state.dateFilter !== "all" && !eventCoversDate(ev, state.dateFilter)) continue;
      if (state.weekend && !isThisWeekend(ev)) continue;
      if (ev.district) distCounts.set(ev.district, (distCounts.get(ev.district) || 0) + 1);
    }

    const tiles = FLAT_MAP_ZONES.map((z) => {
      const cnt = distCounts.get(z.dist) || 0;
      const heat = cnt >= 21 ? "lv3" : cnt >= 6 ? "lv2" : cnt >= 1 ? "lv1" : "lv0";
      const isSelected = state.city === z.city && state.district === z.dist;
      const cityTag = z.city === "台北市" ? "tpe" : "ntpc";
      return `
        <g class="map-tile ${heat} ${cityTag} ${isSelected ? "selected" : ""}" data-map-city="${esc(z.city)}" data-map-dist="${esc(z.dist)}" role="button" tabindex="0" aria-label="${esc(z.city + z.dist)} ${cnt} 場活動">
          <rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="12" ry="12" />
          <text class="tile-name" x="${z.x + z.w / 2}" y="${z.y + z.h / 2 - 4}" text-anchor="middle">${esc(z.label)}</text>
          <text class="tile-cnt" x="${z.x + z.w / 2}" y="${z.y + z.h / 2 + 14}" text-anchor="middle">${cnt > 0 ? `${cnt} 場` : "—"}</text>
        </g>`;
    }).join("");

    wrap.innerHTML = `
      <svg class="flat-map-svg" viewBox="0 0 612 384" role="img" aria-label="台北市與新北市平面活動熱區地圖">
        <!-- 淡水河／基隆河極簡裝飾線 -->
        <path class="map-river" d="M 185 10 Q 198 120 196 220 Q 195 290 212 375" fill="none" />
        <path class="map-river" d="M 196 95 Q 340 112 595 104" fill="none" />
        ${tiles}
      </svg>`;
  }

  function renderAll() {
    const filtered = getFilteredEvents();
    syncFilterStatusUI();
    syncFiltersToUrl();
    renderFlatMap();
    renderList(filtered);
  }

  function toggleSave(eventId) {
    let nowSaved = false;
    if (state.savedSet.has(eventId)) {
      state.savedSet.delete(eventId);
      TPStore.adjustEventSaves(eventId, -1);
      showToast("已取消收藏");
    } else {
      state.savedSet.add(eventId);
      nowSaved = true;
      TPStore.adjustEventSaves(eventId, 1);
      showToast(state.user ? `已加入 ${state.user.name} 的雲端收藏` : "已暫存收藏（登入後可跨裝置同步）");
    }
    if (window.TPSupabase && TPSupabase.isOnline() && state.user && state.user.id) {
      TPSupabase.syncFavorite(state.user.id, eventId, nowSaved);
    }
    persistSaved();
    renderAll();
    if (state.activeEventId === eventId) updateDetailSaveBtn(eventId);
  }

  function updateDetailSaveBtn(eventId) {
    const btn = $("btnDetailSave");
    const saved = state.savedSet.has(eventId);
    btn.textContent = saved ? "★ 已收藏（點擊取消）" : "☆ 收藏活動";
  }

  function openDetail(eventId) {
    const ev = state.db.events.find((x) => x.id === eventId);
    if (!ev) return;
    state.activeEventId = eventId;

    $("detailBadges").innerHTML = `
      <span class="badge">${esc(ev.category || "活動")}</span>
      <span class="badge city">${esc(ev.city)}${ev.district ? " · " + esc(ev.district) : ""}</span>
      ${ev.isNew ? '<span class="badge new mono">NEW</span>' : ""}`;
    const heroWrap = $("detailHeroWrap");
    const heroImg = $("detailHero");
    const heroUrl = cleanImgUrl(ev.image);
    if (heroUrl) {
      heroWrap.classList.remove("hidden");
      heroImg.onerror = () => heroWrap.classList.add("hidden");
      heroImg.src = heroUrl;
      heroImg.alt = ev.title || "";
    } else {
      heroImg.onerror = null;
      heroImg.removeAttribute("src");
      heroWrap.classList.add("hidden");
    }

    $("detailTitle").textContent = ev.title;
    // 累加並顯示觀看數與按讚數
    const views = TPStore.incrementEventView(eventId);
    $("detailViewCount").textContent = String(views);
    updateDetailLikeBtn(eventId);
    const adminEditBtn = $("btnDetailAdminEdit");
    if (adminEditBtn) {
      const isAdm = window.TPStore && TPStore.isAdmin(state.user);
      adminEditBtn.classList.toggle("hidden", !isAdm);
      if (isAdm) adminEditBtn.href = `./admin.html?edit=${encodeURIComponent(eventId)}`;
    }
    renderAll();

    // 詳情頁廣告位
    const adSlot = $("detailAdSlot");
    if (TPStore.isAdsEnabled()) {
      adSlot.innerHTML = `<span class="ad-tag">Google AdSense 詳情橫幅預留位</span> <span class="muted">· 討論區上方高轉換黃金版位</span>`;
      adSlot.classList.remove("hidden");
    } else {
      adSlot.classList.add("hidden");
    }

    $("detailSummary").textContent = ev.summary || "請前往活動官網查看完整場次與說明。";
    const attr = getEventAttributes(ev);
    const mrt = getNearestMrt(ev);
    $("detailTime").textContent = ev.timeText || "依官網公告";
    $("detailPrice").textContent = ev.priceText || "依官網公告";
    $("detailDayNight").textContent = attr.dayNightLabel;
    $("detailSpace").textContent = attr.spaceLabel;
    const crowdInfo = estimateDailyCrowd(ev);
    $("detailCrowd").textContent = crowdInfo.detailText || "";
    $("detailCrowd").closest(".meta-item").classList.toggle("hidden", !crowdInfo.detailText);
    $("detailPlace").textContent = [ev.venue, ev.address].filter(Boolean).join(" — ");
    const uKm = getUserDistKm(ev);
    const uDistNote = uKm !== null ? ` ｜ 🗺️🧍 ${formatUserDist(uKm)}` : "";
    $("detailMrt").textContent = (mrt ? mrt.detailText : "建議點擊 Google Maps 查看公車／轉乘路線") + uDistNote;
    $("detailOrganizer").textContent = ev.organizer || "依官網公告";
    $("detailSource").textContent = ev.sourceName || ev.sourceId || "公開活動來源";

    // 顯示中央氣象署 7 天內活動日預估天氣
    const wxBox = $("detailWeatherBox");
    const wx = getEventWeatherForecast(ev);
    if (wx && wx.days.length > 0) {
      const rainNote = wx.hasRain
        ? `<div class="weather-rain-tip">☔ 預報期間有降雨機率${attr.isOutdoor ? "（此活動含戶外場地，建議備妥雨具或改看「☔ 雨天救星」室內場）" : "（好消息：此活動為室內場館，下雨也能安心逛！）"}</div>`
        : "";
      const dayCards = wx.days.map((d) => `
        <div class="weather-day-card">
          <div class="weather-day-top"><span>${esc(d.label)}</span><span>${wxEmoji(d.dayWx)}</span></div>
          <div>☀ 白天：${esc(d.dayWx)} <span class="mono">${esc(d.dayTemp)}</span></div>
          <div class="muted">☾ 晚上：${esc(d.nightWx)} <span class="mono">${esc(d.nightTemp)}</span></div>
        </div>`).join("");
      wxBox.innerHTML = `
        <div class="weather-head">
          <span>🌤️ 中央氣象署・${esc(ev.city)}活動日預估天氣（7天內）</span>
          <a href="${esc(wx.sourceUrl)}" target="_blank" rel="noopener noreferrer">氣象署發布 ${esc(wx.publishedAt)} ↗</a>
        </div>
        <div class="weather-days-grid">${dayCards}</div>
        ${rainNote}`;
      wxBox.classList.remove("hidden");
    } else {
      wxBox.classList.add("hidden");
    }

    $("btnGcal").href = buildGoogleCalendarUrl(ev);
    $("btnGmaps").href = buildGoogleMapsUrl(ev);
    $("btnShareLine").href = buildLineShareUrl(ev);
    $("btnOfficial").href = ev.url || "#";
    updateDetailSaveBtn(eventId);

    // 附近順遊推薦
    const nearby = getNearbyEvents(ev, 4);
    const nearbySec = $("nearbySection");
    if (nearby.length > 0) {
      $("nearbyList").innerHTML = nearby.map(({ ev: x, km }) => `
        <button class="nearby-item" type="button" data-jump-id="${esc(x.id)}">
          <div>
            <div class="nearby-item-title">${esc(x.title)}</div>
            <div class="nearby-item-sub mono">◷ ${esc(x.timeText)} · ${esc(x.venue)}</div>
          </div>
          <span class="badge city mono">${km < 0.15 ? "同場館" : `${km.toFixed(1)}km`}</span>
        </button>`).join("");
      nearbySec.classList.remove("hidden");
    } else {
      nearbySec.classList.add("hidden");
    }

    // 更新瀏覽器網址列為可分享直連網址（不重整頁面）
    try {
      const u = new URL(window.location.href);
      u.searchParams.set("event", eventId);
      history.replaceState(null, "", u.toString());
    } catch {}

    $("commentText").value = "";
    $("charCounter").textContent = "0 / 300";
    renderComments(eventId);
    if (window.TPSupabase && TPSupabase.isOnline()) {
      TPSupabase.fetchEventComments(eventId).then((list) => {
        if (list && state.activeEventId === eventId) renderComments(eventId);
      });
    }

    $("detailOverlay").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function updateDetailLikeBtn(eventId) {
    const btn = $("btnDetailLike");
    const liked = TPStore.getUserLikedEvents(state.user).has(eventId);
    const cnt = TPStore.getEventLikes(eventId);
    btn.classList.toggle("liked", liked);
    btn.innerHTML = `${liked ? "❤️" : "♡"} 喜歡 <span id="detailLikeCount" class="mono">${cnt}</span>`;
  }

  let activeReportTarget = null;

  function renderComments(eventId, highlightPostId = "") {
    const list = loadComments(eventId);
    const visibleCount = list.filter((c) => !c.hiddenByReports).length;
    $("commentCount").textContent = String(visibleCount);
    const box = $("commentList");
    if (list.length === 0) {
      box.innerHTML = `<p class="muted" style="font-size:0.82rem;margin:4px 0;">還沒有人留言，搶先分享這場活動的交通、排隊或購票情報吧！</p>`;
      return;
    }
    const likedPosts = TPStore.getUserLikedPosts(state.user);
    const adminMode = TPStore.isAdmin(state.user);

    box.innerHTML = list.map((c) => {
      if (c.hiddenByReports && !adminMode) {
        return `<div class="comment-item"><p class="comment-hidden-notice">🚫 此則留言因多名用戶檢舉廣告／不當內容已暫時隱藏，待 Admin 審核。</p></div>`;
      }
      const pKey = `${eventId}::${c.id}`;
      const isLiked = likedPosts.has(pKey);
      const isSaved = TPStore.isPostSaved(eventId, c.id, state.user);
      const hl = highlightPostId && highlightPostId === c.id ? "highlighted" : "";
      const adminDel = adminMode
        ? `<button class="mini-stat-btn danger-mini" data-post-admin-del="${esc(c.id)}" type="button">🗑️ Admin刪除</button>`
        : "";
      return `
        <div class="comment-item ${hl}" data-post-id="${esc(c.id)}">
          <div class="comment-item-top">
            <span class="comment-author">${esc(c.author)}${c.hiddenByReports ? " [已自動隱藏]" : ""}</span>
            <span class="mono muted">${esc(formatIsoShort(c.createdAt))}</span>
          </div>
          <p class="comment-body">${esc(c.text)}</p>
          <div class="comment-actions">
            <button class="mini-stat-btn ${isLiked ? "liked" : ""}" data-post-like="${esc(c.id)}" type="button">👍 ${Number(c.likes || 0)}</button>
            <button class="mini-stat-btn ${isSaved ? "saved-post" : ""}" data-post-save="${esc(c.id)}" type="button">${isSaved ? "★ 已收藏" : "🔖 收藏"}</button>
            <button class="mini-stat-btn" data-post-share="${esc(c.id)}" type="button">🔗 分享</button>
            <button class="mini-stat-btn danger-mini" data-post-report="${esc(c.id)}" type="button">🚩 檢舉</button>
            ${adminDel}
          </div>
        </div>`;
    }).join("");
  }

  function openAuthSheet() {
    const body = $("authBody");
    if (state.user) {
      const savedPosts = TPStore.getSavedPosts(state.user);
      const isAdm = TPStore.isAdmin(state.user);
      const postsHtml = savedPosts.length > 0
        ? `<div class="nearby-section"><h3 class="section-mini-title">🔖 我收藏的討論貼文（${savedPosts.length}）</h3><div class="nearby-list">${savedPosts.slice(0, 6).map((p) => `
            <button class="nearby-item" type="button" data-open-saved-post="${esc(p.eventId)}|${esc(p.postId)}">
              <div>
                <div class="nearby-item-title">${esc(p.eventTitle || "活動討論")}</div>
                <div class="nearby-item-sub">${esc(p.author)}：${esc(String(p.text || "").slice(0, 42))}</div>
              </div>
            </button>`).join("")}</div></div>`
        : "";
      body.innerHTML = `
        <div class="source-card">
          <div class="source-top">
            <span class="source-name">${esc(state.user.name)}</span>
            <span class="badge free">${esc(state.user.provider || "Google")} 已登入</span>
          </div>
          <span class="mono muted" style="font-size:0.78rem;">${esc(state.user.email)}</span>
          <p class="forum-hint" style="margin-top:6px;">已收藏 <strong>${state.savedSet.size}</strong> 場活動、<strong>${savedPosts.length}</strong> 則貼文。</p>
        </div>
        ${isAdm ? `<a href="./admin.html" class="btn-primary" style="text-decoration:none;">🛡️ 進入 Admin 管理員後台</a>` : ""}
        ${postsHtml}
        <button id="btnLogout" class="btn-glass" type="button">登出帳號</button>`;
      $("btnLogout").addEventListener("click", async () => {
        if (window.TPSupabase) await TPSupabase.signOut();
        state.user = null;
        TPStore.setUser(null);
        renderAuthButton();
        loadSaved();
        renderAll();
        closeOverlay("authOverlay");
        showToast("已切換回訪客模式");
      });
      body.querySelectorAll("[data-open-saved-post]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const [eid, pid] = btn.dataset.openSavedPost.split("|");
          closeOverlay("authOverlay");
          openDetail(eid);
          renderComments(eid, pid);
        });
      });
    } else {
      body.innerHTML = `
        <p class="forum-hint">匿名討論區<strong>免登入即可留言</strong>；使用 <strong>Google 或 LINE 登入</strong>可跨手機與電腦同步活動收藏與按讚。</p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <button id="btnQuickGoogle" class="btn-google" type="button">G 使用 Google 帳號登入</button>
          <button id="btnQuickLine" class="btn-line" type="button">LINE 使用 LINE 帳號快速登入</button>
        </div>`;
      $("btnQuickGoogle").addEventListener("click", async () => {
        if (!window.TPSupabase || !TPSupabase.isOnline()) {
          showToast("請於正式 HTTPS 網址使用 Google 登入");
          return;
        }
        showToast("正在導向 Google 安全登入…");
        const res = await TPSupabase.signInWithGoogle("/index.html");
        if (res && res.error) showToast("Google 登入尚未啟用：" + res.error.message);
      });
      $("btnQuickLine").addEventListener("click", () => {
        if (!window.TPSupabase || !TPSupabase.isOnline()) {
          showToast("請於正式 HTTPS 網址使用 LINE 登入");
          return;
        }
        showToast("正在導向 LINE 安全登入…");
        TPSupabase.signInWithLine();
      });
    }
    $("authOverlay").classList.remove("hidden");
  }

  function openInboxSheet(defaultCat = "建議改進") {
    $("inboxCategory").value = defaultCat;
    $("inboxOverlay").classList.remove("hidden");
  }

  function openCorrectionSheet() {
    const ev = state.db.events.find((x) => x.id === state.activeEventId);
    if (!ev) return;
    $("correctionTargetTitle").textContent = `對象活動：${ev.title}`;
    $("correctionMessage").value = "";
    $("correctionOverlay").classList.remove("hidden");
  }

  function openReportSheet(eventId, postId) {
    const ev = state.db.events.find((x) => x.id === eventId);
    const post = loadComments(eventId).find((c) => c.id === postId);
    if (!post) return;
    activeReportTarget = { eventId, eventTitle: ev ? ev.title : eventId, post };
    $("reportPreview").textContent = `${post.author}：「${post.text}」`;
    $("reportOverlay").classList.remove("hidden");
  }

  function openSourcesSheet() {
    if (!window.TPStore || !TPStore.isAdmin(state.user)) {
      showToast("此區僅限 Admin 管理員檢視");
      return;
    }
    const body = $("sourcesBody");
    const s = state.db.summary || {};
    const rows = (state.db.sources || []).map((src) => {
      const badgeCls = src.status === "ok" ? "free" : (src.status === "no_structured_data" ? "city" : "");
      const statusText = src.status === "ok" ? `成功 · ${src.count} 筆`
        : (src.status === "no_structured_data" ? "待補解析規則" : "抓取異常");
      return `
        <div class="source-card">
          <div class="source-top">
            <span class="source-name">${esc(src.name)}</span>
            <span class="badge ${badgeCls} mono">${esc(statusText)}</span>
          </div>
          <a class="source-url mono" href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.url)}</a>
          ${src.note ? `<span class="muted" style="font-size:0.75rem;">${esc(src.note)}</span>` : ""}
        </div>`;
    }).join("");

    body.innerHTML = `
      <div class="meta-grid">
        <div class="meta-item"><span class="meta-label">最後刷新時間</span><span class="meta-value mono">${esc(formatIsoShort(state.db.lastUpdated))}</span></div>
        <div class="meta-item"><span class="meta-label">收錄活動總數</span><span class="meta-value mono">${s.total ?? state.db.events.length} 場（新增 ${s.added ?? 0}）</span></div>
      </div>
      <p class="forum-hint">想不定時新增活動網站？只要在資料夾內的 <code class="mono">config/sources.json</code> 加入網址，再雙擊 <code class="mono">刷新活動資料.bat</code> 就會自動去重並新增，<strong>0 AI Token 消耗</strong>。</p>
      ${rows || '<p class="muted">尚無來源統計資料。</p>'}`;
    $("sourcesOverlay").classList.remove("hidden");
  }

  function closeOverlay(id) {
    $(id).classList.add("hidden");
    if ($("detailOverlay").classList.contains("hidden")) {
      document.body.style.overflow = "";
      state.activeEventId = null;
      try {
        const u = new URL(window.location.href);
        if (u.searchParams.has("event")) {
          u.searchParams.delete("event");
          history.replaceState(null, "", u.toString());
        }
      } catch {}
    }
  }

  function setView() {
    $("dockList").classList.toggle("active", !state.savedOnly);
    $("dockSaved").classList.toggle("active", state.savedOnly);
    renderAll();
  }

  function openSavedOnlyView() {
    state.query = "";
    state.city = "all";
    state.district = "all";
    state.category = "all";
    state.mrtLine = "all";
    state.mrtMaxWalk = 0;
    state.daytime = false;
    state.nighttime = false;
    state.indoor = false;
    state.outdoor = false;
    state.hotTop30 = false;
    state.dateFilter = "all";
    state.weekend = false;
    state.endingSoon = false;
    state.free = false;
    state.rainySavior = false;
    state.savedOnly = true;
    state.visibleCount = 48;
    $("searchInput").value = "";
    $("btnClearSearch").classList.add("hidden");
    syncQuickChipUI();
    syncTransitChipUI();
    syncDateUI();
    renderDistrictChips();
    renderCategoryChips();
    setView();
  }

  function resetFilters() {
    state.query = "";
    state.city = "all";
    state.district = "all";
    state.category = "all";
    state.mrtLine = "all";
    state.mrtMaxWalk = 0;
    state.daytime = false;
    state.nighttime = false;
    state.indoor = false;
    state.outdoor = false;
    state.hotTop30 = true;
    state.dateFilter = "all";
    state.weekend = false;
    state.endingSoon = false;
    state.free = false;
    state.rainySavior = false;
    state.savedOnly = false;
    state.sort = "crowdDesc";
    state.visibleCount = 24;
    $("sortSelect").value = "crowdDesc";
    $("searchInput").value = "";
    $("btnClearSearch").classList.add("hidden");
    syncQuickChipUI();
    syncTransitChipUI();
    syncDateUI();
    renderDistrictChips();
    renderCategoryChips();
    renderAll();
    const loader = $("appLoader");
    if (loader) {
      loader.classList.add("is-done");
      setTimeout(() => loader.remove(), 400);
    }
  }

  function syncTransitChipUI() {
    document.querySelectorAll("#transitChips .chip").forEach((btn) => {
      if (btn.dataset.mrtLine !== undefined) {
        btn.classList.toggle("active", btn.dataset.mrtLine === state.mrtLine);
      } else if (btn.dataset.mrtDist !== undefined) {
        btn.classList.toggle("active", Number(btn.dataset.mrtDist) === state.mrtMaxWalk);
      }
    });
  }

  function syncQuickChipUI() {
    document.querySelectorAll("#quickChips .chip, #spaceTimeChips .chip").forEach((btn) => {
      if (btn.dataset.filter === "city") {
        btn.classList.toggle("active", btn.dataset.val === state.city);
      } else if (btn.dataset.toggle) {
        btn.classList.toggle("active", Boolean(state[btn.dataset.toggle]));
      } else if (btn.dataset.sortQuick) {
        btn.classList.toggle("active", !state.hotTop30 && state.sort === btn.dataset.sortQuick);
      } else if (btn.dataset.action === "nearMe") {
        btn.classList.toggle("active", !state.hotTop30 && state.sort === "nearestMe" && Boolean(state.userPos));
      }
    });
    $("dockList").classList.toggle("active", state.view === "list" && !state.savedOnly);
    $("dockSaved").classList.toggle("active", state.view === "list" && state.savedOnly);
  }

  function bindEvents() {
    $("btnShareSite").addEventListener("click", async () => {
      const shareText = `Hi~! 推薦你這個「雙北市實體活動搜尋器」，台北新北展覽、市集、演唱會、捷運距離跟7天天氣一次查完：\n${SITE_ORIGIN}`;
      await shareOrCopy(shareText, "已複製搜尋器推薦訊息與網址，可直接貼給朋友 🔗");
    });
    $("btnBrandHub").addEventListener("click", () => {
      $("brandOverlay").classList.remove("hidden");
    });
    $("btnBrandInbox").addEventListener("click", () => {
      closeOverlay("brandOverlay");
      openInboxSheet("建議改進");
    });
    $("btnTheme").addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
    });
    $("btnAuth").addEventListener("click", openAuthSheet);
    $("btnSources").addEventListener("click", openSourcesSheet);
    $("btnInbox").addEventListener("click", () => openInboxSheet("建議改進"));
    $("footerInboxLink").addEventListener("click", (e) => {
      e.preventDefault();
      openInboxSheet("建議改進");
    });

    $("searchInput").addEventListener("input", (e) => {
      state.query = e.target.value;
      state.visibleCount = 24;
      $("btnClearSearch").classList.toggle("hidden", !state.query);
      renderAll();
    });
    $("btnClearSearch").addEventListener("click", () => {
      state.query = "";
      state.visibleCount = 24;
      $("searchInput").value = "";
      $("btnClearSearch").classList.add("hidden");
      renderAll();
    });

    $("btnToggleFlatMap").addEventListener("click", (e) => {
      e.stopPropagation();
      state.flatMapOpen = !state.flatMapOpen;
      $("flatMapPanel").classList.toggle("hidden", !state.flatMapOpen);
      $("btnToggleFlatMap").classList.toggle("active", state.flatMapOpen);
      $("btnToggleFlatMap").setAttribute("aria-expanded", String(state.flatMapOpen));
      const dMap = $("dockFlatMap");
      if (dMap) dMap.classList.toggle("active", state.flatMapOpen);
      if (state.flatMapOpen) renderFlatMap();
    });

    $("taipeiFlatMap").addEventListener("click", (e) => {
      const tile = e.target.closest("[data-map-dist]");
      if (!tile) return;
      const city = tile.dataset.mapCity;
      const dist = tile.dataset.mapDist;
      if (state.city === city && state.district === dist) {
        state.city = "all";
        state.district = "all";
        showToast("已切換回全部雙北");
      } else {
        state.city = city;
        state.district = dist;
        state.hotTop30 = false;
        showToast(`已篩選「${city}・${dist}」活動 📍`);
      }
      state.visibleCount = 24;
      syncQuickChipUI();
      renderDistrictChips();
      renderAll();
    });

    $("quickChips").addEventListener("click", (e) => {
      if (e.target.closest("#spaceTimeChips") || e.target.closest("#flatMapPanel") || e.target.closest("#btnToggleFlatMap")) return;
      const btn = e.target.closest(".chip");
      if (!btn) return;
      state.visibleCount = 24;
      if (btn.dataset.action === "nearMe") {
        if (state.sort === "nearestMe" && state.userPos) {
          state.sort = "crowdDesc";
          $("sortSelect").value = "crowdDesc";
          syncQuickChipUI();
          renderAll();
        } else if (state.userPos) {
          state.sort = "nearestMe";
          $("sortSelect").value = "nearestMe";
          syncQuickChipUI();
          renderAll();
        } else {
          requestNearMeLocation();
        }
        return;
      }
      if (btn.dataset.sortQuick) {
        state.hotTop30 = false;
        state.sort = btn.dataset.sortQuick;
        $("sortSelect").value = state.sort;
        syncQuickChipUI();
        renderAll();
        return;
      }
      if (btn.dataset.filter === "city") {
        state.city = btn.dataset.val;
        state.district = "all";
        renderDistrictChips();
      } else if (btn.dataset.toggle) {
        const key = btn.dataset.toggle;
        if (key === "savedOnly" && !state.savedOnly) {
          openSavedOnlyView();
          return;
        }
        state[key] = !state[key];
        // 開啟「本週末」時自動改為不限單日，避免與指定日期互相衝突
        if (key === "weekend" && state.weekend) {
          state.dateFilter = "all";
          syncDateUI();
        }
      }
      syncQuickChipUI();
      renderAll();
    });

    $("dateChips").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn || !btn.dataset.date) return;
      const k = btn.dataset.date;
      state.dateFilter = k === "today" ? todayYmd() : k === "tomorrow" ? tomorrowYmd() : "all";
      if (state.dateFilter !== "all") state.weekend = false;
      state.visibleCount = 24;
      syncDateUI();
      syncQuickChipUI();
      renderAll();
    });

    $("dateInput").addEventListener("change", (e) => {
      const v = e.target.value;
      state.dateFilter = v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "all";
      if (state.dateFilter !== "all") state.weekend = false;
      state.visibleCount = 24;
      syncDateUI();
      syncQuickChipUI();
      renderAll();
    });

    $("districtChips").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      state.visibleCount = 24;
      state.district = btn.dataset.district;
      renderDistrictChips();
      renderAll();
    });

    $("spaceTimeChips").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn || !btn.dataset.toggle) return;
      state.visibleCount = 24;
      const key = btn.dataset.toggle;
      state[key] = !state[key];
      syncQuickChipUI();
      renderAll();
    });

    $("btnToggleMrtPanel").addEventListener("click", () => {
      state.mrtPanelOpen = !state.mrtPanelOpen;
      $("mrtPanel").classList.toggle("is-open", state.mrtPanelOpen);
      $("btnToggleMrtPanel").setAttribute("aria-expanded", String(state.mrtPanelOpen));
      $("mrtChevron").textContent = state.mrtPanelOpen ? "▴" : "▾";
    });

    $("btnToggleSpacePanel").addEventListener("click", () => {
      state.spacePanelOpen = !state.spacePanelOpen;
      $("spacePanel").classList.toggle("is-open", state.spacePanelOpen);
      $("btnToggleSpacePanel").setAttribute("aria-expanded", String(state.spacePanelOpen));
      $("spaceChevron").textContent = state.spacePanelOpen ? "▴" : "▾";
    });

    $("btnToggleCatPanel").addEventListener("click", () => {
      state.catPanelOpen = !state.catPanelOpen;
      $("catPanel").classList.toggle("is-open", state.catPanelOpen);
      $("btnToggleCatPanel").setAttribute("aria-expanded", String(state.catPanelOpen));
      $("catChevron").textContent = state.catPanelOpen ? "▴" : "▾";
    });

    $("btnClearAllFilters").addEventListener("click", () => {
      resetFilters();
      showToast("已清除所有篩選條件");
    });

    $("btnShareFilters").addEventListener("click", async () => {
      syncFiltersToUrl();
      const shareUrl = `${SITE_ORIGIN}/${window.location.search}`;
      const shareText = `${SHARE_INTRO}\n${shareUrl}`;
      await shareOrCopy(shareText, "已複製推薦訊息與篩選網址，直接貼給朋友吧 🔗");
    });

    $("categoryChips").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      state.visibleCount = 24;
      state.category = btn.dataset.cat;
      renderCategoryChips();
      renderAll();
    });

    $("transitChips").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      state.visibleCount = 24;
      if (btn.dataset.mrtLine !== undefined) {
        state.mrtLine = btn.dataset.mrtLine;
      } else if (btn.dataset.mrtDist !== undefined) {
        const val = Number(btn.dataset.mrtDist);
        state.mrtMaxWalk = state.mrtMaxWalk === val ? 0 : val;
      }
      syncTransitChipUI();
      renderAll();
    });

    $("sortSelect").addEventListener("change", (e) => {
      const val = e.target.value;
      if (val === "nearestMe" && !state.userPos) {
        requestNearMeLocation();
        return;
      }
      state.sort = val;
      state.visibleCount = 24;
      syncQuickChipUI();
      renderAll();
    });

    $("listView").addEventListener("click", (e) => {
      if (e.target.closest("#btnLoadMore")) {
        state.visibleCount += 24;
        renderAll();
        return;
      }
      const inboxTrigger = e.target.closest("[data-open-inbox]");
      if (inboxTrigger) {
        e.preventDefault();
        openInboxSheet(inboxTrigger.dataset.openInbox);
        return;
      }
      const likeBtn = e.target.closest("[data-like-id]");
      if (likeBtn) {
        e.stopPropagation();
        const res = TPStore.toggleEventLike(likeBtn.dataset.likeId, state.user);
        renderAll();
        if (state.activeEventId === likeBtn.dataset.likeId) updateDetailLikeBtn(state.activeEventId);
        showToast(res.liked ? "已按讚喜歡此活動 ❤️" : "已取消喜歡");
        return;
      }
      const saveBtn = e.target.closest("[data-save-id]");
      if (saveBtn) {
        e.stopPropagation();
        toggleSave(saveBtn.dataset.saveId);
        return;
      }
      const card = e.target.closest(".event-card");
      if (card) openDetail(card.dataset.id);
    });

    $("dockList").addEventListener("click", () => {
      state.savedOnly = false;
      syncQuickChipUI();
      setView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    $("dockFlatMap").addEventListener("click", () => {
      if (state.flatMapOpen && window.scrollY < 160) {
        state.flatMapOpen = false;
      } else {
        state.flatMapOpen = true;
      }
      $("flatMapPanel").classList.toggle("hidden", !state.flatMapOpen);
      $("btnToggleFlatMap").classList.toggle("active", state.flatMapOpen);
      $("btnToggleFlatMap").setAttribute("aria-expanded", String(state.flatMapOpen));
      $("dockFlatMap").classList.toggle("active", state.flatMapOpen);
      if (state.flatMapOpen) {
        renderFlatMap();
        $("flatMapPanel").scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
    $("dockSaved").addEventListener("click", () => {
      openSavedOnlyView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    $("dockTop").addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    $("btnDetailSave").addEventListener("click", () => {
      if (state.activeEventId) toggleSave(state.activeEventId);
    });
    $("btnDetailLike").addEventListener("click", () => {
      if (!state.activeEventId) return;
      const res = TPStore.toggleEventLike(state.activeEventId, state.user);
      updateDetailLikeBtn(state.activeEventId);
      renderAll();
      showToast(res.liked ? "已按讚喜歡此活動 ❤️" : "已取消喜歡");
    });
    $("btnReportCorrection").addEventListener("click", openCorrectionSheet);

    // 貼文按讚／收藏／分享／檢舉／Admin 刪除
    $("commentList").addEventListener("click", async (e) => {
      if (!state.activeEventId) return;
      const likeBtn = e.target.closest("[data-post-like]");
      if (likeBtn) {
        TPStore.togglePostLike(state.activeEventId, likeBtn.dataset.postLike, state.user);
        renderComments(state.activeEventId);
        return;
      }
      const saveBtn = e.target.closest("[data-post-save]");
      if (saveBtn) {
        const pid = saveBtn.dataset.postSave;
        const ev = state.db.events.find((x) => x.id === state.activeEventId);
        const post = loadComments(state.activeEventId).find((c) => c.id === pid);
        if (post) {
          const saved = TPStore.toggleSavePost(state.activeEventId, ev ? ev.title : "", post, state.user);
          renderComments(state.activeEventId);
          showToast(saved ? "已收藏此則討論貼文" : "已取消收藏貼文");
        }
        return;
      }
      const shareBtn = e.target.closest("[data-post-share]");
      if (shareBtn) {
        const pid = shareBtn.dataset.postShare;
        const shareUrl = `${SITE_ORIGIN}/?event=${encodeURIComponent(state.activeEventId)}&post=${encodeURIComponent(pid)}`;
        const shareText = `${SHARE_INTRO}\n${shareUrl}`;
        await shareOrCopy(shareText, "已複製推薦訊息與貼文本站連結 🔗");
        return;
      }
      const repBtn = e.target.closest("[data-post-report]");
      if (repBtn) {
        openReportSheet(state.activeEventId, repBtn.dataset.postReport);
        return;
      }
      const delBtn = e.target.closest("[data-post-admin-del]");
      if (delBtn && TPStore.isAdmin(state.user)) {
        TPStore.deleteComment(state.activeEventId, delBtn.dataset.postAdminDel);
        renderComments(state.activeEventId);
        renderAll();
        showToast("Admin 已刪除此則討論貼文");
      }
    });

    // 站長信箱送出
    $("inboxForm").addEventListener("submit", (e) => {
      e.preventDefault();
      TPStore.addInboxMessage({
        category: $("inboxCategory").value,
        subject: $("inboxSubject").value.trim(),
        message: $("inboxMessage").value.trim(),
        contact: $("inboxContact").value.trim()
      });
      $("inboxForm").reset();
      closeOverlay("inboxOverlay");
      showToast("已私訊送達 Admin 信箱，感謝您的回饋！");
    });

    // 提報正確資訊／下架建議送出
    $("correctionForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const ev = state.db.events.find((x) => x.id === state.activeEventId);
      TPStore.addCorrection({
        eventId: state.activeEventId || "",
        eventTitle: ev ? ev.title : "",
        type: $("correctionType").value,
        message: $("correctionMessage").value.trim(),
        contact: $("correctionContact").value.trim()
      });
      $("correctionForm").reset();
      closeOverlay("correctionOverlay");
      showToast("已提交修正／下架建議給 Admin 審核！");
    });

    // 檢舉貼文送出
    $("reportForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!activeReportTarget) return;
      TPStore.addPostReport({
        eventId: activeReportTarget.eventId,
        eventTitle: activeReportTarget.eventTitle,
        postId: activeReportTarget.post.id,
        postAuthor: activeReportTarget.post.author,
        postText: activeReportTarget.post.text,
        reason: $("reportReason").value
      });
      closeOverlay("reportOverlay");
      renderComments(activeReportTarget.eventId);
      renderAll();
      activeReportTarget = null;
      showToast("已送出檢舉，系統與 Admin 將立即處理");
    });

    $("btnCopyLink").addEventListener("click", async () => {
      const ev = state.db.events.find((x) => x.id === state.activeEventId);
      if (!ev) return;
      const shareUrl = buildShareUrl(ev);
      const shareText = `${SHARE_INTRO}\n【${ev.title}】\n📅 ${ev.timeText || "依官網"}\n📍 ${ev.venue || ev.city}\n${shareUrl}`;
      await shareOrCopy(shareText, "已複製推薦訊息與本站連結，可直接貼給朋友 🔗");
    });

    $("nearbyList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-jump-id]");
      if (btn) openDetail(btn.dataset.jumpId);
    });

    $("commentText").addEventListener("input", (e) => {
      $("charCounter").textContent = `${e.target.value.length} / 300`;
    });

    $("commentForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!state.activeEventId) return;
      const text = $("commentText").value.trim();
      if (!text) return;

      const lastAt = Number(localStorage.getItem(STORAGE.lastPostAt) || "0");
      if (Date.now() - lastAt < 5000) {
        showToast("發言太快囉，請隔 5 秒再留言");
        return;
      }

      const customNick = $("commentNick").value.trim();
      const author = customNick || (state.user ? `${state.user.name} (已驗證)` : state.anonCode);
      const list = loadComments(state.activeEventId);
      const newPost = {
        id: "c_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
        author,
        text,
        likes: 0,
        reportCount: 0,
        hiddenByReports: false,
        createdAt: new Date().toISOString()
      };
      list.unshift(newPost);
      saveComments(state.activeEventId, list);
      if (window.TPSupabase && TPSupabase.isOnline()) {
        TPSupabase.postComment(state.activeEventId, newPost, state.user ? state.user.id : null);
      }
      localStorage.setItem(STORAGE.lastPostAt, String(Date.now()));
      $("commentText").value = "";
      $("charCounter").textContent = "0 / 300";
      renderComments(state.activeEventId);
      renderAll();
      showToast("已發布留言並同步雲端 💬");
    });

    document.querySelectorAll("[data-close]").forEach((el) => {
      el.addEventListener("click", () => {
        const key = el.dataset.close;
        if (key === "detail") closeOverlay("detailOverlay");
        if (key === "auth") closeOverlay("authOverlay");
        if (key === "sources") closeOverlay("sourcesOverlay");
        if (key === "inbox") closeOverlay("inboxOverlay");
        if (key === "correction") closeOverlay("correctionOverlay");
        if (key === "report") closeOverlay("reportOverlay");
        if (key === "pwa") closeOverlay("pwaOverlay");
        if (key === "brand") closeOverlay("brandOverlay");
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        ["detailOverlay", "authOverlay", "sourcesOverlay", "inboxOverlay", "correctionOverlay", "reportOverlay", "pwaOverlay", "brandOverlay"].forEach(closeOverlay);
      }
    });
  }

  // PWA Service Worker 註冊與雙平台「安裝到主畫面」處理
  let deferredInstallPrompt = null;
  function initPwaInstall() {
    if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
    const installBtn = $("btnInstallApp");
    const footerLink = $("footerInstallApp");
    if (isStandalone) {
      if (installBtn) installBtn.classList.add("hidden");
      if (footerLink) footerLink.classList.add("hidden");
      return;
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (installBtn) installBtn.classList.remove("hidden");
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      if (installBtn) installBtn.classList.add("hidden");
      if (footerLink) footerLink.classList.add("hidden");
      showToast("已成功安裝「雙北活動搜尋」到主畫面 📲");
    });

    async function triggerInstall() {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        try { await deferredInstallPrompt.userChoice; } catch {}
        deferredInstallPrompt = null;
      } else {
        $("pwaOverlay").classList.remove("hidden");
      }
    }

    if (installBtn) installBtn.addEventListener("click", triggerInstall);
    if (footerLink) {
      footerLink.addEventListener("click", (e) => {
        e.preventDefault();
        triggerInstall();
      });
    }
  }

  async function loadDatabase() {
    // 優先使用 HTTP fetch（正式部署）；若使用者直接雙擊 index.html (file://)，無縫使用 data/events.js
    let featured = [];
    if (window.location.protocol !== "file:") {
      try {
        const [res, fRes] = await Promise.all([
          fetch("./data/events.json?t=" + Date.now()),
          fetch("./data/featured_events.json?t=" + Date.now()).catch(() => null)
        ]);
        if (fRes && fRes.ok) {
          const parsedF = await fRes.json();
          if (Array.isArray(parsedF)) featured = parsedF;
        }
        if (res.ok) {
          state.db = await res.json();
          if (featured.length > 0) {
            const existIds = new Set((state.db.events || []).map((e) => e.id));
            const extra = featured.filter((f) => !existIds.has(f.id));
            state.db.events = [...extra, ...(state.db.events || [])];
          }
          return;
        }
      } catch {
        // fallback to window.__EVENTS_DATA__
      }
    }
    if (window.__EVENTS_DATA__) {
      state.db = { ...window.__EVENTS_DATA__ };
    }
  }

  async function boot() {
    initTheme();
    initPwaInstall();
    initIdentity();
    bindEvents();
    // 同步載入靜態活動檔與 Supabase 全站雲端統計／登入階段
    const [_, cloudUser] = await Promise.all([
      loadDatabase(),
      (window.TPSupabase && TPSupabase.isOnline())
        ? (async () => {
            await TPSupabase.hydratePublicData();
            return TPSupabase.syncAuthSession();
          })()
        : Promise.resolve(null)
    ]);
    if (cloudUser) {
      state.user = cloudUser;
      renderAuthButton();
      loadSaved();
    }
    // 雲端 Admin 覆寫與手動上架活動同步合併進活動清單
    if (state.db && Array.isArray(state.db.events)) {
      state.db.events = TPStore.mergeAdminEdits(state.db.events, false);
    }
    $("lastUpdatedLabel").textContent = "更新於 " + formatIsoShort(state.db.lastUpdated);
    restoreFiltersFromUrl();
    syncQuickChipUI();
    syncTransitChipUI();
    syncDateUI();
    renderDistrictChips();
    renderCategoryChips();
    renderAll();
    const loader = $("appLoader");
    if (loader) {
      loader.classList.add("is-done");
      setTimeout(() => loader.remove(), 400);
    }

    // 若從外部或好友分享連結帶有 ?event=ID（或 LINE 登入錯誤提示 ?auth_err=），即時處理
    try {
      const params = new URLSearchParams(window.location.search);
      const authErr = params.get("auth_err");
      if (authErr) {
        showToast(authErr);
        params.delete("auth_err");
        const cleanQs = params.toString();
        history.replaceState(null, "", window.location.pathname + (cleanQs ? `?${cleanQs}` : ""));
      }
      const targetId = params.get("event");
      const targetPost = params.get("post") || "";
      if (targetId && state.db.events.some((x) => x.id === targetId)) {
        openDetail(targetId);
        if (targetPost) renderComments(targetId, targetPost);
      }
    } catch {}
  }

  boot();
})();
