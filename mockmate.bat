@echo off
REM ============================================================
REM  MockMate AI - One-Click Launcher (Batch C)
REM  Double-click this file. No commands to type.
REM
REM  If anything hangs, press Ctrl+C, then Y to stop.
REM
REM  This file must sit in the MockMate project folder,
REM  next to package.json. It finds its own folder, so it
REM  works no matter what the folder is called.
REM  It never changes your code, your database or your .env.
REM ============================================================
setlocal EnableDelayedExpansion
title MockMate Launcher
cd /d "%~dp0"

REM ---- make sure we are in the project folder ----
if not exist "package.json" (
  echo.
  echo  ERROR: mockmate.bat is not inside the MockMate project folder.
  echo  Move it next to package.json and double-click it again.
  echo.
  pause
  exit /b 1
)

REM ---- port: 3100 unless .env says PORT=... ----
set APP_PORT=3100
if exist ".env" (
  for /f "tokens=1* delims==" %%A in ('findstr /b /c:"PORT=" ".env" 2^>nul') do (
    set APP_PORT=%%B
    set APP_PORT=!APP_PORT: =!
  )
)
if "%APP_PORT%"=="" set APP_PORT=3100

REM ==================== MENU ====================
:menu
cls
echo.
echo  ============================================
echo   MockMate AI - One-Click Launcher
echo  ============================================
echo.
echo   1. START MockMate
echo   2. STOP MockMate
echo   3. RESTART MockMate
echo   4. OPEN WEBSITE in browser
echo   5. CHECK STATUS
echo   6. EXIT
echo.
echo  Tip: if anything hangs, press Ctrl+C, then Y.
echo.
choice /c 123456 /n /m "  Pick 1-6: "
if errorlevel 6 goto :goodbye
if errorlevel 5 goto :status
if errorlevel 4 goto :open
if errorlevel 3 goto :restart
if errorlevel 2 goto :stop
goto :start

:menu_back
echo.
pause
goto :menu

:goodbye
echo.
echo  Bye. If the website was started, it keeps running
echo  in its own black window. Use STOP from the menu to turn it off.
endlocal
exit /b 0

REM ==================== START ====================
:start
cls
echo.
echo  ---------- START MockMate ----------
echo.
call :check_node
if errorlevel 1 goto :menu_back
call :check_pnpm
if errorlevel 1 goto :menu_back
call :check_modules
if errorlevel 1 goto :menu_back
call :check_env
if errorlevel 1 goto :menu_back
call :check_port_free
if errorlevel 1 goto :menu_back
call :check_mysql
if errorlevel 1 goto :menu_back
call :launch_server
goto :menu_back

REM ---- Node.js must be installed ----
:check_node
where node >nul 2>&1
if errorlevel 1 (
  echo  Node.js is NOT installed.
  echo  Install Node.js LTS from https://nodejs.org, then run START again.
  echo.
  pause
  exit /b 1
)
for /f "tokens=*" %%V in ('node --version 2^>nul') do set NODE_VER=%%V
echo  Node.js: !NODE_VER! - OK
exit /b 0

REM ---- pnpm must be installed; offer to install it ----
:check_pnpm
where pnpm >nul 2>&1
if errorlevel 1 (
  echo.
  echo  pnpm is NOT installed. Node.js is there, so pnpm can be installed now.
  choice /c YN /n /m "  Install pnpm now? (Y/N): "
  if errorlevel 2 (
    echo  OK. Install pnpm yourself, then run START again.
    echo  Command: npm install -g pnpm@12
    pause
    exit /b 1
  )
  echo  Installing pnpm, please wait...
  call npm install -g pnpm@12
  where pnpm >nul 2>&1
  if errorlevel 1 (
    echo  pnpm still not found. Close this window, open a fresh one, and try again.
    pause
    exit /b 1
  )
)
for /f "tokens=*" %%V in ('pnpm --version 2^>nul') do set PNPM_VER=%%V
echo  pnpm: !PNPM_VER! - OK
exit /b 0

REM ---- dependencies must be installed; offer pnpm install ----
:check_modules
if exist "node_modules\.modules.yaml" (
  echo  Dependencies: installed - OK
  exit /b 0
)
echo.
echo  Dependencies are not installed yet.
choice /c YN /n /m "  Run pnpm install now? (Y/N): "
if errorlevel 2 (
  echo  OK. Run "pnpm install" yourself, then START again.
  pause
  exit /b 1
)
echo  Installing dependencies, please wait. This can take a minute...
call pnpm install
if errorlevel 1 (
  echo  pnpm install had an error. See the lines above, fix it, then START again.
  pause
  exit /b 1
)
echo  Dependencies installed - OK
exit /b 0

REM ---- .env must exist and have DATABASE_URL + JWT_SECRET ----
:check_env
if not exist ".env" (
  echo.
  echo  No .env file found. The website needs it to start.
  if exist ".env.example" (
    choice /c YN /n /m "  Copy .env.example to .env now? (Y/N): "
    if errorlevel 2 (
      echo  Copy .env.example to .env and fill in DATABASE_URL and JWT_SECRET, then START again.
      pause
      exit /b 1
    )
    copy /y ".env.example" ".env" >nul
    echo.
    echo  Done. Now open .env in VS Code and fill in:
    echo    DATABASE_URL - your MySQL connection
    echo    JWT_SECRET   - a long random secret, at least 32 characters
    echo  Then run START again.
    pause
    exit /b 1
  )
  echo  Copy .env.example to .env and fill in DATABASE_URL and JWT_SECRET, then START again.
  pause
  exit /b 1
)
findstr /b /c:"DATABASE_URL=" ".env" >nul 2>&1
if errorlevel 1 (
  echo.
  echo  .env is missing DATABASE_URL. Open .env and add it, then START again.
  pause
  exit /b 1
)
findstr /b /c:"JWT_SECRET=" ".env" >nul 2>&1
if errorlevel 1 (
  echo.
  echo  .env is missing JWT_SECRET. Open .env and add a secret of at least 32 characters, then START again.
  pause
  exit /b 1
)
echo  .env file: found - OK
exit /b 0

REM ---- port must be free, otherwise it is already running ----
:check_port_free
netstat -ano | findstr "LISTENING" | findstr ":%APP_PORT% " >nul 2>&1
if errorlevel 1 (
  echo  Port !APP_PORT!: free - OK
  exit /b 0
)
echo.
echo  MockMate is already running on port !APP_PORT!.
choice /c YN /n /m "  Open the website in your browser? (Y/N): "
if errorlevel 2 (
  exit /b 1
)
start "" "http://localhost:!APP_PORT!/"
exit /b 1

REM ---- MySQL on 3306: warn, offer XAMPP panel, allow override ----
:check_mysql
netstat -ano | findstr "LISTENING" | findstr ":3306 " >nul 2>&1
if not errorlevel 1 (
  echo  MySQL: running on port 3306 - OK
  exit /b 0
)
echo.
echo  MySQL is NOT running on port 3306.
echo  The website needs MySQL (XAMPP) for login, interviews and jobs.
if exist "C:\xampp\xampp-control.exe" (
  choice /c YN /n /m "  Open the XAMPP Control Panel now? (Y/N): "
  if errorlevel 2 goto :mysql_ask_anyway
  start "" "C:\xampp\xampp-control.exe"
  echo  In XAMPP, click Start next to MySQL, wait for it to turn green,
  echo  then run START again.
  pause
  exit /b 1
)
:mysql_ask_anyway
echo  If your MySQL runs somewhere else, ignore this warning.
choice /c YN /n /m "  Start the website anyway without MySQL? (Y/N): "
if errorlevel 2 (
  echo  OK. Start MySQL first, then run START again.
  pause
  exit /b 1
)
echo  OK, starting without MySQL. Login and other database features will fail until MySQL is up.
exit /b 0

REM ---- start pnpm dev in its own window, wait, open browser ----
:launch_server
echo.
echo  Starting the website. A black window called "MockMate Dev Server" will open.
echo  Keep that window open while you use the website.
echo.
start "MockMate Dev Server" cmd /k pnpm dev
call :wait_server
if errorlevel 1 goto :launch_fail
echo.
echo  MockMate is RUNNING at http://localhost:!APP_PORT!/
start "" "http://localhost:!APP_PORT!/"
echo  Your browser should have opened. If not, use OPEN WEBSITE from the menu.
exit /b 0
:launch_fail
echo.
echo  The website did not start within 60 seconds.
echo  Look at the black "MockMate Dev Server" window for the error message.
echo  Common cause: a wrong DATABASE_URL or JWT_SECRET in .env.
pause
exit /b 1

REM ---- wait up to ~60 seconds for the health endpoint ----
:wait_server
set TRIES=0
where curl.exe >nul 2>&1
if errorlevel 1 (set HAVE_CURL=0) else (set HAVE_CURL=1)
echo  Waiting for the website to answer
:wait_loop
if "!HAVE_CURL!"=="1" (
  curl.exe -s -o nul -m 3 "http://localhost:!APP_PORT!/api/v1/health"
  if not errorlevel 1 exit /b 0
) else (
  netstat -ano | findstr "LISTENING" | findstr ":!APP_PORT! " >nul 2>&1
  if not errorlevel 1 exit /b 0
)
set /a TRIES+=1
if !TRIES! GEQ 30 exit /b 1
<nul set /p "=."
timeout /t 2 /nobreak >nul
goto :wait_loop

REM ==================== STOP ====================
:stop
cls
echo.
echo  ---------- STOP MockMate ----------
echo.
taskkill /F /T /FI "WINDOWTITLE eq MockMate Dev Server*" >nul 2>&1
call :kill_port
timeout /t 2 /nobreak >nul
netstat -ano | findstr "LISTENING" | findstr ":%APP_PORT% " >nul 2>&1
if errorlevel 1 (
  echo  MockMate is STOPPED. Port !APP_PORT! is free.
) else (
  echo  The website is still running.
  echo  Close the black window called "MockMate Dev Server" by hand, then try STOP again.
)
goto :menu_back

REM ---- kill whatever is listening on the app port ----
:kill_port
for /f "tokens=5" %%P in ('netstat -ano ^| findstr "LISTENING" ^| findstr ":%APP_PORT% "') do (
  echo  Stopping process %%P ...
  taskkill /F /T /PID %%P >nul 2>&1
)
exit /b 0

REM ==================== RESTART ====================
:restart
cls
echo.
echo  ---------- RESTART MockMate ----------
echo.
taskkill /F /T /FI "WINDOWTITLE eq MockMate Dev Server*" >nul 2>&1
call :kill_port
timeout /t 2 /nobreak >nul
echo  Starting again...
echo.
goto :start

REM ==================== OPEN WEBSITE ====================
:open
cls
echo.
echo  ---------- OPEN WEBSITE ----------
echo.
netstat -ano | findstr "LISTENING" | findstr ":%APP_PORT% " >nul 2>&1
if errorlevel 1 (
  echo  The website is NOT running.
  echo  Use START from the menu first.
  goto :menu_back
)
start "" "http://localhost:!APP_PORT!/"
echo  Opening http://localhost:!APP_PORT!/ in your browser...
goto :menu_back

REM ==================== CHECK STATUS ====================
:status
cls
echo.
echo  ---------- CHECK STATUS ----------
echo.
where node >nul 2>&1
if errorlevel 1 (
  echo  Node.js:  NOT INSTALLED - install Node.js LTS from https://nodejs.org
) else (
  for /f "tokens=*" %%V in ('node --version 2^>nul') do echo  Node.js:  installed %%V
)
where pnpm >nul 2>&1
if errorlevel 1 (
  echo  pnpm:     NOT INSTALLED - run START and say Yes to installing it
) else (
  for /f "tokens=*" %%V in ('pnpm --version 2^>nul') do echo  pnpm:     installed %%V
)
if exist ".env" (
  echo  .env:     found
) else (
  echo  .env:     MISSING - copy .env.example to .env and fill it in
)
if exist "node_modules\.modules.yaml" (
  echo  Files:    dependencies installed
) else (
  echo  Files:    dependencies NOT installed - run START and say Yes to pnpm install
)
netstat -ano | findstr "LISTENING" | findstr ":%APP_PORT% " >nul 2>&1
if errorlevel 1 (
  echo  Website:  NOT RUNNING
) else (
  where curl.exe >nul 2>&1
  if errorlevel 1 (
    echo  Website:  RUNNING on port !APP_PORT! (listening)
  ) else (
    curl.exe -s -o nul -m 3 "http://localhost:!APP_PORT!/api/v1/health"
    if errorlevel 1 (
      echo  Website:  port !APP_PORT! is busy, but the website is not answering - use RESTART
    ) else (
      echo  Website:  RUNNING at http://localhost:!APP_PORT!/ (health check OK)
    )
  )
)
netstat -ano | findstr "LISTENING" | findstr ":3306 " >nul 2>&1
if errorlevel 1 (
  echo  MySQL:    NOT RUNNING on port 3306 - start MySQL in XAMPP
) else (
  echo  MySQL:    RUNNING on port 3306
)
goto :menu_back
