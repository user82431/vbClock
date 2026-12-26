#Requires -Version 7.0
<#
.SYNOPSIS
Builds dist\vbClock-<version>-x64.msix from the built Windows app.

.DESCRIPTION
Creates a full-trust (runFullTrust) x64 MSIX for Microsoft Store submission or
local sideloading. The package contains the same payload as the Inno Setup
installer minus the runtime bootstrapper: vbClock.exe, the WebView2 SDK DLLs,
app\, licenses\, LICENSE, README.md and THIRD-PARTY-NOTICES.md, plus the MSIX
logo assets. vbClock writes user data under %LOCALAPPDATA%\vbClock, so the
read-only package install location is fine.

Microsoft Store: upload the unsigned package to Partner Center; the Store signs
it during certification. Use -Store with the reserved identity values from
Partner Center (Product management > App identity). The version comes from
VERSION (major.minor.patch -> major.minor.patch.0); Store packages need a
non-zero major version and revision 0.

Local sideloading: sign with a trusted certificate using either
-PfxPath [/PfxPassword] or -CertificateThumbprint (signtool.exe is required).

Requires the Windows 10/11 SDK (makeappx.exe; signtool.exe when signing).

.PARAMETER Version
Application version (defaults to the root VERSION file). Accepts
major.minor.patch or major.minor.patch.0. Must match vbClock.exe's file version.

.PARAMETER Store
Validate Microsoft Store requirements: require -IdentityName and -Publisher,
a non-zero major version and revision 0.

.PARAMETER IdentityName
MSIX Identity Name (Partner Center "Package/Identity/Name"). Defaults to the
placeholder in AppxManifest.xml.

.PARAMETER Publisher
MSIX Identity Publisher (Partner Center "Package/Identity/Publisher", e.g.
"CN=..."). Defaults to the placeholder in AppxManifest.xml.

.PARAMETER PublisherDisplayName
Publisher display name shown in the Store/package properties.

.PARAMETER MakeAppxPath
Path to makeappx.exe when it is not on PATH or in a standard Windows SDK folder.

.PARAMETER SignToolPath
Path to signtool.exe when it is not on PATH or in a standard Windows SDK folder.

.PARAMETER CertificateThumbprint
Thumbprint of a code-signing certificate for local sideloading.

.PARAMETER PfxPath
PFX file with a code-signing certificate for local sideloading.

.PARAMETER PfxPassword
Password for -PfxPath (omit for a passwordless PFX).

.PARAMETER TimestampUrl
RFC 3161 timestamp server used when signing; pass an empty string to skip
timestamping (for example for an offline test certificate).

.PARAMETER OutputPath
Output .msix path. Defaults to dist\vbClock-<version>-x64.msix.

.PARAMETER SkipBuild
Reuse an existing vbClock.exe and WebView2 DLLs from the repository root.
#>
[CmdletBinding()]
param(
    [string]$Version = '',
    [switch]$Store,
    [string]$IdentityName = '',
    [string]$Publisher = '',
    [string]$PublisherDisplayName = '',
    [string]$MakeAppxPath = '',
    [string]$SignToolPath = '',
    [string]$CertificateThumbprint = '',
    [string]$PfxPath = '',
    [string]$PfxPassword = '',
    [string]$TimestampUrl = 'http://timestamp.digicert.com',
    [string]$OutputPath = '',
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$scriptDir = $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $scriptDir)
$distDir = Join-Path $root 'dist'
$stageDir = Join-Path $root '.build\msix\stage'

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

function Find-SdkTool([string]$Name, [string]$ExplicitPath) {
    if ($ExplicitPath) {
        if (-not (Test-Path -LiteralPath $ExplicitPath)) {
            throw "$Name not found at $ExplicitPath"
        }
        return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }
    $command = Get-Command $Name -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }
    $bases = @()
    if (${env:ProgramFiles(x86)}) {
        $bases += (Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin')
    }
    if ($env:ProgramFiles) {
        $bases += (Join-Path $env:ProgramFiles 'Windows Kits\10\bin')
    }
    foreach ($base in $bases) {
        if (-not (Test-Path -LiteralPath $base)) { continue }
        $versions = Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending
        foreach ($versionDir in $versions) {
            $candidate = Join-Path $versionDir.FullName "x64\$Name"
            if (Test-Path -LiteralPath $candidate) {
                return $candidate
            }
        }
    }
    throw "$Name was not found. Install the Windows 10/11 SDK or pass -MakeAppxPath / -SignToolPath."
}

function Get-RelativeFileMap([string]$Directory) {
    $base = (Get-Item -LiteralPath $Directory).FullName.TrimEnd('\')
    $map = @{}
    foreach ($file in Get-ChildItem -LiteralPath $base -Recurse -File) {
        $relative = $file.FullName.Substring($base.Length + 1)
        $map[$relative] = $file.FullName
    }
    return $map
}

function Set-AttributeValue([string]$Element, [string]$Attribute, [string]$Value) {
    $match = [regex]::Match($Element, "\b$Attribute=`"([^`"]*)`"")
    if (-not $match.Success) {
        throw "Attribute $Attribute not found in manifest element."
    }
    $escaped = [System.Security.SecurityElement]::Escape($Value)
    return $Element.Replace($match.Value, "$Attribute=`"$escaped`"")
}

# Resolve and validate the version. VERSION uses major.minor.patch; MSIX
# packages always use four parts (revision 0).
if (-not $Version) {
    $Version = (Get-Content -LiteralPath (Join-Path $root 'VERSION') -Raw).Trim()
}
$Version = $Version.Trim()
if ($Version -notmatch '^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$') {
    throw "Version '$Version' must be major.minor.patch or major.minor.patch.0."
}
$versionParts = @([int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
if ($null -ne $Matches[4] -and [int]$Matches[4] -ne 0) {
    throw "Version '$Version' has a non-zero revision. The MSIX revision must be 0."
}
$packageVersion = $versionParts -join '.'
$msixVersion = "$packageVersion.0"

if ($Store) {
    if (-not $IdentityName -or -not $Publisher) {
        throw 'Store mode requires -IdentityName and -Publisher from Partner Center (Product management > App identity).'
    }
    if ($versionParts[0] -eq 0) {
        throw "Microsoft Store packages need a version whose major part is not 0; pass a version such as 1.0.0."
    }
}
if ($PfxPath -and $CertificateThumbprint) {
    throw 'Pass either -PfxPath or -CertificateThumbprint, not both.'
}

$makeappx = Find-SdkTool 'makeappx.exe' $MakeAppxPath

Write-Host "Building vbClock $packageVersion MSIX..."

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
if ($fileVersion -ne $msixVersion) {
    throw "vbClock.exe file version is $fileVersion, expected $msixVersion. Bump src\AssemblyInfo.cs or rebuild."
}

$assetsDir = Join-Path $scriptDir 'Assets'
foreach ($asset in @(
    'StoreLogo.png',
    'Square44x44Logo.png',
    'Square150x150Logo.png',
    'Square310x310Logo.png',
    'Wide310x150Logo.png',
    'SplashScreen.png'
)) {
    if (-not (Test-Path -LiteralPath (Join-Path $assetsDir $asset))) {
        throw "Missing MSIX asset Assets\$asset. Run packaging\msix\make-assets.ps1."
    }
}

# Stage exactly the files that ship in the MSIX.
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
Copy-Item -LiteralPath $assetsDir -Destination (Join-Path $stageDir 'Assets') -Recurse -Force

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
    if ((Get-Sha256 $sourceFiles[$relative]) -ne (Get-Sha256 $stagedFiles[$relative])) {
        throw "Staged app file differs from source: app\$relative"
    }
}

# Materialise AppxManifest.xml with the requested identity and version.
$manifestText = Get-Content -LiteralPath (Join-Path $scriptDir 'AppxManifest.xml') -Raw
$identityMatch = [regex]::Match($manifestText, '<Identity\b[^>]*?/>')
if (-not $identityMatch.Success) {
    throw 'Identity element not found in AppxManifest.xml.'
}
$identity = $identityMatch.Value
if ($IdentityName) { $identity = Set-AttributeValue $identity 'Name' $IdentityName }
if ($Publisher) { $identity = Set-AttributeValue $identity 'Publisher' $Publisher }
$identity = Set-AttributeValue $identity 'Version' $msixVersion
$manifestText = $manifestText.Replace($identityMatch.Value, $identity)
if ($PublisherDisplayName) {
    $publisherMatch = [regex]::Match($manifestText, '<PublisherDisplayName>.*?</PublisherDisplayName>')
    if (-not $publisherMatch.Success) {
        throw 'PublisherDisplayName element not found in AppxManifest.xml.'
    }
    $escapedPublisher = [System.Security.SecurityElement]::Escape($PublisherDisplayName)
    $manifestText = $manifestText.Replace($publisherMatch.Value, "<PublisherDisplayName>$escapedPublisher</PublisherDisplayName>")
}
try {
    [xml]$manifestText | Out-Null
} catch {
    throw "Generated AppxManifest.xml is not valid XML: $($_.Exception.Message)"
}

# Every logo/image path referenced by the manifest must exist in the package.
$assetRefs = @()
foreach ($match in [regex]::Matches($manifestText, '(?:Logo|Image)="([^"]+)"')) {
    $assetRefs += $match.Groups[1].Value
}
foreach ($match in [regex]::Matches($manifestText, '<Logo>([^<]+)</Logo>')) {
    $assetRefs += $match.Groups[1].Value
}
foreach ($ref in ($assetRefs | Sort-Object -Unique)) {
    $relative = $ref.Replace('/', '\')
    if (-not (Test-Path -LiteralPath (Join-Path $stageDir $relative))) {
        throw "AppxManifest.xml references a missing package file: $ref"
    }
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $stageDir 'AppxManifest.xml'), $manifestText, $utf8NoBom)

if (-not $OutputPath) {
    $OutputPath = Join-Path $distDir "vbClock-$packageVersion-x64.msix"
} elseif (-not [System.IO.Path]::IsPathRooted($OutputPath)) {
    $OutputPath = Join-Path $root $OutputPath
}
$outputDir = Split-Path -Parent $OutputPath
if ($outputDir) {
    New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
}
Remove-Item -LiteralPath $OutputPath -Force -ErrorAction SilentlyContinue

Write-Host "Packing with makeappx: $makeappx"
& $makeappx pack /d $stageDir /p $OutputPath /o
if ($LASTEXITCODE -ne 0) {
    throw "makeappx pack failed with exit code $LASTEXITCODE"
}
if (-not (Test-Path -LiteralPath $OutputPath)) {
    throw "MSIX package was not produced at $OutputPath"
}

if ($PfxPath -or $CertificateThumbprint) {
    $signtool = Find-SdkTool 'signtool.exe' $SignToolPath
    $signArgs = @('sign', '/fd', 'SHA256')
    if ($TimestampUrl) {
        $signArgs += @('/tr', $TimestampUrl, '/td', 'SHA256')
    }
    if ($PfxPath) {
        if (-not (Test-Path -LiteralPath $PfxPath)) {
            throw "PFX certificate not found at $PfxPath"
        }
        $resolvedPfx = (Resolve-Path -LiteralPath $PfxPath).Path
        $signArgs += @('/f', $resolvedPfx)
        if ($PfxPassword) {
            $signArgs += @('/p', $PfxPassword)
        }
    } else {
        $signArgs += @('/sha1', $CertificateThumbprint)
    }
    $signArgs += $OutputPath
    Write-Host "Signing with signtool: $signtool"
    & $signtool @signArgs
    if ($LASTEXITCODE -ne 0) {
        throw "signtool failed with exit code $LASTEXITCODE"
    }
} else {
    Write-Host 'MSIX not signed: Microsoft Store signs submissions; pass -PfxPath or -CertificateThumbprint for local sideloading.'
}

$package = Get-Item -LiteralPath $OutputPath
$packageHash = Get-Sha256 $OutputPath
Write-Host ''
Write-Host "Built $($package.FullName)"
Write-Host ("Size: {0:N0} bytes ({1:N1} MB)" -f $package.Length, ($package.Length / 1MB))
Write-Host ("Version: {0}  Architecture: x64  Identity: {1}" -f $msixVersion, ($(if ($IdentityName) { $IdentityName } else { 'manifest default' })))
Write-Host "SHA-256: $packageHash"
