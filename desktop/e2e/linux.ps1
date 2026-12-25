# A fresh Linux system on GitHub's Windows computer, with a person called Ada and a stand-in for the model.
$env:WSL_UTF8 = "1"
$system = "Ubuntu-24.04"
# The list of systems is a file on the internet. It sometimes answers "Service unavailable (503)", once for longer than
# 16 seconds, and then nothing is installed. So there are 9 tries in about 2 minutes.
foreach ($try in 1..9) {
  wsl --install $system --no-launch --web-download
  if ($LASTEXITCODE -eq 0) { break }
  Write-Output "Try $try to install $system ended with $LASTEXITCODE."
  if ($try -eq 9) { exit 1 }
  Start-Sleep 15
}
wsl -d $system -u root --exec sh -c "useradd -m -s /bin/bash ada; printf '[user]\ndefault=ada\n[boot]\nsystemd=true\n' > /etc/wsl.conf"
wsl --terminate $system
$here = (wsl -d $system --exec wslpath -a ($PSScriptRoot -replace '\\', '/')).Trim()
wsl -d $system -u root --exec bash "$here/linux/prepare.sh"
if ($LASTEXITCODE -ne 0) { exit 1 }
exit 0
