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
