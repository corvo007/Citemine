; Path-scoped running-process check for both installer and uninstaller.
; Replaces electron-builder's default _CHECK_APP_RUNNING so:
; 1. Processes are never killed before user confirmation (unlike customInit).
; 2. Only processes whose ExecutablePath is strictly inside $INSTDIR\ are matched
;    (both CiteMine.exe and resources\citemine\citemine.exe), never other installations
;    or standalone SEA zip binaries, and never the installer/uninstaller itself.
; 3. Wrapping Get-CimInstance in @(...) avoids the Windows PowerShell 5.1 single-object
;    .Count == $null bug in electron-builder 26.18.0.
; 4. No taskkill /T (process tree kill) is ever used.

!macro CITEMINE_FIND_IN_INSTDIR _RETURN
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec /TIMEOUT=10000 `"$PowerShellPath" -NoProfile -NonInteractive -Command "$$dir = [IO.Path]::GetFullPath($$env:CITEMINE_INSTDIR).TrimEnd('\') + '\'; $$self = [int]$$env:CITEMINE_SELF_PID; $$p = @(Get-CimInstance Win32_Process | Where-Object { if ($$_.ProcessId -ne $$self -and $$_.ExecutablePath) { try { [IO.Path]::GetFullPath($$_.ExecutablePath).StartsWith($$dir, [StringComparison]::OrdinalIgnoreCase) } catch { $$false } } else { $$false } }); if ($$p.Count -gt 0) { exit 0 } else { exit 1 }"`
    Pop ${_RETURN}
  ${else}
    !ifdef INSTALL_MODE_PER_ALL_USERS
      nsExec::Exec /TIMEOUT=10000 `"$CmdPath" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
      Pop ${_RETURN}
    !else
      nsExec::Exec /TIMEOUT=10000 `"$CmdPath" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
      Pop ${_RETURN}
    !endif
  ${endIf}
!macroend

!macro CITEMINE_STOP_IN_INSTDIR
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec /TIMEOUT=10000 `"$PowerShellPath" -NoProfile -NonInteractive -Command "$$dir = [IO.Path]::GetFullPath($$env:CITEMINE_INSTDIR).TrimEnd('\') + '\'; $$self = [int]$$env:CITEMINE_SELF_PID; Get-CimInstance Win32_Process | Where-Object { if ($$_.ProcessId -ne $$self -and $$_.ExecutablePath) { try { [IO.Path]::GetFullPath($$_.ExecutablePath).StartsWith($$dir, [StringComparison]::OrdinalIgnoreCase) } catch { $$false } } else { $$false } } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
    Pop $0
  ${else}
    !ifdef INSTALL_MODE_PER_ALL_USERS
      nsExec::Exec /TIMEOUT=10000 `"$CmdPath" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $9"`
      Pop $0
    !else
      nsExec::Exec /TIMEOUT=10000 `"$CmdPath" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $9" /FI "USERNAME eq %USERNAME%"`
      Pop $0
    !endif
  ${endIf}
!macroend

!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  System::Call 'kernel32::GetCurrentProcessId()i.r9'
  System::Call 'Kernel32::SetEnvironmentVariable(t "CITEMINE_INSTDIR", t "$INSTDIR")'
  System::Call 'Kernel32::SetEnvironmentVariable(t "CITEMINE_SELF_PID", t "$9")'

  ${if} ${isUpdated}
    Sleep 300
  ${endIf}

  !insertmacro CITEMINE_FIND_IN_INSTDIR $R0
  ${if} $R0 == 0
    ${if} ${isUpdated}
      Sleep 1000
    ${else}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK +2
      Quit
    ${endIf}

    DetailPrint "$(appClosing)"
    StrCpy $R1 0

    ${Do}
      !insertmacro CITEMINE_STOP_IN_INSTDIR
      Sleep 500
      !insertmacro CITEMINE_FIND_IN_INSTDIR $R0
      ${if} $R0 != 0
        ${ExitDo}
      ${endIf}

      IntOp $R1 $R1 + 1
      ${if} $R1 >= 3
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY +2
        Quit
        StrCpy $R1 0
      ${endIf}
    ${Loop}
  ${endIf}
  ClearErrors
!macroend
