# Installs the Store's package on this computer, as a test. The Store signs a package itself. Here a certificate of the
# test's own does it, and this computer trusts it until it is thrown away. The last line is the name to start it by.
param([string]$package, [switch]$SignOnly)
$ErrorActionPreference = "Stop"
$copy = Join-Path $env:TEMP "catervas-store-test.appx"
Copy-Item $package $copy -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($copy)
$reader = New-Object IO.StreamReader($zip.GetEntry("AppxManifest.xml").Open())
[xml]$manifest = $reader.ReadToEnd()
$reader.Close(); $zip.Dispose()
$subject = $manifest.Package.Identity.Publisher
$certificate = New-SelfSignedCertificate -Type Custom -Subject $subject -KeyUsage DigitalSignature -FriendlyName "Catervas test" -CertStoreLocation "Cert:\CurrentUser\My" -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
$file = Join-Path $env:TEMP "catervas-test.cer"
Export-Certificate -Cert $certificate -FilePath $file | Out-Null
Import-Certificate -FilePath $file -CertStoreLocation "Cert:\LocalMachine\TrustedPeople" | Out-Null
$signtool = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1
& $signtool.FullName sign /fd SHA256 /sha1 $certificate.Thumbprint $copy
if ($LASTEXITCODE -ne 0) { exit 1 }
if ($SignOnly) { return }
Add-AppxPackage -Path $copy
$installed = Get-AppxPackage -Name $manifest.Package.Identity.Name
Write-Output "$($installed.PackageFamilyName)!$($manifest.Package.Applications.Application.Id)"
