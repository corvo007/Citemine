; Stop any lingering bundled citemine.exe daemon before installing, updating, or uninstalling
; so Windows does not fail with file-in-use errors while replacing files in the install directory.
!macro customInit
  DetailPrint "Stopping running CiteMine service..."
  nsExec::ExecToLog 'taskkill /IM "citemine.exe" /F /T'
  ClearErrors
  Sleep 500
!macroend

!macro customUnInstall
  DetailPrint "Stopping running CiteMine service..."
  nsExec::ExecToLog 'taskkill /IM "citemine.exe" /F /T'
  ClearErrors
  Sleep 500
!macroend
