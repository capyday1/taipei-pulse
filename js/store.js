/* 雙北市實體活動搜尋器 — 共用資料儲存層（本地 localStorage，未來可無縫換接 Supabase） */
window.TPStore = (() => {
  "use strict";

  const KEYS = {
    theme: "tppulse_theme_v1",
    user: "tppulse_user_v1",
    anon: "tppulse_anon_v1",
    savedPrefix: "tppulse_saved_v1_",
    savedPostsPrefix: "tppulse_saved_posts_v1_",
    commentsPrefix: "tppulse_comments_v1_",
    eventLikes: "tppulse_event_likes_v1",        // { [eventId]: count }
    userLikedEvents: "tppulse_user_liked_v1_",   // prefix + userKey => string[]
    userLikedPosts: "tppulse_user_liked_posts_v1_",
    eventViews: "tppulse_event_views_v1",        // { [eventId]: count }
    eventSaves: "tppulse_event_saves_v1",        // { [eventId]: count }
    postReports: "tppulse_post_reports_v1",      // [{ id, eventId, eventTitle, postId, postAuthor, postText, reason, createdAt, status }]
    corrections: "tppulse_corrections_v1",       // [{ id, eventId, eventTitle, type, message, contact, createdAt, status }]
    inbox: "tppulse_admin_inbox_v1",             // [{ id, category, subject, message, contact, createdAt, status }]
    eventOverrides: "tppulse_event_overrides_v1",// { [eventId]: { ...fields, hidden?: true } }
    customEvents: "tppulse_custom_events_v1",    // [ eventObj, ... ]
    adPreview: "tppulse_ad_preview_v1",
    localAdminEmail: "tppulse_local_admin_email_v1",
    lastPostAt: "tppulse_last_post_at"
  };

  // 安全設計：公開前端程式碼不硬寫私人信箱。
  // 本地原型於首次登入 Admin 後台時將您輸入的 Google 信箱儲存在本機瀏覽器；正式上線改由 Supabase Auth + RLS 驗證。
  function getLocalAdminEmail() {
    return (localStorage.getItem(KEYS.localAdminEmail) || "").trim().toLowerCase();
  }
  function setLocalAdminEmail(email) {
    if (email) localStorage.setItem(KEYS.localAdminEmail, String(email).trim().toLowerCase());
  }

  function readJson(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
  }

  // 180 天效期訪客 Cookie 雙重備份（上限保留近 60 筆以符合瀏覽器 4KB Cookie 限制）
  function readGuestCookie(name) {
    try {
      const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
      if (!m) return [];
      const arr = JSON.parse(decodeURIComponent(m[1]));
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  function writeGuestCookie(name, arr) {
    try {
      const trimmed = Array.isArray(arr) ? [...new Set(arr)].slice(0, 60) : [];
      const encoded = encodeURIComponent(JSON.stringify(trimmed));
      const sec = window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `${name}=${encoded}; Path=/; Max-Age=15552000; SameSite=Lax${sec}`;
    } catch {}
  }

  function getUser() {
    return readJson(KEYS.user, null);
  }

  function setUser(user) {
    if (user) writeJson(KEYS.user, user);
    else localStorage.removeItem(KEYS.user);
  }

  function isAdmin(user) {
    const u = user || getUser();
    if (!u || !u.email) return false;
    // 正式雲端環境：由 Supabase Auth + admin_emails RLS (am_i_admin) 強制驗證
    if (u.cloudAuth) return u.role === "admin";
    // 本機 file:// 原型環境回退
    if (window.location.protocol === "file:") {
      const savedAdmin = getLocalAdminEmail();
      return Boolean(savedAdmin && u.role === "admin" && String(u.email).trim().toLowerCase() === savedAdmin);
    }
    return false;
  }

  function getUserKey(user) {
    const u = user || getUser();
    return u && u.email ? u.email.toLowerCase() : "guest";
  }

  // 活動 Like 數與使用者按讚狀態
  function getLikesMap() { return readJson(KEYS.eventLikes, {}); }
  function getEventLikes(eventId) { return Number(getLikesMap()[eventId] || 0); }
  function getUserLikedEvents(user) {
    const key = getUserKey(user);
    const local = readJson(KEYS.userLikedEvents + key, []);
    if (key === "guest") {
      const fromCookie = readGuestCookie("tp_guest_likes");
      return new Set([...(Array.isArray(local) ? local : []), ...fromCookie]);
    }
    return new Set(Array.isArray(local) ? local : []);
  }
  function toggleEventLike(eventId, user) {
    const map = getLikesMap();
    const set = getUserLikedEvents(user);
    let liked = false;
    if (set.has(eventId)) {
      set.delete(eventId);
      map[eventId] = Math.max(0, Number(map[eventId] || 0) - 1);
    } else {
      set.add(eventId);
      map[eventId] = Number(map[eventId] || 0) + 1;
      liked = true;
    }
    writeJson(KEYS.eventLikes, map);
    const uKey = getUserKey(user);
    writeJson(KEYS.userLikedEvents + uKey, [...set]);
    if (uKey === "guest") writeGuestCookie("tp_guest_likes", [...set]);
    if (window.TPSupabase && TPSupabase.isOnline()) {
      TPSupabase.bumpStat(eventId, "likes", liked ? 1 : -1);
      if (user && user.id) TPSupabase.syncEventLike(user.id, eventId, liked);
    }
    return { liked, count: map[eventId] };
  }

  // 活動觀看數
  function getViewsMap() { return readJson(KEYS.eventViews, {}); }
  function getEventViews(eventId) { return Number(getViewsMap()[eventId] || 0); }
  function incrementEventView(eventId) {
    const map = getViewsMap();
    map[eventId] = Number(map[eventId] || 0) + 1;
    writeJson(KEYS.eventViews, map);
    if (window.TPSupabase && TPSupabase.isOnline()) {
      TPSupabase.bumpStat(eventId, "views", 1);
    }
    return map[eventId];
  }

  // 活動收藏數（供熱門指數排序，直連 Supabase saves）
  function getSavesMap() { return readJson(KEYS.eventSaves, {}); }
  function getEventSaves(eventId) { return Number(getSavesMap()[eventId] || 0); }
  function adjustEventSaves(eventId, delta) {
    const map = getSavesMap();
    map[eventId] = Math.max(0, Number(map[eventId] || 0) + delta);
    writeJson(KEYS.eventSaves, map);
    if (window.TPSupabase && TPSupabase.isOnline()) {
      TPSupabase.bumpStat(eventId, "saves", delta > 0 ? 1 : -1);
    }
    return map[eventId];
  }

  // 雲端統計與留言數快取注入
  let cloudCommentCounts = {};
  function hydrateStatsFromCloud({ viewsMap, likesMap, savesMap }) {
    if (viewsMap) writeJson(KEYS.eventViews, viewsMap);
    if (likesMap) writeJson(KEYS.eventLikes, likesMap);
    if (savesMap) writeJson(KEYS.eventSaves, savesMap);
  }
  function hydrateCommentCountsFromCloud(countMap) {
    cloudCommentCounts = countMap || {};
  }
  function getCommentCount(eventId) {
    const localList = getComments(eventId);
    const localVisible = localList.filter((c) => !c.hiddenByReports).length;
    const cloudN = Number(cloudCommentCounts[eventId] || 0);
    return Math.max(localVisible, cloudN);
  }
  function hydrateAllCommentsFromCloud(byEvent) {
    if (!byEvent) return;
    for (const [eid, list] of Object.entries(byEvent)) {
      saveComments(eid, list);
    }
  }
  function hydrateReportsFromCloud(list) { writeJson(KEYS.postReports, list || []); }
  function hydrateCorrectionsFromCloud(list) { writeJson(KEYS.corrections, list || []); }
  function hydrateInboxFromCloud(list) { writeJson(KEYS.inbox, list || []); }
  function hydrateOverridesFromCloud(map) { writeJson(KEYS.eventOverrides, map || {}); }
  function hydrateCustomEventsFromCloud(list) { writeJson(KEYS.customEvents, list || []); }

  // 討論區留言（支援按讚、收藏、檢舉自動隱藏、Admin 刪除）
  function getComments(eventId) {
    const arr = readJson(KEYS.commentsPrefix + eventId, []);
    return Array.isArray(arr) ? arr : [];
  }
  function saveComments(eventId, list) {
    writeJson(KEYS.commentsPrefix + eventId, list);
  }
  function getAllCommentsFlat() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(KEYS.commentsPrefix)) {
        const eventId = k.slice(KEYS.commentsPrefix.length);
        const list = getComments(eventId);
        list.forEach((c) => out.push({ ...c, eventId }));
      }
    }
    return out.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  }
  function deleteComment(eventId, postId) {
    const list = getComments(eventId).filter((c) => c.id !== postId);
    saveComments(eventId, list);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.adminDeleteComment(postId);
  }
  function restoreComment(eventId, postId) {
    const list = getComments(eventId).map((c) =>
      c.id === postId ? { ...c, hiddenByReports: false, reportCount: 0 } : c
    );
    saveComments(eventId, list);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.adminRestoreComment(postId);
  }

  // 貼文按讚＆收藏
  function getUserLikedPosts(user) {
    return new Set(readJson(KEYS.userLikedPosts + getUserKey(user), []));
  }
  function togglePostLike(eventId, postId, user) {
    const set = getUserLikedPosts(user);
    const key = `${eventId}::${postId}`;
    const list = getComments(eventId);
    let liked = false, count = 0;
    const next = list.map((c) => {
      if (c.id !== postId) return c;
      const cur = Number(c.likes || 0);
      if (set.has(key)) {
        set.delete(key);
        count = Math.max(0, cur - 1);
      } else {
        set.add(key);
        count = cur + 1;
        liked = true;
      }
      return { ...c, likes: count };
    });
    saveComments(eventId, next);
    writeJson(KEYS.userLikedPosts + getUserKey(user), [...set]);
    if (window.TPSupabase && TPSupabase.isOnline()) {
      TPSupabase.bumpCommentLike(postId, liked ? 1 : -1);
    }
    return { liked, count };
  }

  function getSavedPosts(user) {
    return readJson(KEYS.savedPostsPrefix + getUserKey(user), []);
  }
  function isPostSaved(eventId, postId, user) {
    return getSavedPosts(user).some((p) => p.eventId === eventId && p.postId === postId);
  }
  function toggleSavePost(eventId, eventTitle, post, user) {
    const list = getSavedPosts(user);
    const idx = list.findIndex((p) => p.eventId === eventId && p.postId === post.id);
    let saved = false;
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.unshift({
        eventId,
        eventTitle,
        postId: post.id,
        author: post.author,
        text: post.text,
        savedAt: new Date().toISOString()
      });
      saved = true;
    }
    writeJson(KEYS.savedPostsPrefix + getUserKey(user), list);
    return saved;
  }

  // 貼文檢舉（達 3 次自動先隱藏待審，保護 AdSense）
  function getReports() { return readJson(KEYS.postReports, []); }
  function addPostReport(payload) {
    const reports = getReports();
    const rec = {
      id: "rep_" + Date.now(),
      ...payload,
      createdAt: new Date().toISOString(),
      status: "pending"
    };
    reports.unshift(rec);
    writeJson(KEYS.postReports, reports);

    const list = getComments(payload.eventId).map((c) => {
      if (c.id !== payload.postId) return c;
      const rc = Number(c.reportCount || 0) + 1;
      return { ...c, reportCount: rc, hiddenByReports: rc >= 3 ? true : Boolean(c.hiddenByReports) };
    });
    saveComments(payload.eventId, list);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.submitPostReport(rec);
  }
  function resolveReport(reportId, status) {
    const next = getReports().map((r) => (r.id === reportId ? { ...r, status } : r));
    writeJson(KEYS.postReports, next);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.adminResolveReport(reportId, status);
  }

  // 提報正確資訊／下架建議
  function getCorrections() { return readJson(KEYS.corrections, []); }
  function addCorrection(payload) {
    const list = getCorrections();
    const rec = {
      id: "cor_" + Date.now(),
      ...payload,
      createdAt: new Date().toISOString(),
      status: "pending"
    };
    list.unshift(rec);
    writeJson(KEYS.corrections, list);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.submitCorrection(rec);
  }
  function setCorrectionStatus(id, status) {
    writeJson(KEYS.corrections, getCorrections().map((x) => (x.id === id ? { ...x, status } : x)));
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.adminSetCorrectionStatus(id, status);
  }

  // 站長信箱（建議改進／談合作／上架活動）
  function getInbox() { return readJson(KEYS.inbox, []); }
  function addInboxMessage(payload) {
    const list = getInbox();
    const rec = {
      id: "msg_" + Date.now(),
      ...payload,
      createdAt: new Date().toISOString(),
      status: "unread"
    };
    list.unshift(rec);
    writeJson(KEYS.inbox, list);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.submitInbox(rec);
  }
  function setInboxStatus(id, status) {
    writeJson(KEYS.inbox, getInbox().map((x) => (x.id === id ? { ...x, status } : x)));
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.adminSetInboxStatus(id, status);
  }

  // Admin 手動修改／下架／新增活動
  function getOverrides() { return readJson(KEYS.eventOverrides, {}); }
  function saveEventOverride(eventId, patch) {
    const map = getOverrides();
    map[eventId] = { ...(map[eventId] || {}), ...patch, adminUpdatedAt: new Date().toISOString() };
    writeJson(KEYS.eventOverrides, map);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.adminSaveOverride(eventId, map[eventId]);
  }
  function clearEventOverride(eventId) {
    const map = getOverrides();
    delete map[eventId];
    writeJson(KEYS.eventOverrides, map);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.adminClearOverride(eventId);
  }

  function getCustomEvents() { return readJson(KEYS.customEvents, []); }
  function addCustomEvent(ev) {
    const list = getCustomEvents();
    list.unshift(ev);
    writeJson(KEYS.customEvents, list);
    if (window.TPSupabase && TPSupabase.isOnline()) TPSupabase.adminAddCustomEvent(ev);
  }
  function removeCustomEvent(id) {
    writeJson(KEYS.customEvents, getCustomEvents().filter((e) => e.id !== id));
  }

  function mergeAdminEdits(baseEvents, includeHidden = false) {
    const overrides = getOverrides();
    const custom = getCustomEvents();
    const all = [...custom, ...(baseEvents || [])];
    const result = [];
    for (const ev of all) {
      const ov = overrides[ev.id];
      const merged = ov ? { ...ev, ...ov } : ev;
      if (!includeHidden && merged.hidden) continue;
      result.push(merged);
    }
    return result;
  }

  function isAdsEnabled() {
    // 正式拿到 Google AdSense Publisher ID 前預設關閉假廣告預覽框，避免影響訪客體驗與 AdSense 審核
    return localStorage.getItem(KEYS.adPreview) === "true";
  }
  function setAdsEnabled(flag) {
    localStorage.setItem(KEYS.adPreview, flag ? "true" : "false");
  }

  return {
    KEYS,
    readGuestCookie, writeGuestCookie,
    getLocalAdminEmail, setLocalAdminEmail,
    getUser, setUser, isAdmin, getUserKey,
    getEventLikes, getUserLikedEvents, toggleEventLike,
    getEventViews, incrementEventView,
    getEventSaves, adjustEventSaves,
    getCommentCount,
    hydrateStatsFromCloud, hydrateCommentCountsFromCloud, hydrateAllCommentsFromCloud,
    hydrateReportsFromCloud, hydrateCorrectionsFromCloud, hydrateInboxFromCloud,
    hydrateOverridesFromCloud, hydrateCustomEventsFromCloud,
    getComments, saveComments, getAllCommentsFlat, deleteComment, restoreComment,
    getUserLikedPosts, togglePostLike, getSavedPosts, isPostSaved, toggleSavePost,
    getReports, addPostReport, resolveReport,
    getCorrections, addCorrection, setCorrectionStatus,
    getInbox, addInboxMessage, setInboxStatus,
    getOverrides, saveEventOverride, clearEventOverride,
    getCustomEvents, addCustomEvent, removeCustomEvent, mergeAdminEdits,
    isAdsEnabled, setAdsEnabled
  };
})();
