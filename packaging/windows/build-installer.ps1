#Requires -Version 7.0
<#
.SYNOPSIS
Builds vbClock.exe and packages dist\vbClock-Setup.exe with Inno Setup 6.

.DESCRIPTION
The installer embeds Microsoft's official Evergreen Standalone Installer for
the WebView2 Runtime (x64) so installation works offline. The runtime download
is verified by Microsoft Authenticode signature and a SHA-256 lock in
runtime.lock.json. Microsoft periodically refreshes the Evergreen standalone
installer; if its hash changes, review the new Microsoft-signed file and run
this script with -UpdateRuntimeLock to record the new hash.

.PARAMETER Version
Application version (defaults to the root VERSION file).

.PARAMETER ISCCPath
Path to Inno Setup's ISCC.exe when it is not installed in a standard location.

.PARAMETER RuntimeInstallerPath
Use an already-downloaded WebView2 Runtime standalone installer (x64).

.PARAMETER UpdateRuntimeLock
Verify the runtime installer's Microsoft signature and write its SHA-256 and
size to runtime.lock.json, then continue building.

.PARAMETER SkipBuild
Reuse an existing vbClock.exe and WebView2 DLLs from the repository root.
#>
[CmdletBinding()]
param(
    [string]$Version = '',
    [string]$ISCCPath = '',
    [string]$RuntimeInstallerPath = '',
    [switch]$UpdateRuntimeLock,
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$scriptDir = $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $scriptDir)
$issPath = Join-Path $scriptDir 'vbClock.iss'
$lockPath = Join-Path $scriptDir 'runtime.lock.json'
$distDir = Join-Path $root 'dist'
$stageDir = Join-Path $root '.build\installer\stage'
$runtimeDir = Join-Path $root '.build\runtime'
$runtimeName = 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
$runtimeUrl = 'https://go.microsoft.com/fwlink/?linkid=2124701'

if (-not $Version) {
    $Version = (Get-Content (Join-Path $root 'VERSION') -Raw).Trim()
}
if ($Version -notmatch '^\d+\.\d+\.\d+$') {
    throw "Version '$Version' is not in major.minor.patch form."
}
$assemblyVersion = "$Version.0"

function Get-Sha256([string]$Path) {
    return (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

function Assert-MicrosoftSignature([string]$Path) {
    $signature = Get-AuthenticodeSignature -FilePath $Path
    if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate) {
        throw "WebView2 Runtime installer signature is not valid (status: $($signature.Status))."
    }
    $subject = $signature.SignerCertificate.Subject
    if ($subject -notmatch 'CN=Microsoft Corporation' -or $subject -notmatch 'O=Microsoft Corporation') {
        throw "WebView2 Runtime installer is not signed by Microsoft Corporation. Signer: $subject"
    }
    return $signature
}

function Get-RuntimeInstaller([string]$Path) {
    if ($Path) {
        if (-not (Test-Path -LiteralPath $Path)) {
            throw "Runtime installer not found at $Path"
        }
        return (Resolve-Path -LiteralPath $Path).Path
    }

    $target = Join-Path $runtimeDir $runtimeName
    if (Test-Path -LiteralPath $target) {
        return $target
    }

    New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
    $partial = "$target.part"
    Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue
    Write-Host "Downloading the Microsoft Edge WebView2 Runtime standalone installer (x64)..."
    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curl) {
        & $curl.Source -sSL --fail --retry 3 --max-time 900 -o $partial $runtimeUrl
        if ($LASTEXITCODE -ne 0) {
            throw "Downloading the WebView2 Runtime installer failed (curl exit code $LASTEXITCODE)."
        }
    } else {
        Invoke-WebRequest -Uri $runtimeUrl -OutFile $partial -UseBasicParsing -TimeoutSec 900
    }
    Move-Item -LiteralPath $partial -Destination $target -Force
    return $target
}

function Assert-RuntimeAllowed([string]$Path, [bool]$UpdateLock) {
    $hash = Get-Sha256 $Path
    $size = (Get-Item -LiteralPath $Path).Length

    if ($UpdateLock) {
        $signature = Assert-MicrosoftSignature $Path
        $lock = [ordered]@{
            name = $runtimeName
            url = $runtimeUrl
            kind = 'Microsoft Edge WebView2 Evergreen Standalone Installer (x64)'
            size = $size
            sha256 = $hash
            signerSubject = $signature.SignerCertificate.Subject
            signerThumbprint = $signature.SignerCertificate.Thumbprint
            notAfter = $signature.SignerCertificate.NotAfter.ToUniversalTime().ToString('o')
            updatedAt = [DateTime]::UtcNow.ToString('o')
        }
        $lock | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $lockPath -Encoding utf8
        Write-Host "Updated runtime.lock.json"
    }

    if (-not (Test-Path -LiteralPath $lockPath)) {
        throw "runtime.lock.json is missing. Review the Microsoft-signed runtime installer and run this script with -UpdateRuntimeLock."
    }

    $expected = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
    if ($expected.sha256 -ne $hash -or [int64]$expected.size -ne $size) {
        throw @"
The WebView2 Runtime installer does not match runtime.lock.json.
  expected SHA-256: $($expected.sha256) ($($expected.size) bytes)
  actual SHA-256:   $hash ($size bytes)
Microsoft updates the Evergreen standalone installer over time. Review the new
Microsoft-signed file and run: pwsh -File packaging/windows/build-installer.ps1 -UpdateRuntimeLock
"@
    }

    $signature = Assert-MicrosoftSignature $Path
    if ($signature.SignerCertificate.Thumbprint -ne $expected.signerThumbprint) {
        Write-Warning 'The runtime installer is validly signed by Microsoft, but with a different signing certificate than runtime.lock.json records.'
    }
    Write-Host "WebView2 Runtime installer verified: $size bytes, SHA-256 $hash"
}

function Find-Iscc([string]$ExplicitPath) {
    $candidates = @()
    if ($ExplicitPath) { $candidates += $ExplicitPath }
    $command = Get-Command iscc.exe -ErrorAction SilentlyContinue
    if ($command) { $candidates += $command.Source }
    $candidates += @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Inno\ISCC.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
        (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe')
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    throw 'Inno Setup 6 (ISCC.exe) was not found. Install Inno Setup 6.7.4 or pass -ISCCPath.'
}

Write-Host "Building vbClock $Version..."

if (-not $SkipBuild) {
    & pwsh -NoProfile -File (Join-Path $root 'build.ps1')
    if ($LASTEXITCODE -ne 0) {
        throw "build.ps1 failed with exit code $LASTEXITCODE"
    }
}

$exePath = Join-Path $root 'vbClock.exe'
foreach ($required in @(
    $exePath,
    (Join-Path $root 'Microsoft.Web.WebView2.Core.dll'),
    (Join-Path $root 'Microsoft.Web.WebView2.WinForms.dll'),
    (Join-Path $root 'WebView2Loader.dll'),
    (Join-Path $root 'app\index.html')
)) {
    if (-not (Test-Path -LiteralPath $required)) {
        throw "Required build output is missing: $required"
    }
}

$fileVersion = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($exePath).FileVersion
if ($fileVersion -ne $assemblyVersion) {
    throw "vbClock.exe file version is $fileVersion, expected $assemblyVersion. Bump src\AssemblyInfo.cs or rebuild."
}

# Stage exactly the files that should ship in the installer.
if (Test-Path -LiteralPath $stageDir) {
    Remove-Item -LiteralPath $stageDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
foreach ($file in @(
    'vbClock.exe',
    'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll',
    'WebView2Loader.dll',
    'LICENSE',
    'README.md',
    'THIRD-PARTY-NOTICES.md'
)) {
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $stageDir $file) -Force
}
Copy-Item -LiteralPath (Join-Path $root 'app') -Destination (Join-Path $stageDir 'app') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root 'licenses') -Destination (Join-Path $stageDir 'licenses') -Recurse -Force

function Get-RelativeFileMap([string]$Directory) {
    $base = (Get-Item -LiteralPath $Directory).FullName.TrimEnd('\')
    $map = @{}
    foreach ($file in Get-ChildItem -LiteralPath $base -Recurse -File) {
        $relative = $file.FullName.Substring($base.Length + 1)
        $map[$relative] = $file.FullName
    }
    return $map
}

# Verify that the staged app matches the source app/ byte for byte.
$sourceApp = Join-Path $root 'app'
$stagedApp = Join-Path $stageDir 'app'
$sourceFiles = Get-RelativeFileMap $sourceApp
$stagedFiles = Get-RelativeFileMap $stagedApp
$missingFiles = @($sourceFiles.Keys | Where-Object { -not $stagedFiles.ContainsKey($_) } | Sort-Object)
$extraFiles = @($stagedFiles.Keys | Where-Object { -not $sourceFiles.ContainsKey($_) } | Sort-Object)
if (($missingFiles.Count -ne 0) -or ($extraFiles.Count -ne 0)) {
    throw "Staged app\ file list does not match the source app\ folder. Missing: [$($missingFiles -join ', ')] Extra: [$($extraFiles -join ', ')]"
}
foreach ($relative in $sourceFiles.Keys) {
    $sourceHash = Get-Sha256 $sourceFiles[$relative]
    $stagedHash = Get-Sha256 $stagedFiles[$relative]
    if ($sourceHash -ne $stagedHash) {
        throw "Staged app file differs from source: app\$relative"
    }
}

$runtimeInstaller = Get-RuntimeInstaller $RuntimeInstallerPath
Assert-RuntimeAllowed -Path $runtimeInstaller -UpdateLock $UpdateRuntimeLock.IsPresent

$iscc = Find-Iscc $ISCCPath
Write-Host "Using Inno Setup compiler: $iscc"

New-Item -ItemType Directory -Force -Path $distDir | Out-Null
$outputExe = Join-Path $distDir 'vbClock-Setup.exe'
Remove-Item -LiteralPath $outputExe -Force -ErrorAction SilentlyContinue

& $iscc "/DMyAppVersion=$Version" "/DStageDir=$stageDir" "/DRuntimeInstaller=$runtimeInstaller" $issPath
if ($LASTEXITCODE -ne 0) {
    throw "Inno Setup compilation failed with exit code $LASTEXITCODE"
}
if (-not (Test-Path -LiteralPath $outputExe)) {
    throw "Installer was not produced at $outputExe"
}

$installer = Get-Item -LiteralPath $outputExe
$installerHash = Get-Sha256 $outputExe
Write-Host ''
Write-Host "Built $($installer.FullName)"
Write-Host ("Size: {0:N0} bytes ({1:N1} MB)" -f $installer.Length, ($installer.Length / 1MB))
Write-Host "SHA-256: $installerHash"
