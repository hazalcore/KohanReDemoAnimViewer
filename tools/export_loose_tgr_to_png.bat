@echo off
setlocal
pushd "%~dp0\.."
if not exist "tools\tgr_exporter.exe" (
  echo Missing tools\tgr_exporter.exe
  exit /b 1
)
if not exist "assets\tgr" mkdir "assets\tgr"
if not exist "assets\exported_png" mkdir "assets\exported_png"
"tools\tgr_exporter.exe" "assets\tgr" "assets\exported_png"
popd
