#Requires -Version 7.0
<#
.SYNOPSIS
Unpacks and verifies dist\vbClock-<version>-x64.msix, then smoke tests the
packaged app from the extracted package.

.DESCRIPTION
This is not an installation test: it uses makeappx.exe unpack to inspect the
actual MSIX payload, checks the manifest (full-trust Win32 entry point, x64,
runFullTrust, version), compares app\ against the source tree, then runs
vbClock.exe --smoke-test with temporary user data. That catches packaging
mistakes without needing a trusted signing certificate or changing the
machine's installed packages.

.PARAMETER PackagePath
MSIX to verify. Defaults to dist\vbClock-<version>-x64.msix.

.PARAMETER Version
Expected application version (defaults to the root VERSION file).

.PARAMETER MakeAppxPath
Path to makeappx.exe when it is not on PATH or in a standard Windows SDK folder.

.PARAMETER SkipSmokeTest
Only inspect the package contents; do not launch the extracted app.

.PARAMETER KeepExtracted
Keep the extracted package under .build\msix\verify for inspection.
#>
[CmdletBinding()]
param(
    [string]$PackagePath = '',
    [string]$Version = '',
    [string]$MakeAppxPath = '',
    [switch]$SkipSmokeTest,
    [switch]$KeepExtracted
)

$ErrorActionPreference = 'Stop'
$scriptDir = $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $scriptDir)
$verifyDir = Join-Path $root '.build\msix\verify'

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

function Find-MakeAppx([string]$ExplicitPath) {
    if ($ExplicitPath) {
        if (-not (Test-Path -LiteralPath $ExplicitPath)) {
            throw "makeappx.exe not found at $ExplicitPath"
        }
        return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }
    $command = Get-Command makeappx.exe -ErrorAction SilentlyContinue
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
            $candidate = Join-Path $versionDir.FullName 'x64\makeappx.exe'
            if (Test-Path -LiteralPath $candidate) {
                return $candidate
            }
        }
    }
    throw 'makeappx.exe was not found. Install the Windows 10/11 SDK or pass -MakeAppxPath.'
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

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) {
        throw "Assertion failed: $Message"
    }
}

if (-not $Version) {
    $Version = (Get-Content -LiteralPath (Join-Path $root 'VERSION') -Raw).Trim()
}
$Version = $Version.Trim()
if ($Version -notmatch '^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$') {
    throw "Version '$Version' must be major.minor.patch or major.minor.patch.0."
}
if ($null -ne $Matches[4] -and [int]$Matches[4] -ne 0) {
    throw "Version '$Version' has a non-zero revision. The MSIX revision must be 0."
}
$packageVersion = @([int]$Matches[1], [int]$Matches[2], [int]$Matches[3]) -join '.'
$msixVersion = "$packageVersion.0"

if (-not $PackagePath) {
    $PackagePath = Join-Path $root "dist\vbClock-$packageVersion-x64.msix"
}
if (-not (Test-Path -LiteralPath $PackagePath)) {
    throw "MSIX package not found at $PackagePath"
}
$PackagePath = (Resolve-Path -LiteralPath $PackagePath).Path

$makeappx = Find-MakeAppx $MakeAppxPath
$verifyParent = Split-Path -Parent $verifyDir
New-Item -ItemType Directory -Force -Path $verifyParent | Out-Null
if (Test-Path -LiteralPath $verifyDir) {
    Remove-Item -LiteralPath $verifyDir -Recurse -Force
}

try {
    & $makeappx unpack /p $PackagePath /d $verifyDir /o
    if ($LASTEXITCODE -ne 0) {
        throw "makeappx unpack failed with exit code $LASTEXITCODE"
    }

    # makeappx unpack does not extract [Content_Types].xml (it is package
    # metadata); AppxManifest.xml and AppxBlockMap.xml are enough here.
    $requiredFiles = @(
        'AppxManifest.xml',
        'AppxBlockMap.xml',
        'vbClock.exe',
        'Microsoft.Web.WebView2.Core.dll',
        'Microsoft.Web.WebView2.WinForms.dll',
        'WebView2Loader.dll',
        'app\index.html',
        'app\styles.css',
        'app\js\main.js',
        'app\js\updater.js',
        'app\js\desktop.js',
        'app\fonts\Lexend-400.ttf',
        'LICENSE',
        'README.md',
        'THIRD-PARTY-NOTICES.md',
        'licenses\Lexend-OFL.txt',
        'licenses\WebView2-LICENSE.txt',
        'licenses\WebView2-NOTICE.txt',
        'Assets\StoreLogo.png',
        'Assets\Square44x44Logo.png',
        'Assets\Square150x150Logo.png',
        'Assets\Square310x310Logo.png',
        'Assets\Wide310x150Logo.png',
        'Assets\SplashScreen.png'
    )
    foreach ($relative in $requiredFiles) {
        Assert-True (Test-Path -LiteralPath (Join-Path $verifyDir $relative)) "package file is missing: $relative"
    }

    [xml]$manifest = Get-Content -LiteralPath (Join-Path $verifyDir 'AppxManifest.xml') -Raw
    $ns = New-Object System.Xml.XmlNamespaceManager($manifest.NameTable)
    $ns.AddNamespace('f', 'http://schemas.microsoft.com/appx/manifest/foundation/windows10')
    $ns.AddNamespace('rescap', 'http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities')

    $identity = $manifest.SelectSingleNode('/f:Package/f:Identity', $ns)
    Assert-True ($null -ne $identity) 'AppxManifest.xml has no Identity element'
    Assert-True ($identity.ProcessorArchitecture -eq 'x64') "unexpected architecture: $($identity.ProcessorArchitecture)"
    Assert-True ($identity.Version -eq $msixVersion) "manifest version is $($identity.Version), expected $msixVersion"
    Assert-True (-not [string]::IsNullOrWhiteSpace($identity.Name)) 'Identity Name is empty'
    Assert-True (-not [string]::IsNullOrWhiteSpace($identity.Publisher)) 'Identity Publisher is empty'

    $application = $manifest.SelectSingleNode('/f:Package/f:Applications/f:Application', $ns)
    Assert-True ($null -ne $application) 'AppxManifest.xml has no Application element'
    Assert-True ($application.EntryPoint -eq 'Windows.FullTrustApplication') "unexpected EntryPoint: $($application.EntryPoint)"
    Assert-True ($application.Executable -eq 'vbClock.exe') "unexpected Executable: $($application.Executable)"

    $capability = $manifest.SelectSingleNode('/f:Package/f:Capabilities/rescap:Capability[@Name="runFullTrust"]', $ns)
    Assert-True ($null -ne $capability) 'runFullTrust capability is missing'

    $sourceFiles = Get-RelativeFileMap (Join-Path $root 'app')
    $packagedFiles = Get-RelativeFileMap (Join-Path $verifyDir 'app')
    $missingFiles = @($sourceFiles.Keys | Where-Object { -not $packagedFiles.ContainsKey($_) } | Sort-Object)
    $extraFiles = @($packagedFiles.Keys | Where-Object { -not $sourceFiles.ContainsKey($_) } | Sort-Object)
    Assert-True (($missingFiles.Count -eq 0) -and ($extraFiles.Count -eq 0)) ("packaged app\ file list differs from the source app\ folder. Missing: [$($missingFiles -join ', ')] Extra: [$($extraFiles -join ', ')]")
    foreach ($relative in $sourceFiles.Keys) {
        Assert-True ((Get-Sha256 $packagedFiles[$relative]) -eq (Get-Sha256 $sourceFiles[$relative])) "packaged app\$relative differs from source"
    }

    foreach ($binary in @('vbClock.exe', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')) {
        $sourceBinary = Join-Path $root $binary
        if (Test-Path -LiteralPath $sourceBinary) {
            Assert-True ((Get-Sha256 (Join-Path $verifyDir $binary)) -eq (Get-Sha256 $sourceBinary)) "packaged $binary does not match the build output"
        }
    }

    if (-not $SkipSmokeTest) {
        $smokeData = Join-Path $root '.build\msix\verify-userdata'
        $smokeReport = Join-Path $root '.build\msix\verify-report.json'
        Remove-Item -LiteralPath $smokeData -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $smokeReport -Force -ErrorAction SilentlyContinue

        Write-Host 'Running packaged vbClock.exe --smoke-test ...'
        $process = Start-Process -FilePath (Join-Path $verifyDir 'vbClock.exe') -ArgumentList @(
            '--smoke-test',
            "--user-data-dir=$smokeData",
            "--smoke-report=$smokeReport"
        ) -PassThru
        if (-not $process.WaitForExit(60000)) {
            try { $process.Kill() } catch { }
            throw 'The packaged smoke test did not finish within 60 seconds.'
        }
        Assert-True ($process.ExitCode -eq 0) "packaged smoke test exited with code $($process.ExitCode)"
        Assert-True (Test-Path -LiteralPath $smokeReport) 'packaged smoke test did not write a report'
        $result = Get-Content -LiteralPath $smokeReport -Raw | ConvertFrom-Json
        Assert-True ($result.ok -eq $true) 'packaged smoke test report did not report ok=true'
        Assert-True ($result.details.title -eq 'vbClock') 'packaged smoke test title check failed'
        Assert-True ($result.details.pageTitle -eq 'Clock') 'packaged smoke test page title check failed'
        Assert-True ($result.details.railButtons -eq 4) 'packaged smoke test navigation check failed'
        Assert-True ($result.details.clock -eq $true) 'packaged smoke test analog clock check failed'
        Assert-True ($result.details.storage -eq $true) 'packaged smoke test storage check failed'
        Assert-True ($result.details.bridge -eq $true) 'packaged smoke test WebView2 bridge check failed'
        Assert-True ($result.details.updater -eq $true) 'packaged smoke test updater UI check failed'

        Remove-Item -LiteralPath $smokeData -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $smokeReport -Force -ErrorAction SilentlyContinue
        Write-Host 'Packaged smoke test passed.'
    }

    $fileCount = @(Get-ChildItem -LiteralPath $verifyDir -Recurse -File).Count
    Write-Host "Verified $PackagePath ($fileCount files, identity $($identity.Name), publisher $($identity.Publisher), version $msixVersion)."
} finally {
    if (-not $KeepExtracted -and (Test-Path -LiteralPath $verifyDir)) {
        Remove-Item -LiteralPath $verifyDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
