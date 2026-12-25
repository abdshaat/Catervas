# Runs Microsoft's Windows App Certification Kit on the Store's package, and says what it found.
#
# With -quick, the kit gets the numbers of its tests. It then makes every test of the list below, and leaves out one step
# that is no test: it gathers "Dependency information", which has no result in the report and takes 2 of the 3 minutes.
# A release does without -quick, so a test that a newer kit brings is never missed there.
param([string]$package, [switch]$quick)
$kit = "C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe"
if (-not (Test-Path $kit)) { Write-Output "The kit is not on this computer."; exit 1 }
# Every test that the kit's whole run makes of this package, by the number in its report ("INDEX").
$tests = 2, 11, 31, 45, 46, 52, 53, 54, 55, 56, 57, 58, 61, 62, 63, 70, 77, 86, 87, 88, 89, 90, 91, 92
& (Join-Path $PSScriptRoot "store.ps1") $package
Get-AppxPackage -Name "*Catervas*" | Remove-AppxPackage
$report = Join-Path (Get-Location) "store-check.xml"
& $kit reset
$only = if ($quick) { @("-testid", "[$($tests -join ',')]") } else { @() }
& $kit test -appxpackagepath (Join-Path $env:TEMP "catervas-store-test.appx") -reportoutputpath $report @only
if (-not (Test-Path $report)) { Write-Output "The kit made no report."; exit 1 }
[xml]$found = Get-Content $report
Write-Output "Overall: $($found.REPORT.OVERALL_RESULT)"
$failed = 0
$made = @()
foreach ($test in $found.SelectNodes("//TEST")) {
  $made += [int]$test.INDEX
  $result = $test.RESULT.InnerText.Trim()
  $optional = $test.OPTIONAL -eq "TRUE"
  Write-Output ("{0,-8} {1,3} {2}{3}" -f $result, $test.INDEX, $test.NAME, $(if ($optional) { " (optional)" } else { "" }))
  if ($result -ne "PASS") {
    foreach ($message in $test.SelectNodes("MESSAGES/MESSAGE")) { Write-Output "         $($message.TEXT)" }
    if ($result -eq "FAIL" -and -not $optional) { $failed++ }
  }
}
# A test that did not run is no test that passed. A whole run also shows when the list above is too short.
$missing = @($tests | Where-Object { $_ -notin $made })
$new = @($made | Where-Object { $_ -notin $tests })
if ($missing) { Write-Output "The kit did not make these tests: $($missing -join ', ')"; $failed++ }
if ($new) { Write-Output "The kit made tests that the list in certify.ps1 does not have. Add them: $($new -join ', ')"; $failed++ }
exit $failed
