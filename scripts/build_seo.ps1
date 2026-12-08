<#
.SYNOPSIS
    TP·PULSE — 零 Token 靜態 SEO 頁面與 Sitemap 自動生成器 (Windows PowerShell 5.1+)
.DESCRIPTION
    讀取 data/events.json 與 config/site.json，自動產出：
    1. events/<id>.html：每場活動的獨立靜態 SEO 頁（含 Open Graph、LINE 分享大圖預覽、Schema.org Event JSON-LD、最近捷運站、同區域順遊推薦）
    2. topics/*.html：4 個高流量雙北主題著陸頁（本週末、雨天室內、夜間活動、免費入場）
    3. sitemap.xml 與 robots.txt（可直接提交 Google Search Console）
#>

[CmdletBinding()]
param(
    [string]$ProjectRoot = ""
)

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $ProjectRoot = Split-Path -Parent $ScriptDir
}

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$SiteCfgPath = Join-Path (Join-Path $ProjectRoot "config") "site.json"
$EventsJsonPath = Join-Path (Join-Path $ProjectRoot "data") "events.json"
$ArchiveJsonPath = Join-Path (Join-Path $ProjectRoot "data") "archive.json"
$EventsOutDir = Join-Path $ProjectRoot "events"
$TopicsOutDir = Join-Path $ProjectRoot "topics"

function Get-TaiwanNow {
    return [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).DateTime
}

if (-not (Test-Path $EventsJsonPath)) {
    Write-Error "找不到 $EventsJsonPath，請先執行 refresh_events.ps1"
    exit 1
}

if (-not (Test-Path $EventsOutDir)) { New-Item -ItemType Directory -Path $EventsOutDir -Force | Out-Null }
if (-not (Test-Path $TopicsOutDir)) { New-Item -ItemType Directory -Path $TopicsOutDir -Force | Out-Null }

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Save-Utf8 {
    param([string]$Path, [string]$Text)
    [System.IO.File]::WriteAllText($Path, $Text, $utf8NoBom)
}

function Html-Esc {
    param([string]$S)
    if ($null -eq $S) { return "" }
    return [System.Net.WebUtility]::HtmlEncode($S)
}

function Json-Esc {
    param([string]$S)
    if ($null -eq $S) { return "" }
    return ($S -replace '\\', '\\' -replace '"', '\"' -replace "`r", ' ' -replace "`n", ' ')
}

$siteCfg = if (Test-Path $SiteCfgPath) {
    Get-Content -Path $SiteCfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
} else {
    [PSCustomObject]@{ siteName = "TP·PULSE｜雙北實體大型活動搜尋器"; shortName = "TP·PULSE"; siteUrl = "https://example.com"; description = "雙北實體大型活動搜尋與導覽" }
}
$baseUrl = ($siteCfg.siteUrl).TrimEnd('/')
$db = Get-Content -Path $EventsJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
$events = @($db.events)
$todayStr = (Get-TaiwanNow).ToString("yyyy-MM-dd")

# 雙北主要捷運／車站座標（計算最近交通節點）
$MrtList = @(
    @{ n="捷運圓山站"; l="紅線"; lat=25.0713; lng=121.5201 },
    @{ n="捷運忠孝新生站"; l="藍/橘線"; lat=25.0424; lng=121.5329 },
    @{ n="捷運國父紀念館站"; l="藍線"; lat=25.0413; lng=121.5579 },
    @{ n="捷運市政府站"; l="藍線"; lat=25.0412; lng=121.5652 },
    @{ n="捷運台北101/世貿站"; l="紅線"; lat=25.0331; lng=121.5637 },
    @{ n="捷運南港展覽館站"; l="藍/棕線"; lat=25.0553; lng=121.6175 },
    @{ n="捷運昆陽站"; l="藍線"; lat=25.0505; lng=121.5933 },
    @{ n="捷運南港站"; l="藍線/高鐵"; lat=25.0521; lng=121.6067 },
    @{ n="捷運台北小巨蛋站"; l="綠線"; lat=25.0519; lng=121.5517 },
    @{ n="捷運中正紀念堂站"; l="紅/綠線"; lat=25.0327; lng=121.5183 },
    @{ n="捷運西門站"; l="藍/綠線"; lat=25.0421; lng=121.5083 },
    @{ n="捷運中山站"; l="紅/綠線"; lat=25.0527; lng=121.5204 },
    @{ n="捷運劍潭站"; l="紅線"; lat=25.0849; lng=121.5250 },
    @{ n="捷運士林站"; l="紅線"; lat=25.0935; lng=121.5262 },
    @{ n="捷運公館站"; l="綠線"; lat=25.0149; lng=121.5342 },
    @{ n="捷運板橋站"; l="藍/環狀/高鐵"; lat=25.0143; lng=121.4637 },
    @{ n="捷運府中站"; l="藍線"; lat=25.0085; lng=121.4594 },
    @{ n="捷運新莊站"; l="橘線"; lat=25.0361; lng=121.4525 },
    @{ n="捷運三重站"; l="橘/機捷"; lat=25.0558; lng=121.4847 },
    @{ n="捷運新店站"; l="綠線"; lat=24.9578; lng=121.5376 },
    @{ n="捷運淡水站"; l="紅線"; lat=25.1678; lng=121.4456 },
    @{ n="台鐵鶯歌站"; l="台鐵"; lat=24.9545; lng=121.3552 }
)

function Get-DistKm {
    param([double]$lat1, [double]$lng1, [double]$lat2, [double]$lng2)
    $dLat = ($lat2 - $lat1) * [Math]::PI / 180.0
    $dLng = ($lng2 - $lng1) * [Math]::PI / 180.0
    $a = [Math]::Pow([Math]::Sin($dLat / 2), 2) + [Math]::Cos($lat1 * [Math]::PI / 180.0) * [Math]::Cos($lat2 * [Math]::PI / 180.0) * [Math]::Pow([Math]::Sin($dLng / 2), 2)
    return 12742.0 * [Math]::Atan2([Math]::Sqrt($a), [Math]::Sqrt(1.0 - $a))
}

function Get-NearestMrtText {
    param($ev)
    if (-not $ev.lat -or -not $ev.lng) { return "雙北大眾運輸可達" }
    $best = $null; $minD = 999.0
    foreach ($st in $MrtList) {
        $d = Get-DistKm ([double]$ev.lat) ([double]$ev.lng) $st.lat $st.lng
        if ($d -lt $minD) { $minD = $d; $best = $st }
    }
    if (-not $best -or $minD -gt 12) { return "建議使用 Google Maps 規劃路線" }
    $walk = [Math]::Max(2, [int][Math]::Round($minD * 15))
    $distTxt = if ($minD -le 1.2) { "步行約 $walk 分鐘" } else { "距離約 $([Math]::Round($minD, 1)) km" }
    return "$($best.n)［$($best.l)］· $distTxt"
}

function Get-SpaceNightInfo {
    param($ev)
    $blob = "$($ev.title) $($ev.summary) $($ev.venue)"
    $isNight = ($blob -match '夜光|夜間|耶誕城|聖誕市集|聖誕季|耶誕小鎮|燈節|水舞|派對|演唱會|WORLD TOUR|Tour|LIVE|音樂會|音樂劇|舞台劇|19:00|20:00|21:00|1900|2000')
    $isDay = ($blob -notmatch '^(?!.*(耶誕|聖誕|市集|展覽|博覽)).*(演唱會|WORLD TOUR)')
    if (-not $isDay -and -not $isNight) { $isDay = $true }
    $dn = if ($isDay -and $isNight) { "☀☾ 日間＋夜間" } elseif ($isNight) { "☾ 夜間（18:00 後）" } else { "☀ 日間（18:00 前）" }

    $isOut = ($blob -match '戶外|廣場|公園|河濱|大道|古道|碧潭|草地|馬拉松|芒花季|耶誕城|市集|林森公園|官邸公園|自來水園區')
    $isIn  = ($blob -match '展覽館|世貿一館|爭艷館|大巨蛋|小巨蛋|表演廳|文化館|美術館|博物館|紀念館|圖書館|劇院|劇場|音樂廳|演藝廳|工作坊|展廳|展覽室|展場|華山|松菸|LIVE HOUSE|體育館|TICC|Legacy')
    if (-not $isOut -and -not $isIn) { $isIn = $true }
    $sp = if ($isIn -and $isOut) { "⌂🌿 室內＋戶外" } elseif ($isOut) { "🌿 戶外場地" } else { "⌂ 室內場館" }

    return [PSCustomObject]@{ IsDay=$isDay; IsNight=$isNight; IsIn=$isIn; IsOut=$isOut; DayNight=$dn; Space=$sp }
}

function Get-GcalUrl {
    param($ev)
    $fmt = {
        param($iso, $fallback)
        try {
            $d = if ($iso) { [DateTime]::Parse($iso) } else { $fallback }
            return $d.ToString("yyyyMMdd'T'HHmm00")
        } catch { return $fallback.ToString("yyyyMMdd'T'HHmm00") }
    }
    $now = Get-TaiwanNow
    $sStr = & $fmt $ev.startDate $now
    $eStr = & $fmt $ev.endDate $now.AddHours(2)
    $txt = [Uri]::EscapeDataString("$($ev.title)")
    $loc = [Uri]::EscapeDataString("$($ev.venue) $($ev.address)".Trim())
    $det = [Uri]::EscapeDataString("$($ev.summary)`n票價：$($ev.priceText)`n原官網：$($ev.url)")
    return "https://calendar.google.com/calendar/render?action=TEMPLATE&text=$txt&dates=$sStr/$eStr&location=$loc&details=$det&ctz=Asia/Taipei"
}

function Get-StaticWeatherHtml {
    param($ev, $weatherObj)
    if (-not $weatherObj -or -not $weatherObj.cities -or -not $ev.startDate) { return "" }
    $cityDays = $weatherObj.cities."$($ev.city)"
    if (-not $cityDays) { $cityDays = $weatherObj.cities."台北市" }
    if (-not $cityDays) { return "" }
    $sDate = "$($ev.startDate)".Substring(0, [Math]::Min(10, "$($ev.startDate)".Length))
    $eDate = if ($ev.endDate) { "$($ev.endDate)".Substring(0, [Math]::Min(10, "$($ev.endDate)".Length)) } else { $sDate }
    $matched = @($cityDays | Where-Object { $_.date -ge $sDate -and $_.date -le $eDate } | Select-Object -First 4)
    if ($matched.Count -eq 0) { return "" }
    $cards = ($matched | ForEach-Object {
        "<div class=`"weather-day-card`"><div class=`"weather-day-top`"><span>$(Html-Esc $_.label)</span></div><div>☀ 白天：$(Html-Esc $_.dayWx) <span class=`"mono`">$(Html-Esc $_.dayTemp)</span></div><div class=`"muted`">☾ 晚上：$(Html-Esc $_.nightWx) <span class=`"mono`">$(Html-Esc $_.nightTemp)</span></div></div>"
    }) -join ""
    return "<section class=`"weather-box`" style=`"margin:14px 0;`"><div class=`"weather-head`"><span>🌤️ 中央氣象署・$(Html-Esc $ev.city)活動日預估天氣（7天內）</span><a href=`"https://www.cwa.gov.tw/V8/C/W/week.html`" target=`"_blank`" rel=`"noopener noreferrer`">氣象署發布 $(Html-Esc $weatherObj.publishedAt) ↗</a></div><div class=`"weather-days-grid`">$cards</div></section>"
}

# 依城市預先分組，加速同區域順遊推薦建立
$byCity = @{}
foreach ($e in $events) {
    $c = if ($e.city) { $e.city } else { "台北市" }
    if (-not $byCity.ContainsKey($c)) { $byCity[$c] = New-Object System.Collections.ArrayList }
    [void]$byCity[$c].Add($e)
}

Write-Host "[SEO 產生器] 正在產出 $($events.Count) 個獨立活動 SEO 頁面..." -ForegroundColor Cyan
$sitemapUrls = New-Object System.Collections.ArrayList
[void]$sitemapUrls.Add([PSCustomObject]@{ loc = "$baseUrl/"; priority = "1.0"; freq = "daily" })
[void]$sitemapUrls.Add([PSCustomObject]@{ loc = "$baseUrl/about.html"; priority = "0.4"; freq = "monthly" })
[void]$sitemapUrls.Add([PSCustomObject]@{ loc = "$baseUrl/privacy.html"; priority = "0.3"; freq = "monthly" })
[void]$sitemapUrls.Add([PSCustomObject]@{ loc = "$baseUrl/disclaimer.html"; priority = "0.3"; freq = "monthly" })

foreach ($ev in $events) {
    $safeId = ($ev.id -replace '[^A-Za-z0-9_\-]', '_')
    $pageRel = "events/$safeId.html"
    $pageCanonical = "$baseUrl/$pageRel"
    $metaInfo = Get-SpaceNightInfo $ev
    $mrtTxt = Get-NearestMrtText $ev

    $titleEsc = Html-Esc $ev.title
    $descRaw = "$($ev.title)（$($ev.timeText)｜$($ev.venue)）。$($ev.priceText)，$($metaInfo.DayNight)、$($metaInfo.Space)，近 $mrtTxt。查看活動詳情、地圖導航與網友匿名討論。"
    $descEsc = Html-Esc ($descRaw.Substring(0, [Math]::Min(160, $descRaw.Length)))
    $imgUrl = if ($ev.image) { [regex]::Replace("$($ev.image)", '^https?://[^/]+(https?://)', '$1', 'IgnoreCase') } else { "" }
    $ogImgTag = if ($imgUrl) { "<meta property=`"og:image`" content=`"$(Html-Esc $imgUrl)`" />" } else { "" }
    $heroHtml = if ($imgUrl) { "<div class=`"detail-hero-wrap`" style=`"margin-bottom:16px;`"><img class=`"detail-hero`" src=`"$(Html-Esc $imgUrl)`" alt=`"$titleEsc`" referrerpolicy=`"no-referrer`" onerror=`"this.parentElement.remove()`" /></div>" } else { "" }

    $mapsUrl = "https://www.google.com/maps/search/?api=1&query=" + [Uri]::EscapeDataString("$($ev.venue) $($ev.address)".Trim())
    $gcalUrl = Get-GcalUrl $ev
    $wxHtml = Get-StaticWeatherHtml $ev $db.weather
    $lineShareUrl = "https://social-plugins.line.me/lineit/share?url=" + [Uri]::EscapeDataString($pageCanonical) + "&text=" + [Uri]::EscapeDataString("Hi~! 我用雙北市實體活動搜尋器找到這個活動，你幫我看一下`n【$($ev.title)】$($ev.timeText) · $($ev.venue)")

    # 挑選最多 4 個同城市且不同 ID 的推薦活動作 SEO 內連
    $cityPool = $byCity[$(if ($ev.city) { $ev.city } else { "台北市" })]
    $relatedLinks = @()
    foreach ($cand in $cityPool) {
        if ($cand.id -eq $ev.id) { continue }
        if ($cand.district -eq $ev.district -or $cand.category -eq $ev.category) {
            $cSafe = ($cand.id -replace '[^A-Za-z0-9_\-]', '_')
            $relatedLinks += "<li><a href=`"./$cSafe.html`">$(Html-Esc $cand.title)</a> <span class=`"muted mono`">（$(Html-Esc $cand.timeText) · $(Html-Esc $cand.venue)）</span></li>"
            if ($relatedLinks.Count -ge 4) { break }
        }
    }
    $relatedHtml = if ($relatedLinks.Count -gt 0) {
        "<h2>同區域／同主題順遊推薦</h2><ul>$($relatedLinks -join "`n")</ul>"
    } else { "" }

    # Schema.org Event JSON-LD（Google 活動富摘要標準格式）
    $ldImg = if ($imgUrl) { "`"image`": [`"$(Json-Esc $imgUrl)`"]," } else { "" }
    $ldStart = if ($ev.startDate) { $ev.startDate } else { "${todayStr}T10:00:00+08:00" }
    $ldEnd = if ($ev.endDate) { $ev.endDate } else { $ldStart }
    $jsonLd = @"
{
  "@context": "https://schema.org",
  "@type": "Event",
  "name": "$(Json-Esc $ev.title)",
  "startDate": "$(Json-Esc $ldStart)",
  "endDate": "$(Json-Esc $ldEnd)",
  "eventAttendanceMode": "https://schema.org/OfflineEventAttendanceMode",
  "eventStatus": "https://schema.org/EventScheduled",
  $ldImg
  "description": "$(Json-Esc $ev.summary)",
  "location": {
    "@type": "Place",
    "name": "$(Json-Esc $ev.venue)",
    "address": {
      "@type": "PostalAddress",
      "addressLocality": "$(Json-Esc $ev.city)",
      "streetAddress": "$(Json-Esc $ev.address)",
      "addressCountry": "TW"
    }
  },
  "organizer": {
    "@type": "Organization",
    "name": "$(Json-Esc $ev.organizer)",
    "url": "$(Json-Esc $ev.url)"
  }
}
"@

    $html = @"
<!DOCTYPE html>
<html lang="zh-Hant" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>$titleEsc｜$(Html-Esc $ev.venue)｜$($siteCfg.shortName)</title>
  <meta name="description" content="$descEsc" />
  <link rel="canonical" href="$pageCanonical" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="$titleEsc｜$($siteCfg.shortName)" />
  <meta property="og:description" content="$descEsc" />
  <meta property="og:url" content="$pageCanonical" />
  $ogImgTag
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" type="image/jpeg" href="../assets/logo.jpg" />
  <link rel="stylesheet" href="../styles/app.css" />
  <script type="application/ld+json">
$jsonLd
  </script>
</head>
<body>
  <div class="ambient-bg" aria-hidden="true"><span class="orb orb-1"></span><span class="orb orb-2"></span></div>
  <div class="app-shell static-shell">
    <header class="top-bar glass-panel">
      <a href="../index.html" class="brand" style="text-decoration:none;color:inherit;">
        <img class="brand-logo" src="../assets/logo.jpg" alt="雙北市實體活動搜尋器 Logo" />
        <div>
          <span class="brand-title">雙北市實體活動搜尋器</span>
          <p class="brand-sub mono">TAIPEI-PULSE</p>
        </div>
      </a>
      <a href="../index.html?event=$safeId" class="auth-pill" style="text-decoration:none;">💬 開啟討論區＆地圖</a>
    </header>

    <main class="static-card glass-panel">
      <div class="badge-row" style="margin-bottom:10px;">
        <span class="badge">$(Html-Esc $ev.category)</span>
        <span class="badge city">$(Html-Esc $ev.city) $(Html-Esc $ev.district)</span>
        <span class="attr-pill">$(Html-Esc $metaInfo.DayNight)</span>
        <span class="attr-pill">$(Html-Esc $metaInfo.Space)</span>
      </div>

      <h1>$titleEsc</h1>
      $heroHtml
      <p>$(Html-Esc $ev.summary)</p>

      <div class="meta-grid" style="margin:16px 0;">
        <div class="meta-item"><span class="meta-label">活動時間</span><span class="meta-value mono">$(Html-Esc $ev.timeText)</span></div>
        <div class="meta-item"><span class="meta-label">票價資訊</span><span class="meta-value mono">$(Html-Esc $ev.priceText)</span></div>
        <div class="meta-item full"><span class="meta-label">活動地點</span><span class="meta-value">$(Html-Esc $ev.venue) — $(Html-Esc $ev.address)</span></div>
        <div class="meta-item full"><span class="meta-label">最近捷運／交通</span><span class="meta-value mono">🚇 $(Html-Esc $mrtTxt)</span></div>
        <div class="meta-item full"><span class="meta-label">主辦單位</span><span class="meta-value">$(Html-Esc $ev.organizer)</span></div>
        <div class="meta-item full"><span class="meta-label">公開資料來源</span><span class="meta-value muted">$(Html-Esc $ev.sourceName)</span></div>
      </div>

      $wxHtml

      <div class="action-grid" style="margin:16px 0;">
        <a class="btn-primary" href="../index.html?event=$safeId">💬 進入活動匿名討論區＆收藏</a>
        <a class="btn-glass" href="$gcalUrl" target="_blank" rel="noopener noreferrer">+ 加入 Google 日曆</a>
        <a class="btn-line" href="$lineShareUrl" target="_blank" rel="noopener noreferrer">LINE 分享給朋友</a>
        <a class="btn-glass" href="$mapsUrl" target="_blank" rel="noopener noreferrer">Google Maps 導航 ↗</a>
        <a class="btn-glass" href="$(Html-Esc $ev.url)" target="_blank" rel="noopener noreferrer">前往原主辦官網 ↗</a>
      </div>

      $relatedHtml
    </main>

    <footer class="site-footer glass-panel">
      <div class="footer-links">
        <a href="../index.html">回雙北活動搜尋器</a>
        <a href="../topics/taipei-weekend.html">本週末精選</a>
        <a href="../topics/rainy-indoor.html">雨天室內推薦</a>
        <a href="../about.html">關於本站</a>
        <a href="../privacy.html">隱私權政策</a>
        <a href="../disclaimer.html">免責聲明</a>
      </div>
    </footer>
  </div>
  <!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "174b2e1d30b547aa8b32561d3c0f67f2"}'></script><!-- End Cloudflare Web Analytics -->
</body>
</html>
"@
    Save-Utf8 -Path (Join-Path $EventsOutDir "$safeId.html") -Text $html
    [void]$sitemapUrls.Add([PSCustomObject]@{ loc = $pageCanonical; priority = "0.7"; freq = "weekly" })
}

# === 為已結束的歷史活動保留 SEO 頁面（避免 404，並導流至同區域近期熱門活動） ===
if (Test-Path $ArchiveJsonPath) {
    try {
        $archList = @(Get-Content -Path $ArchiveJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json)
        foreach ($ev in $archList) {
            $safeId = ($ev.id -replace '[^A-Za-z0-9_\-]', '_')
            $outPath = Join-Path $EventsOutDir "$safeId.html"
            if (Test-Path $outPath) { continue }
            $titleEsc = Html-Esc $ev.title
            $cityPool = $byCity[$(if ($ev.city) { $ev.city } else { "台北市" })]
            $recLinks = @($cityPool | Select-Object -First 5 | ForEach-Object {
                $cs = ($_.id -replace '[^A-Za-z0-9_\-]', '_')
                "<li><a href=`"./$cs.html`">$(Html-Esc $_.title)</a> <span class=`"muted mono`">（$(Html-Esc $_.timeText) · $(Html-Esc $_.venue)）</span></li>"
            }) -join "`n"
            $archHtml = @"
<!DOCTYPE html>
<html lang="zh-Hant" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>$titleEsc（已結束）｜$($siteCfg.shortName)</title>
  <link rel="icon" type="image/jpeg" href="../assets/logo.jpg" />
  <link rel="stylesheet" href="../styles/app.css" />
</head>
<body>
  <div class="ambient-bg" aria-hidden="true"><span class="orb orb-1"></span><span class="orb orb-2"></span></div>
  <div class="app-shell static-shell">
    <header class="top-bar glass-panel">
      <a href="../index.html" class="brand" style="text-decoration:none;color:inherit;">
        <img class="brand-logo" src="../assets/logo.jpg" alt="雙北市實體活動搜尋器 Logo" />
        <div><span class="brand-title">雙北市實體活動搜尋器</span><p class="brand-sub mono">TAIPEI-PULSE</p></div>
      </a>
      <a href="../index.html" class="auth-pill" style="text-decoration:none;">🔍 看最新雙北活動</a>
    </header>
    <main class="static-card glass-panel">
      <div class="expired-banner">⏳ 此活動已結束（原時間：$(Html-Esc $ev.timeText)｜$(Html-Esc $ev.venue)）。以下為您推薦同區域最新雙北熱門實體活動！</div>
      <h1>$titleEsc</h1>
      <p>$(Html-Esc $ev.summary)</p>
      <h2>🔥 近期最新雙北活動推薦</h2>
      <ul>$recLinks</ul>
      <div style="margin-top:16px;"><a class="btn-primary" href="../index.html">前往雙北市實體活動搜尋器看全部檔期 →</a></div>
    </main>
  </div>
</body>
</html>
"@
            Save-Utf8 -Path $outPath -Text $archHtml
        }
    } catch {}
}

# === 產生 10 個長期高搜尋量 SEO 主題著陸頁 ===
$nowDt = Get-TaiwanNow
$dayOfWeek = [int]$nowDt.DayOfWeek
$satOffset = if ($dayOfWeek -eq 0) { -1 } else { 6 - $dayOfWeek }
$satDt = $nowDt.Date.AddDays($satOffset)
$sunEndDt = $satDt.AddDays(2).AddSeconds(-1)

function Test-NearMrtLine {
    param($ev, [string]$LineChar)
    if (-not $ev.lat -or -not $ev.lng) { return $false }
    foreach ($st in $MrtList) {
        if ($st.l -notlike "*$LineChar*") { continue }
        $d = Get-DistKm ([double]$ev.lat) ([double]$ev.lng) $st.lat $st.lng
        if ($d -le 1.6) { return $true }
    }
    return $false
}

$topicDefs = @(
    @{
        slug = "taipei-weekend"
        title = "雙北本週末實體活動精選（台北市・新北市）"
        desc = "整理本週末台北市與新北市最新實體展覽、市集、演唱會與親子活動，附最近捷運站與免費篩選。"
        filter = {
            param($e)
            if (-not $e.startDate) { return $false }
            try {
                $s = [DateTime]::Parse($e.startDate)
                $en = if ($e.endDate) { [DateTime]::Parse($e.endDate) } else { $s }
                return ($s -le $sunEndDt -and $en -ge $satDt)
            } catch { return $false }
        }
    },
    @{
        slug = "rainy-indoor"
        title = "雙北下雨天室內活動推薦（展覽・商展・美術館・演唱會）"
        desc = "台北新北下雨天去哪裡？精選不淋雨的室內展覽、華山松菸、美術館、南港世貿與演藝廳活動總整理。"
        filter = { param($e) (Get-SpaceNightInfo $e).IsIn }
    },
    @{
        slug = "night-events"
        title = "雙北夜間活動總整理（18:00 後下班約會・夜間展覽・演唱會）"
        desc = "整理台北市與新北市持續至晚上 18:00 後的夜間展覽、耶誕燈飾、市集與大型演唱會檔期。"
        filter = { param($e) (Get-SpaceNightInfo $e).IsNight }
    },
    @{
        slug = "free-events"
        title = "雙北免費入場活動精選（免費展覽・週末市集・藝文節慶）"
        desc = "精選台北市與新北市免門票、自由入場的免費展覽、農民市集、節慶活動與親子藝文行程。"
        filter = { param($e) $e.priceType -eq "free" }
    },
    @{
        slug = "taipei-city-events"
        title = "台北市近期熱門活動總整理（展覽・演唱會・市集・商展）"
        desc = "每日自動更新台北市各行政區最新實體活動：涵蓋華山、松菸、大巨蛋、小巨蛋、南港展覽館、北美館與花博公園。"
        filter = { param($e) $e.city -eq "台北市" }
    },
    @{
        slug = "new-taipei-events"
        title = "新北市近期熱門活動總整理（板橋・鶯歌・淡水・三重・新莊）"
        desc = "每日自動更新新北市最新實體活動與節慶展覽：涵蓋新北市美術館、新北市民廣場、耶誕城、府中15、空軍三重一村與淡水古蹟。"
        filter = { param($e) $e.city -eq "新北市" }
    },
    @{
        slug = "mrt-blue-line-events"
        title = "捷運板南線（藍線）沿線活動＆展覽推薦（板橋・西門・華山・松菸・南港）"
        desc = "搭板南線就能逛！精選台北捷運藍線沿線步行可達的熱門展覽、演唱會、商展與文創市集。"
        filter = { param($e) Test-NearMrtLine $e "藍" }
    },
    @{
        slug = "mrt-red-line-events"
        title = "捷運淡水信義線（紅線）沿線活動＆展覽推薦（世貿101・中正紀念堂・圓山花博・士林・淡水）"
        desc = "搭淡水信義線就能玩！精選台北捷運紅線沿線步行可達的美術館、大型特展、花博市集與親子活動。"
        filter = { param($e) Test-NearMrtLine $e "紅" }
    },
    @{
        slug = "exhibitions-taipei"
        title = "台北＆新北近期必逛展覽總整理（美術館・特展・快閃店・商展）"
        desc = "彙整雙北最新藝文特展、國際巡迴展、北美館、新美館、華山、松菸、科教館與中正紀念堂當期展覽檔期。"
        filter = { param($e) $e.category -eq "展覽" -or $e.category -eq "商展" }
    },
    @{
        slug = "family-kids-events"
        title = "雙北親子活動＆週末遛小孩推薦（科教館・兒童劇場・DIY手作・免費展覽）"
        desc = "週末帶小孩去哪裡？精選台北市與新北市親子友善展覽、兒童劇場、科學互動展與手作體驗活動。"
        filter = { param($e) $e.category -eq "親子" -or $e.category -eq "講座／手作" }
    }
)

foreach ($td in $topicDefs) {
    $matched = @($events | Where-Object { & $td.filter $_ } | Sort-Object -Property @{Expression={ if ($_.image) { 0 } else { 1 } }}, startDate | Select-Object -First 60)
    $listItems = ($matched | ForEach-Object {
        $sid = ($_.id -replace '[^A-Za-z0-9_\-]', '_')
        "<li><a href=`"../events/$sid.html`"><strong>$(Html-Esc $_.title)</strong></a><br/><span class=`"muted mono`" style=`"font-size:0.8rem;`">◷ $(Html-Esc $_.timeText) ｜ ◎ $(Html-Esc $_.city) · $(Html-Esc $_.venue) ｜ $(Html-Esc $_.priceText)</span></li>"
    }) -join "`n"

    $tCanonical = "$baseUrl/topics/$($td.slug).html"
    $tHtml = @"
<!DOCTYPE html>
<html lang="zh-Hant" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>$(Html-Esc $td.title)｜$($siteCfg.shortName)</title>
  <meta name="description" content="$(Html-Esc $td.desc)" />
  <link rel="canonical" href="$tCanonical" />
  <link rel="stylesheet" href="../styles/app.css" />
</head>
<body>
  <div class="ambient-bg" aria-hidden="true"><span class="orb orb-1"></span><span class="orb orb-2"></span></div>
  <div class="app-shell static-shell">
    <header class="top-bar glass-panel">
      <a href="../index.html" class="brand" style="text-decoration:none;color:inherit;">
        <img class="brand-logo" src="../assets/logo.jpg" alt="雙北市實體活動搜尋器 Logo" />
        <div>
          <span class="brand-title">雙北市實體活動搜尋器</span>
          <p class="brand-sub mono">TAIPEI-PULSE</p>
        </div>
      </a>
      <a href="../index.html" class="auth-pill" style="text-decoration:none;">🔍 開啟完整互動篩選</a>
    </header>

    <main class="static-card glass-panel">
      <h1>$(Html-Esc $td.title)</h1>
      <p>$(Html-Esc $td.desc)（共整理 <strong>$($matched.Count)</strong> 場精選活動，更新日期：$todayStr）</p>
      <ul style="display:flex;flex-direction:column;gap:12px;margin-top:16px;">
$listItems
      </ul>
    </main>

    <footer class="site-footer glass-panel">
      <div class="footer-links">
        <a href="../index.html">回首頁</a>
        <a href="./taipei-weekend.html">本週末活動</a>
        <a href="./taipei-city-events.html">台北市活動</a>
        <a href="./new-taipei-events.html">新北市活動</a>
        <a href="./mrt-blue-line-events.html">板南線活動</a>
        <a href="./mrt-red-line-events.html">淡水信義線活動</a>
        <a href="./exhibitions-taipei.html">雙北展覽總整理</a>
        <a href="./family-kids-events.html">雙北親子活動</a>
        <a href="./rainy-indoor.html">雨天室內</a>
        <a href="./night-events.html">夜間活動</a>
        <a href="./free-events.html">免費入場</a>
        <a href="../about.html">關於本站</a>
        <a href="../privacy.html">隱私權政策</a>
      </div>
    </footer>
  </div>
  <!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "174b2e1d30b547aa8b32561d3c0f67f2"}'></script><!-- End Cloudflare Web Analytics -->
</body>
</html>
"@
    Save-Utf8 -Path (Join-Path $TopicsOutDir "$($td.slug).html") -Text $tHtml
    [void]$sitemapUrls.Add([PSCustomObject]@{ loc = $tCanonical; priority = "0.9"; freq = "daily" })
}

# === 產生 sitemap.xml 與 robots.txt ===
$urlXml = ($sitemapUrls | ForEach-Object {
    "  <url><loc>$($_.loc)</loc><lastmod>$todayStr</lastmod><changefreq>$($_.freq)</changefreq><priority>$($_.priority)</priority></url>"
}) -join "`n"

$sitemapXml = @"
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
$urlXml
</urlset>
"@
Save-Utf8 -Path (Join-Path $ProjectRoot "sitemap.xml") -Text $sitemapXml

$robotsTxt = @"
User-agent: *
Allow: /

Sitemap: $baseUrl/sitemap.xml
"@
Save-Utf8 -Path (Join-Path $ProjectRoot "robots.txt") -Text $robotsTxt

Write-Host "[SEO 完成] 已產出 $($events.Count) 個獨立活動頁、$($topicDefs.Count) 個主題著陸頁、sitemap.xml（共 $($sitemapUrls.Count) 個網址）與 robots.txt！" -ForegroundColor Green
