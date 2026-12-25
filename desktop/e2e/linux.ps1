# A fresh Linux system on GitHub's Windows computer, with a person called Ada and a stand-in for the model.
$env:WSL_UTF8 = "1"
$system = "Ubuntu-24.04"
# The list of systems is a file on the internet, which sometimes answers "Service unavailable" for a moment.
foreach ($try in 1..3) {
  wsl --install $system --no-launch --web-download
  if ($LASTEXITCODE -eq 0) { break }
  Write-Output "Try $try to install $system ended with $LASTEXITCODE."
  Start-Sleep 5
}
wsl -d $system -u root --exec sh -c "useradd -m -s /bin/bash ada; printf '[user]\ndefault=ada\n[boot]\nsystemd=true\n' > /etc/wsl.conf"
wsl --terminate $system
$here = (wsl -d $system --exec wslpath -a ($PSScriptRoot -replace '\\', '/')).Trim()
wsl -d $system -u root --exec bash "$here/linux/prepare.sh"
if ($LASTEXITCODE -ne 0) { exit 1 }
exit 0
