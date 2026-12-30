[CmdletBinding()]
param(
    [switch]$RemoveCert,
    [string]$Publisher = "CN=Luremo Dev"
)

$ErrorActionPreference = "Stop"

$Pkg = Get-AppxPackage -Name "Luremo.ContextMenu" -ErrorAction SilentlyContinue
if ($Pkg) {
    Write-Host "Removing sparse package $($Pkg.PackageFullName)..." -ForegroundColor Cyan
    Remove-AppxPackage -Package $Pkg.PackageFullName
}

Remove-Item -Path "HKCU:\Software\Classes\*\shell\Luremo" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -Path "HKCU:\Software\Classes\Directory\Background\shell\Luremo" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -Path "HKCU:\Software\Classes\Directory\shell\Luremo" -Recurse -Force -ErrorAction SilentlyContinue

if ($RemoveCert) {
    $MyCerts = Get-ChildItem -Path "Cert:\CurrentUser\My" -CodeSigningCert -ErrorAction SilentlyContinue |
        Where-Object { $_.Subject -eq $Publisher }
    foreach ($c in $MyCerts) {
        Remove-Item -Path "Cert:\CurrentUser\My\$($c.Thumbprint)" -Force -ErrorAction SilentlyContinue
    }
    $Trusted = Get-ChildItem -Path "Cert:\LocalMachine\TrustedPeople" -ErrorAction SilentlyContinue |
        Where-Object { $_.Subject -eq $Publisher }
    if ($Trusted) {
        $DelCmd = ($Trusted | ForEach-Object { "Remove-Item -Path 'Cert:\LocalMachine\TrustedPeople\$($_.Thumbprint)' -Force -ErrorAction SilentlyContinue" }) -join "; "
        Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList "-NoProfile", "-Command", $DelCmd
    }
}

Write-Host "Uninstalled 'Open in Luremo' context menu entries." -ForegroundColor Green
