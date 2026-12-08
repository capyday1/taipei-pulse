<#
.SYNOPSIS
    雙北實體大型活動搜尋器 — 零安裝自動刷新腳本 (Windows PowerShell 5.1+)
.DESCRIPTION
    依據 config/sources.json 抓取公開雙北活動資訊：
    - 重複的活動保持不動（保留既有 ID、首次收錄時間與討論串連結）
    - 新增的活動自動加入並標記 NEW
    - 自動歸檔已結束的過期活動
    - 同時輸出 data/events.json 與 data/events.js（支援直接雙擊 index.html 開啟）
#>

[CmdletBinding()]
param(
    [string]$ProjectRoot = "",
    [switch]$WeatherOnly
)

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $ProjectRoot = Split-Path -Parent $ScriptDir
}

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ConfigPath = Join-Path (Join-Path $ProjectRoot "config") "sources.json"
$DataDir = Join-Path $ProjectRoot "data"
$EventsJsonPath = Join-Path $DataDir "events.json"
$EventsJsPath = Join-Path $DataDir "events.js"
$ArchiveJsonPath = Join-Path $DataDir "archive.json"
$FeaturedJsonPath = Join-Path $DataDir "featured_events.json"

function Get-TaiwanNow {
    return [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).DateTime
}

if (-not (Test-Path $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

function Write-Utf8NoBom {
    param([string]$Path, [string]$Content)
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Clean-Text {
    param([string]$Text, [int]$MaxLen = 280)
    if ([string]::IsNullOrWhiteSpace($Text)) { return "" }
    $t = [System.Net.WebUtility]::HtmlDecode($Text)
    $t = [regex]::Replace($t, "<[^>]+>", " ")
    $t = [regex]::Replace($t, "\s+", " ").Trim()
    if ($t.Length -gt $MaxLen) {
        return $t.Substring(0, $MaxLen).Trim() + "…"
    }
    return $t
}

function Normalize-ImageUrl {
    param([string]$Url)
    if ([string]::IsNullOrWhiteSpace($Url)) { return "" }
    $u = $Url.Trim()
    # 修正部分官方資料重複前綴（例如 https://cloud.culture.twhttps://cloud.culture.tw/...）
    $u = [regex]::Replace($u, '^https?://[^/]+(https?://)', '$1', 'IgnoreCase')
    if ($u -match '^https?://') { return $u }
    return ""
}

function Normalize-TitleKey {
    param([string]$Title)
    if ([string]::IsNullOrWhiteSpace($Title)) { return "" }
    $k = $Title.ToLowerInvariant()
    # 移除常見前綴年份／屆數（例如 2026、第38屆），提升跨來源去重準確度
    $k = [regex]::Replace($k, "^(20\d{2}年?|第[0-9一二三四五六七八九十百]+屆)+", "")
    $k = [regex]::Replace($k, "[\s\p{P}\p{S}]+", "")
    return $k
}

function Get-StableId {
    param([string]$Seed)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Seed)
    $hash = $sha.ComputeHash($bytes)
    $hex = -join ($hash[0..6] | ForEach-Object { $_.ToString("x2") })
    return "evt_$hex"
}

# 雙北主要場館與全行政區座標對照表（確保每個活動都能正確顯示在地圖上）
$VenueCoords = @{
    "華山1914" = @(25.0441, 121.5294, "台北市", "中正區")
    "松山文創" = @(25.0439, 121.5606, "台北市", "信義區")
    "松菸"     = @(25.0439, 121.5606, "台北市", "信義區")
    "南港展覽館" = @(25.0564, 121.6181, "台北市", "南港區")
    "世貿一館" = @(25.0332, 121.5623, "台北市", "信義區")
    "台北世貿" = @(25.0332, 121.5623, "台北市", "信義區")
    "大巨蛋"   = @(25.0421, 121.5601, "台北市", "信義區")
    "小巨蛋"   = @(25.0513, 121.5500, "台北市", "松山區")
    "流行音樂中心" = @(25.0525, 121.5985, "台北市", "南港區")
    "北流"     = @(25.0525, 121.5985, "台北市", "南港區")
    "表演藝術中心" = @(25.0897, 121.5245, "台北市", "士林區")
    "花博"     = @(25.0706, 121.5223, "台北市", "中山區")
    "爭艷館"   = @(25.0706, 121.5223, "台北市", "中山區")
    "中正紀念堂" = @(25.0355, 121.5197, "台北市", "中正區")
    "兩廳院"   = @(25.0363, 121.5186, "台北市", "中正區")
    "國家音樂廳" = @(25.0368, 121.5193, "台北市", "中正區")
    "國家戲劇院" = @(25.0356, 121.5183, "台北市", "中正區")
    "臺北市立美術館" = @(25.0724, 121.5248, "台北市", "中山區")
    "北美館"   = @(25.0724, 121.5248, "台北市", "中山區")
    "故宮"     = @(25.1024, 121.5485, "台北市", "士林區")
    "科教館"   = @(25.0961, 121.5166, "台北市", "士林區")
    "科學教育館" = @(25.0961, 121.5166, "台北市", "士林區")
    "國際會議中心" = @(25.0332, 121.5608, "台北市", "信義區")
    "TICC"     = @(25.0332, 121.5608, "台北市", "信義區")
    "Legacy TERA" = @(25.0528, 121.5992, "台北市", "南港區")
    "Legacy"   = @(25.0441, 121.5294, "台北市", "中正區")
    "Zepp"     = @(25.0595, 121.4496, "新北市", "新莊區")
    "中山堂"   = @(25.0431, 121.5097, "台北市", "中正區")
    "西門紅樓" = @(25.0420, 121.5069, "台北市", "萬華區")
    "臺北記憶倉庫" = @(25.0475, 121.5112, "台北市", "中正區")
    "台北記憶倉庫" = @(25.0475, 121.5112, "台北市", "中正區")
    "國史館"   = @(25.0405, 121.5105, "台北市", "中正區")
    "異雲書屋" = @(25.0482, 121.5937, "台北市", "南港區")
    "安卓藝術" = @(25.0791, 121.5671, "台北市", "內湖區")
    "1839當代" = @(25.0404, 121.5547, "台北市", "大安區")
    "佛光緣美術館" = @(25.0483, 121.5787, "台北市", "信義區")
    "藝站"     = @(25.0375, 121.5637, "台北市", "信義區")
    "玉山金控" = @(25.0525, 121.5471, "台北市", "松山區")
    "國家電影及視聽文化中心" = @(25.0558, 121.4485, "新北市", "新莊區")
    "大安森林公園" = @(25.0297, 121.5356, "台北市", "大安區")
    "國父紀念館" = @(25.0402, 121.5602, "台北市", "信義區")
    "士林官邸" = @(25.0936, 121.5324, "台北市", "士林區")
    "自來水園區" = @(25.0129, 121.5300, "台北市", "中正區")
    "市民廣場" = @(25.0376, 121.5637, "台北市", "信義區")
    "田徑場"   = @(25.0507, 121.5512, "台北市", "松山區")
    "林森公園" = @(25.0531, 121.5256, "台北市", "中山區")
    "香堤大道" = @(25.0365, 121.5673, "台北市", "信義區")
    "大佳河濱" = @(25.0756, 121.5387, "台北市", "中山區")
    "總統府"   = @(25.0400, 121.5119, "台北市", "中正區")
    "新北市美術館" = @(24.9502, 121.3578, "新北市", "鶯歌區")
    "新北市民廣場" = @(25.0124, 121.4656, "新北市", "板橋區")
    "府中15"   = @(25.0085, 121.4593, "新北市", "板橋區")
    "435藝文特區" = @(25.0252, 121.4525, "新北市", "板橋區")
    "空軍三重一村" = @(25.0605, 121.4998, "新北市", "三重區")
    "新莊體育館" = @(25.0410, 121.4485, "新北市", "新莊區")
    "十三行博物館" = @(25.1573, 121.4055, "新北市", "八里區")
    "黃金博物館" = @(25.1072, 121.8576, "新北市", "瑞芳區")
    "淡水古蹟" = @(25.1755, 121.4329, "新北市", "淡水區")
    "陶瓷博物館" = @(24.9494, 121.3519, "新北市", "鶯歌區")
    "碧潭"     = @(24.9571, 121.5355, "新北市", "新店區")
    "三峽"     = @(24.9344, 121.3690, "新北市", "三峽區")
}

$DistrictCoords = @{
    "中正區" = @(25.0324, 121.5182, "台北市"); "大同區" = @(25.0635, 121.5130, "台北市")
    "中山區" = @(25.0685, 121.5335, "台北市"); "松山區" = @(25.0541, 121.5637, "台北市")
    "大安區" = @(25.0264, 121.5435, "台北市"); "萬華區" = @(25.0319, 121.4993, "台北市")
    "信義區" = @(25.0330, 121.5654, "台北市"); "士林區" = @(25.0928, 121.5246, "台北市")
    "北投區" = @(25.1318, 121.5015, "台北市"); "內湖區" = @(25.0796, 121.5905, "台北市")
    "南港區" = @(25.0546, 121.6070, "台北市"); "文山區" = @(24.9889, 121.5704, "台北市")
    "板橋區" = @(25.0119, 121.4628, "新北市"); "三重區" = @(25.0615, 121.4881, "新北市")
    "中和區" = @(24.9994, 121.4988, "新北市"); "永和區" = @(25.0080, 121.5153, "新北市")
    "新莊區" = @(25.0360, 121.4325, "新北市"); "新店區" = @(24.9675, 121.5418, "新北市")
    "樹林區" = @(24.9910, 121.4205, "新北市"); "鶯歌區" = @(24.9554, 121.3542, "新北市")
    "三峽區" = @(24.9344, 121.3690, "新北市"); "淡水區" = @(25.1719, 121.4408, "新北市")
    "汐止區" = @(25.0672, 121.6620, "新北市"); "瑞芳區" = @(25.1090, 121.8108, "新北市")
    "土城區" = @(24.9722, 121.4433, "新北市"); "蘆洲區" = @(25.0849, 121.4737, "新北市")
    "五股區" = @(25.0828, 121.4382, "新北市"); "泰山區" = @(25.0589, 121.4308, "新北市")
    "林口區" = @(25.0775, 121.3916, "新北市"); "深坑區" = @(25.0023, 121.6159, "新北市")
    "八里區" = @(25.1466, 121.3982, "新北市"); "金山區" = @(25.2219, 121.6345, "新北市")
    "萬里區" = @(25.1790, 121.6894, "新北市"); "平溪區" = @(25.0258, 121.7388, "新北市")
    "貢寮區" = @(25.0218, 121.9082, "新北市"); "烏來區" = @(24.8655, 121.5515, "新北市")
}

function Resolve-LocationMeta {
    param(
        [string]$Text,
        [double]$Lat = 0,
        [double]$Lng = 0,
        [string]$DefaultCity = "",
        [string]$DefaultDistrict = ""
    )
    $city = $DefaultCity
    $district = $DefaultDistrict
    $outLat = $Lat
    $outLng = $Lng

    $norm = ($Text -replace "臺", "台")
    if ([string]::IsNullOrWhiteSpace($city)) {
        if ($norm -match "台北市") { $city = "台北市" }
        elseif ($norm -match "新北市") { $city = "新北市" }
    }

    foreach ($k in $VenueCoords.Keys) {
        if ($norm -like "*$k*") {
            $info = $VenueCoords[$k]
            if ($outLat -eq 0 -or $outLng -eq 0) { $outLat = $info[0]; $outLng = $info[1] }
            if ([string]::IsNullOrWhiteSpace($city)) { $city = $info[2] }
            if ([string]::IsNullOrWhiteSpace($district)) { $district = $info[3] }
            break
        }
    }

    if ([string]::IsNullOrWhiteSpace($district) -or $outLat -eq 0) {
        foreach ($d in $DistrictCoords.Keys) {
            if ($norm -like "*$d*") {
                $dInfo = $DistrictCoords[$d]
                if ([string]::IsNullOrWhiteSpace($district)) { $district = $d }
                if ([string]::IsNullOrWhiteSpace($city)) { $city = $dInfo[2] }
                if ($outLat -eq 0 -or $outLng -eq 0) { $outLat = $dInfo[0]; $outLng = $dInfo[1] }
                break
            }
        }
    }

    # 濾掉異常座標（不在台灣北部的座標回退至行政區中心）
    $hasRealCoord = ($outLat -ge 24.6 -and $outLat -le 25.4 -and $outLng -ge 121.1 -and $outLng -le 122.1)
    if (-not $hasRealCoord) {
        if ($district -and $DistrictCoords.ContainsKey($district)) {
            $outLat = $DistrictCoords[$district][0]
            $outLng = $DistrictCoords[$district][1]
        } elseif ($city -eq "新北市") {
            $outLat = 25.0124; $outLng = 121.4656
        } else {
            $outLat = 25.0375; $outLng = 121.5637
        }
    } elseif ([string]::IsNullOrWhiteSpace($district)) {
        # 有真實 GPS 座標但缺行政區時，依最近行政區中心點反推補齊
        $bestDist = 999999.0
        $bestD = ""
        $bestC = $city
        foreach ($d in $DistrictCoords.Keys) {
            $dInfo = $DistrictCoords[$d]
            if (-not [string]::IsNullOrWhiteSpace($city) -and $dInfo[2] -ne $city) { continue }
            $dLat = $outLat - $dInfo[0]
            $dLng = $outLng - $dInfo[1]
            $sq = ($dLat * $dLat) + ($dLng * $dLng)
            if ($sq -lt $bestDist) {
                $bestDist = $sq
                $bestD = $d
                if ([string]::IsNullOrWhiteSpace($bestC)) { $bestC = $dInfo[2] }
            }
        }
        if ($bestD) {
            $district = $bestD
            if ([string]::IsNullOrWhiteSpace($city)) { $city = $bestC }
        }
    }

    return [PSCustomObject]@{
        City = $city
        District = $district
        Lat = [math]::Round($outLat, 5)
        Lng = [math]::Round($outLng, 5)
    }
}

function Infer-Category {
    param([string]$Title, [string]$Summary, [string]$DefaultCategory = "其他")
    $blob = "$Title $Summary"
    if ($blob -match "市集|文創市集|草地市集|夜市|攤位") { return "市集" }
    if ($blob -match "演唱會|音樂祭|音樂節|Live|巡演|樂團|唱將|金曲") { return "音樂演唱會" }
    if ($blob -match "商展|旅展|寵物展|電玩展|動漫展|漫博|書展|電腦展|國際展|婦幼展|美食展") { return "商展" }
    if ($blob -match "耶誕|聖誕|燈節|燈會|花季|花展|煙火|水舞|天燈|跨年|藝術節|文化節|嘉年華") { return "節慶" }
    if ($blob -match "親子|兒童|繪本|故事屋|寶寶") { return "親子" }
    if ($blob -match "舞台劇|音樂劇|戲劇|舞團|舞蹈|交響|歌劇|劇團") { return "表演藝術" }
    if ($blob -match "特展|展覽|個展|聯展|美展|攝影展|快閃店|沉浸式|美術館") { return "展覽" }
    if ($blob -match "講座|演講|座談|工作坊|手作|DIY|體驗課|研習|讀書會|導覽|分享會|學堂|課程|香氛包體驗") { return "講座／手作" }
    return $DefaultCategory
}

function Parse-PriceInfo {
    param([string]$PriceRaw, [string]$OnSales = "")
    $p = Clean-Text $PriceRaw 80
    if ($OnSales -eq "N" -or $p -match "免費|免票|自由入場|Free|0元") {
        return [PSCustomObject]@{ Type = "free"; Text = "免費入場"; Min = 0 }
    }
    if ([string]::IsNullOrWhiteSpace($p)) {
        return [PSCustomObject]@{ Type = "mixed"; Text = "依官網公告"; Min = -1 }
    }
    $nums = [regex]::Matches($p, "\d{2,5}") | ForEach-Object { [int]$_.Value } | Where-Object { $_ -ge 10 -and $_ -le 50000 }
    if ($nums.Count -gt 0) {
        $minP = ($nums | Measure-Object -Minimum).Minimum
        $maxP = ($nums | Measure-Object -Maximum).Maximum
        if ($minP -eq $maxP) {
            return [PSCustomObject]@{ Type = "paid"; Text = "NT`$ $minP"; Min = $minP }
        }
        return [PSCustomObject]@{ Type = "paid"; Text = "NT`$ $minP – $maxP"; Min = $minP }
    }
    return [PSCustomObject]@{ Type = "paid"; Text = $p; Min = -1 }
}

function Parse-DateSafe {
    param([string]$DateStr)
    if ([string]::IsNullOrWhiteSpace($DateStr)) { return $null }
    $clean = $DateStr.Trim() -replace "\.", "-" -replace "/", "-"
    try {
        return [DateTime]::Parse($clean)
    } catch {
        return $null
    }
}

function Format-TimeRange {
    param($Start, $End)
    if ($null -eq $Start) { return "依官網公告" }
    $sDt = [DateTime]$Start
    $sStr = $sDt.ToString("yyyy/MM/dd")
    if ($null -eq $End) {
        $hm = if ($sDt.Hour -gt 0) { " · " + $sDt.ToString("HH:mm") } else { "" }
        return "$sStr$hm"
    }
    $eDt = [DateTime]$End
    if ($sDt.Date -eq $eDt.Date) {
        $hm = if ($sDt.Hour -gt 0) { " · " + $sDt.ToString("HH:mm") } else { "" }
        return "$sStr$hm"
    }
    $eStr = if ($sDt.Year -eq $eDt.Year) { $eDt.ToString("MM/dd") } else { $eDt.ToString("yyyy/MM/dd") }
    return "$sStr – $eStr"
}

function Fetch-ICulture {
    param($Source, [int]$Limit)
    $items = @()
    $raw = Invoke-RestMethod -Uri $Source.url -TimeoutSec 25 -Headers @{ "User-Agent" = "TaipeiEventsFinder/1.0" }
    if (-not $raw) { return $items }

    $now = Get-TaiwanNow
    foreach ($ev in $raw) {
        if ($items.Count -ge $Limit) { break }
        $show = if ($ev.showInfo -and $ev.showInfo.Count -gt 0) { $ev.showInfo[0] } else { $null }
        if (-not $show) { continue }

        $locStr = "$($show.location) $($show.locationName)"
        $normLoc = $locStr -replace "臺", "台"
        if ($normLoc -notmatch "台北市|新北市") { continue }

        $startDt = Parse-DateSafe $show.time
        $endDt = Parse-DateSafe $show.endTime
        if (-not $endDt -and $ev.endDate) { $endDt = Parse-DateSafe $ev.endDate }
        if (-not $startDt -and $ev.startDate) { $startDt = Parse-DateSafe $ev.startDate }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        $lat = 0.0; $lng = 0.0
        [void][double]::TryParse("$($show.latitude)", [ref]$lat)
        [void][double]::TryParse("$($show.longitude)", [ref]$lng)

        $meta = Resolve-LocationMeta -Text $locStr -Lat $lat -Lng $lng
        if ($meta.City -ne "台北市" -and $meta.City -ne "新北市") { continue }

        $title = Clean-Text $ev.title 100
        if ([string]::IsNullOrWhiteSpace($title)) { continue }
        # 排除純線上活動與周邊商品賣場，確保只收錄雙北「實體」活動
        $venueRaw = Clean-Text "$($show.locationName)" 60
        if ($title -match "線上展|線上攝影展|線上講座|線上課程|線上直播|周邊館|線上預購" -or $venueRaw -match "^(線上|商品|網路|無場地)$") { continue }
        $summary = Clean-Text $ev.descriptionFilterHtml 220
        $organizer = if ($ev.masterUnit -and $ev.masterUnit.Count -gt 0) { Clean-Text ($ev.masterUnit -join "、") 60 } else { Clean-Text $ev.sourceWebName 60 }
        $price = Parse-PriceInfo -PriceRaw "$($show.price)" -OnSales "$($show.onSales)"
        $url = if (-not [string]::IsNullOrWhiteSpace($ev.webSales)) { $ev.webSales } elseif (-not [string]::IsNullOrWhiteSpace($ev.sourceWebPromote)) { $ev.sourceWebPromote } else { "https://cloud.culture.tw/" }
        $venue = if (-not [string]::IsNullOrWhiteSpace($show.locationName)) { Clean-Text $show.locationName 60 } else { Clean-Text $show.location 60 }
        $cat = Infer-Category -Title $title -Summary $summary -DefaultCategory $Source.defaultCategory

        $tags = @($meta.City, $cat)
        if ($meta.District) { $tags += $meta.District }
        if ($price.Type -eq "free") { $tags += "免費" }

        $items += [PSCustomObject]@{
            id = if ($ev.UID) { "ic_$($ev.UID)" } else { Get-StableId "$title|$($startDt)" }
            title = $title
            category = $cat
            city = $meta.City
            district = $meta.District
            venue = $venue
            address = Clean-Text ($show.location -replace "臺", "台") 100
            lat = $meta.Lat
            lng = $meta.Lng
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = if ($organizer) { $organizer } else { "依官網公告" }
            priceType = $price.Type
            priceText = $price.Text
            priceMin = $price.Min
            summary = if ($summary) { $summary } else { "雙北實體藝文活動，點擊下方連結查看完整場次與入場方式。" }
            url = $url
            image = Normalize-ImageUrl "$($ev.imageUrl)"
            tags = $tags | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-TaipeiTravel {
    param($Source, [int]$Limit)
    $items = @()
    $raw = Invoke-RestMethod -Uri $Source.url -TimeoutSec 25 -Headers @{ "Accept" = "application/json"; "User-Agent" = "TaipeiEventsFinder/1.0" }
    if (-not $raw -or -not $raw.data) { return $items }

    $now = Get-TaiwanNow
    foreach ($ev in $raw.data) {
        if ($items.Count -ge $Limit) { break }
        $startDt = Parse-DateSafe "$($ev.begin)"
        $endDt = Parse-DateSafe "$($ev.end)"
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        $title = Clean-Text $ev.title 100
        if ([string]::IsNullOrWhiteSpace($title)) { continue }
        # 排除純線上活動與周邊商品賣場，確保只收錄雙北「實體」活動
        $venueRaw = Clean-Text "$($ev.location)" 60
        if ($title -match "線上展|線上攝影展|線上講座|線上課程|線上直播|周邊館|線上預購" -or $venueRaw -match "^(線上|商品|網路|無場地)$") { continue }

        $locText = "$($ev.distric) $($ev.address) $($ev.location) $title"
        $lat = 0.0; $lng = 0.0
        [void][double]::TryParse("$($ev.nlat)", [ref]$lat)
        [void][double]::TryParse("$($ev.elong)", [ref]$lng)
        $meta = Resolve-LocationMeta -Text $locText -Lat $lat -Lng $lng -DefaultCity "台北市" -DefaultDistrict "$($ev.distric)"

        $summary = Clean-Text $ev.description 220
        $cat = Infer-Category -Title $title -Summary $summary -DefaultCategory $Source.defaultCategory
        $priceTextRaw = if ($ev.ticket) { "$($ev.ticket)" } elseif ($summary -match "免費") { "免費入場" } else { "" }
        $price = Parse-PriceInfo -PriceRaw $priceTextRaw
        $venue = if ($ev.location) { Clean-Text $ev.location 60 } elseif ($ev.address) { Clean-Text $ev.address 60 } else { "台北市$($meta.District)" }
        $url = if ($ev.url) { $ev.url } elseif ($ev.links -and $ev.links.Count -gt 0) { $ev.links[0].src } else { "https://www.travel.taipei/" }

        $tags = @("台北市", $cat)
        if ($meta.District) { $tags += $meta.District }
        if ($price.Type -eq "free") { $tags += "免費" }

        $items += [PSCustomObject]@{
            id = "tp_$($ev.id)"
            title = $title
            category = $cat
            city = "台北市"
            district = $meta.District
            venue = $venue
            address = Clean-Text ($ev.address -replace "臺", "台") 100
            lat = $meta.Lat
            lng = $meta.Lng
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = if ($ev.organizer) { Clean-Text $ev.organizer 60 } else { "臺北市政府觀光傳播局／主辦單位" }
            priceType = $price.Type
            priceText = $price.Text
            priceMin = $price.Min
            summary = if ($summary) { $summary } else { "臺北市官方推薦活動，點擊查看詳細資訊。" }
            url = $url
            image = if ($ev.images -and $ev.images.Count -gt 0) { $ev.images[0].src } else { "" }
            tags = $tags | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Convert-RocDate {
    param([string]$RocStr)
    if ($RocStr -match '(\d{2,3})[-/](\d{1,2})[-/](\d{1,2})') {
        $yr = [int]$Matches[1] + 1911
        $mo = [int]$Matches[2]
        $da = [int]$Matches[3]
        try { return (New-Object DateTime($yr, $mo, $da)) } catch { return $null }
    }
    return $null
}

function Fetch-ExpoParkTaipei {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $resp = Invoke-WebRequest -Uri $Source.url -UseBasicParsing -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    $html = $resp.Content
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $linkMatches = [regex]::Matches($html, '<a[^>]*href="(News_Photo_Content\.aspx\?n=247[^"]*)"[^>]*title="([^"]*)"[^>]*>([\s\S]*?)</a>', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)

    foreach ($m in $linkMatches) {
        if ($items.Count -ge $Limit) { break }
        $relHref = [System.Net.WebUtility]::HtmlDecode($m.Groups[1].Value)
        $sidMatch = [regex]::Match($relHref, '(?:\?|&)s=(\d+)')
        $sid = if ($sidMatch.Success) { $sidMatch.Groups[1].Value } else { Get-StableId $relHref }
        if ($seenLocal.ContainsKey($sid)) { continue }
        $seenLocal[$sid] = $true

        $title = Clean-Text $m.Groups[2].Value 100
        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        $innerHtml = $m.Groups[3].Value
        $imgUrl = ""
        $imgMatch = [regex]::Match($innerHtml, '<img[^>]*src=["''](https?://[^"'']+)["'']', 'IgnoreCase')
        if ($imgMatch.Success) {
            $imgUrl = [System.Net.WebUtility]::HtmlDecode($imgMatch.Groups[1].Value)
        } else {
            $bgMatch = [regex]::Match($innerHtml, 'url\(["'']?(https?://[^"'')]+)["'']?\)', 'IgnoreCase')
            if ($bgMatch.Success) { $imgUrl = [System.Net.WebUtility]::HtmlDecode($bgMatch.Groups[1].Value) }
        }
        $plain = [regex]::Replace($innerHtml, '<style[\s\S]*?</style>', ' ', 'IgnoreCase')
        $plain = Clean-Text $plain 500

        # 解析民國年起迄日，例如 115-12-25 ~ 115-12-27
        $startDt = $null
        $endDt = $null
        $dateMatches = [regex]::Matches($plain, '\b\d{2,3}-\d{1,2}-\d{1,2}\b')
        if ($dateMatches.Count -ge 1) { $startDt = Convert-RocDate $dateMatches[0].Value }
        if ($dateMatches.Count -ge 2) { $endDt = Convert-RocDate $dateMatches[1].Value }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        # 解析入場／票價方式
        $priceType = "mixed"
        $priceText = "依官網公告"
        $priceMin = -1
        if ($plain -match "自由入場|免費入場") {
            $priceType = "free"; $priceText = "免費／自由入場"; $priceMin = 0
        } elseif ($plain -match "售票入場") {
            $priceType = "paid"; $priceText = "售票入場（詳見官網）"
        } elseif ($plain -match "索票入場|邀請入場") {
            $priceType = "free"; $priceText = "免費索票／邀請入場"; $priceMin = 0
        }

        # 解析花博園區細部場館
        $subVenue = "花博公園圓山園區"
        if ($plain -match "(爭艷館\s*[&＆]\s*爭艷廣場|爭艷館|環形廣場|花海廣場|長廊廣場|舞蝶館|流行館|集食行樂)") {
            $subVenue = "花博公園・" + $Matches[1].Trim()
        }

        $cat = Infer-Category -Title $title -Summary $plain -DefaultCategory "展覽"
        $fullUrl = "https://www.expopark.taipei/" + $relHref.TrimStart('/')

        # 擷取簡潔摘要（避開重複標題與日期標籤）
        $summary = "$subVenue 實體大型活動（$priceText），點擊下方連結查看完整活動詳情與交通指引。"
        if ($plain -match '活動時間\s*(.{15,160})') {
            $hint = Clean-Text $Matches[1] 140
            if ($hint -and $hint -notmatch '^\s*$') {
                $summary = $hint
            }
        }

        $tags = @("台北市", "中山區", $cat, "花博公園")
        if ($priceType -eq "free") { $tags += "免費" }

        $items += [PSCustomObject]@{
            id = "expopark_$sid"
            title = $title
            category = $cat
            city = "台北市"
            district = "中山區"
            venue = $subVenue
            address = "台北市中山區玉門街1號（圓山花博公園）"
            lat = 25.0706
            lng = 121.5223
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "花博公園／各檔期主辦單位"
            priceType = $priceType
            priceText = $priceText
            priceMin = $priceMin
            summary = $summary
            url = $fullUrl
            image = $imgUrl
            tags = $tags | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Convert-UnixMsDate {
    param([string]$Raw)
    if ($Raw -match '/Date\((\-?\d+)\)/') {
        try {
            $ms = [long]$Matches[1]
            return ([DateTime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)).AddMilliseconds($ms).AddHours(8)
        } catch { return $null }
    }
    return (Parse-DateSafe $Raw)
}

function Fetch-Huashan1914 {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $now = Get-TaiwanNow
    $seenLocal = @{}

    for ($page = 1; $page -le 3; $page++) {
        if ($items.Count -ge $Limit) { break }
        $pageUrl = if ($page -eq 1) { $Source.url } else { "$($Source.url)?page=$page" }
        try {
            $resp = Invoke-WebRequest -Uri $pageUrl -UseBasicParsing -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
        } catch { break }
        $html = $resp.Content
        if ([string]::IsNullOrWhiteSpace($html)) { break }

        $cardMatches = [regex]::Matches($html, '<article class="exhi-card"[\s\S]*?</article>', 'IgnoreCase')
        if ($cardMatches.Count -eq 0) { break }

        foreach ($cm in $cardMatches) {
            if ($items.Count -ge $Limit) { break }
            $block = $cm.Value
            $hrefM = [regex]::Match($block, 'href="(/exhibition/[^"]+)"', 'IgnoreCase')
            $titleM = [regex]::Match($block, '<h3[^>]*>([\s\S]*?)</h3>', 'IgnoreCase')
            if (-not $titleM.Success) { continue }

            $title = Clean-Text $titleM.Groups[1].Value 100
            if ([string]::IsNullOrWhiteSpace($title)) { continue }
            $relHref = if ($hrefM.Success) { [System.Net.WebUtility]::HtmlDecode($hrefM.Groups[1].Value) } else { "/exhibition" }
            $idSeed = "huashan|$relHref"
            if ($seenLocal.ContainsKey($idSeed)) { continue }
            $seenLocal[$idSeed] = $true

            $timeM = [regex]::Match($block, '<time[^>]*>([\s\S]*?)</time>', 'IgnoreCase')
            $timeRaw = if ($timeM.Success) { Clean-Text $timeM.Groups[1].Value 60 } else { "" }
            $startDt = $null; $endDt = $null
            $dm = [regex]::Matches($timeRaw, '\d{4}[./-]\d{1,2}[./-]\d{1,2}')
            if ($dm.Count -ge 1) { $startDt = Parse-DateSafe $dm[0].Value }
            if ($dm.Count -ge 2) { $endDt = Parse-DateSafe $dm[1].Value }
            if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

            $venueM = [regex]::Match($block, 'exhi-card__content-venue-text[^>]*>([\s\S]*?)</span>', 'IgnoreCase')
            $subVenue = if ($venueM.Success) { "華山1914・" + (Clean-Text $venueM.Groups[1].Value 40) } else { "華山1914文化創意產業園區" }

            $imgUrl = ""
            $imgM = [regex]::Match($block, '(https://files\.huashan1914\.com/[^\s"'',>]+)', 'IgnoreCase')
            if ($imgM.Success) { $imgUrl = [System.Net.WebUtility]::HtmlDecode($imgM.Groups[1].Value) }

            $cat = Infer-Category -Title $title -Summary $subVenue -DefaultCategory "展覽"
            $fullUrl = "https://www.huashan1914.com" + [Uri]::EscapeUriString($relHref)
            $tags = @("台北市", "中正區", $cat, "華山1914")

            $items += [PSCustomObject]@{
                id = "huashan_" + (Get-StableId $idSeed).Replace("evt_", "")
                title = $title
                category = $cat
                city = "台北市"
                district = "中正區"
                venue = $subVenue
                address = "台北市中正區八德路一段1號"
                lat = 25.0441
                lng = 121.5294
                startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                timeText = Format-TimeRange $startDt $endDt
                organizer = "華山1914文化創意產業園區／各展主辦單位"
                priceType = "mixed"
                priceText = "依官網公告"
                priceMin = -1
                summary = "$subVenue 實體展演活動，點擊下方連結查看完整購票與入場資訊。"
                url = $fullUrl
                image = $imgUrl
                tags = $tags | Select-Object -Unique
                sourceId = $Source.id
                sourceName = $Source.name
                priority = $Source.priority
            }
        }
    }
    return $items
}

function Fetch-SongshanPark {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $resp = Invoke-WebRequest -Uri $Source.url -UseBasicParsing -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    $html = $resp.Content
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $cardMatches = [regex]::Matches($html, '<a[^>]*href="(/exhibition/activity/([^"]+))"[^>]*>([\s\S]*?)</a>', 'IgnoreCase')

    foreach ($cm in $cardMatches) {
        if ($items.Count -ge $Limit) { break }
        $relHref = $cm.Groups[1].Value
        $uuid = $cm.Groups[2].Value.Trim()
        if ($seenLocal.ContainsKey($uuid)) { continue }
        $seenLocal[$uuid] = $true

        $inner = $cm.Groups[3].Value
        $titleM = [regex]::Match($inner, '<p[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)</p>', 'IgnoreCase')
        if (-not $titleM.Success) { continue }
        $title = Clean-Text $titleM.Groups[1].Value 100
        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        $dateM = [regex]::Match($inner, '<p[^>]*class="[^"]*date[^"]*"[^>]*>([\s\S]*?)</p>', 'IgnoreCase')
        $dateRaw = if ($dateM.Success) { Clean-Text $dateM.Groups[1].Value 60 } else { "" }
        $startDt = $null; $endDt = $null
        $dm = [regex]::Matches($dateRaw, '\d{4}[./-]\d{1,2}[./-]\d{1,2}')
        if ($dm.Count -ge 1) { $startDt = Parse-DateSafe $dm[0].Value }
        if ($dm.Count -ge 2) { $endDt = Parse-DateSafe $dm[1].Value }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        $imgUrl = ""
        $imgM = [regex]::Match($inner, '<img[^>]*src="([^"]+)"', 'IgnoreCase')
        if ($imgM.Success) {
            $rawSrc = $imgM.Groups[1].Value.Trim()
            $imgUrl = if ($rawSrc -match '^https?://') { $rawSrc } else { "https://www.songshanculturalpark.org" + $rawSrc }
        }

        $cat = Infer-Category -Title $title -Summary "" -DefaultCategory "展覽"
        $tags = @("台北市", "信義區", $cat, "松山文創園區")

        $items += [PSCustomObject]@{
            id = "songshan_$uuid"
            title = $title
            category = $cat
            city = "台北市"
            district = "信義區"
            venue = "松山文創園區（松菸）"
            address = "台北市信義區光復南路133號"
            lat = 25.0439
            lng = 121.5606
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "松山文創園區／各展主辦單位"
            priceType = "mixed"
            priceText = "依官網公告"
            priceMin = -1
            summary = "松山文創園區（松菸）實體展演活動，點擊查看展館位置與入場方式。"
            url = "https://www.songshanculturalpark.org" + $relHref
            image = $imgUrl
            tags = $tags | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-NtcartMuseum {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $res = Invoke-RestMethod -Uri $Source.url -Method Post -Body @{ q = "get"; data = "{}" } -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    if (-not $res) { return $items }

    $now = Get-TaiwanNow
    # 1. 新北市美術館展覽
    if ($res.exhibition_list -and $res.exhibition_list.items) {
        foreach ($ex in $res.exhibition_list.items) {
            if ($items.Count -ge $Limit) { break }
            $title = Clean-Text "$($ex.ExName)" 100
            if ([string]::IsNullOrWhiteSpace($title)) { continue }
            $startDt = Convert-UnixMsDate "$($ex.ExDateSt)"
            $endDt = Convert-UnixMsDate "$($ex.ExDateEn)"
            if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

            $imgRaw = if ($ex.ExMainImg) { "$($ex.ExMainImg)" } elseif ($ex.ExListImg) { "$($ex.ExListImg)" } else { "" }
            $imgUrl = ""
            if ($imgRaw) {
                $imgUrl = if ($imgRaw -match '[/\\]') { "https://admin.ntcart.museum/Upload/$imgRaw" } else { "https://ntcart.museum/retrieve/exhibition/$imgRaw" }
            }
            $summary = Clean-Text "$($ex.ContentDesc)" 200
            $cost = 0
            [void][int]::TryParse("$($ex.ExCost)", [ref]$cost)
            $priceType = if ($cost -gt 0) { "paid" } else { "mixed" }
            $priceText = if ($cost -gt 0) { "NT`$ $cost" } else { "依新美館票價／免費參觀" }

            $items += [PSCustomObject]@{
                id = "ntcart_ex_$($ex.ExNo)"
                title = $title
                category = "展覽"
                city = "新北市"
                district = "鶯歌區"
                venue = "新北市美術館"
                address = "新北市鶯歌區館前路300號"
                lat = 24.9502
                lng = 121.3578
                startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                timeText = Format-TimeRange $startDt $endDt
                organizer = "新北市美術館"
                priceType = $priceType
                priceText = $priceText
                priceMin = if ($cost -gt 0) { $cost } else { -1 }
                summary = if ($summary) { $summary } else { "新北市美術館當代藝術特展，點擊查看展覽詳情。" }
                url = "https://ntcart.museum/exhibition_content.aspx?id=$($ex.ExNo)"
                image = $imgUrl
                tags = @("新北市", "鶯歌區", "展覽", "新北市美術館")
                sourceId = $Source.id
                sourceName = $Source.name
                priority = $Source.priority
            }
        }
    }

    # 2. 新北市美術館推廣活動／節慶／工作坊
    if ($res.event_list -and $res.event_list.items) {
        foreach ($ev in $res.event_list.items) {
            if ($items.Count -ge $Limit) { break }
            $title = Clean-Text "$($ev.EvName)" 100
            if ([string]::IsNullOrWhiteSpace($title)) { continue }
            $startDt = Convert-UnixMsDate "$($ev.EvDateSt)"
            $endDt = Convert-UnixMsDate "$($ev.EvDateEn)"
            if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

            $imgRaw = if ($ev.EvMainImg) { "$($ev.EvMainImg)" } elseif ($ev.EvListImg) { "$($ev.EvListImg)" } else { "" }
            $imgUrl = ""
            if ($imgRaw) {
                $imgUrl = if ($imgRaw -match '[/\\]') { "https://admin.ntcart.museum/Upload/$imgRaw" } else { "https://ntcart.museum/retrieve/event/$imgRaw" }
            }
            $summary = Clean-Text "$($ev.ContentDesc)" 200
            $cost = 0
            [void][int]::TryParse("$($ev.EvCost)", [ref]$cost)
            $priceType = if ($cost -eq 0) { "free" } else { "paid" }
            $priceText = if ($cost -eq 0) { "免費參加／報名制" } else { "NT`$ $cost" }
            $cat = Infer-Category -Title $title -Summary $summary -DefaultCategory "展覽"

            $items += [PSCustomObject]@{
                id = "ntcart_ev_$($ev.EvNo)"
                title = $title
                category = $cat
                city = "新北市"
                district = "鶯歌區"
                venue = "新北市美術館"
                address = "新北市鶯歌區館前路300號"
                lat = 24.9502
                lng = 121.3578
                startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                timeText = Format-TimeRange $startDt $endDt
                organizer = "新北市美術館"
                priceType = $priceType
                priceText = $priceText
                priceMin = $cost
                summary = if ($summary) { $summary } else { "新北市美術館實體活動，點擊查看報名與場次資訊。" }
                url = "https://ntcart.museum/event_content.aspx?id=$($ev.EvNo)"
                image = $imgUrl
                tags = @("新北市", "鶯歌區", $cat, "新北市美術館") | Select-Object -Unique
                sourceId = $Source.id
                sourceName = $Source.name
                priority = $Source.priority
            }
        }
    }
    return $items
}

function Fetch-TaiNexEvent {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $resp = Invoke-WebRequest -Uri $Source.url -UseBasicParsing -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    $html = $resp.Content
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $cardMatches = [regex]::Matches($html, '<div[^>]*data-event-card[^>]*>[\s\S]*?</a>\s*</div>', 'IgnoreCase')

    foreach ($cm in $cardMatches) {
        if ($items.Count -ge $Limit) { break }
        $block = $cm.Value
        $hrefM = [regex]::Match($block, 'href="(https?://www\.tainex\.com\.tw/event/(\d+))"', 'IgnoreCase')
        $titleM = [regex]::Match($block, 'class="event_title"[^>]*>([\s\S]*?)</div>', 'IgnoreCase')
        if (-not $titleM.Success) { continue }

        $title = Clean-Text $titleM.Groups[1].Value 100
        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        $eid = if ($hrefM.Success) { $hrefM.Groups[2].Value } else { (Get-StableId $title).Replace("evt_", "") }
        if ($seenLocal.ContainsKey($eid)) { continue }
        $seenLocal[$eid] = $true

        $hallM = [regex]::Match($block, 'data-hall="(\d)"', 'IgnoreCase')
        $hallNum = if ($hallM.Success) { $hallM.Groups[1].Value } else { "1" }
        $floorM = [regex]::Match($block, 'class="event_p"[^>]*>([\s\S]*?)</div>', 'IgnoreCase')
        $floorTxt = if ($floorM.Success) { (Clean-Text $floorM.Groups[1].Value 60) -replace '^地點[：:]\s*', '' } else { "" }

        # 解析日期格式：2026 12/10(四)-12/13(日) 或 2027 03/16(二)-03/19(五)
        $dateM = [regex]::Match($block, 'class="event_date"[^>]*>([\s\S]*?)</div>', 'IgnoreCase')
        $dateRaw = if ($dateM.Success) { Clean-Text $dateM.Groups[1].Value 60 } else { "" }
        $startDt = $null; $endDt = $null
        if ($dateRaw -match '(\d{4})\s+(\d{1,2})/(\d{1,2})(?:[^0-9]+(?:(\d{4})\s+)?(\d{1,2})/(\d{1,2}))?') {
            $sy = [int]$Matches[1]; $sm = [int]$Matches[2]; $sd = [int]$Matches[3]
            try { $startDt = New-Object DateTime($sy, $sm, $sd) } catch {}
            if ($Matches[5] -and $Matches[6]) {
                $ey = if ($Matches[4]) { [int]$Matches[4] } else { $sy }
                $em = [int]$Matches[5]; $ed = [int]$Matches[6]
                if (-not $Matches[4] -and $em -lt $sm) { $ey++ }
                try { $endDt = New-Object DateTime($ey, $em, $ed) } catch {}
            } else {
                $endDt = $startDt
            }
        }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        $imgUrl = ""
        $imgM = [regex]::Match($block, '<img[^>]*class="event_img"[^>]*src="([^"]+)"', 'IgnoreCase')
        if ($imgM.Success) {
            $rawSrc = [System.Net.WebUtility]::HtmlDecode($imgM.Groups[1].Value.Trim())
            $imgUrl = if ($rawSrc -match '^https?://') { $rawSrc } else { "https://www.tainex.com.tw" + $rawSrc }
        }

        $hallLabel = if ($hallNum -eq "3") { "1館＆2館" } else { "${hallNum}館" }
        $venueName = "台北南港展覽館${hallLabel}" + $(if ($floorTxt) { "・$floorTxt" } else { "" })
        $addr = if ($hallNum -eq "2") { "台北市南港區經貿二路2號" } else { "台北市南港區經貿二路1號" }
        $cat = Infer-Category -Title $title -Summary $floorTxt -DefaultCategory "商展"

        $items += [PSCustomObject]@{
            id = "tainex_$eid"
            title = $title
            category = $cat
            city = "台北市"
            district = "南港區"
            venue = $venueName
            address = $addr
            lat = if ($hallNum -eq "2") { 25.0561 } else { 25.0564 }
            lng = if ($hallNum -eq "2") { 121.6184 } else { 121.6181 }
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "台北南港展覽館／各展主辦單位"
            priceType = "mixed"
            priceText = "依各展購票／換證規定"
            priceMin = -1
            summary = "$venueName 大型實體展覽活動，點擊下方連結查看完整展期、參觀方式與門票資訊。"
            url = if ($hrefM.Success) { $hrefM.Groups[1].Value } else { $Source.url }
            image = $imgUrl
            tags = @("台北市", "南港區", $cat, "南港展覽館") | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-TwtcExhibition {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $resp = Invoke-WebRequest -Uri $Source.url -UseBasicParsing -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    $html = $resp.Content
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $now = Get-TaiwanNow
    $yearM = [regex]::Match($html, '<option[^>]*selected[^>]*value="(\d{4})"', 'IgnoreCase')
    $baseYear = if ($yearM.Success) { [int]$yearM.Groups[1].Value } else { $now.Year }

    $seenLocal = @{}
    $rowMatches = [regex]::Matches($html, '<tr[^>]*>([\s\S]*?)</tr>', 'IgnoreCase')

    foreach ($rm in $rowMatches) {
        if ($items.Count -ge $Limit) { break }
        $tds = [regex]::Matches($rm.Groups[1].Value, '<td[^>]*>([\s\S]*?)</td>', 'IgnoreCase')
        if ($tds.Count -lt 5) { continue }

        $dateCell = Clean-Text $tds[0].Groups[1].Value 40
        if ($dateCell -notmatch '(\d{1,2})/(\d{1,2})\s*~\s*(\d{1,2})/(\d{1,2})') { continue }

        $sm = [int]$Matches[1]; $sd = [int]$Matches[2]
        $em = [int]$Matches[3]; $ed = [int]$Matches[4]
        $sy = $baseYear
        $ey = if ($em -lt $sm) { $baseYear + 1 } else { $baseYear }
        $startDt = $null; $endDt = $null
        try {
            $startDt = New-Object DateTime($sy, $sm, $sd)
            $endDt = New-Object DateTime($ey, $em, $ed)
        } catch { continue }

        if ($endDt.AddDays(1) -lt $now) { continue }

        $nameHtml = $tds[1].Groups[1].Value
        $moreM = [regex]::Match($nameHtml, 'href="(exhibition_more\.aspx[^"]+id=(\d+)[^"]*)"', 'IgnoreCase')
        $twtcId = if ($moreM.Success) { $moreM.Groups[2].Value } else { "" }
        $extLinkM = [regex]::Match($nameHtml, '<a[^>]*href="(https?://[^"]+)"[^>]*>([\s\S]*?)</a>', 'IgnoreCase')

        $titleRaw = if ($extLinkM.Success) { $extLinkM.Groups[2].Value } else { ($nameHtml -replace '<a[^>]*>more</a>', '') }
        $title = Clean-Text $titleRaw 110
        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        $idKey = if ($twtcId) { "twtc_$twtcId" } else { "twtc_" + (Get-StableId "$title|$startDt").Replace("evt_", "") }
        if ($seenLocal.ContainsKey($idKey)) { continue }
        $seenLocal[$idKey] = $true

        $organizer = Clean-Text $tds[2].Groups[1].Value 80
        $venueRaw = Clean-Text $tds[4].Groups[1].Value 40
        $isNangang = ($venueRaw -match "南港")
        $district = if ($isNangang) { "南港區" } else { "信義區" }
        $address = if ($venueRaw -match "2館") { "台北市南港區經貿二路2號" }
            elseif ($isNangang) { "台北市南港區經貿二路1號" }
            else { "台北市信義區信義路五段5號（台北世貿一館）" }
        $lat = if ($venueRaw -match "2館") { 25.0561 } elseif ($isNangang) { 25.0564 } else { 25.0332 }
        $lng = if ($venueRaw -match "2館") { 121.6184 } elseif ($isNangang) { 121.6181 } else { 121.5623 }

        $url = if ($extLinkM.Success -and $extLinkM.Groups[1].Value -notmatch '^https?://\s*$') {
            $extLinkM.Groups[1].Value.Trim()
        } elseif ($moreM.Success) {
            "https://www.twtc.com.tw/" + [System.Net.WebUtility]::HtmlDecode($moreM.Groups[1].Value).TrimStart('/')
        } else {
            $Source.url
        }

        $cat = Infer-Category -Title $title -Summary $organizer -DefaultCategory "商展"

        $items += [PSCustomObject]@{
            id = $idKey
            title = $title
            category = $cat
            city = "台北市"
            district = $district
            venue = if ($venueRaw) { $venueRaw } else { "台北世貿一館" }
            address = $address
            lat = $lat
            lng = $lng
            startDate = $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00")
            endDate = $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00")
            timeText = Format-TimeRange $startDt $endDt
            organizer = if ($organizer) { $organizer } else { "台北世貿中心／主辦單位" }
            priceType = "mixed"
            priceText = "依各展購票／換證規定"
            priceMin = -1
            summary = "$venueRaw 實體展覽活動，主辦單位：$organizer。點擊下方連結查看完整展訊與參觀辦法。"
            url = $url
            image = ""
            tags = @("台北市", $district, $cat, $(if ($isNangang) { "南港展覽館" } else { "世貿一館" })) | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-TaipeiMajorEvent {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $fetchUrl = if ($Source.url -match 'PageSize=') { $Source.url } else { "$($Source.url)&page=1&PageSize=50" }
    $resp = Invoke-WebRequest -Uri $fetchUrl -UseBasicParsing -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    $html = $resp.Content
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $tbodyM = [regex]::Match($html, '<tbody[^>]*>([\s\S]*?)</tbody>', 'IgnoreCase')
    if (-not $tbodyM.Success) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $rowMatches = [regex]::Matches($tbodyM.Groups[1].Value, '<tr[^>]*>([\s\S]*?)</tr>', 'IgnoreCase')

    foreach ($rm in $rowMatches) {
        if ($items.Count -ge $Limit) { break }
        $tds = [regex]::Matches($rm.Groups[1].Value, '<td[^>]*>([\s\S]*?)</td>', 'IgnoreCase')
        if ($tds.Count -lt 7) { continue }

        $startRaw = Clean-Text $tds[1].Groups[1].Value 30
        $endRaw   = Clean-Text $tds[2].Groups[1].Value 30
        $title    = Clean-Text $tds[3].Groups[1].Value 110
        $venue    = Clean-Text $tds[4].Groups[1].Value 90
        $progress = Clean-Text $tds[5].Groups[1].Value 30
        $regType  = Clean-Text $tds[6].Groups[1].Value 20

        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        $startDt = Parse-DateSafe $startRaw
        $endDt   = Parse-DateSafe $endRaw
        # 修正官網偶發筆誤（迄日早於起日，例如 2026-11-22 ~ 2025-11-22）
        if ($startDt -and $endDt -and $endDt -lt $startDt) { $endDt = $startDt }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }
        if (-not $endDt -and $startDt -and $startDt.AddDays(1) -lt $now) { continue }

        $idSeed = "tpmajor|$title|$startRaw"
        if ($seenLocal.ContainsKey($idSeed)) { continue }
        $seenLocal[$idSeed] = $true

        $meta = Resolve-LocationMeta -Text "$venue $title" -DefaultCity "台北市"
        $cat = Infer-Category -Title $title -Summary $venue -DefaultCategory "節慶"
        if ($title -match "WORLD TOUR|Tour|演唱會|派對|音樂祭|馬拉松" -and $cat -eq "節慶") {
            if ($title -match "WORLD TOUR|Tour|演唱會|音樂祭") { $cat = "音樂演唱會" }
        }

        # 依臺北市大型群聚活動條例：「申請」= 3,000人以上、「備查」= 1,000~3,000人
        $tierDesc = if ($regType -eq "申請") { "臺北市政府「申請」級大型群聚（官方核定 3,000 人以上規模）" }
            elseif ($regType -eq "備查") { "臺北市政府「備查」級大型群聚（官方核定 1,000–3,000 人規模）" }
            else { "臺北市政府列管大型群聚活動" }

        $tags = @("台北市", $cat, "市府大型活動")
        if ($meta.District) { $tags += $meta.District }
        if ($regType -eq "申請") { $tags += "3000+人大型" }

        $items += [PSCustomObject]@{
            id = "tpmajor_" + (Get-StableId $idSeed).Replace("evt_", "")
            title = $title
            category = $cat
            city = "台北市"
            district = $meta.District
            venue = if ($venue) { $venue } else { "台北市活動場地" }
            address = if ($venue -match "台北市|臺北市") { ($venue -replace "臺", "台") } else { "台北市$($meta.District) $venue".Trim() }
            lat = $meta.Lat
            lng = $meta.Lng
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "臺北市政府大型群聚活動公開申報（狀態：$progress）"
            priceType = "mixed"
            priceText = "依主辦單位公告"
            priceMin = -1
            officialCrowdTier = $regType
            summary = "$tierDesc。目前市府審查進度：$progress。地點：$venue。"
            url = $Source.url
            image = ""
            tags = $tags | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-NewTaipeiTravel {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $now = Get-TaiwanNow
    $years = @($now.Year, ($now.Year + 1))

    # 先取得合法站內 Session Cookie
    $initUrl = "https://newtaipei.travel/zh-tw/calendar/list?year=$($now.Year)"
    $null = Invoke-WebRequest -Uri $initUrl -UseBasicParsing -SessionVariable sess -Headers @{ "User-Agent" = $ua } -TimeoutSec 20

    $seenLocal = @{}
    foreach ($yr in $years) {
        if ($items.Count -ge $Limit) { break }
        $bodyJson = "{`"year`":$yr}"
        try {
            $res = Invoke-RestMethod -Uri "https://newtaipei.travel/zh-tw/opendata/activities" -Method Post -WebSession $sess -ContentType "application/json" -Body $bodyJson -Headers @{
                "User-Agent" = $ua
                "X-Requested-With" = "XMLHttpRequest"
                "Referer" = "https://newtaipei.travel/zh-tw/calendar/list?year=$yr"
                "Origin" = "https://newtaipei.travel"
            } -TimeoutSec 25
        } catch { continue }

        if (-not $res -or -not $res.success -or -not $res.data) { continue }

        foreach ($ev in $res.data) {
            if ($items.Count -ge $Limit) { break }
            $eid = "$($ev.id)"
            if ([string]::IsNullOrWhiteSpace($eid) -or $seenLocal.ContainsKey($eid)) { continue }

            $startDt = Parse-DateSafe "$($ev.date_begin)"
            $endDt   = Parse-DateSafe "$($ev.date_end)"
            if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }
            if (-not $endDt -and $startDt -and $startDt.AddDays(1) -lt $now) { continue }

            $title = Clean-Text "$($ev.name)" 110
            if ([string]::IsNullOrWhiteSpace($title)) { continue }
            $seenLocal[$eid] = $true

            $addr = Clean-Text ("$($ev.address)" -replace "臺", "台") 120
            $lat = 0.0; $lng = 0.0
            [void][double]::TryParse("$($ev.lat)", [ref]$lat)
            [void][double]::TryParse("$($ev.lng)", [ref]$lng)
            $meta = Resolve-LocationMeta -Text "$addr $title" -Lat $lat -Lng $lng -DefaultCity "新北市"

            # 從地址括號或尾端提取場館簡稱，否則顯示行政區
            $venue = if ($addr -match '\(([^)]+)\)') { $Matches[1].Trim() }
                elseif ($addr) { ($addr -replace '^\d{3,5}\s*', '') }
                else { "新北市$($meta.District)" }

            $cat = Infer-Category -Title $title -Summary $addr -DefaultCategory "節慶"
            $imgUrl = Normalize-ImageUrl "$($ev.thumb)"
            if ($imgUrl -match 'not-found/default') { $imgUrl = "" }

            $hits = 0
            [void][int]::TryParse("$($ev.hits)", [ref]$hits)
            $hitsHint = if ($hits -ge 1000) { "（官網瀏覽人氣：$($hits.ToString('N0'))）" } else { "" }

            $tags = @("新北市", $cat)
            if ($meta.District) { $tags += $meta.District }

            $items += [PSCustomObject]@{
                id = "ntpc_travel_$eid"
                title = $title
                category = $cat
                city = "新北市"
                district = $meta.District
                venue = Clean-Text $venue 65
                address = ($addr -replace '^\d{3,5}\s*', '')
                lat = $meta.Lat
                lng = $meta.Lng
                startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                timeText = Format-TimeRange $startDt $endDt
                organizer = "新北市政府觀光旅遊局／主辦單位"
                priceType = "mixed"
                priceText = "依官網公告"
                priceMin = -1
                summary = "新北市觀光旅遊網官方行事曆活動$hitsHint。地點：$($addr -replace '^\d{3,5}\s*', '')。"
                url = if ($ev.url) { "$($ev.url)" } else { "https://newtaipei.travel/zh-tw/calendar/detail/$eid" }
                image = $imgUrl
                tags = $tags | Select-Object -Unique
                sourceId = $Source.id
                sourceName = $Source.name
                priority = $Source.priority
            }
        }
    }
    return $items
}

function Fetch-TaipeiDome {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $now = Get-TaiwanNow
    $startStr = $now.ToString("yyyy-MM-dd")
    $endStr = $now.AddMonths(7).ToString("yyyy-MM-dd")
    $body = "{`"Start`":`"$startStr`",`"End`":`"$endStr`",`"lang`":0}"

    $res = Invoke-RestMethod -Uri "https://taipeidome.cc-work.com/farglorydomeAPI/Activity/GetActivityCalendar" -Method Post -ContentType "application/json" -Body $body -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    if (-not $res -or -not $res.Success -or -not $res.RetData) { return $items }

    # 依活動名稱合併連續多日場次（例如 1/9、1/10 同場演唱會合併為 1/9 – 1/10）
    $grouped = @{}
    foreach ($grp in $res.RetData) {
        if (-not $grp.item) { continue }
        foreach ($ev in $grp.item) {
            $title = Clean-Text "$($ev.Title)" 110
            if ([string]::IsNullOrWhiteSpace($title) -or $title -match "場館已承租|已承租|場地維護|整修|休館") { continue }
            $url = if ($ev.URL) { "$($ev.URL)" } else { "https://www.taipeidome.com.tw/Web/Dome/Calendar/" }

            $times = if ($ev.Times) { @($ev.Times) } else { @() }
            foreach ($tm in $times) {
                $sDt = Parse-DateSafe "$($tm.Start)"
                $eDt = Parse-DateSafe "$($tm.End)"
                if (-not $eDt) { $eDt = $sDt }
                if ($eDt -and $eDt.AddDays(1) -lt $now) { continue }

                $gKey = Normalize-TitleKey $title
                if (-not $grouped.ContainsKey($gKey)) {
                    $grouped[$gKey] = [PSCustomObject]@{
                        Title = $title; Url = $url; Start = $sDt; End = $eDt
                    }
                } else {
                    if ($sDt -and (-not $grouped[$gKey].Start -or $sDt -lt $grouped[$gKey].Start)) { $grouped[$gKey].Start = $sDt }
                    if ($eDt -and (-not $grouped[$gKey].End -or $eDt -gt $grouped[$gKey].End)) { $grouped[$gKey].End = $eDt }
                }
            }
        }
    }

    foreach ($k in $grouped.Keys) {
        if ($items.Count -ge $Limit) { break }
        $g = $grouped[$k]
        $cat = Infer-Category -Title $g.Title -Summary "臺北大巨蛋" -DefaultCategory "音樂演唱會"
        if ($g.Title -match "棒球|職棒|賽事|球賽|WBC|12強") { $cat = "節慶" }

        $items += [PSCustomObject]@{
            id = "dome_" + (Get-StableId "dome|$($g.Title)|$($g.Start)").Replace("evt_", "")
            title = $g.Title
            category = $cat
            city = "台北市"
            district = "信義區"
            venue = "臺北大巨蛋"
            address = "台北市信義區忠孝東路四段515號"
            lat = 25.0421
            lng = 121.5601
            startDate = if ($g.Start) { $g.Start.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($g.End) { $g.End.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $g.Start $g.End
            organizer = "臺北大巨蛋／各場次主辦單位"
            priceType = "paid"
            priceText = "售票入場（詳見官網）"
            priceMin = -1
            summary = "臺北大巨蛋大型公開活動檔期，點擊查看官網行事曆與進場交通指引。"
            url = $g.Url
            image = ""
            tags = @("台北市", "信義區", $cat, "臺北大巨蛋") | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-TaipeiArena {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    # 小巨蛋「已公開節目」官方列表頁（涵蓋跨年度所有已公開演唱會／大型賽事）
    $listUrl = "https://www.arena.taipei/News.aspx?n=2E1489AFE4B1BEA1&sms=F9A95D3F5A5C2C68&page=1&PageSize=30"
    $resp = Invoke-WebRequest -Uri $listUrl -UseBasicParsing -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    $html = $resp.Content
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $linkMatches = [regex]::Matches($html, '<a[^>]*href="(News_Content\.aspx\?n=2E1489AFE4B1BEA1[^"]*)"[^>]*title="([^"]*)"', 'IgnoreCase')

    foreach ($m in $linkMatches) {
        if ($items.Count -ge $Limit) { break }
        $relHref = [System.Net.WebUtility]::HtmlDecode($m.Groups[1].Value)
        $sidM = [regex]::Match($relHref, '(?:\?|&)s=([A-Za-z0-9]+)')
        $sid = if ($sidM.Success) { $sidM.Groups[1].Value } else { (Get-StableId $relHref).Replace("evt_", "") }
        if ($seenLocal.ContainsKey($sid)) { continue }
        $seenLocal[$sid] = $true

        $rawTitle = Clean-Text $m.Groups[2].Value 140
        if ([string]::IsNullOrWhiteSpace($rawTitle)) { continue }

        # 解析開頭日期群組，例如 2026/12/12、12/13、12/15《田馥甄...》
        $startDt = $null; $endDt = $null
        $yrM = [regex]::Match($rawTitle, '(20\d{2})/')
        $baseYr = if ($yrM.Success) { [int]$yrM.Groups[1].Value } else { $now.Year }
        $datePrefix = if ($rawTitle -match '^([^《「【]+)') { $Matches[1] } else { $rawTitle }
        $mdMatches = [regex]::Matches($datePrefix, '(?:(20\d{2})/)?(\d{1,2})/(\d{1,2})')
        $curYr = $baseYr
        foreach ($dm in $mdMatches) {
            if ($dm.Groups[1].Value) { $curYr = [int]$dm.Groups[1].Value }
            try {
                $dt = New-Object DateTime($curYr, [int]$dm.Groups[2].Value, [int]$dm.Groups[3].Value)
                if (-not $startDt -or $dt -lt $startDt) { $startDt = $dt }
                if (-not $endDt -or $dt -gt $endDt) { $endDt = $dt }
            } catch {}
        }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        # 擷取乾淨活動名稱
        $title = if ($rawTitle -match '《([^》]+)》') { $Matches[1].Trim() }
            else { ($rawTitle -replace '^[\d/\s、,~～\-]+', '').Trim() }
        if ([string]::IsNullOrWhiteSpace($title)) { $title = $rawTitle }

        $cat = Infer-Category -Title $title -Summary "台北小巨蛋" -DefaultCategory "音樂演唱會"

        $items += [PSCustomObject]@{
            id = "arena_$sid"
            title = $title
            category = $cat
            city = "台北市"
            district = "松山區"
            venue = "臺北小巨蛋"
            address = "台北市松山區南京東路四段2號"
            lat = 25.0513
            lng = 121.5500
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "臺北小巨蛋／各場次主辦單位"
            priceType = "paid"
            priceText = "售票入場（詳見官網）"
            priceMin = -1
            summary = "臺北小巨蛋官方已公開大型演出檔期：$rawTitle。點擊查看場次時間與售票資訊。"
            url = "https://www.arena.taipei/" + $relHref.TrimStart('/')
            image = ""
            tags = @("台北市", "松山區", $cat, "臺北小巨蛋") | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-TmcTaipei {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $resp = Invoke-WebRequest -Uri $Source.url -UseBasicParsing -TimeoutSec 25 -Headers @{ "User-Agent" = $ua }
    $html = $resp.Content
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $cardMatches = [regex]::Matches($html, '<a[^>]*href="(https?://www\.tmc\.taipei/tw/blog/show/[^"]+)"[^>]*class="c-card-clip-wrap"[^>]*>([\s\S]*?)</a>', 'IgnoreCase')

    foreach ($cm in $cardMatches) {
        if ($items.Count -ge $Limit) { break }
        $url = [System.Net.WebUtility]::HtmlDecode($cm.Groups[1].Value.Trim())
        $slug = ($url -split '/')[-1]
        if ($seenLocal.ContainsKey($slug)) { continue }
        $seenLocal[$slug] = $true

        $inner = $cm.Groups[2].Value
        $titleM = [regex]::Match($inner, 'class="c-card-clip__title"[^>]*>([\s\S]*?)</h3>', 'IgnoreCase')
        if (-not $titleM.Success) { continue }
        $title = Clean-Text $titleM.Groups[1].Value 110
        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        $dateM = [regex]::Match($inner, '<span[^>]*class="date"[^>]*>([\s\S]*?)</span>', 'IgnoreCase')
        $dateRaw = if ($dateM.Success) { Clean-Text $dateM.Groups[1].Value 80 } else { "" }
        $startDt = $null; $endDt = $null
        $dm = [regex]::Matches($dateRaw, '\d{4}[./-]\d{1,2}[./-]\d{1,2}')
        if ($dm.Count -ge 1) { $startDt = Parse-DateSafe $dm[0].Value }
        if ($dm.Count -ge 2) { $endDt = Parse-DateSafe $dm[1].Value }
        else { $endDt = $startDt }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        $locM = [regex]::Match($inner, '<span[^>]*class="location"[^>]*>([\s\S]*?)</span>', 'IgnoreCase')
        $subLoc = if ($locM.Success) { Clean-Text $locM.Groups[1].Value 40 } else { "" }
        $venue = if ($subLoc) { "臺北流行音樂中心・$subLoc" } else { "臺北流行音樂中心" }

        $tagM = [regex]::Match($inner, '<span[^>]*class="c-tag[^"]*"[^>]*>([\s\S]*?)</span>', 'IgnoreCase')
        $tagTxt = if ($tagM.Success) { Clean-Text $tagM.Groups[1].Value 20 } else { "" }

        $imgUrl = ""
        $imgM = [regex]::Match($inner, '<img[^>]*src="(https?://[^"]+)"', 'IgnoreCase')
        if ($imgM.Success) { $imgUrl = [System.Net.WebUtility]::HtmlDecode($imgM.Groups[1].Value.Trim()) }

        $defaultCat = if ($tagTxt -match "展覽") { "展覽" } elseif ($tagTxt -match "市集") { "市集" } else { "音樂演唱會" }
        $cat = Infer-Category -Title $title -Summary "$tagTxt $subLoc" -DefaultCategory $defaultCat

        $items += [PSCustomObject]@{
            id = "tmc_" + (Get-StableId "tmc|$slug").Replace("evt_", "")
            title = $title
            category = $cat
            city = "台北市"
            district = "南港區"
            venue = $venue
            address = "台北市南港區市民大道八段99號"
            lat = 25.0525
            lng = 121.5985
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "臺北流行音樂中心／各演出主辦單位"
            priceType = "mixed"
            priceText = "依官網售票／入場公告"
            priceMin = -1
            summary = "$venue 實體展演活動（$tagTxt）。時間：$dateRaw。點擊查看完整場次與售票資訊。"
            url = $url
            image = $imgUrl
            tags = @("台北市", "南港區", $cat, "北流") | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-TfamMuseum {
    param($Source, [int]$Limit)
    $items = @()
    $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    $hdrs = @{ "User-Agent" = $ua; "X-Requested-With" = "XMLHttpRequest" }
    $now = Get-TaiwanNow

    # 1. 北美館當期展覽
    try {
        $rEx = Invoke-RestMethod -Uri "https://www.tfam.museum/ashx/Exhibition.ashx?ddlLang=zh-tw" -Method Post -ContentType "application/json" -Body '{"JJMethod":"GetEx","Type":"1"}' -Headers $hdrs -TimeoutSec 25
        if ($rEx -and $rEx.Data) {
            foreach ($ex in $rEx.Data) {
                if ($items.Count -ge $Limit) { break }
                $title = Clean-Text "$($ex.ExName)" 110
                if ([string]::IsNullOrWhiteSpace($title) -or $title -match "開放網絡|Net\.Open|線上展") { continue }

                $startDt = Parse-DateSafe "$($ex.BeginDate)"
                $endDt   = Parse-DateSafe "$($ex.EndDate)"
                if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

                $imgRaw = if ($ex.NowPlayImg) { "$($ex.NowPlayImg)" } elseif ($ex.PlayImg) { "$($ex.PlayImg)" } else { "" }
                $imgUrl = if ($imgRaw) { "https://www.tfam.museum/File/" + ($imgRaw -replace '\\', '/').TrimStart('/') } else { "" }
                $area = Clean-Text "$($ex.Area)" 40
                $venue = if ($area) { "臺北市立美術館・$area" } else { "臺北市立美術館（北美館）" }
                $summary = Clean-Text "$($ex.Content)" 200
                $cat = if ($area -match "兒童") { "親子" } else { "展覽" }

                $items += [PSCustomObject]@{
                    id = "tfam_ex_$($ex.ExID)"
                    title = $title
                    category = $cat
                    city = "台北市"
                    district = "中山區"
                    venue = $venue
                    address = "台北市中山區中山北路三段181號"
                    lat = 25.0724
                    lng = 121.5248
                    startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                    endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                    timeText = Format-TimeRange $startDt $endDt
                    organizer = "臺北市立美術館"
                    priceType = "paid"
                    priceText = "全票 NT`$ 30（優待票 NT`$ 15）"
                    priceMin = 30
                    summary = if ($summary) { $summary } else { "臺北市立美術館當期特展，點擊查看展覽詳情與票價。" }
                    url = "https://www.tfam.museum/Exhibition/Exhibition_page.aspx?ddlLang=zh-tw&id=$($ex.ExID)"
                    image = $imgUrl
                    tags = @("台北市", "中山區", $cat, "北美館") | Select-Object -Unique
                    sourceId = $Source.id
                    sourceName = $Source.name
                    priority = $Source.priority
                }
            }
        }
    } catch {}

    # 2. 北美館當期推廣活動／工作坊／講座
    try {
        $rEv = Invoke-RestMethod -Uri "https://www.tfam.museum/ashx/Event.ashx?ddlLang=zh-tw" -Method Post -ContentType "application/json" -Body '{"JJMethod":"GetEv","State":"Now"}' -Headers $hdrs -TimeoutSec 25
        if ($rEv -and $rEv.Data) {
            foreach ($ev in $rEv.Data) {
                if ($items.Count -ge $Limit) { break }
                $title = Clean-Text "$($ev.EduName)" 110
                if ([string]::IsNullOrWhiteSpace($title) -or $title -match "線上直播|線上講座|PODCAST|聲音節目|廣播節目") { continue }

                $startDt = Parse-DateSafe "$($ev.BeginDate)"
                $endDt   = Parse-DateSafe "$($ev.EndDate)"
                if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

                $imgRaw = if ($ev.NowPlayImg) { "$($ev.NowPlayImg)" } elseif ($ev.PlayImg) { "$($ev.PlayImg)" } else { "" }
                $imgUrl = if ($imgRaw) { "https://www.tfam.museum/File/" + ($imgRaw -replace '\\', '/').TrimStart('/') } else { "" }
                $area = Clean-Text "$($ev.Area)" 40
                $kind = Clean-Text "$($ev.Kind)" 40
                $venue = if ($area) { "臺北市立美術館・$area" } else { "臺北市立美術館（北美館）" }
                $summary = Clean-Text "$($ev.Content)" 200
                $fare = 0
                [void][int]::TryParse("$($ev.Fare)", [ref]$fare)
                $priceType = if ($fare -eq 0) { "free" } else { "paid" }
                $priceText = if ($fare -eq 0) { "免費參加（需購美術館門票／預約）" } else { "NT`$ $fare" }
                $cat = if ("$area $kind $title" -match "兒藝|兒童|親子") { "親子" } else { Infer-Category -Title $title -Summary "$kind $summary" -DefaultCategory "展覽" }

                $items += [PSCustomObject]@{
                    id = "tfam_ev_$($ev.EduID)"
                    title = $title
                    category = $cat
                    city = "台北市"
                    district = "中山區"
                    venue = $venue
                    address = "台北市中山區中山北路三段181號"
                    lat = 25.0724
                    lng = 121.5248
                    startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                    endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                    timeText = Format-TimeRange $startDt $endDt
                    organizer = "臺北市立美術館"
                    priceType = $priceType
                    priceText = $priceText
                    priceMin = $fare
                    summary = if ($summary) { $summary } else { "臺北市立美術館推廣活動（$kind），點擊查看場次與報名方式。" }
                    url = "https://www.tfam.museum/Event/Event_page.aspx?ddlLang=zh-tw&id=$($ev.EduID)"
                    image = $imgUrl
                    tags = @("台北市", "中山區", $cat, "北美館") | Select-Object -Unique
                    sourceId = $Source.id
                    sourceName = $Source.name
                    priority = $Source.priority
                }
            }
        }
    } catch {}

    return $items
}

function Fetch-Utf8Html {
    param([string]$Url)
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [System.Text.Encoding]::UTF8
    $wc.Headers.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
    return $wc.DownloadString($Url)
}

function Parse-ChineseDates {
    param([string]$Text)
    $dates = @()
    $ms = [regex]::Matches($Text, '(20\d{2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})')
    foreach ($m in $ms) {
        try { $dates += (New-Object DateTime([int]$m.Groups[1].Value, [int]$m.Groups[2].Value, [int]$m.Groups[3].Value)) } catch {}
    }
    return $dates
}

function Fetch-NtsecExhi {
    param($Source, [int]$Limit)
    $items = @()
    $html = Fetch-Utf8Html $Source.url
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $cardMatches = [regex]::Matches($html, '<a[^>]*href="(https?://www\.ntsec\.gov\.tw/article/detail\.aspx\?a=(\d+)[^"]*)"[^>]*class="message-item[^"]*"[^>]*>([\s\S]*?)</a>', 'IgnoreCase')

    foreach ($cm in $cardMatches) {
        if ($items.Count -ge $Limit) { break }
        $url = [System.Net.WebUtility]::HtmlDecode($cm.Groups[1].Value)
        $aid = $cm.Groups[2].Value
        if ($seenLocal.ContainsKey($aid)) { continue }
        $seenLocal[$aid] = $true

        $inner = $cm.Groups[3].Value
        $titleM = [regex]::Match($inner, 'class="newsMessage-content"[^>]*>([\s\S]*?)</div>', 'IgnoreCase')
        if (-not $titleM.Success) { continue }
        $title = Clean-Text $titleM.Groups[1].Value 110
        if ([string]::IsNullOrWhiteSpace($title) -or $title -match "館訊|公告|休館") { continue }

        $annM = [regex]::Match($inner, 'class="message-annotation"[^>]*>([\s\S]*?)</div>', 'IgnoreCase')
        $annTxt = if ($annM.Success) { Clean-Text $annM.Groups[1].Value 140 } else { "" }

        $dates = @(Parse-ChineseDates "$annTxt $title")
        $startDt = if ($dates.Count -ge 1) { $dates[0] } else { $null }
        $endDt   = if ($dates.Count -ge 2) { $dates[-1] } else { $startDt }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        $imgUrl = ""
        $imgM = [regex]::Match($inner, '<img[^>]*src="(https?://[^"]+)"', 'IgnoreCase')
        if ($imgM.Success -and $imgM.Groups[1].Value -notmatch 'presetIMG') {
            $imgUrl = [System.Net.WebUtility]::HtmlDecode($imgM.Groups[1].Value.Trim())
        }

        $cat = Infer-Category -Title $title -Summary $annTxt -DefaultCategory "展覽"
        $items += [PSCustomObject]@{
            id = "ntsec_$aid"
            title = $title
            category = $cat
            city = "台北市"
            district = "士林區"
            venue = "國立臺灣科學教育館（士林科教館）"
            address = "台北市士林區士商路189號"
            lat = 25.0961
            lng = 121.5166
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "國立臺灣科學教育館／特展主辦單位"
            priceType = "mixed"
            priceText = "依各特展購票／常設展票價"
            priceMin = -1
            summary = if ($annTxt) { "$annTxt。地點：國立臺灣科學教育館（士林科教館）。" } else { "士林科教館當期特展活動，點擊查看展區樓層與票價資訊。" }
            url = $url
            image = $imgUrl
            tags = @("台北市", "士林區", $cat, "士林科教館") | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-Cksmh {
    param($Source, [int]$Limit)
    $items = @()
    $html = Fetch-Utf8Html $Source.url
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $cardMatches = [regex]::Matches($html, '<div class="area-figure page-figure"[\s\S]*?</a>', 'IgnoreCase')

    foreach ($cm in $cardMatches) {
        if ($items.Count -ge $Limit) { break }
        $block = $cm.Value
        $hrefM = [regex]::Match($block, '<a[^>]*href="([^"]+)"[^>]*title="([^"]*)"', 'IgnoreCase')
        if (-not $hrefM.Success) { continue }

        $url = [System.Net.WebUtility]::HtmlDecode($hrefM.Groups[1].Value.Trim())
        if ($url -notmatch '^https?://') { $url = "https://www.cksmh.gov.tw/" + $url.TrimStart('/') }
        $title = Clean-Text $hrefM.Groups[2].Value 110
        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        $idM = [regex]::Match($url, '(?:actId|s)=([A-Za-z0-9]+)')
        $cid = if ($idM.Success) { $idM.Groups[1].Value } else { (Get-StableId $url).Replace("evt_", "") }
        if ($seenLocal.ContainsKey($cid)) { continue }
        $seenLocal[$cid] = $true

        $timeM = [regex]::Match($block, 'class="activity-time"[^>]*>([\s\S]*?)</p>', 'IgnoreCase')
        $timeRaw = if ($timeM.Success) { Clean-Text $timeM.Groups[1].Value 80 } else { "" }
        $dates = @(Parse-ChineseDates $timeRaw)
        $startDt = if ($dates.Count -ge 1) { $dates[0] } else { $null }
        $endDt   = if ($dates.Count -ge 2) { $dates[-1] } else { $startDt }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        $locM = [regex]::Match($block, 'class="activity-season"[^>]*>([\s\S]*?)</p>', 'IgnoreCase')
        $subLoc = if ($locM.Success) { (Clean-Text $locM.Groups[1].Value 50) -replace '^地點[：:]\s*', '' } else { "" }
        $venue = if ($subLoc) { "國立中正紀念堂・$subLoc" } else { "國立中正紀念堂" }

        $pM = [regex]::Match($block, '<div class="p">\s*<p>([\s\S]*?)</p>', 'IgnoreCase')
        $summary = if ($pM.Success) { Clean-Text $pM.Groups[1].Value 200 } else { "$venue 實體展演活動，點擊查看詳情。" }

        $imgUrl = ""
        $imgM = [regex]::Match($block, '<img[^>]*src="(https?://[^"]+)"', 'IgnoreCase')
        if ($imgM.Success) { $imgUrl = [System.Net.WebUtility]::HtmlDecode($imgM.Groups[1].Value.Trim()) }

        $isFree = ($title -match "免費" -or $summary -match "免費參觀|免費入場")
        $priceType = if ($isFree) { "free" } else { "mixed" }
        $priceText = if ($isFree) { "免費參觀" } else { "依各展售票／免費規定" }
        $cat = Infer-Category -Title $title -Summary "$subLoc $summary" -DefaultCategory "展覽"

        $items += [PSCustomObject]@{
            id = "cksmh_$cid"
            title = $title
            category = $cat
            city = "台北市"
            district = "中正區"
            venue = $venue
            address = "台北市中正區中山南路21號"
            lat = 25.0355
            lng = 121.5197
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "國立中正紀念堂管理處／各展主辦單位"
            priceType = $priceType
            priceText = $priceText
            priceMin = if ($isFree) { 0 } else { -1 }
            summary = $summary
            url = $url
            image = $imgUrl
            tags = @("台北市", "中正區", $cat, "中正紀念堂") | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-Chanchao {
    param($Source, [int]$Limit)
    $items = @()
    $html = Fetch-Utf8Html $Source.url
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    $ulM = [regex]::Match($html, '<ul class="expo">([\s\S]*?)</ul>', 'IgnoreCase')
    if (-not $ulM.Success) { return $items }

    $now = Get-TaiwanNow
    $seenLocal = @{}
    $liMatches = [regex]::Matches($ulM.Groups[1].Value, '<li>([\s\S]*?)</li>', 'IgnoreCase')

    foreach ($lm in $liMatches) {
        if ($items.Count -ge $Limit) { break }
        $block = $lm.Groups[1].Value

        $venueM = [regex]::Match($block, '<p class="nowrap"[^>]*>([\s\S]*?)</p>', 'IgnoreCase')
        $venueRaw = if ($venueM.Success) { Clean-Text $venueM.Groups[1].Value 60 } else { "" }
        $normVenue = $venueRaw -replace "臺", "台"
        # 只收錄雙北實體場館，自動過濾高雄／台中／海外展
        if ($normVenue -notmatch "台北|南港|世貿|新北|五股|板橋|新莊|花博|華山|松菸") { continue }

        $titleM = [regex]::Match($block, '<h4>\s*<a[^>]*href="([^"]*id=([^"&]+)[^"]*)"[^>]*>([\s\S]*?)</a>\s*</h4>', 'IgnoreCase')
        if (-not $titleM.Success) { continue }
        $cid = $titleM.Groups[2].Value.Trim()
        if ($seenLocal.ContainsKey($cid)) { continue }
        $seenLocal[$cid] = $true

        $title = Clean-Text $titleM.Groups[3].Value 110
        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        # 解析日期：2026/12/11(五) - 12/14(一)
        $startDt = $null; $endDt = $null
        if ($block -match '(20\d{2})/(\d{1,2})/(\d{1,2})[^<]{0,20}-\s*(?:(20\d{2})/)?(\d{1,2})/(\d{1,2})') {
            $sy = [int]$Matches[1]; $sm = [int]$Matches[2]; $sd = [int]$Matches[3]
            $ey = if ($Matches[4]) { [int]$Matches[4] } else { $sy }
            $em = [int]$Matches[5]; $ed = [int]$Matches[6]
            if (-not $Matches[4] -and $em -lt $sm) { $ey++ }
            try { $startDt = New-Object DateTime($sy, $sm, $sd); $endDt = New-Object DateTime($ey, $em, $ed) } catch {}
        }
        if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

        $imgUrl = ""
        $imgM = [regex]::Match($block, '<img[^>]*src="(https?://[^"]+)"', 'IgnoreCase')
        if ($imgM.Success) { $imgUrl = [System.Net.WebUtility]::HtmlDecode($imgM.Groups[1].Value.Trim()) }

        $webM = [regex]::Match($block, '<a[^>]*href="(https?://[^"]+)"[^>]*class="website"', 'IgnoreCase')
        $url = if ($webM.Success) { $webM.Groups[1].Value.Trim() } else { "https://www.chanchao.com.tw/" + $titleM.Groups[1].Value.TrimStart('/') }

        $meta = Resolve-LocationMeta -Text "$venueRaw $title" -DefaultCity "台北市"
        $cat = Infer-Category -Title $title -Summary $venueRaw -DefaultCategory "商展"

        $items += [PSCustomObject]@{
            id = "chanchao_$cid"
            title = $title
            category = $cat
            city = if ($meta.City) { $meta.City } else { "台北市" }
            district = $meta.District
            venue = $venueRaw
            address = if ($normVenue -match "南港.*2館") { "台北市南港區經貿二路2號" } elseif ($normVenue -match "南港") { "台北市南港區經貿二路1號" } elseif ($normVenue -match "世貿") { "台北市信義區信義路五段5號" } else { "$($meta.City)$($meta.District) $venueRaw".Trim() }
            lat = $meta.Lat
            lng = $meta.Lng
            startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
            timeText = Format-TimeRange $startDt $endDt
            organizer = "展昭國際企業股份有限公司"
            priceType = "mixed"
            priceText = "線上預登免費索票／現場購票"
            priceMin = -1
            summary = "展昭國際主辦大型展覽（$venueRaw），常提供展前線上免費索票，點擊官網確認入場辦法。"
            url = $url
            image = $imgUrl
            tags = @($meta.City, $meta.District, $cat, "展昭國際") | Where-Object { $_ } | Select-Object -Unique
            sourceId = $Source.id
            sourceName = $Source.name
            priority = $Source.priority
        }
    }
    return $items
}

function Fetch-Kham {
    param($Source, [int]$Limit)
    $items = @()
    $now = Get-TaiwanNow
    $seenLocal = @{}

    # 寬宏四大實體演出分類：231 展覽、205 演唱會、80 音樂劇、116 戲劇（自動排除周邊商品）
    $catPages = @(
        @{ CatId = "231"; Name = "展覽" },
        @{ CatId = "205"; Name = "音樂演唱會" },
        @{ CatId = "80";  Name = "表演藝術" },
        @{ CatId = "116"; Name = "表演藝術" }
    )

    foreach ($cp in $catPages) {
        if ($items.Count -ge $Limit) { break }
        $listUrl = "https://kham.com.tw/application/UTK01/UTK0101_06.aspx?TYPE=1&CATEGORY=$($cp.CatId)"
        try { $html = Fetch-Utf8Html $listUrl } catch { continue }

        $cardMatches = [regex]::Matches($html, '<a[^>]*href="\.\./UTK02/UTK0201_\.aspx\?PRODUCT_ID=([A-Za-z0-9]+)"[^>]*>([\s\S]*?)</a>', 'IgnoreCase')
        foreach ($cm in $cardMatches) {
            if ($items.Count -ge $Limit) { break }
            $prodId = $cm.Groups[1].Value.Trim()
            if ($seenLocal.ContainsKey($prodId)) { continue }
            $seenLocal[$prodId] = $true

            $inner = $cm.Groups[2].Value
            $tM = [regex]::Match($inner, '<span class="title"[^>]*>([\s\S]*?)</span>', 'IgnoreCase')
            $title = if ($tM.Success) { Clean-Text $tM.Groups[1].Value 110 } else { "" }
            if ([string]::IsNullOrWhiteSpace($title) -or $title -match "^商品-|周邊|高雄站|台中站|臺中站|台南站|新竹站") { continue }

            $imgUrl = ""
            $imgM = [regex]::Match($inner, '<img[^>]*src="(https?://[^"]+)"', 'IgnoreCase')
            if ($imgM.Success) { $imgUrl = [System.Net.WebUtility]::HtmlDecode($imgM.Groups[1].Value.Trim()) }

            # 讀取詳情頁 <meta name="description"> 取得精準場地與時間（例：高第特展,國立臺灣科學教育館 7樓,2026/12/23~2027/04/06）
            $detailUrl = "https://kham.com.tw/application/UTK02/UTK0201_.aspx?PRODUCT_ID=$prodId"
            $metaDesc = ""
            try {
                $dHtml = Fetch-Utf8Html $detailUrl
                $mdM = [regex]::Match($dHtml, '<meta[^>]*name=["'']description["''][^>]*content=["'']([^"'']+)["'']', 'IgnoreCase')
                if ($mdM.Success) { $metaDesc = [System.Net.WebUtility]::HtmlDecode($mdM.Groups[1].Value) }
                else {
                    $mdM2 = [regex]::Match($dHtml, '<meta[^>]*content=["'']([^"'']+)["''][^>]*name=["'']description["'']', 'IgnoreCase')
                    if ($mdM2.Success) { $metaDesc = [System.Net.WebUtility]::HtmlDecode($mdM2.Groups[1].Value) }
                }
            } catch { continue }

            if ([string]::IsNullOrWhiteSpace($metaDesc)) { continue }
            $normMeta = $metaDesc -replace "臺", "台"
            # 嚴格過濾為雙北場館
            if ($normMeta -notmatch "台北|新北|科教館|科學教育館|華山|松菸|松山文創|中正紀念堂|小巨蛋|大巨蛋|流行音樂中心|北流|表演藝術中心|兩廳院|國家音樂廳|國家戲劇院|國父紀念館|中山堂|花博|世貿|南港展覽館|Zepp|Legacy|新莊|板橋|三重|淡水|士林|信義|中正區|大安區|內湖|TICC|國際會議中心") {
                continue
            }

            $parts = $metaDesc -split ','
            $venueRaw = if ($parts.Count -ge 2) { Clean-Text $parts[1] 70 } else { "雙北演藝場館" }
            $timeRaw = if ($parts.Count -ge 3) { Clean-Text ($parts[2..($parts.Count-1)] -join ' ') 80 } else { $metaDesc }

            $dates = @(Parse-ChineseDates $timeRaw)
            $startDt = if ($dates.Count -ge 1) { $dates[0] } else { $null }
            $endDt   = if ($dates.Count -ge 2) { $dates[-1] } else { $startDt }
            if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

            $locMeta = Resolve-LocationMeta -Text "$venueRaw $title" -DefaultCity "台北市"
            $cat = Infer-Category -Title $title -Summary "$venueRaw $timeRaw" -DefaultCategory $cp.Name

            $items += [PSCustomObject]@{
                id = "kham_$prodId"
                title = $title
                category = $cat
                city = if ($locMeta.City) { $locMeta.City } else { "台北市" }
                district = $locMeta.District
                venue = $venueRaw
                address = "$($locMeta.City)$($locMeta.District) $venueRaw".Trim()
                lat = $locMeta.Lat
                lng = $locMeta.Lng
                startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                timeText = if ($timeRaw -match '\d{4}/\d{1,2}/\d{1,2}') { (Format-TimeRange $startDt $endDt) } else { $timeRaw }
                organizer = "寬宏藝術經紀股份有限公司"
                priceType = "paid"
                priceText = "寬宏售票（詳見官網）"
                priceMin = -1
                summary = "寬宏藝術主辦雙北大型展演：$venueRaw。時間：$timeRaw。"
                url = $detailUrl
                image = $imgUrl
                tags = @($locMeta.City, $locMeta.District, $cat, "寬宏藝術") | Where-Object { $_ } | Select-Object -Unique
                sourceId = $Source.id
                sourceName = $Source.name
                priority = $Source.priority
            }
        }
    }
    return $items
}

function Fetch-CultureExpress {
    param($Source, [int]$Limit)
    $items = @()
    $now = Get-TaiwanNow
    $seenLocal = @{}
    $baseUrl = ($Source.url -replace '\?.*$', '').TrimEnd('/')
    $maxPages = 5

    for ($page = 1; $page -le $maxPages; $page++) {
        if ($items.Count -ge $Limit) { break }
        $pageUrl = "${baseUrl}?PageIndex=$page"
        try { $html = Fetch-Utf8Html $pageUrl } catch { break }
        if ([string]::IsNullOrWhiteSpace($html)) { break }

        $chunks = $html -split '<div class="card">'
        if ($chunks.Count -le 1) { break }

        $pageAdded = 0
        for ($i = 1; $i -lt $chunks.Count; $i++) {
            if ($items.Count -ge $Limit) { break }
            $block = $chunks[$i]

            $idM = [regex]::Match($block, 'ID=([0-9a-f\-]{36})', 'IgnoreCase')
            if (-not $idM.Success) { continue }
            $uuid = $idM.Groups[1].Value.ToLower()
            if ($seenLocal.ContainsKey($uuid)) { continue }
            $seenLocal[$uuid] = $true

            $titM = [regex]::Match($block, '<div class="rd-tit"[^>]*>([\s\S]*?)</div>', 'IgnoreCase')
            $title = if ($titM.Success) { Clean-Text $titM.Groups[1].Value 110 } else { "" }
            if ([string]::IsNullOrWhiteSpace($title)) { continue }
            if ($title -match "線上場|線上展|線上攝影展|線上講座|線上課程|線上直播|線上活動|線上放映") { continue }

            $venueM = [regex]::Match($block, '<li>\s*活動地點[：:]\s*([\s\S]*?)</li>', 'IgnoreCase')
            $venueRaw = if ($venueM.Success) { Clean-Text $venueM.Groups[1].Value 70 } else { "台北市藝文場館" }
            if ($venueRaw -match "^(線上|網路|Google Meet|Zoom|Teams|YouTube)") { continue }

            $priceM = [regex]::Match($block, '<li>\s*活動票價[：:]\s*([\s\S]*?)</li>', 'IgnoreCase')
            $priceRaw = if ($priceM.Success) { Clean-Text $priceM.Groups[1].Value 80 } else { "" }
            $price = Parse-PriceInfo -PriceRaw $priceRaw

            $badgeM = [regex]::Match($block, '<span class="card-badge"[^>]*>([\s\S]*?)</span>', 'IgnoreCase')
            $badge = if ($badgeM.Success) { Clean-Text $badgeM.Groups[1].Value 20 } else { "" }
            $defaultCat = switch -Regex ($badge) {
                "展覽" { "展覽" }
                "音樂" { "音樂演唱會" }
                "戲劇|舞蹈|表演|劇場" { "表演藝術" }
                "市集" { "市集" }
                "親子|兒童" { "親子" }
                "節慶" { "節慶" }
                "講座|工作坊|手作" { "講座／手作" }
                default { "其他" }
            }

            $dateM = [regex]::Match($block, '<p class="card-date"[^>]*>([\s\S]*?)</p>', 'IgnoreCase')
            $dateRaw = if ($dateM.Success) { Clean-Text $dateM.Groups[1].Value 80 } else { "" }
            $rocMatches = [regex]::Matches($dateRaw, '(\d{2,3}/\d{1,2}/\d{1,2})')
            $startDt = $null
            $endDt = $null
            if ($rocMatches.Count -ge 1) {
                $startDt = Convert-RocDate $rocMatches[0].Groups[1].Value
                if ($rocMatches.Count -ge 2) {
                    $endDt = Convert-RocDate $rocMatches[$rocMatches.Count - 1].Groups[1].Value
                } else {
                    $endDt = $startDt
                }
            }
            # 若單日活動附帶精確起訖時間（如 19:00-21:00），寫入時分供日間/夜間篩選使用
            $hmM = [regex]::Match($dateRaw, '(\d{1,2}):(\d{2})\s*[-–~]\s*(\d{1,2}):(\d{2})')
            if ($startDt -and $hmM.Success) {
                $sh = [int]$hmM.Groups[1].Value; $sm = [int]$hmM.Groups[2].Value
                $eh = [int]$hmM.Groups[3].Value; $em = [int]$hmM.Groups[4].Value
                if ($sh -ge 0 -and $sh -le 23 -and $sm -ge 0 -and $sm -le 59) {
                    $startDt = New-Object DateTime($startDt.Year, $startDt.Month, $startDt.Day, $sh, $sm, 0)
                }
                if ($endDt -and $eh -ge 0 -and $eh -le 23 -and $em -ge 0 -and $em -le 59) {
                    $endDt = New-Object DateTime($endDt.Year, $endDt.Month, $endDt.Day, $eh, $em, 0)
                }
            }
            if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

            $imgUrl = ""
            $imgM = [regex]::Match($block, '<img[^>]*src="([^"]+)"', 'IgnoreCase')
            if ($imgM.Success) {
                $rawSrc = [System.Net.WebUtility]::HtmlDecode($imgM.Groups[1].Value.Trim())
                if ($rawSrc -match '^https?://') { $imgUrl = $rawSrc }
                elseif ($rawSrc.StartsWith('/')) { $imgUrl = "https://cultureexpress.taipei$rawSrc" }
            }

            $lat = 0.0; $lng = 0.0
            $mapM = [regex]::Match($block, 'rd-map[^>]*href="[^"]*query=([0-9\.]+),([0-9\.]+)"', 'IgnoreCase')
            if ($mapM.Success) {
                [void][double]::TryParse($mapM.Groups[1].Value, [ref]$lat)
                [void][double]::TryParse($mapM.Groups[2].Value, [ref]$lng)
            }

            $locMeta = Resolve-LocationMeta -Text "$venueRaw $title" -Lat $lat -Lng $lng -DefaultCity "台北市"
            $cat = Infer-Category -Title $title -Summary "$badge $venueRaw" -DefaultCategory $defaultCat
            $detailUrl = "${baseUrl}?ID=$uuid"

            $tags = @($locMeta.City, $cat, "臺北文化快遞")
            if ($locMeta.District) { $tags += $locMeta.District }
            if ($badge -and $badge -ne $cat) { $tags += $badge }
            if ($price.Type -eq "free") { $tags += "免費" }

            $items += [PSCustomObject]@{
                id = "cultureexp_$uuid"
                title = $title
                category = $cat
                city = if ($locMeta.City) { $locMeta.City } else { "台北市" }
                district = $locMeta.District
                venue = $venueRaw
                address = "$($locMeta.City)$($locMeta.District) $venueRaw".Trim()
                lat = $locMeta.Lat
                lng = $locMeta.Lng
                startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                timeText = Format-TimeRange $startDt $endDt
                organizer = "臺北市文化快遞（臺北市政府文化局）"
                priceType = $price.Type
                priceText = $price.Text
                priceMin = $price.Min
                summary = "臺北市文化快遞精選藝文活動（$badge）：$venueRaw。票價：$($price.Text)。"
                url = $detailUrl
                image = Normalize-ImageUrl $imgUrl
                tags = $tags | Where-Object { $_ } | Select-Object -Unique
                sourceId = $Source.id
                sourceName = $Source.name
                priority = $Source.priority
            }
            $pageAdded++
        }
        if ($pageAdded -eq 0) { break }
    }
    return $items
}

function Fetch-GenericJsonLd {
    param($Source, [int]$Limit)
    $items = @()
    $resp = Invoke-WebRequest -Uri $Source.url -UseBasicParsing -TimeoutSec 20 -Headers @{ "User-Agent" = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TaipeiEventsFinder/1.0" }
    $html = $resp.Content
    if ([string]::IsNullOrWhiteSpace($html)) { return $items }

    # 嘗試擷取網頁內建的 Schema.org Event JSON-LD（許多現代場館官網皆支援）
    $matches = [regex]::Matches($html, '<script[^>]*type=["'']application/ld\+json["''][^>]*>([\s\S]*?)</script>', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $now = Get-TaiwanNow
    foreach ($m in $matches) {
        if ($items.Count -ge $Limit) { break }
        $jsonText = $m.Groups[1].Value.Trim()
        try {
            $parsed = $jsonText | ConvertFrom-Json
            $nodes = @()
            if ($parsed -is [System.Array]) { $nodes = $parsed }
            elseif ($parsed.'@graph') { $nodes = $parsed.'@graph' }
            else { $nodes = @($parsed) }

            foreach ($node in $nodes) {
                if ("$($node.'@type')" -notmatch "Event") { continue }
                $title = Clean-Text "$($node.name)" 100
                if ([string]::IsNullOrWhiteSpace($title)) { continue }
                $startDt = Parse-DateSafe "$($node.startDate)"
                $endDt = Parse-DateSafe "$($node.endDate)"
                if ($endDt -and $endDt.AddDays(1) -lt $now) { continue }

                $summary = Clean-Text "$($node.description)" 220
                $locText = "$($Source.defaultCity) $($Source.defaultDistrict) $($Source.defaultVenue) $($Source.defaultAddress)"
                $meta = Resolve-LocationMeta -Text $locText -DefaultCity "$($Source.defaultCity)" -DefaultDistrict "$($Source.defaultDistrict)"
                $cat = Infer-Category -Title $title -Summary $summary -DefaultCategory "$($Source.defaultCategory)"
                $priceRaw = if ($node.offers -and $node.offers.price) { "NT`$ $($node.offers.price)" } else { "" }
                $price = Parse-PriceInfo -PriceRaw $priceRaw

                $imgJsonLd = ""
                if ($node.image) {
                    if ($node.image -is [string]) { $imgJsonLd = $node.image }
                    elseif ($node.image -is [System.Array] -and $node.image.Count -gt 0) { $imgJsonLd = "$($node.image[0])" }
                    elseif ($node.image.url) { $imgJsonLd = "$($node.image.url)" }
                }

                $items += [PSCustomObject]@{
                    id = Get-StableId "$($Source.id)|$title|$startDt"
                    title = $title
                    category = $cat
                    city = if ($meta.City) { $meta.City } else { "台北市" }
                    district = $meta.District
                    venue = if ($Source.defaultVenue) { $Source.defaultVenue } else { $Source.name }
                    address = if ($Source.defaultAddress) { $Source.defaultAddress } else { $Source.name }
                    lat = $meta.Lat
                    lng = $meta.Lng
                    startDate = if ($startDt) { $startDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                    endDate = if ($endDt) { $endDt.ToString("yyyy-MM-ddTHH:mm:ss+08:00") } else { "" }
                    timeText = Format-TimeRange $startDt $endDt
                    organizer = if ($node.organizer -and $node.organizer.name) { Clean-Text "$($node.organizer.name)" 60 } else { $Source.name }
                    priceType = $price.Type
                    priceText = $price.Text
                    priceMin = $price.Min
                    summary = if ($summary) { $summary } else { "$($Source.name) 精選活動，請點擊查看詳情。" }
                    url = if ($node.url) { "$($node.url)" } else { $Source.url }
                    image = $imgJsonLd
                    tags = @($meta.City, $cat) | Where-Object { $_ } | Select-Object -Unique
                    sourceId = $Source.id
                    sourceName = $Source.name
                    priority = $Source.priority
                }
            }
        } catch {
            # 略過非標準 JSON-LD 區塊
        }
    }
    return $items
}

function Fetch-CwaCountyWeek {
    param([string]$CountyCode)
    $url = "https://www.cwa.gov.tw/V8/C/W/County/MOD/Week/${CountyCode}_Week_PC.html"
    $html = Fetch-Utf8Html $url
    if ([string]::IsNullOrWhiteSpace($html)) { return $null }

    $pubM = [regex]::Match($html, '發布時間[：:]\s*([^<\-]+)')
    $pubAt = if ($pubM.Success) { $pubM.Groups[1].Value.Trim() } else { "" }

    $now = Get-TaiwanNow
    $dates = @()
    $thMatches = [regex]::Matches($html, '<th scope="col"[^>]*>([\s\S]*?)</th>', 'IgnoreCase')
    foreach ($th in $thMatches) {
        $raw = [regex]::Replace($th.Groups[1].Value, '<br\s*/?>', ' ', 'IgnoreCase')
        $txt = Clean-Text $raw 30
        if ($txt -match '(\d{1,2})/(\d{1,2})\s*(.*)') {
            $mo = [int]$Matches[1]; $da = [int]$Matches[2]; $wk = ($Matches[3] -replace '星期', '週').Trim()
            $yr = $now.Year
            if ($mo -lt $now.Month -and ($now.Month - $mo) -ge 6) { $yr++ }
            try {
                $dt = New-Object DateTime($yr, $mo, $da)
                $dates += [PSCustomObject]@{ iso = $dt.ToString("yyyy-MM-dd"); label = "$($dt.ToString('MM/dd')) $wk".Trim() }
            } catch {}
        }
    }

    function Parse-RowCells {
        param([string]$RowClass)
        $out = @()
        $rowM = [regex]::Match($html, "<tr class=`"$RowClass`"[^>]*>([\s\S]*?)</tr>", 'IgnoreCase')
        if (-not $rowM.Success) { return $out }
        $tds = [regex]::Matches($rowM.Groups[1].Value, '<td[^>]*>([\s\S]*?)</td>', 'IgnoreCase')
        foreach ($td in $tds) {
            $b = $td.Groups[1].Value
            $wxM = [regex]::Match($b, 'title="([^"]+)"', 'IgnoreCase')
            $tM  = [regex]::Match($b, 'class="tem-C[^"]*"[^>]*>([\s\S]*?)</span>', 'IgnoreCase')
            $wx = if ($wxM.Success) { Clean-Text $wxM.Groups[1].Value 30 } else { "" }
            $tp = if ($tM.Success) { ((Clean-Text $tM.Groups[1].Value 20) -replace '\s*-\s*', '–') + "°C" } else { "" }
            $out += [PSCustomObject]@{ wx = $wx; temp = $tp }
        }
        return $out
    }

    $days = @(Parse-RowCells "day")
    $nights = @(Parse-RowCells "night")
    $list = @()
    for ($i = 0; $i -lt $dates.Count; $i++) {
        $dCell = if ($i -lt $days.Count) { $days[$i] } else { [PSCustomObject]@{ wx=""; temp="" } }
        $nCell = if ($i -lt $nights.Count) { $nights[$i] } else { [PSCustomObject]@{ wx=""; temp="" } }
        $list += [PSCustomObject]@{
            date = $dates[$i].iso
            label = $dates[$i].label
            dayWx = $dCell.wx
            dayTemp = $dCell.temp
            nightWx = $nCell.wx
            nightTemp = $nCell.temp
        }
    }
    return [PSCustomObject]@{ publishedAt = $pubAt; days = $list }
}

function Fetch-CwaWeekWeather {
    Write-Host -NoNewline "  -> 抓取 [中央氣象署・雙北未來 7 天預報] ... "
    try {
        $tp = Fetch-CwaCountyWeek "63"
        $nt = Fetch-CwaCountyWeek "65"
        $cnt = if ($tp -and $tp.days) { $tp.days.Count } else { 0 }
        Write-Host "$cnt 天預報（發布：$($tp.publishedAt)）" -ForegroundColor Green
        return [PSCustomObject]@{
            source = "中央氣象署 7 天預報"
            sourceUrl = "https://www.cwa.gov.tw/V8/C/W/week.html"
            publishedAt = if ($tp) { $tp.publishedAt } else { "" }
            updatedAt = (Get-TaiwanNow).ToString("yyyy-MM-ddTHH:mm:ss+08:00")
            cities = [PSCustomObject]@{
                "台北市" = if ($tp) { @($tp.days) } else { @() }
                "新北市" = if ($nt) { @($nt.days) } else { @() }
            }
        }
    } catch {
        Write-Host "略過 ($($_.Exception.Message))" -ForegroundColor Yellow
        return $null
    }
}

# === 主流程 ===
Write-Host "=============================================" -ForegroundColor Cyan
Write-Host "  雙北實體活動搜尋器 — 增量資料刷新引擎" -ForegroundColor Cyan
Write-Host "=============================================" -ForegroundColor Cyan

if (-not (Test-Path $ConfigPath)) {
    Write-Error "找不到來源設定檔：$ConfigPath"
    exit 1
}

$config = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
$nowIso = (Get-TaiwanNow).ToString("yyyy-MM-ddTHH:mm:ss+08:00")
$keepDays = if ($config.settings.keepDaysAfterEnd) { [int]$config.settings.keepDaysAfterEnd } else { 1 }
$newBadgeDays = if ($config.settings.newBadgeDays) { [int]$config.settings.newBadgeDays } else { 7 }
$maxPerSource = if ($config.settings.maxEventsPerSource) { [int]$config.settings.maxEventsPerSource } else { 80 }

# === 每日僅更新氣象模式（-WeatherOnly，3 秒完成，0 Token） ===
if ($WeatherOnly -and (Test-Path $EventsJsonPath)) {
    Write-Host "=============================================" -ForegroundColor Cyan
    Write-Host "  雙北活動搜尋器 — 每日氣象快刷模式" -ForegroundColor Cyan
    Write-Host "=============================================" -ForegroundColor Cyan
    $oldDb = Get-Content -Path $EventsJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $weatherData = Fetch-CwaWeekWeather
    if ($weatherData) {
        $oldDb | Add-Member -NotePropertyName "weather" -NotePropertyValue $weatherData -Force
        $jsonOut = $oldDb | ConvertTo-Json -Depth 6
        Write-Utf8NoBom -Path $EventsJsonPath -Content $jsonOut
        Write-Utf8NoBom -Path $EventsJsPath -Content ("window.__EVENTS_DATA__ = " + $jsonOut + ";`n")
        $seoScript = Join-Path $ScriptDir "build_seo.ps1"
        if (Test-Path $seoScript) { & $seoScript -ProjectRoot $ProjectRoot }
    }
    exit 0
}

# 1. 載入既有資料（重複的就不動！）
$existingEvents = @()
$existingById = @{}
$existingByFuzzy = @{}

if (Test-Path $EventsJsonPath) {
    try {
        $oldDb = Get-Content -Path $EventsJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($oldDb.events) {
            foreach ($ev in $oldDb.events) {
                $existingEvents += $ev
                $existingById[$ev.id] = $ev
                $dateKey = if ($ev.startDate -and $ev.startDate.Length -ge 10) { $ev.startDate.Substring(0, 10) } else { "" }
                $fkey = "$(Normalize-TitleKey $ev.title)|$dateKey"
                if (-not $existingByFuzzy.ContainsKey($fkey)) {
                    $existingByFuzzy[$fkey] = $ev
                }
            }
        }
        Write-Host "[既有資料] 已載入 $($existingEvents.Count) 筆現有活動。" -ForegroundColor DarkGray
    } catch {
        Write-Warning "無法讀取既有 events.json，將重新建立資料庫。"
    }
}

# 2. 逐一抓取啟用中的來源
$fetchedAll = @()
$sourceStats = @()

foreach ($src in $config.sources) {
    if (-not $src.enabled) { continue }
    Write-Host -NoNewline "  -> 抓取 [$($src.name)] ... "
    $count = 0
    $status = "ok"
    $errMsg = ""
    try {
        $batch = @()
        switch ($src.type) {
            "iculture_api"      { $batch = @(Fetch-ICulture -Source $src -Limit $maxPerSource) }
            "taipei_travel_api" { $batch = @(Fetch-TaipeiTravel -Source $src -Limit $maxPerSource) }
            "expopark_taipei"   { $batch = @(Fetch-ExpoParkTaipei -Source $src -Limit $maxPerSource) }
            "huashan_1914"      { $batch = @(Fetch-Huashan1914 -Source $src -Limit $maxPerSource) }
            "songshan_park"     { $batch = @(Fetch-SongshanPark -Source $src -Limit $maxPerSource) }
            "ntcart_museum"     { $batch = @(Fetch-NtcartMuseum -Source $src -Limit $maxPerSource) }
            "tainex_event"      { $batch = @(Fetch-TaiNexEvent -Source $src -Limit $maxPerSource) }
            "twtc_exhibition"   { $batch = @(Fetch-TwtcExhibition -Source $src -Limit $maxPerSource) }
            "taipei_majorevent" { $batch = @(Fetch-TaipeiMajorEvent -Source $src -Limit $maxPerSource) }
            "newtaipei_travel"  { $batch = @(Fetch-NewTaipeiTravel -Source $src -Limit $maxPerSource) }
            "taipei_dome"       { $batch = @(Fetch-TaipeiDome -Source $src -Limit $maxPerSource) }
            "taipei_arena"      { $batch = @(Fetch-TaipeiArena -Source $src -Limit $maxPerSource) }
            "tmc_taipei"        { $batch = @(Fetch-TmcTaipei -Source $src -Limit $maxPerSource) }
            "tfam_museum"       { $batch = @(Fetch-TfamMuseum -Source $src -Limit $maxPerSource) }
            "ntsec_exhi"        { $batch = @(Fetch-NtsecExhi -Source $src -Limit $maxPerSource) }
            "cksmh_photo"       { $batch = @(Fetch-Cksmh -Source $src -Limit $maxPerSource) }
            "chanchao_expo"     { $batch = @(Fetch-Chanchao -Source $src -Limit $maxPerSource) }
            "kham_events"       { $batch = @(Fetch-Kham -Source $src -Limit $maxPerSource) }
            "culture_express"   { $batch = @(Fetch-CultureExpress -Source $src -Limit $maxPerSource) }
            "generic_jsonld_html" { $batch = @(Fetch-GenericJsonLd -Source $src -Limit $maxPerSource) }
            default             { $status = "unsupported"; $errMsg = "不支援的來源類型：$($src.type)" }
        }
        $count = $batch.Count
        $fetchedAll += $batch
        if ($count -eq 0 -and $src.type -eq "generic_jsonld_html") {
            $status = "no_structured_data"
            Write-Host "0 筆（該頁面未內嵌標準 JSON-LD，待補專屬解析）" -ForegroundColor Yellow
        } else {
            Write-Host "$count 筆" -ForegroundColor Green
        }
    } catch {
        $status = "error"
        $errMsg = $_.Exception.Message
        Write-Host "失敗 ($errMsg)" -ForegroundColor Red
    }
    $sourceStats += [PSCustomObject]@{
        id = $src.id
        name = $src.name
        url = $src.url
        type = $src.type
        count = $count
        status = $status
        note = $src.note
    }
}

# 2.5 載入永久上架活動（data/featured_events.json：請求上架類，永不過期、優先度最高）
if (Test-Path $FeaturedJsonPath) {
    try {
        $featRaw = @(Get-Content -Path $FeaturedJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json)
        if ($featRaw.Count -gt 0) {
            $fetchedAll = $featRaw + $fetchedAll
            Write-Host "  -> 載入 [請求上架類・永久活動] ... $($featRaw.Count) 筆" -ForegroundColor Green
        }
    } catch {
        Write-Warning "無法讀取 featured_events.json：$($_.Exception.Message)"
    }
}

# 3. 增量合併：重複的不動，新增的才加入；跨來源優先保留高優先度
$mergedList = @()
$seenIds = @{}
$seenFuzzy = @{}
$keptCount = 0
$addedCount = 0
$expiredCount = 0
$nowDt = Get-TaiwanNow

# 先保留既有未過期的活動（完全不動原有 ID 與首次收錄時間）；過期活動歸檔至 archive.json 防 404
$archivedEvents = @()
if (Test-Path $ArchiveJsonPath) {
    try { $archivedEvents = @(Get-Content -Path $ArchiveJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { $archivedEvents = @() }
}
$archivedIds = @{}
foreach ($ae in $archivedEvents) { if ($ae.id) { $archivedIds[$ae.id] = $true } }

foreach ($ev in $existingEvents) {
    if ("$($ev.title)" -match "PODCAST|聲音節目|廣播節目") { continue }
    $endDt = Parse-DateSafe "$($ev.endDate)"
    if (-not $endDt) { $endDt = Parse-DateSafe "$($ev.startDate)" }
    if ($endDt -and $endDt.AddDays($keepDays) -lt $nowDt) {
        $expiredCount++
        if (-not $archivedIds.ContainsKey($ev.id)) {
            $archivedIds[$ev.id] = $true
            $archivedEvents += $ev
        }
        continue
    }
    $firstSeen = Parse-DateSafe "$($ev.firstSeenAt)"
    $isStillNew = if ($firstSeen) { ($nowDt - $firstSeen).TotalDays -le $newBadgeDays } else { $false }
    $ev | Add-Member -NotePropertyName "isNew" -NotePropertyValue $isStillNew -Force

    # 自動補齊既有活動的空白行政區與重新分類原本落在「其他」的講座／聖誕活動
    if ([string]::IsNullOrWhiteSpace("$($ev.district)")) {
        $fixMeta = Resolve-LocationMeta -Text "$($ev.venue) $($ev.address) $($ev.title)" -Lat ([double]$ev.lat) -Lng ([double]$ev.lng) -DefaultCity "$($ev.city)"
        if ($fixMeta.District) {
            $ev | Add-Member -NotePropertyName "district" -NotePropertyValue $fixMeta.District -Force
        }
    }
    if ("$($ev.category)" -eq "其他") {
        $newCat = Infer-Category -Title "$($ev.title)" -Summary "$($ev.summary)" -DefaultCategory "其他"
        if ($newCat -ne "其他") {
            $ev | Add-Member -NotePropertyName "category" -NotePropertyValue $newCat -Force
        }
    }

    $dateKey = if ($ev.startDate -and $ev.startDate.Length -ge 10) { $ev.startDate.Substring(0, 10) } else { "" }
    $fkey = "$(Normalize-TitleKey $ev.title)|$dateKey"
    $seenIds[$ev.id] = $ev
    $seenFuzzy[$fkey] = $ev
    $mergedList += $ev
    $keptCount++
}

# 加入本次新發現的活動（依來源優先度排序；若既有活動缺少縮圖則自動補齊）
$sortedIncoming = $fetchedAll | Sort-Object -Property priority -Descending
foreach ($inc in $sortedIncoming) {
    $dateKey = if ($inc.startDate -and $inc.startDate.Length -ge 10) { $inc.startDate.Substring(0, 10) } else { "" }
    $fkey = "$(Normalize-TitleKey $inc.title)|$dateKey"

    $matchedExisting = $null
    if ($seenIds.ContainsKey($inc.id)) { $matchedExisting = $seenIds[$inc.id] }
    elseif ($seenFuzzy.ContainsKey($fkey)) { $matchedExisting = $seenFuzzy[$fkey] }

    if ($null -ne $matchedExisting) {
        if ([string]::IsNullOrWhiteSpace("$($matchedExisting.image)") -and -not [string]::IsNullOrWhiteSpace("$($inc.image)")) {
            $matchedExisting | Add-Member -NotePropertyName "image" -NotePropertyValue $inc.image -Force
        }
        continue
    }

    $seenIds[$inc.id] = $inc
    $seenFuzzy[$fkey] = $inc
    $inc | Add-Member -NotePropertyName "firstSeenAt" -NotePropertyValue $nowIso -Force
    $inc | Add-Member -NotePropertyName "updatedAt" -NotePropertyValue $nowIso -Force
    $inc | Add-Member -NotePropertyName "isNew" -NotePropertyValue $true -Force
    $mergedList += $inc
    $addedCount++
}

# 例行重複場次收合（例如每週末例行花博農民市集 x9 或同名重覆檔期，合併為單一卡片並標註共幾場）
$groupedByTitle = @{}
foreach ($ev in $mergedList) {
    $tk = Normalize-TitleKey "$($ev.title)"
    if ([string]::IsNullOrWhiteSpace($tk)) { $tk = $ev.id }
    if (-not $groupedByTitle.ContainsKey($tk)) { $groupedByTitle[$tk] = @() }
    $groupedByTitle[$tk] += $ev
}
$dedupedList = @()
$collapsedCount = 0
foreach ($tk in $groupedByTitle.Keys) {
    $grp = @($groupedByTitle[$tk] | Sort-Object -Property @{Expression = { if ($_.startDate) { $_.startDate } else { "9999-12-31" } }})
    $lead = $grp[0]
    if ($grp.Count -gt 1) {
        $collapsedCount += ($grp.Count - 1)
        # 若首場缺主視覺圖但同系列其他場次有圖，自動繼承
        if ([string]::IsNullOrWhiteSpace("$($lead.image)")) {
            foreach ($other in $grp) {
                if (-not [string]::IsNullOrWhiteSpace("$($other.image)")) {
                    $lead | Add-Member -NotePropertyName "image" -NotePropertyValue $other.image -Force
                    break
                }
            }
        }
        $lead | Add-Member -NotePropertyName "occurrenceCount" -NotePropertyValue $grp.Count -Force
        $baseTime = ("$($lead.timeText)" -replace "\s*·\s*近期共\s*\d+\s*場$", "").Trim()
        $lead | Add-Member -NotePropertyName "timeText" -NotePropertyValue "$baseTime · 近期共 $($grp.Count) 場" -Force
    }
    $dedupedList += $lead
}

# 抓取中央氣象署雙北未來 7 天預報（0 Token）
$weatherData = Fetch-CwaWeekWeather

# 依開始日期排序（最近的在前）
$finalEvents = $dedupedList | Sort-Object -Property @{Expression = { if ($_.startDate) { $_.startDate } else { "9999-12-31" } }}

$outputObj = [PSCustomObject]@{
    schemaVersion = "1.1"
    lastUpdated = $nowIso
    weather = $weatherData
    summary = [PSCustomObject]@{
        total = $finalEvents.Count
        kept = $keptCount
        added = $addedCount
        expiredRemoved = $expiredCount
    }
    sources = $sourceStats
    events = @($finalEvents)
}

$jsonOut = $outputObj | ConvertTo-Json -Depth 6
Write-Utf8NoBom -Path $EventsJsonPath -Content $jsonOut
Write-Utf8NoBom -Path $EventsJsPath -Content ("window.__EVENTS_DATA__ = " + $jsonOut + ";`n")
if ($archivedEvents.Count -gt 0) {
    # 最多保留近 300 筆歷史活動頁持續承接長尾 SEO 流量（不回傳 404）
    $archKeep = @($archivedEvents | Select-Object -Last 300)
    Write-Utf8NoBom -Path $ArchiveJsonPath -Content ($archKeep | ConvertTo-Json -Depth 6)
}

Write-Host ""
Write-Host "[完成] 總計 $($finalEvents.Count) 筆雙北活動（保留既有 $keptCount 筆｜本次新增 $addedCount 筆｜自動歸檔過期 $expiredCount 筆）" -ForegroundColor Cyan
Write-Host "輸出檔案：$EventsJsonPath" -ForegroundColor DarkGray

# 自動同步重建所有靜態 SEO 活動頁、主題頁與 sitemap.xml（0 Token）
$seoScript = Join-Path $ScriptDir "build_seo.ps1"
if (Test-Path $seoScript) {
    & $seoScript -ProjectRoot $ProjectRoot
}
