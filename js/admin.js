(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const state = {
    rawEvents: [],
    allEvents: [],
    tab: "events",
    eventSearch: "",
    inboxFilter: "all"
  };

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2300);
  }

  function fmtDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function refreshMergedEvents() {
    state.allEvents = TPStore.mergeAdminEdits(state.rawEvents, true);
  }

  function updateKpis() {
    refreshMergedEvents();
    const pendingReports = TPStore.getReports().filter((r) => r.status === "pending").length;
    const pendingCorrections = TPStore.getCorrections().filter((c) => c.status === "pending").length;
    const unreadInbox = TPStore.getInbox().filter((m) => m.status === "unread").length;

    $("statEvents").textContent = String(state.allEvents.filter((e) => !e.hidden).length);
    $("statReports").textContent = String(pendingReports);
    $("statCorrections").textContent = String(pendingCorrections);
    $("statInbox").textContent = String(unreadInbox);

    const adsOn = TPStore.isAdsEnabled();
    const adBtn = $("btnToggleAds");
    adBtn.textContent = `滑動廣告預覽：${adsOn ? "開啟" : "關閉"}`;
    adBtn.classList.toggle("active", adsOn);
  }

  function renderEventsTab() {
    const q = state.eventSearch.trim().toLowerCase();
    const list = state.allEvents.filter((ev) => {
      if (!q) return true;
      return `${ev.title} ${ev.venue} ${ev.city} ${ev.id} ${ev.organizer}`.toLowerCase().includes(q);
    }).slice(0, 60);

    const rows = list.map((ev) => `
      <div class="admin-row-card ${ev.hidden ? "urgent" : ""}">
        <div class="source-top">
          <strong>${esc(ev.title)} ${ev.hidden ? '<span class="badge ending">已下架隱藏</span>' : ""} ${ev.adminUpdatedAt ? '<span class="badge new">已手動修改</span>' : ""}</strong>
          <div style="display:flex;gap:6px;flex-shrink:0;">
            <button class="mini-stat-btn" data-edit-ev="${esc(ev.id)}" type="button">✏️ 修改</button>
            <button class="mini-stat-btn ${ev.hidden ? "" : "danger-mini"}" data-toggle-hide="${esc(ev.id)}" type="button">${ev.hidden ? "♻️ 恢復上架" : "🗑️ 下架"}</button>
          </div>
        </div>
        <div class="mono muted" style="font-size:0.78rem;">
          ◷ ${esc(ev.timeText)} ｜ ◎ ${esc(ev.city)} · ${esc(ev.venue)} ｜ 票價：${esc(ev.priceText)} ｜ ❤️ ${TPStore.getEventLikes(ev.id)} ｜ 👁 ${TPStore.getEventViews(ev.id)}
        </div>
      </div>`).join("");

    $("tabContent").innerHTML = `
      <div class="search-row glass-panel" style="margin-bottom:12px;">
        <input id="adminEvSearch" type="search" value="${esc(state.eventSearch)}" placeholder="搜尋活動標題、場館或 ID（目前顯示前 60 筆）…" />
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${rows || '<p class="muted">找不到符合的活動。</p>'}
      </div>`;

    $("adminEvSearch").addEventListener("input", (e) => {
      state.eventSearch = e.target.value;
      renderEventsTab();
      const inp = $("adminEvSearch");
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    });
  }

  function renderPostsTab() {
    const reports = TPStore.getReports();
    const allComments = TPStore.getAllCommentsFlat();
    const evTitleMap = new Map(state.allEvents.map((e) => [e.id, e.title]));

    const reportRows = reports.map((r) => `
      <div class="admin-row-card ${r.status === "pending" ? "urgent" : ""}">
        <div class="source-top">
          <span class="badge ${r.status === "pending" ? "ending" : "free"}">${r.status === "pending" ? "待審檢舉" : "已結案"} · ${esc(r.reason)}</span>
          <span class="mono muted" style="font-size:0.74rem;">${esc(fmtDate(r.createdAt))}</span>
        </div>
        <div style="font-size:0.82rem;"><strong>活動：</strong>${esc(r.eventTitle || evTitleMap.get(r.eventId) || r.eventId)}</div>
        <div class="comment-item" style="margin:0;"><strong>${esc(r.postAuthor)}：</strong>${esc(r.postText)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <button class="btn-danger" style="padding:7px 12px;font-size:0.78rem;" data-del-reported="${esc(r.id)}|${esc(r.eventId)}|${esc(r.postId)}" type="button">🗑️ 永久刪除此貼文</button>
          <button class="btn-glass" style="padding:7px 12px;font-size:0.78rem;" data-dismiss-report="${esc(r.id)}|${esc(r.eventId)}|${esc(r.postId)}" type="button">✓ 駁回檢舉並恢復顯示</button>
        </div>
      </div>`).join("");

    const postRows = allComments.map((c) => `
      <div class="admin-row-card">
        <div class="source-top">
          <strong>${esc(c.author)} <span class="muted mono" style="font-weight:400;font-size:0.74rem;">(${esc(fmtDate(c.createdAt))})</span></strong>
          <button class="mini-stat-btn danger-mini" data-del-post="${esc(c.eventId)}|${esc(c.id)}" type="button">🗑️ 手動刪除</button>
        </div>
        <div class="muted" style="font-size:0.76rem;">活動：${esc(evTitleMap.get(c.eventId) || c.eventId)} ｜ 👍 ${Number(c.likes || 0)} ｜ 🚩 檢舉 ${Number(c.reportCount || 0)} 次</div>
        <p style="margin:0;font-size:0.86rem;">${esc(c.text)}</p>
      </div>`).join("");

    $("tabContent").innerHTML = `
      <h3 style="margin:0 0 10px;">🚩 用戶檢舉佇列（廣告／不當留言）</h3>
      <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:20px;">
        ${reportRows || '<p class="muted">目前沒有待處理的檢舉紀錄。</p>'}
      </div>
      <h3 style="margin:0 0 10px;">💬 全站所有討論貼文（${allComments.length} 則）</h3>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${postRows || '<p class="muted">目前尚無任何討論貼文。</p>'}
      </div>`;
  }

  function renderCorrectionsTab() {
    const list = TPStore.getCorrections();
    const rows = list.map((c) => `
      <div class="admin-row-card ${c.status === "pending" ? "urgent" : ""}">
        <div class="source-top">
          <span class="badge ${c.status === "pending" ? "ending" : "free"}">${esc(c.type)} · ${c.status === "pending" ? "待處理" : "已完成"}</span>
          <span class="mono muted" style="font-size:0.74rem;">${esc(fmtDate(c.createdAt))}</span>
        </div>
        <strong>${esc(c.eventTitle || c.eventId)}</strong>
        <p style="margin:0;font-size:0.86rem;white-space:pre-wrap;">${esc(c.message)}</p>
        ${c.contact ? `<div class="mono muted" style="font-size:0.76rem;">回報者聯絡：${esc(c.contact)}</div>` : ""}
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${c.eventId ? `<button class="btn-primary compact" data-edit-ev="${esc(c.eventId)}" type="button">✏️ 立即前往修改此活動</button>` : ""}
          <button class="btn-glass" style="padding:7px 12px;font-size:0.78rem;" data-done-cor="${esc(c.id)}" type="button">✓ 標記已處理</button>
        </div>
      </div>`).join("");

    $("tabContent").innerHTML = `
      <h3 style="margin:0 0 10px;">🛠️ 使用者提報正確資訊／下架建議（${list.length} 筆）</h3>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${rows || '<p class="muted">目前沒有任何修正或下架提報。</p>'}
      </div>`;
  }

  function renderInboxTab() {
    const all = TPStore.getInbox();
    const list = state.inboxFilter === "all" ? all : all.filter((m) => m.category === state.inboxFilter);
    const cats = ["all", "建議改進", "談合作", "上架活動"];
    const filterHtml = cats.map((c) => `
      <button class="chip ${state.inboxFilter === c ? "active" : ""}" data-inbox-cat="${esc(c)}" type="button">${c === "all" ? "全部信件" : c}</button>`).join("");

    const rows = list.map((m) => `
      <div class="admin-row-card ${m.status === "unread" ? "urgent" : ""}">
        <div class="source-top">
          <span class="badge ${m.status === "unread" ? "new" : "free"}">${esc(m.category)} · ${m.status === "unread" ? "未讀" : "已處理"}</span>
          <span class="mono muted" style="font-size:0.74rem;">${esc(fmtDate(m.createdAt))}</span>
        </div>
        <strong>${esc(m.subject)}</strong>
        <p style="margin:0;font-size:0.86rem;white-space:pre-wrap;">${esc(m.message)}</p>
        <div class="mono muted" style="font-size:0.78rem;">聯絡方式：${esc(m.contact || "未提供")}</div>
        <div>
          <button class="btn-glass" style="padding:7px 12px;font-size:0.78rem;" data-done-inbox="${esc(m.id)}" type="button">✓ 標記已讀／已回覆</button>
        </div>
      </div>`).join("");

    $("tabContent").innerHTML = `
      <h3 style="margin:0 0 10px;">✉️ 站長私訊信箱（建議改進／談合作／上架活動）</h3>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">${filterHtml}</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${rows || '<p class="muted">目前信箱內沒有此分類的私訊。</p>'}
      </div>`;
  }

  function renderActiveTab() {
    updateKpis();
    document.querySelectorAll("#adminTabs .chip").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));
    if (state.tab === "events") renderEventsTab();
    else if (state.tab === "posts") renderPostsTab();
    else if (state.tab === "corrections") renderCorrectionsTab();
    else if (state.tab === "inbox") renderInboxTab();
  }

  // 將本機上傳圖片自動縮放壓縮為輕量高畫質 JPEG DataURL（免額外圖床，直存 Supabase 並全站顯示）
  function compressImageFile(file, maxW = 960, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("讀取圖片失敗"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("無法解析圖片格式"));
        img.onload = () => {
          const scale = img.width > maxW ? maxW / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function openEditModal(eventId) {
    const ev = state.allEvents.find((e) => e.id === eventId);
    if (!ev) return;
    $("edId").value = ev.id;
    $("edTitle").value = ev.title || "";
    $("edTimeText").value = ev.timeText || "";
    $("edPriceText").value = ev.priceText || "";
    $("edVenue").value = ev.venue || "";
    $("edOrganizer").value = ev.organizer || "";
    $("edAddress").value = ev.address || "";
    $("edMapsUrl").value = ev.mapsUrl || "";
    $("edCustomCrowd").value = ev.customCrowdText || "";
    $("edImage").value = ev.image || "";
    const fileInp = $("edImageFile");
    if (fileInp) fileInp.value = "";
    const prev = $("edImagePreview");
    if (prev) {
      if (ev.image) {
        prev.src = ev.image;
        prev.classList.remove("hidden");
      } else {
        prev.removeAttribute("src");
        prev.classList.add("hidden");
      }
    }
    $("edUrl").value = ev.url || "";
    $("edSummary").value = ev.summary || "";
    $("edHidden").checked = Boolean(ev.hidden);
    $("editEventOverlay").classList.remove("hidden");
  }

  async function checkAuthAndBoot() {
    const user = TPStore.getUser();
    const isCloud = window.TPSupabase && TPSupabase.isOnline();
    if (TPStore.isAdmin(user)) {
      $("adminLoginGate").classList.add("hidden");
      $("adminDashboard").classList.remove("hidden");
      $("btnAdminLogout").classList.remove("hidden");
      $("adminWho").textContent = `${user.name} (${user.email})`;
      if (isCloud) await TPSupabase.adminHydrateAll();
      renderActiveTab();
      // 若從前台點「✏️ Admin 編輯」帶 ?edit=<id> 進來，直接展開該活動編輯視窗
      try {
        const editId = new URLSearchParams(window.location.search).get("edit");
        if (editId && state.allEvents.some((e) => e.id === editId)) {
          openEditModal(editId);
        }
      } catch {}
    } else {
      $("adminLoginGate").classList.remove("hidden");
      $("adminDashboard").classList.add("hidden");
      $("btnAdminLogout").classList.add("hidden");
      if (user && user.cloudAuth && user.role !== "admin") {
        $("adminLoginError").textContent = `目前登入帳號 (${user.email}) 不在管理員名單內，請登出後切換授權的站長 Google 帳號。`;
        $("btnAdminLogout").classList.remove("hidden");
      }
    }
  }

  function bindEvents() {
    $("btnAdminGoogleLogin").addEventListener("click", async () => {
      if (!window.TPSupabase || !TPSupabase.isOnline()) {
        $("adminLoginError").textContent = "請於正式 HTTPS 網址使用 Google 管理員登入。";
        return;
      }
      showToast("正在導向 Google 管理員驗證…");
      const res = await TPSupabase.signInWithGoogle("/admin.html");
      if (res && res.error) {
        $("adminLoginError").textContent = "Google 登入尚未啟用：" + res.error.message;
      }
    });

    $("btnAdminLogout").addEventListener("click", async () => {
      if (window.TPSupabase) await TPSupabase.signOut();
      TPStore.setUser(null);
      $("adminLoginError").textContent = "";
      checkAuthAndBoot();
      showToast("已登出管理員帳號");
    });

    $("btnToggleAds").addEventListener("click", () => {
      const next = !TPStore.isAdsEnabled();
      TPStore.setAdsEnabled(next);
      updateKpis();
      showToast(next ? "已開啟前台滑動廣告預覽位" : "已暫時隱藏前台廣告預覽位");
    });

    $("btnNewEventToggle").addEventListener("click", () => {
      $("newEventPanel").classList.toggle("hidden");
    });
    $("btnCancelNewEvent").addEventListener("click", () => {
      $("newEventPanel").classList.add("hidden");
    });

    $("newEventForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const s = $("neStart").value;
      const en = $("neEnd").value || s;
      const city = $("neCity").value;
      const price = $("nePrice").value.trim() || "依官網公告";
      const newEv = {
        id: "manual_" + Date.now(),
        title: $("neTitle").value.trim(),
        category: $("neCategory").value,
        city,
        district: "",
        venue: $("neVenue").value.trim(),
        address: $("neAddress").value.trim() || city,
        lat: city === "新北市" ? 25.0124 : 25.0375,
        lng: city === "新北市" ? 121.4656 : 121.5637,
        startDate: s ? `${s}T10:00:00+08:00` : "",
        endDate: en ? `${en}T18:00:00+08:00` : "",
        timeText: s === en ? s.replace(/-/g, "/") : `${s.replace(/-/g, "/")} – ${en.slice(5).replace(/-/g, "/")}`,
        organizer: $("neOrganizer").value.trim() || "站長手動上架",
        priceType: /免費|免票/.test(price) ? "free" : "mixed",
        priceText: price,
        priceMin: /免費|免票/.test(price) ? 0 : -1,
        summary: $("neSummary").value.trim() || "雙北實體精選活動，由管理員審核上架。",
        url: $("neUrl").value.trim() || "./index.html",
        image: $("neImage").value.trim(),
        tags: [city, $("neCategory").value, "站長精選"],
        sourceId: "admin-manual",
        sourceName: "Admin 手動上架",
        firstSeenAt: new Date().toISOString(),
        isNew: true
      };
      TPStore.addCustomEvent(newEv);
      $("newEventForm").reset();
      $("newEventPanel").classList.add("hidden");
      renderActiveTab();
      showToast("已上架新活動並同步至前台！");
    });

    $("adminTabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tab]");
      if (!btn) return;
      state.tab = btn.dataset.tab;
      renderActiveTab();
    });

    $("tabContent").addEventListener("click", (e) => {
      const editBtn = e.target.closest("[data-edit-ev]");
      if (editBtn) { openEditModal(editBtn.dataset.editEv); return; }

      const hideBtn = e.target.closest("[data-toggle-hide]");
      if (hideBtn) {
        const id = hideBtn.dataset.toggleHide;
        const ev = state.allEvents.find((x) => x.id === id);
        if (ev) {
          TPStore.saveEventOverride(id, { hidden: !ev.hidden });
          renderActiveTab();
          showToast(ev.hidden ? "已恢復上架此活動" : "已手動下架隱藏此活動");
        }
        return;
      }

      const delRep = e.target.closest("[data-del-reported]");
      if (delRep) {
        const [rid, eid, pid] = delRep.dataset.delReported.split("|");
        TPStore.deleteComment(eid, pid);
        TPStore.resolveReport(rid, "deleted");
        renderActiveTab();
        showToast("已永久刪除該檢舉貼文");
        return;
      }

      const disRep = e.target.closest("[data-dismiss-report]");
      if (disRep) {
        const [rid, eid, pid] = disRep.dataset.dismissReport.split("|");
        TPStore.restoreComment(eid, pid);
        TPStore.resolveReport(rid, "dismissed");
        renderActiveTab();
        showToast("已駁回檢舉並恢復貼文顯示");
        return;
      }

      const delPost = e.target.closest("[data-del-post]");
      if (delPost) {
        const [eid, pid] = delPost.dataset.delPost.split("|");
        TPStore.deleteComment(eid, pid);
        renderActiveTab();
        showToast("已刪除討論貼文");
        return;
      }

      const doneCor = e.target.closest("[data-done-cor]");
      if (doneCor) {
        TPStore.setCorrectionStatus(doneCor.dataset.doneCor, "done");
        renderActiveTab();
        showToast("已標記修正提報為完成");
        return;
      }

      const catBtn = e.target.closest("[data-inbox-cat]");
      if (catBtn) {
        state.inboxFilter = catBtn.dataset.inboxCat;
        renderInboxTab();
        return;
      }

      const doneInbox = e.target.closest("[data-done-inbox]");
      if (doneInbox) {
        TPStore.setInboxStatus(doneInbox.dataset.doneInbox, "done");
        renderActiveTab();
        showToast("已標記私訊為已回覆");
      }
    });

    $("editEventForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = $("edId").value;
      const priceText = $("edPriceText").value.trim();
      TPStore.saveEventOverride(id, {
        title: $("edTitle").value.trim(),
        timeText: $("edTimeText").value.trim(),
        priceText,
        priceType: /免費|免票/.test(priceText) ? "free" : "mixed",
        venue: $("edVenue").value.trim(),
        organizer: $("edOrganizer").value.trim(),
        address: $("edAddress").value.trim(),
        mapsUrl: $("edMapsUrl").value.trim(),
        customCrowdText: $("edCustomCrowd").value.trim(),
        image: $("edImage").value.trim(),
        url: $("edUrl").value.trim(),
        summary: $("edSummary").value.trim(),
        hidden: $("edHidden").checked
      });
      $("editEventOverlay").classList.add("hidden");
      renderActiveTab();
      showToast("活動修改已儲存，前台立即生效！");
    });

    const edFile = $("edImageFile");
    if (edFile) {
      edFile.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          showToast("正在壓縮優化照片…");
          const dataUrl = await compressImageFile(file);
          $("edImage").value = dataUrl;
          const prev = $("edImagePreview");
          if (prev) { prev.src = dataUrl; prev.classList.remove("hidden"); }
          showToast("照片已就緒！按下方「💾 儲存修改」立即上線");
        } catch {
          showToast("照片讀取失敗，請換一張 JPG / PNG 圖片");
        }
      });
    }

    const neFile = $("neImageFile");
    if (neFile) {
      neFile.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          showToast("正在壓縮優化照片…");
          const dataUrl = await compressImageFile(file);
          $("neImage").value = dataUrl;
          showToast("照片已就緒！按「立即發布到前台」即可上線");
        } catch {
          showToast("照片讀取失敗，請換一張 JPG / PNG 圖片");
        }
      });
    }

    $("btnResetOverride").addEventListener("click", () => {
      const id = $("edId").value;
      TPStore.clearEventOverride(id);
      $("editEventOverlay").classList.add("hidden");
      renderActiveTab();
      showToast("已還原為爬蟲原始活動資料");
    });

    const closeEdit = () => $("editEventOverlay").classList.add("hidden");
    $("btnCloseEdit").addEventListener("click", closeEdit);
    $("editBackdrop").addEventListener("click", closeEdit);
  }

  async function loadBaseEvents() {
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
          const db = await res.json();
          const base = db.events || [];
          const existIds = new Set(base.map((e) => e.id));
          state.rawEvents = [...featured.filter((f) => !existIds.has(f.id)), ...base];
          return;
        }
      } catch {}
    }
    if (window.__EVENTS_DATA__) {
      state.rawEvents = window.__EVENTS_DATA__.events || [];
    }
  }

  async function boot() {
    const theme = localStorage.getItem(TPStore.KEYS.theme) || "light";
    document.documentElement.setAttribute("data-theme", theme);
    await Promise.all([
      loadBaseEvents(),
      (window.TPSupabase && TPSupabase.isOnline()) ? TPSupabase.syncAuthSession() : Promise.resolve(null)
    ]);
    bindEvents();
    await checkAuthAndBoot();
  }

  boot();
})();
