/**
 * 雙北市實體活動搜尋器 (TAIPEI-PULSE) — Cloudflare Worker
 * 1. /api/auth/line          → 導向 LINE Login OAuth 2.1
 * 2. /api/auth/line/callback → 換取 LINE Profile，透過 Supabase Admin API 簽發真實會員階段
 * 3. 其餘所有路徑            → 直接由 Cloudflare Static Assets 高速提供靜態網頁與 SEO 頁面
 */

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function redirectHtml(url, msg = "登入處理中…") {
  const safe = url.replace(/"/g, "&quot;");
  return new Response(
    `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="UTF-8"><meta http-equiv="refresh" content="0;url=${safe}"><title>${msg}</title></head><body style="font-family:sans-serif;padding:40px;text-align:center;"><p>${msg}</p><a href="${safe}">若未自動跳轉請點此</a></body></html>`,
    { status: 302, headers: { Location: url, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  );
}

async function handleLineStart(request, env) {
  const origin = new URL(request.url).origin;
  const supaKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const missing = [];
  if (!env.LINE_CHANNEL_ID) missing.push("LINE_CHANNEL_ID");
  if (!env.LINE_CHANNEL_SECRET) missing.push("LINE_CHANNEL_SECRET");
  if (!supaKey) missing.push("SUPABASE_SECRET_KEY");
  if (missing.length > 0) {
    return redirectHtml(`${origin}/index.html?auth_err=${encodeURIComponent("LINE 登入缺少 Cloudflare 變數：" + missing.join("、"))}`);
  }
  const state = crypto.randomUUID().replace(/-/g, "");
  const redirectUri = `${origin}/api/auth/line/callback`;
  const authUrl = new URL("https://access.line.me/oauth2/v2.1/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", env.LINE_CHANNEL_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("scope", "profile openid email");

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      "Set-Cookie": `tp_line_state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
      "Cache-Control": "no-store"
    }
  });
}

async function handleLineCallback(request, env) {
  const url = new URL(request.url);
  const origin = url.origin;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const errParam = url.searchParams.get("error");

  if (errParam || !code) {
    return redirectHtml(`${origin}/index.html?auth_err=${encodeURIComponent("已取消 LINE 登入")}`);
  }

  const cookies = parseCookies(request.headers.get("Cookie") || "");
  if (!state || !cookies.tp_line_state || cookies.tp_line_state !== state) {
    return redirectHtml(`${origin}/index.html?auth_err=${encodeURIComponent("LINE 登入驗證已逾期，請重試")}`);
  }

  const redirectUri = `${origin}/api/auth/line/callback`;
  // 1. 以 code 向 LINE 換取 access_token
  const tokenRes = await fetch("https://api.line.me/oauth2/v2.1/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: env.LINE_CHANNEL_ID,
      client_secret: env.LINE_CHANNEL_SECRET
    })
  });
  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok || !tokenJson.access_token) {
    return redirectHtml(`${origin}/index.html?auth_err=${encodeURIComponent("LINE 授權失敗，請確認 Callback URL 與金鑰")}`);
  }

  // 2. 取得 LINE 用戶資料（userId、暱稱、頭像）
  const profRes = await fetch("https://api.line.me/v2/profile", {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` }
  });
  const prof = await profRes.json();
  if (!profRes.ok || !prof.userId) {
    return redirectHtml(`${origin}/index.html?auth_err=${encodeURIComponent("無法讀取 LINE 用戶資料")}`);
  }

  // 嘗試從 id_token 取得 email，若未開放或用戶未授權則使用穩定專屬識別信箱
  let email = `line_${prof.userId}@line.taipei-pulse.local`;
  if (tokenJson.id_token) {
    try {
      const verifyRes = await fetch("https://api.line.me/oauth2/v2.1/verify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          id_token: tokenJson.id_token,
          client_id: env.LINE_CHANNEL_ID
        })
      });
      const verifyJson = await verifyRes.json();
      if (verifyRes.ok && verifyJson.email) {
        email = String(verifyJson.email).trim().toLowerCase();
      }
    } catch {}
  }

  const supabaseUrl = (env.SUPABASE_URL || "https://iinwtsztamgolrvehvsi.supabase.co").replace(/\/+$/, "");
  const supaSecret = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const adminHeaders = {
    apikey: supaSecret,
    Authorization: `Bearer ${supaSecret}`,
    "Content-Type": "application/json"
  };

  // 3. 在 Supabase 建立對應會員（若已存在則忽略 422 並直接簽發登入 token）
  await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      email,
      email_confirm: true,
      user_metadata: {
        full_name: prof.displayName || "LINE 用戶",
        avatar_url: prof.pictureUrl || "",
        provider: "LINE",
        line_user_id: prof.userId
      }
    })
  });

  // 4. 產生一次性 magiclink hashed_token，讓前端透過 verifyOtp 直接建立安全 Supabase Session
  const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      type: "magiclink",
      email
    })
  });
  const linkJson = await linkRes.json();
  const tokenHash = linkJson.hashed_token || (linkJson.properties && linkJson.properties.hashed_token);

  if (!linkRes.ok || !tokenHash) {
    return redirectHtml(`${origin}/index.html?auth_err=${encodeURIComponent("建立雲端登入階段失敗，請確認 SUPABASE_SECRET_KEY")}`);
  }

  const target = `${origin}/index.html?line_token_hash=${encodeURIComponent(tokenHash)}&line_name=${encodeURIComponent(prof.displayName || "LINE 用戶")}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      "Set-Cookie": "tp_line_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
      "Cache-Control": "no-store"
    }
  });
}

const PUBLIC_SUPA_URL = "https://iinwtsztamgolrvehvsi.supabase.co";
const PUBLIC_SUPA_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imlpbnd0c3p0YW1nb2xydmVodnNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY3MzUyMzcsImV4cCI6MjExMjMxMTIzN30.34OCmkYfVlx8NxbMrk7gAT0KPOYD33aLMhJ8J1GxHYM";

function escAttr(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function fetchEventMetaForOg(eventId, env, origin) {
  let meta = { title: "", summary: "", image: "" };
  const headers = { apikey: PUBLIC_SUPA_ANON, Authorization: `Bearer ${PUBLIC_SUPA_ANON}` };
  try {
    const [ovRes, custRes, featRes] = await Promise.all([
      fetch(`${PUBLIC_SUPA_URL}/rest/v1/event_overrides?event_id=eq.${encodeURIComponent(eventId)}&select=data`, { headers }),
      fetch(`${PUBLIC_SUPA_URL}/rest/v1/custom_events?id=eq.${encodeURIComponent(eventId)}&select=data`, { headers }),
      env.ASSETS.fetch(new Request(`${origin}/data/featured_events.json`)).catch(() => null)
    ]);
    if (featRes && featRes.ok) {
      const arr = await featRes.json();
      const found = Array.isArray(arr) ? arr.find((x) => x.id === eventId) : null;
      if (found) meta = { ...meta, ...found };
    }
    if (custRes && custRes.ok) {
      const arr = await custRes.json();
      if (Array.isArray(arr) && arr[0] && arr[0].data) meta = { ...meta, ...arr[0].data };
    }
    if (ovRes && ovRes.ok) {
      const arr = await ovRes.json();
      if (Array.isArray(arr) && arr[0] && arr[0].data) meta = { ...meta, ...arr[0].data };
    }
  } catch {}
  return meta;
}

async function handleOgImage(request, env) {
  const url = new URL(request.url);
  const eventId = url.searchParams.get("id");
  if (!eventId) return Response.redirect(`${url.origin}/assets/logo.jpg`, 302);
  const meta = await fetchEventMetaForOg(eventId, env, url.origin);
  const img = String(meta.image || "").trim();
  const dataM = img.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (dataM) {
    const mime = dataM[1];
    const binStr = atob(dataM[2]);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
    return new Response(bytes, {
      headers: { "Content-Type": mime, "Cache-Control": "public, max-age=1800" }
    });
  }
  if (/^https?:\/\//i.test(img)) return Response.redirect(img, 302);
  if (img.startsWith("./") || img.startsWith("/")) {
    const abs = img.startsWith("./") ? `${url.origin}/${img.slice(2)}` : `${url.origin}${img}`;
    return Response.redirect(abs, 302);
  }
  return Response.redirect(`${url.origin}/assets/logo.jpg`, 302);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // 將舊的 workers.dev 子網域或 www 統一 301 永久轉址至正式主網域，集中 Google SEO 權重
    if (url.hostname === "taipei-pulse.capyday1.workers.dev" || url.hostname === "www.taipeipulse.win") {
      return Response.redirect(`https://taipeipulse.win${url.pathname}${url.search}`, 301);
    }
    if (url.pathname === "/api/auth/line") {
      return handleLineStart(request, env);
    }
    if (url.pathname === "/api/auth/line/callback") {
      return handleLineCallback(request, env);
    }
    if (url.pathname === "/api/og-image") {
      return handleOgImage(request, env);
    }

    // 若分享連結帶有 ?event=<id>，動態注入該活動專屬的 LINE/FB 預覽標題、簡介與主視覺大圖
    const sharedEventId = (url.pathname === "/" || url.pathname === "/index.html") ? url.searchParams.get("event") : null;
    if (sharedEventId) {
      const [indexRes, meta] = await Promise.all([
        env.ASSETS.fetch(new Request(`${url.origin}/index.html`)),
        fetchEventMetaForOg(sharedEventId, env, url.origin)
      ]);
      if (indexRes.ok && meta && meta.title) {
        let html = await indexRes.text();
        const ogTitle = escAttr(`${meta.title}｜雙北市實體活動搜尋器`);
        const ogDesc = escAttr((meta.summary || `${meta.timeText || ""} · ${meta.venue || ""}`).replace(/\s+/g, " ").slice(0, 140));
        const hasCustomImg = Boolean(meta.image && String(meta.image).trim());
        const ogImg = hasCustomImg
          ? escAttr(`${url.origin}/api/og-image?id=${encodeURIComponent(sharedEventId)}`)
          : escAttr(`${url.origin}/assets/logo.jpg`);
        html = html
          .replace(/<title>[^<]*<\/title>/i, `<title>${ogTitle}</title>`)
          .replace(/<meta property="og:title"[^>]*>/i, `<meta property="og:title" content="${ogTitle}" />`)
          .replace(/<meta property="og:description"[^>]*>/i, `<meta property="og:description" content="${ogDesc}" />`)
          .replace(/<meta property="og:image"[^>]*>/i, `<meta property="og:image" content="${ogImg}" />`);
        const outHeaders = new Headers(indexRes.headers);
        outHeaders.set("Cache-Control", "no-cache");
        return new Response(html, { headers: outHeaders });
      }
      return indexRes;
    }

    const assetRes = await env.ASSETS.fetch(request);
    // 若 /events/<id>.html 尚未產出靜態檔（例如剛上架的自主刊登或手動活動），自動導向首頁直開該活動詳情，永不 404
    if (assetRes.status === 404) {
      const m = url.pathname.match(/^\/events\/([^/]+)\.html$/i);
      if (m) {
        return Response.redirect(`${url.origin}/?event=${encodeURIComponent(decodeURIComponent(m[1]))}`, 302);
      }
    }
    return assetRes;
  }
};
