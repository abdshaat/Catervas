# Starts an installed package as the Start menu does, with words for the program, and says its process number.
# The words come in APP_WORDS, because PowerShell takes one that starts with a dash for a switch of its own.
param([string]$name)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager {
  void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string name, [MarshalAs(UnmanagedType.LPWStr)] string words, int options, out uint pid);
}
[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class ApplicationActivationManager { }
public static class Start {
  public static uint It(string name, string words) {
    uint pid; ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(name, words, 0, out pid); return pid;
  }
}
"@
[Start]::It($name, $env:APP_WORDS)
