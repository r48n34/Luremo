[CmdletBinding()]
param(
    [string]$ExeDir = "",
    [string]$CertPath = "",
    [string]$CertPassword = "",
    [string]$Publisher = "CN=Luremo Dev",
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$ShellExtDir = Join-Path $RepoRoot "src-tauri\shell-ext"
$IconsDir = Join-Path $RepoRoot "src-tauri\icons"

if (-not $ExeDir) {
    $ExeDir = Join-Path $RepoRoot "src-tauri\target\release"
}
$ExeDir = (Resolve-Path $ExeDir).Path

$ExeFile = Join-Path $ExeDir "luremo.exe"
if (-not (Test-Path $ExeFile)) {
    $AltExe = Join-Path $ExeDir "Luremo.exe"
    if (Test-Path $AltExe) {
        $ExeFile = $AltExe
    } else {
        throw "Could not find luremo.exe in '$ExeDir'. Run 'bun run tauri build' first or pass -ExeDir."
    }
}

# Locate Windows SDK tools (makeappx.exe / signtool.exe)
function Find-SdkTool([string]$Name) {
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $kitsRoot = "C:\Program Files (x86)\Windows Kits\10\bin"
    if (Test-Path $kitsRoot) {
        $hit = Get-ChildItem -Path $kitsRoot -Recurse -Filter $Name -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\x64\\' } |
            Sort-Object FullName -Descending |
            Select-Object -First 1
        if ($hit) { return $hit.FullName }
    }
    throw "Could not find $Name. Install the Windows 10/11 SDK."
}

$MakeAppx = Find-SdkTool "makeappx.exe"
$SignTool = Find-SdkTool "signtool.exe"

# 1. Build shell extension DLL
if (-not $SkipBuild) {
    Write-Host "Building luremo_shell_ext.dll (release)..." -ForegroundColor Cyan
    cargo build --release --manifest-path (Join-Path $ShellExtDir "Cargo.toml")
    if ($LASTEXITCODE -ne 0) { throw "Failed to build luremo_shell_ext.dll" }
}

$BuiltDll = Join-Path $ShellExtDir "target\release\luremo_shell_ext.dll"
if (-not (Test-Path $BuiltDll)) {
    throw "Built DLL not found at '$BuiltDll'."
}

# 2. Stage sparse MSIX layout
$StageDir = Join-Path $RepoRoot "src-tauri\target\context-menu-pkg"
$AssetsDir = Join-Path $StageDir "Assets"
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Force -Path $AssetsDir | Out-Null

$ManifestContent = Get-Content (Join-Path $ShellExtDir "AppxManifest.xml") -Raw
$ManifestContent = $ManifestContent -replace 'Publisher="CN=Luremo Dev"', "Publisher=`"$Publisher`""
Set-Content -Path (Join-Path $StageDir "AppxManifest.xml") -Value $ManifestContent -Encoding UTF8

# Reuse existing Luremo PNG icons for package tile assets
Copy-Item (Join-Path $IconsDir "128x128.png") (Join-Path $AssetsDir "Square150x150Logo.png") -Force
Copy-Item (Join-Path $IconsDir "128x128.png") (Join-Path $AssetsDir "StoreLogo.png") -Force
Copy-Item (Join-Path $IconsDir "32x32.png") (Join-Path $AssetsDir "Square44x44Logo.png") -Force

# 3. Pack sparse MSIX
$MsixOut = Join-Path $ExeDir "luremo-context-menu.msix"
Write-Host "Packing sparse MSIX -> $MsixOut" -ForegroundColor Cyan
& $MakeAppx pack /o /nv /d $StageDir /p $MsixOut
if ($LASTEXITCODE -ne 0) { throw "makeappx.exe failed" }

# 4. Copy DLL next to luremo.exe
Copy-Item $BuiltDll (Join-Path $ExeDir "luremo_shell_ext.dll") -Force

# 5. Sign sparse MSIX
if ($CertPath) {
    $SignArgs = @("sign", "/fd", "SHA256", "/f", $CertPath)
    if ($CertPassword) { $SignArgs += @("/p", $CertPassword) }
    $SignArgs += $MsixOut
    & $SignTool @SignArgs
    if ($LASTEXITCODE -ne 0) { throw "signtool.exe failed" }
} else {
    Write-Host "Creating/reusing local self-signed dev certificate ($Publisher)..." -ForegroundColor Cyan
    $Cert = Get-ChildItem -Path "Cert:\CurrentUser\My" -CodeSigningCert -ErrorAction SilentlyContinue |
        Where-Object { $_.Subject -eq $Publisher -and $_.NotAfter -gt (Get-Date) } |
        Select-Object -First 1
    if (-not $Cert) {
        $Cert = New-SelfSignedCertificate `
            -Type Custom `
            -Subject $Publisher `
            -KeyUsage DigitalSignature `
            -FriendlyName "Luremo Context Menu Dev Cert" `
            -CertStoreLocation "Cert:\CurrentUser\My" `
            -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
    }

    # Ensure public cert is trusted in LocalMachine\TrustedPeople (requires one-time UAC)
    $Thumb = $Cert.Thumbprint
    $Trusted = Get-ChildItem -Path "Cert:\LocalMachine\TrustedPeople" -ErrorAction SilentlyContinue |
        Where-Object { $_.Thumbprint -eq $Thumb }
    if (-not $Trusted) {
        $CerFile = Join-Path $StageDir "luremo-dev.cer"
        Export-Certificate -Cert $Cert -FilePath $CerFile -Force | Out-Null
        Write-Host "Requesting one-time elevation to trust the local signing certificate..." -ForegroundColor Yellow
        $ImportCmd = "Import-Certificate -FilePath '$CerFile' -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null"
        Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList "-NoProfile", "-Command", $ImportCmd
    }

    & $SignTool sign /fd SHA256 /sha1 $Thumb $MsixOut
    if ($LASTEXITCODE -ne 0) { throw "signtool.exe failed to sign with dev cert" }
}

# 6. Register sparse MSIX package with ExternalLocation pointing to ExeDir
Write-Host "Registering Luremo.ContextMenu sparse package..." -ForegroundColor Cyan
$Existing = Get-AppxPackage -Name "Luremo.ContextMenu" -ErrorAction SilentlyContinue
if ($Existing) {
    Remove-AppxPackage -Package $Existing.PackageFullName
}
Add-AppxPackage -Path $MsixOut -ExternalLocation $ExeDir

# Remove legacy HKCU entries so Windows 11 doesn't show duplicate verbs in classic menu
Remove-Item -Path "HKCU:\Software\Classes\Directory\Background\shell\Luremo" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -Path "HKCU:\Software\Classes\Directory\shell\Luremo" -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "Done! 'Open in Luremo' is now registered for Windows 11 File Explorer." -ForegroundColor Green
