# Runs Microsoft's Windows App Certification Kit on the Store's package, and says what it found.
param([string]$package)
$kit = "C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe"
if (-not (Test-Path $kit)) { Write-Output "The kit is not on this computer."; exit 1 }
& (Join-Path $PSScriptRoot "store.ps1") $package
Get-AppxPackage -Name "*Catervas*" | Remove-AppxPackage
$report = Join-Path (Get-Location) "store-check.xml"
& $kit reset
& $kit test -appxpackagepath (Join-Path $env:TEMP "catervas-store-test.appx") -reportoutputpath $report
if (-not (Test-Path $report)) { Write-Output "The kit made no report."; exit 1 }
[xml]$found = Get-Content $report
Write-Output "Overall: $($found.REPORT.OVERALL_RESULT)"
$failed = 0
foreach ($test in $found.SelectNodes("//TEST")) {
  $result = $test.RESULT.InnerText.Trim()
  $optional = $test.OPTIONAL -eq "TRUE"
  Write-Output ("{0,-8} {1}{2}" -f $result, $test.NAME, $(if ($optional) { " (optional)" } else { "" }))
  if ($result -ne "PASS") {
    foreach ($message in $test.SelectNodes("MESSAGES/MESSAGE")) { Write-Output "         $($message.TEXT)" }
    if ($result -eq "FAIL" -and -not $optional) { $failed++ }
  }
}
exit $failed
