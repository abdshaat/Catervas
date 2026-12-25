# A fresh Linux system on GitHub's Windows computer, with a person called Ada and a stand-in for the model.
param([switch]$once)
$env:WSL_UTF8 = "1"
$system = "Ubuntu-24.04"

if ($once) {
  wsl --install $system --no-launch --web-download
  wsl -d $system -u root --exec sh -c "useradd -m -s /bin/bash ada; printf '[user]\ndefault=ada\n[boot]\nsystemd=true\n' > /etc/wsl.conf"
  wsl --terminate $system
  $here = (wsl -d $system --exec wslpath -a ($PSScriptRoot -replace '\\', '/')).Trim()
  wsl -d $system -u root --exec bash "$here/linux/prepare.sh"
  if ($LASTEXITCODE -ne 0) { exit 1 }
  exit 0
}

# It takes about a minute. On 25 December 2026 it once stood still for the rest of the job, so each try has a limit.
foreach ($try in 1..3) {
  $child = Start-Process pwsh -ArgumentList "-NoProfile -File `"$PSCommandPath`" -once" -NoNewWindow -PassThru
  # Without this line, PowerShell forgets how the command ended.
  $null = $child.Handle
  if ($child.WaitForExit(150000)) {
    if ($child.ExitCode -eq 0) { exit 0 }
    Write-Output "Try $try ended with $($child.ExitCode)."
  } else {
    Write-Output "Try $try stood still."
    taskkill /T /F /PID $child.Id
  }
  wsl --shutdown
  wsl --unregister $system
}
exit 1
