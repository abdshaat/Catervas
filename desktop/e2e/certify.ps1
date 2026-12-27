# Runs Microsoft's Windows App Certification Kit on the Store's package, and says what it found.
#
# Split the checks that need "Dependency information" (1 to 2 minutes) from the rest. A release runs the kit
# whole, so the report also shows any new test that a newer kit brings.
param([string]$package, [ValidateSet("all", "slow", "rest")][string]$part = "all")
$kit = "C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe"
if (-not (Test-Path $kit)) { Write-Output "The kit is not on this computer."; exit 1 }
# Every test that the kit's whole run makes of this package, by the number in its report ("INDEX").
$slow = 31, 46, 61, 62, 77, 91, 92
$rest = 2, 11, 45, 52, 53, 54, 55, 56, 57, 58, 63, 70, 86, 87, 89, 90
# The optional "Blocked executables" report flags Electron's own process calls on every run. Keep it in the
# full release report, where a change to its optional status still counts.
$releaseOnly = 88
$tests = switch ($part) { "slow" { $slow } "rest" { $rest } "all" { $slow + $rest + $releaseOnly } }
# The other half of the check already installs and removes this same package before its tests.
& (Join-Path $PSScriptRoot "store.ps1") $package -SignOnly:($part -eq "slow")
if ($LASTEXITCODE -ne 0) { exit 1 }
if ($part -ne "slow") { Get-AppxPackage -Name "*Catervas*" | Remove-AppxPackage }
$report = Join-Path (Get-Location) "store-check.xml"
& $kit reset
$only = if ($part -ne "all") { @("-testid", "[$($tests -join ',')]") } else { @() }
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
