@echo off
chcp 65001 >nul
title 雙北活動搜尋器 - 刷新公開活動資料
echo 正在從雙北公開活動來源增量更新資料...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\refresh_events.ps1"
echo.
pause
