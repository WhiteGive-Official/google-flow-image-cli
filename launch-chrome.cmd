@echo off
setlocal

if not defined GOOGLE_FLOW_CDP_PORT set "GOOGLE_FLOW_CDP_PORT=9222"
if not defined GOOGLE_FLOW_PROFILE_DIR set "GOOGLE_FLOW_PROFILE_DIR=%LOCALAPPDATA%\google-flow-image-cli\chrome-profile"
if not defined GOOGLE_FLOW_URL set "GOOGLE_FLOW_URL=https://labs.google/fx/tools/flow"

if not defined GOOGLE_FLOW_CHROME_PATH if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "GOOGLE_FLOW_CHROME_PATH=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined GOOGLE_FLOW_CHROME_PATH if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "GOOGLE_FLOW_CHROME_PATH=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined GOOGLE_FLOW_CHROME_PATH if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "GOOGLE_FLOW_CHROME_PATH=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not defined GOOGLE_FLOW_CHROME_PATH if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "GOOGLE_FLOW_CHROME_PATH=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined GOOGLE_FLOW_CHROME_PATH if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "GOOGLE_FLOW_CHROME_PATH=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if not defined GOOGLE_FLOW_CHROME_PATH goto :no_browser
if not exist "%GOOGLE_FLOW_PROFILE_DIR%" mkdir "%GOOGLE_FLOW_PROFILE_DIR%"

echo [google-flow-image-cli] Browser: %GOOGLE_FLOW_CHROME_PATH%
echo [google-flow-image-cli] Port:    %GOOGLE_FLOW_CDP_PORT%
echo [google-flow-image-cli] Profile: %GOOGLE_FLOW_PROFILE_DIR%
echo [google-flow-image-cli] Target:  %GOOGLE_FLOW_URL%

if defined GOOGLE_FLOW_PROXY goto :with_proxy

if "%GOOGLE_FLOW_DRY_RUN%"=="1" goto :dry_no_proxy
start "" "%GOOGLE_FLOW_CHROME_PATH%" --remote-debugging-port=%GOOGLE_FLOW_CDP_PORT% --user-data-dir="%GOOGLE_FLOW_PROFILE_DIR%" --no-first-run --no-default-browser-check "%GOOGLE_FLOW_URL%"
endlocal
exit /b 0

:dry_no_proxy
echo [dry-run] "%GOOGLE_FLOW_CHROME_PATH%" --remote-debugging-port=%GOOGLE_FLOW_CDP_PORT% --user-data-dir="%GOOGLE_FLOW_PROFILE_DIR%" --no-first-run --no-default-browser-check "%GOOGLE_FLOW_URL%"
endlocal
exit /b 0

:with_proxy
if "%GOOGLE_FLOW_DRY_RUN%"=="1" goto :dry_with_proxy
start "" "%GOOGLE_FLOW_CHROME_PATH%" --remote-debugging-port=%GOOGLE_FLOW_CDP_PORT% --user-data-dir="%GOOGLE_FLOW_PROFILE_DIR%" --no-first-run --no-default-browser-check --proxy-server=%GOOGLE_FLOW_PROXY% "%GOOGLE_FLOW_URL%"
endlocal
exit /b 0

:dry_with_proxy
echo [dry-run] "%GOOGLE_FLOW_CHROME_PATH%" --remote-debugging-port=%GOOGLE_FLOW_CDP_PORT% --user-data-dir="%GOOGLE_FLOW_PROFILE_DIR%" --no-first-run --no-default-browser-check --proxy-server=%GOOGLE_FLOW_PROXY% "%GOOGLE_FLOW_URL%"
endlocal
exit /b 0

:no_browser
echo [google-flow-image-cli] Error: Could not locate Chrome or Edge executable.
echo Set GOOGLE_FLOW_CHROME_PATH and try again.
pause
exit /b 1
