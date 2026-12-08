/* 雙北市實體活動搜尋器 — Supabase 雲端同步與驗證層（僅含公開 URL 與 Publishable Key，權限由後端 RLS 嚴格控管） */
window.TPSupabase = (() => {
  "use strict";

  const SUPABASE_URL = "https://iinwtsztamgolrvehvsi.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imlpbnd0c3p0YW1nb2xydmVodnNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY3MzUyMzcsImV4cCI6MjExMjMxMTIzN30.34OCmkYfVlx8NxbMrk7gAT0KPOYD33aLMhJ8J1GxHYM";

  let client = null;
  if (typeof window.supabase !== "undefined" && window.supabase && typeof window.supabase.createClient === "function") {
    try {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });
    } catch (err) {
      console.warn("[TPSupabase] init failed, fallback to localStorage:", err);
      client = null;
    }
  }

  const isOnline = () => Boolean(client) && window.location.protocol !== "file:";

  // 全站公開資料同步：觀看數、喜歡數、收藏數、留言數、Admin 活動覆寫與手動上架活動
  async function hydratePublicData() {
    if (!isOnline()) return false;
    try {
      const [statsRes, ovRes, custRes, cmtRes] = await Promise.all([
        client.from("event_stats").select("event_id, views, likes, saves"),
        client.from("event_overrides").select("event_id, data, hidden, updated_at"),
        client.from("custom_events").select("id, data, created_at").order("created_at", { ascending: false }),
        client.from("comments").select("id, event_id, hidden_by_reports")
      ]);

      if (!statsRes.error && Array.isArray(statsRes.data)) {
        const viewsMap = {}, likesMap = {}, savesMap = {};
        for (const r of statsRes.data) {
          viewsMap[r.event_id] = Number(r.views || 0);
          likesMap[r.event_id] = Number(r.likes || 0);
          savesMap[r.event_id] = Number(r.saves || 0);
        }
        TPStore.hydrateStatsFromCloud({ viewsMap, likesMap, savesMap });
      }

      if (!ovRes.error && Array.isArray(ovRes.data)) {
        const ovMap = {};
        for (const r of ovRes.data) {
          ovMap[r.event_id] = { ...(r.data || {}), hidden: Boolean(r.hidden), adminUpdatedAt: r.updated_at };
        }
        TPStore.hydrateOverridesFromCloud(ovMap);
      }

      if (!custRes.error && Array.isArray(custRes.data)) {
        TPStore.hydrateCustomEventsFromCloud(custRes.data.map((r) => r.data).filter(Boolean));
      }

      if (!cmtRes.error && Array.isArray(cmtRes.data)) {
        const countMap = {};
        for (const r of cmtRes.data) {
          if (!r.hidden_by_reports) {
            countMap[r.event_id] = (countMap[r.event_id] || 0) + 1;
          }
        }
        TPStore.hydrateCommentCountsFromCloud(countMap);
      }
      return true;
    } catch (err) {
      console.warn("[TPSupabase] hydratePublicData skipped:", err);
      return false;
    }
  }

  // 取得目前 Supabase Auth 登入階段（含自動完成 LINE 登入一次性 token_hash 驗證）
  async function syncAuthSession() {
    if (!isOnline()) return null;
    try {
      // 若剛從 /api/auth/line/callback 導回，先用一次性 token_hash 建立真實 Supabase Session
      try {
        const uUrl = new URL(window.location.href);
        const lineHash = uUrl.searchParams.get("line_token_hash");
        if (lineHash) {
          await client.auth.verifyOtp({ token_hash: lineHash, type: "magiclink" });
          uUrl.searchParams.delete("line_token_hash");
          uUrl.searchParams.delete("line_name");
          history.replaceState(null, "", uUrl.pathname + uUrl.search + uUrl.hash);
        }
      } catch (e) {
        console.warn("[TPSupabase] LINE verifyOtp error:", e);
      }

      const { data: { session } } = await client.auth.getSession();
      if (!session || !session.user) {
        const cur = TPStore.getUser();
        if (cur && cur.cloudAuth) TPStore.setUser(null);
        return null;
      }
      const u = session.user;
      let isAdm = false;
      try {
        const { data: admFlag } = await client.rpc("am_i_admin");
        isAdm = Boolean(admFlag);
      } catch {}

      const meta = u.user_metadata || {};
      const providerRaw = meta.provider || (u.app_metadata && u.app_metadata.provider) || "google";
      const providerLabel = String(providerRaw).toLowerCase() === "line" ? "LINE"
        : String(providerRaw).toLowerCase() === "google" ? "Google" : String(providerRaw).toUpperCase();
      const userObj = {
        id: u.id,
        name: meta.full_name || meta.name || (u.email ? u.email.split("@")[0] : "會員"),
        email: (u.email || "").toLowerCase(),
        avatar: meta.avatar_url || meta.picture || "",
        provider: providerLabel,
        role: isAdm ? "admin" : "user",
        cloudAuth: true
      };
      TPStore.setUser(userObj);

      // 同步該會員的雲端收藏＆喜歡清單，並自動無縫合併訪客期間的暫存收藏與點讚
      const [favRes, likeRes] = await Promise.all([
        client.from("user_favorites").select("event_id").eq("user_id", u.id),
        client.from("user_event_likes").select("event_id").eq("user_id", u.id)
      ]);
      const cloudFavs = (!favRes.error && Array.isArray(favRes.data)) ? favRes.data.map((x) => x.event_id) : [];
      const cloudLikes = (!likeRes.error && Array.isArray(likeRes.data)) ? likeRes.data.map((x) => x.event_id) : [];

      let guestFavs = [];
      try { guestFavs = JSON.parse(localStorage.getItem(TPStore.KEYS.savedPrefix + "guest") || "[]"); } catch {}
      guestFavs = [...new Set([...guestFavs, ...TPStore.readGuestCookie("tp_guest_saved")])];
      const newFavs = guestFavs.filter((eid) => !cloudFavs.includes(eid));
      if (newFavs.length > 0) {
        try {
          await client.from("user_favorites").upsert(newFavs.map((eid) => ({ user_id: u.id, event_id: eid })));
        } catch {}
        localStorage.removeItem(TPStore.KEYS.savedPrefix + "guest");
        TPStore.writeGuestCookie("tp_guest_saved", []);
      }
      localStorage.setItem(TPStore.KEYS.savedPrefix + userObj.email, JSON.stringify([...new Set([...cloudFavs, ...newFavs])]));

      let guestLikes = [];
      try { guestLikes = JSON.parse(localStorage.getItem(TPStore.KEYS.userLikedEvents + "guest") || "[]"); } catch {}
      guestLikes = [...new Set([...guestLikes, ...TPStore.readGuestCookie("tp_guest_likes")])];
      const newLikes = guestLikes.filter((eid) => !cloudLikes.includes(eid));
      if (newLikes.length > 0) {
        try {
          await client.from("user_event_likes").upsert(newLikes.map((eid) => ({ user_id: u.id, event_id: eid })));
        } catch {}
        localStorage.removeItem(TPStore.KEYS.userLikedEvents + "guest");
        TPStore.writeGuestCookie("tp_guest_likes", []);
      }
      localStorage.setItem(TPStore.KEYS.userLikedEvents + userObj.email, JSON.stringify([...new Set([...cloudLikes, ...newLikes])]));
      return userObj;
    } catch (err) {
      console.warn("[TPSupabase] syncAuthSession error:", err);
      return null;
    }
  }

  async function signInWithGoogle(redirectPath = "/index.html") {
    if (!isOnline()) return { error: { message: "請於正式 HTTPS 網址使用 Google 登入" } };
    const redirectTo = window.location.origin + redirectPath;
    return client.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        queryParams: { prompt: "select_account" }
      }
    });
  }

  function signInWithLine() {
    if (!isOnline()) return { error: { message: "請於正式 HTTPS 網址使用 LINE 登入" } };
    window.location.href = "/api/auth/line";
    return { error: null };
  }

  async function signOut() {
    if (isOnline()) {
      try { await client.auth.signOut(); } catch {}
    }
    TPStore.setUser(null);
  }

  async function bumpStat(eventId, field, delta = 1) {
    if (!isOnline()) return;
    try {
      await client.rpc("bump_event_stat", { p_event_id: eventId, p_field: field, p_delta: delta });
    } catch {}
  }

  async function syncFavorite(userId, eventId, saved) {
    if (!isOnline() || !userId) return;
    try {
      if (saved) {
        await client.from("user_favorites").upsert({ user_id: userId, event_id: eventId });
      } else {
        await client.from("user_favorites").delete().eq("user_id", userId).eq("event_id", eventId);
      }
    } catch {}
  }

  async function syncEventLike(userId, eventId, liked) {
    if (!isOnline() || !userId) return;
    try {
      if (liked) {
        await client.from("user_event_likes").upsert({ user_id: userId, event_id: eventId });
      } else {
        await client.from("user_event_likes").delete().eq("user_id", userId).eq("event_id", eventId);
      }
    } catch {}
  }

  async function fetchEventComments(eventId) {
    if (!isOnline()) return null;
    try {
      const { data, error } = await client
        .from("comments")
        .select("id, event_id, author, text, likes, report_count, hidden_by_reports, created_at")
        .eq("event_id", eventId)
        .order("created_at", { ascending: false });
      if (error || !Array.isArray(data)) return null;
      const mapped = data.map((r) => ({
        id: r.id,
        author: r.author,
        text: r.text,
        likes: Number(r.likes || 0),
        reportCount: Number(r.report_count || 0),
        hiddenByReports: Boolean(r.hidden_by_reports),
        createdAt: r.created_at
      }));
      TPStore.saveComments(eventId, mapped);
      return mapped;
    } catch {
      return null;
    }
  }

  async function postComment(eventId, commentObj, userId = null) {
    if (!isOnline()) return;
    try {
      await client.from("comments").insert({
        id: commentObj.id,
        event_id: eventId,
        author: commentObj.author,
        user_id: userId || null,
        text: commentObj.text,
        created_at: commentObj.createdAt
      });
    } catch {}
  }

  async function bumpCommentLike(commentId, delta = 1) {
    if (!isOnline()) return;
    try {
      await client.rpc("bump_comment_like", { p_comment_id: commentId, p_delta: delta });
    } catch {}
  }

  async function submitPostReport(r) {
    if (!isOnline()) return;
    try {
      await client.rpc("submit_post_report", {
        p_id: r.id,
        p_event_id: r.eventId,
        p_event_title: r.eventTitle || "",
        p_post_id: r.postId,
        p_post_author: r.postAuthor || "",
        p_post_text: r.postText || "",
        p_reason: r.reason || ""
      });
    } catch {}
  }

  async function submitCorrection(c) {
    if (!isOnline()) return;
    try {
      await client.from("corrections").insert({
        id: c.id,
        event_id: c.eventId || "",
        event_title: c.eventTitle || "",
        type: c.type,
        message: c.message,
        contact: c.contact || "",
        status: "pending",
        created_at: c.createdAt
      });
    } catch {}
  }

  async function submitInbox(m) {
    if (!isOnline()) return;
    try {
      await client.from("inbox_messages").insert({
        id: m.id,
        category: m.category,
        subject: m.subject,
        message: m.message,
        contact: m.contact || "",
        status: "unread",
        created_at: m.createdAt
      });
    } catch {}
  }

  // === Admin 專屬雲端讀寫（後端 RLS 強制檢查 is_admin()） ===
  async function adminHydrateAll() {
    if (!isOnline()) return false;
    try {
      const [cmtRes, repRes, corRes, inbRes, ovRes, custRes] = await Promise.all([
        client.from("comments").select("*").order("created_at", { ascending: false }).limit(200),
        client.from("post_reports").select("*").order("created_at", { ascending: false }).limit(100),
        client.from("corrections").select("*").order("created_at", { ascending: false }).limit(100),
        client.from("inbox_messages").select("*").order("created_at", { ascending: false }).limit(100),
        client.from("event_overrides").select("*"),
        client.from("custom_events").select("*").order("created_at", { ascending: false })
      ]);

      if (!cmtRes.error && Array.isArray(cmtRes.data)) {
        const byEvent = {};
        for (const r of cmtRes.data) {
          if (!byEvent[r.event_id]) byEvent[r.event_id] = [];
          byEvent[r.event_id].push({
            id: r.id,
            author: r.author,
            text: r.text,
            likes: Number(r.likes || 0),
            reportCount: Number(r.report_count || 0),
            hiddenByReports: Boolean(r.hidden_by_reports),
            createdAt: r.created_at
          });
        }
        TPStore.hydrateAllCommentsFromCloud(byEvent);
      }

      if (!repRes.error && Array.isArray(repRes.data)) {
        TPStore.hydrateReportsFromCloud(repRes.data.map((r) => ({
          id: r.id, eventId: r.event_id, eventTitle: r.event_title,
          postId: r.post_id, postAuthor: r.post_author, postText: r.post_text,
          reason: r.reason, status: r.status, createdAt: r.created_at
        })));
      }

      if (!corRes.error && Array.isArray(corRes.data)) {
        TPStore.hydrateCorrectionsFromCloud(corRes.data.map((r) => ({
          id: r.id, eventId: r.event_id, eventTitle: r.event_title,
          type: r.type, message: r.message, contact: r.contact,
          status: r.status, createdAt: r.created_at
        })));
      }

      if (!inbRes.error && Array.isArray(inbRes.data)) {
        TPStore.hydrateInboxFromCloud(inbRes.data.map((r) => ({
          id: r.id, category: r.category, subject: r.subject,
          message: r.message, contact: r.contact, status: r.status,
          createdAt: r.created_at
        })));
      }

      if (!ovRes.error && Array.isArray(ovRes.data)) {
        const ovMap = {};
        for (const r of ovRes.data) {
          ovMap[r.event_id] = { ...(r.data || {}), hidden: Boolean(r.hidden), adminUpdatedAt: r.updated_at };
        }
        TPStore.hydrateOverridesFromCloud(ovMap);
      }

      if (!custRes.error && Array.isArray(custRes.data)) {
        TPStore.hydrateCustomEventsFromCloud(custRes.data.map((r) => r.data).filter(Boolean));
      }
      return true;
    } catch (err) {
      console.warn("[TPSupabase] adminHydrateAll error:", err);
      return false;
    }
  }

  async function adminDeleteComment(postId) {
    if (!isOnline()) return;
    try { await client.from("comments").delete().eq("id", postId); } catch {}
  }
  async function adminRestoreComment(postId) {
    if (!isOnline()) return;
    try { await client.from("comments").update({ hidden_by_reports: false, report_count: 0 }).eq("id", postId); } catch {}
  }
  async function adminResolveReport(reportId, status) {
    if (!isOnline()) return;
    try { await client.from("post_reports").update({ status }).eq("id", reportId); } catch {}
  }
  async function adminSetCorrectionStatus(id, status) {
    if (!isOnline()) return;
    try { await client.from("corrections").update({ status }).eq("id", id); } catch {}
  }
  async function adminSetInboxStatus(id, status) {
    if (!isOnline()) return;
    try { await client.from("inbox_messages").update({ status }).eq("id", id); } catch {}
  }
  async function adminSaveOverride(eventId, mergedObj) {
    if (!isOnline()) return;
    try {
      const { hidden, ...rest } = mergedObj;
      await client.from("event_overrides").upsert({
        event_id: eventId,
        data: rest,
        hidden: Boolean(hidden),
        updated_at: new Date().toISOString()
      });
    } catch {}
  }
  async function adminClearOverride(eventId) {
    if (!isOnline()) return;
    try { await client.from("event_overrides").delete().eq("event_id", eventId); } catch {}
  }
  async function adminAddCustomEvent(ev) {
    if (!isOnline()) return;
    try { await client.from("custom_events").upsert({ id: ev.id, data: ev }); } catch {}
  }

  return {
    client,
    isOnline,
    hydratePublicData,
    syncAuthSession,
    signInWithGoogle,
    signInWithLine,
    signOut,
    bumpStat,
    syncFavorite,
    syncEventLike,
    fetchEventComments,
    postComment,
    bumpCommentLike,
    submitPostReport,
    submitCorrection,
    submitInbox,
    adminHydrateAll,
    adminDeleteComment,
    adminRestoreComment,
    adminResolveReport,
    adminSetCorrectionStatus,
    adminSetInboxStatus,
    adminSaveOverride,
    adminClearOverride,
    adminAddCustomEvent
  };
})();
