@echo off
chcp 936 >nul
setlocal enabledelayedexpansion
title PlanQuest 一键创建快捷方式
color 0A

rem 兼容两种解压层级：bat 就在程序目录里，或 bat 在程序目录的上一层
set "APPDIR=%~dp0"
if "%APPDIR:~-1%"=="\" set "APPDIR=%APPDIR:~0,-1%"
set "EXE=%APPDIR%\PlanQuest.exe"
set "ICO=%APPDIR%\PlanQuest.ico"
if not exist "%EXE%" (
  if exist "%APPDIR%\PlanQuest-win64\PlanQuest.exe" (
    set "APPDIR=%APPDIR%\PlanQuest-win64"
    set "EXE=%APPDIR%\PlanQuest.exe"
    set "ICO=%APPDIR%\PlanQuest.ico"
  )
)
if not exist "%EXE%" (
  echo.
  echo   没找到 PlanQuest.exe，请把本文件放在软件文件夹里再运行。
  echo   当前位置：%APPDIR%
  echo.
  pause
  exit /b 1
)
if not exist "%ICO%" set "ICO=%EXE%"

echo ==================================================
echo            PlanQuest  一键创建快捷方式
echo ==================================================
echo.
echo   程序位置：%EXE%
echo   快捷方式：桌面\PlanQuest.lnk
echo.
echo   只创建桌面快捷方式，不改注册表、不动你的数据。
echo   如果这个快捷方式已经存在，会被同名覆盖。
echo.
set /p OK= 确认创建请按回车，其他键取消：

if defined OK if /i not "%OK%"=="" (
  echo   已取消，没有做任何改动。
  exit /b 0
)

set "PQ_TARGET=%EXE%"
set "PQ_ICON=%ICO%"
set "PQ_WORKDIR=%APPDIR%"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop';" ^
  "$ws=New-Object -ComObject WScript.Shell;" ^
  "$desktop=[Environment]::GetFolderPath('Desktop');" ^
  "$link=Join-Path $desktop 'PlanQuest.lnk';" ^
  "$sc=$ws.CreateShortcut($link);" ^
  "$sc.TargetPath=$env:PQ_TARGET;" ^
  "$sc.WorkingDirectory=$env:PQ_WORKDIR;" ^
  "$sc.IconLocation=$env:PQ_ICON + ',0';" ^
  "$sc.Description='PlanQuest';" ^
  "$sc.WindowStyle=1;" ^
  "$sc.Save();" ^
  "if (Test-Path -LiteralPath $link) { 'OK ' + $link } else { throw 'shortcut missing' }"

if errorlevel 1 goto failed

echo.
echo   创建完成！桌面上双击「PlanQuest」即可启动。
echo   想删掉快捷方式时，直接删除桌面的 PlanQuest.lnk 即可，不影响软件和数据。
echo.
pause
exit /b 0

:failed
echo.
echo   创建失败。可能是系统限制了 PowerShell 脚本，或桌面目录不可写。
echo   可以手动右键 PlanQuest.exe - 发送到 - 桌面快捷方式。
echo.
pause
exit /b 1
