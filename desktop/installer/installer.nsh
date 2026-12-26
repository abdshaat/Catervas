# What Catervas adds to the installer of electron-builder. A person sees the app's own window (Setup.cs) in place of
# the small box with a green bar, and the files go to their place in one step.

!ifndef BUILD_UNINSTALLER
  Var catervasWindow
!endif

# The usual check starts PowerShell four times. This one asks Windows directly. The app may be stopped at any moment:
# Catervas itself and its agents run in Linux, which the window of the installer keeps awake until the new app is there.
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
  ${nsProcess::Unload}
  !ifndef BUILD_UNINSTALLER
    !include "${PROJECT_DIR}\installer\direct.nsh"
  !endif
!macroend

!macro customInit
  # The next line of Windows's list of apps leads to the app (see customInstall). This installer needs the real one.
  ReadRegStr $R0 HKCU "${UNINSTALL_REGISTRY_KEY}" "CatervasUninstaller"
  ${If} $R0 != ""
    WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString" $R0
  ${EndIf}
  ${If} ${Silent}
    # The app updates itself. Nobody sees a window, and Linux must stay awake all the same.
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      InitPluginsDir
      File "/oname=$PLUGINSDIR\setup-window.exe" "${BUILD_RESOURCES_DIR}\setup-window.exe"
      ExecWait '"$PLUGINSDIR\setup-window.exe" awake'
    ${EndIf}
  ${Else}
    InitPluginsDir
    File "/oname=$PLUGINSDIR\setup-window.exe" "${BUILD_RESOURCES_DIR}\setup-window.exe"
    System::Call 'kernel32::GetCurrentProcessId() i .r0'
    StrCpy $1 "install"
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      StrCpy $1 "update"
    ${EndIf}
    ClearErrors
    Exec '"$PLUGINSDIR\setup-window.exe" "$PLUGINSDIR" "$INSTDIR" ${ESTIMATED_SIZE} $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" $1'
    ${IfNot} ${Errors}
      # The copy of the files keeps the disk so busy that the window came 12 seconds late. So the window comes first.
      StrCpy $R1 0
      ${DoWhile} $R1 < 100
        # Without its window, the installer goes on with the usual one of electron-builder.
        ${If} ${FileExists} "$PLUGINSDIR\shown"
          StrCpy $catervasWindow "yes"
          SetSilent silent
          ${ExitDo}
        ${EndIf}
        Sleep 100
        IntOp $R1 $R1 + 1
      ${Loop}
      ${If} $catervasWindow != "yes"
        FileOpen $R0 "$PLUGINSDIR\cancel" w
        FileClose $R0
      ${EndIf}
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
    # A window that ended by a fault opens nothing. Then the installer does it.
    StrCpy $R1 0
    ${DoWhile} $R1 < 300
      Sleep 100
      IntOp $R1 $R1 + 1
      ${If} $R1 == 50
      ${AndIfNot} ${FileExists} "$PLUGINSDIR\opened"
        ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
        ${ExitDo}
      ${EndIf}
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
