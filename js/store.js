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
    const savedAdmin = getLocalAdminEmail();
    return Boolean(savedAdmin && u.role === "admin" && String(u.email).trim().toLowerCase() === savedAdmin);
  }

  function getUserKey(user) {
    const u = user || getUser();
    return u && u.email ? u.email.toLowerCase() : "guest";
  }

  // 活動 Like 數與使用者按讚狀態
  function getLikesMap() { return readJson(KEYS.eventLikes, {}); }
  function getEventLikes(eventId) { return Number(getLikesMap()[eventId] || 0); }
  function getUserLikedEvents(user) {
    return new Set(readJson(KEYS.userLikedEvents + getUserKey(user), []));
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
    writeJson(KEYS.userLikedEvents + getUserKey(user), [...set]);
    return { liked, count: map[eventId] };
  }

  // 活動觀看數
  function getViewsMap() { return readJson(KEYS.eventViews, {}); }
  function getEventViews(eventId) { return Number(getViewsMap()[eventId] || 0); }
  function incrementEventView(eventId) {
    const map = getViewsMap();
    map[eventId] = Number(map[eventId] || 0) + 1;
    writeJson(KEYS.eventViews, map);
    return map[eventId];
  }

  // 活動收藏數（供熱門指數排序，未來直連 Supabase saves_count）
  function getSavesMap() { return readJson(KEYS.eventSaves, {}); }
  function getEventSaves(eventId) { return Number(getSavesMap()[eventId] || 0); }
  function adjustEventSaves(eventId, delta) {
    const map = getSavesMap();
    map[eventId] = Math.max(0, Number(map[eventId] || 0) + delta);
    writeJson(KEYS.eventSaves, map);
    return map[eventId];
  }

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
  }
  function restoreComment(eventId, postId) {
    const list = getComments(eventId).map((c) =>
      c.id === postId ? { ...c, hiddenByReports: false, reportCount: 0 } : c
    );
    saveComments(eventId, list);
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
    reports.unshift({
      id: "rep_" + Date.now(),
      ...payload,
      createdAt: new Date().toISOString(),
      status: "pending"
    });
    writeJson(KEYS.postReports, reports);

    const list = getComments(payload.eventId).map((c) => {
      if (c.id !== payload.postId) return c;
      const rc = Number(c.reportCount || 0) + 1;
      return { ...c, reportCount: rc, hiddenByReports: rc >= 3 ? true : Boolean(c.hiddenByReports) };
    });
    saveComments(payload.eventId, list);
  }
  function resolveReport(reportId, status) {
    const next = getReports().map((r) => (r.id === reportId ? { ...r, status } : r));
    writeJson(KEYS.postReports, next);
  }

  // 提報正確資訊／下架建議
  function getCorrections() { return readJson(KEYS.corrections, []); }
  function addCorrection(payload) {
    const list = getCorrections();
    list.unshift({
      id: "cor_" + Date.now(),
      ...payload,
      createdAt: new Date().toISOString(),
      status: "pending"
    });
    writeJson(KEYS.corrections, list);
  }
  function setCorrectionStatus(id, status) {
    writeJson(KEYS.corrections, getCorrections().map((x) => (x.id === id ? { ...x, status } : x)));
  }

  // 站長信箱（建議改進／談合作／上架活動）
  function getInbox() { return readJson(KEYS.inbox, []); }
  function addInboxMessage(payload) {
    const list = getInbox();
    list.unshift({
      id: "msg_" + Date.now(),
      ...payload,
      createdAt: new Date().toISOString(),
      status: "unread"
    });
    writeJson(KEYS.inbox, list);
  }
  function setInboxStatus(id, status) {
    writeJson(KEYS.inbox, getInbox().map((x) => (x.id === id ? { ...x, status } : x)));
  }

  // Admin 手動修改／下架／新增活動
  function getOverrides() { return readJson(KEYS.eventOverrides, {}); }
  function saveEventOverride(eventId, patch) {
    const map = getOverrides();
    map[eventId] = { ...(map[eventId] || {}), ...patch, adminUpdatedAt: new Date().toISOString() };
    writeJson(KEYS.eventOverrides, map);
  }
  function clearEventOverride(eventId) {
    const map = getOverrides();
    delete map[eventId];
    writeJson(KEYS.eventOverrides, map);
  }

  function getCustomEvents() { return readJson(KEYS.customEvents, []); }
  function addCustomEvent(ev) {
    const list = getCustomEvents();
    list.unshift(ev);
    writeJson(KEYS.customEvents, list);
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
    const v = localStorage.getItem(KEYS.adPreview);
    return v === null ? true : v === "true";
  }
  function setAdsEnabled(flag) {
    localStorage.setItem(KEYS.adPreview, flag ? "true" : "false");
  }

  return {
    KEYS,
    getLocalAdminEmail, setLocalAdminEmail,
    getUser, setUser, isAdmin, getUserKey,
    getEventLikes, getUserLikedEvents, toggleEventLike,
    getEventViews, incrementEventView,
    getEventSaves, adjustEventSaves,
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
