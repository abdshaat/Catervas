# Read by installer.nsh in the middle of the installation, after electron-builder's own macros and before their use.
#
# electron-builder unpacks the app beside its place and copies it from there, and it keeps a copy of the whole
# installer for updates that load only the difference. Catervas makes no such updates, and it stopped the app a moment
# ago, so the files go to their place at once. That halves the time.
!macroundef extractUsing7za
!macro extractUsing7za FILE
  SetOutPath $INSTDIR
  Nsis7z::Extract "${FILE}"
  Delete "${FILE}"
!macroend

!macroundef installApplicationFiles
!macro installApplicationFiles
  !insertmacro extractEmbeddedAppPackage
  File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
!macroend
