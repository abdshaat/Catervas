# What Catervas adds to the installer of electron-builder. A person sees the app's own window (Setup.cs) in place of
# the small box with a green bar, and the files go to their place in one step.

!ifndef BUILD_UNINSTALLER
  # By default the app is packed into a file, written to the disk, unpacked beside it and copied from there: three
  # times the same bytes, and a virus scanner reads each. With this name, the installer writes each file once.
  !define APP_BUILD_DIR "${PROJECT_DIR}\..\release\desktop\win-unpacked"
  SetCompressor lzma
  Var catervasWindow
!endif

# The usual check starts PowerShell four times. This one asks Windows directly. The app may be stopped at any moment:
# Catervas itself and its agents run in Linux and go on, and the new app finds them there.
!macro customCheckAppRunning
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
  ${If} $R0 == 0
    ${If} ${isUpdated}
      Sleep 1000
    ${EndIf}
    nsExec::Exec '"$SYSDIR\cmd.exe" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"'
    Pop $R0
    StrCpy $R1 0
    ${DoWhile} $R1 < 40
      Sleep 250
      IntOp $R1 $R1 + 1
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
      ${If} $R0 != 0
        ${ExitDo}
      ${EndIf}
    ${Loop}
  ${EndIf}
!macroend

!macro customInit
  # The next line of Windows's list of apps leads to the app (see customInstall). This installer needs the real one.
  ReadRegStr $R0 HKCU "${UNINSTALL_REGISTRY_KEY}" "CatervasUninstaller"
  ${If} $R0 != ""
    WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString" $R0
  ${EndIf}
  ${IfNot} ${Silent}
    InitPluginsDir
    File "/oname=$PLUGINSDIR\setup-window.exe" "${BUILD_RESOURCES_DIR}\setup-window.exe"
    System::Call 'kernel32::GetCurrentProcessId() i .r0'
    ClearErrors
    Exec '"$PLUGINSDIR\setup-window.exe" "$PLUGINSDIR" "$INSTDIR" ${ESTIMATED_SIZE} $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
    ${IfNot} ${Errors}
      StrCpy $catervasWindow "yes"
      SetSilent silent
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  # "Uninstall" in Windows opens the app's own question, which can also take Catervas out of Linux.
  ReadRegStr $R0 HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY}" "CatervasUninstaller" $R0
  WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString" '"$appExe" --remove'
  ${If} $catervasWindow == "yes"
    FileOpen $R0 "$PLUGINSDIR\done" w
    FileClose $R0
    # The window opens the app and says when it is gone, so that nothing of the installer stays on the disk.
    StrCpy $R1 0
    ${DoWhile} $R1 < 300
      Sleep 100
      IntOp $R1 $R1 + 1
      ${If} ${FileExists} "$PLUGINSDIR\closed"
        ${ExitDo}
      ${EndIf}
    ${Loop}
    Sleep 200
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
  ${EndIf}
!macroend
