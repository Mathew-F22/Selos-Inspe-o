@echo off
rem Selos de Inspecao - inicia o servidor e reinicia sozinho se ele parar.
rem Os dados ficam na pasta "dados", ao lado desta pasta "maquina".
cd /d "%~dp0.."
if not exist dados mkdir dados
set DATA_DIR=%cd%\dados
if "%PORT%"=="" set PORT=3000
:loop
echo [%date% %time%] Iniciando Selos de Inspecao na porta %PORT% ...
node --no-warnings server.js >> dados\servidor.log 2>&1
echo [%date% %time%] O servidor parou. Reiniciando em 5 segundos...
timeout /t 5 /nobreak > nul
goto loop
