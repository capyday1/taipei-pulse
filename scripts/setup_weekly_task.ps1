<#
.SYNOPSIS
    一鍵設定 Windows 每日自動刷新排程（每天早上 07:30 自動執行全量增量刷新＋7天氣象，零 AI Token！）
#>
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$ScriptPath = Join-Path $ProjectRoot "scripts\refresh_events.ps1"
$TaskName = "TaipeiEventsFinder_DailyRefresh"

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$ScriptPath`""
$trigger = New-ScheduledTaskTrigger -Daily -At 7:30AM
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description "每日 07:30 自動刷新雙北實體活動清單與氣象預報（重複不動、新增寫入）" -Force | Out-Null

Write-Host "已成功建立每日自動排程：$TaskName（每天 07:30 自動刷新）" -ForegroundColor Green
Write-Host "若未來想取消，可在 Windows「工作排程器」刪除該任務。" -ForegroundColor DarkGray
