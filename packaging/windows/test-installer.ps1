#Requires -Version 7.0
<#
.SYNOPSIS
End-to-end test of dist\vbClock-Setup.exe on Windows.

.DESCRIPTION
Silently installs vbClock into a temporary per-user directory, verifies the
installed files, shortcuts and uninstall registration, runs the installed app
in smoke-test and normal mode, reinstalls over the existing copy, then
uninstalls and verifies that user data in %LOCALAPPDATA%\vbClock was preserved.
The test refuses to run if vbClock is already registered for the current user.
#>
[CmdletBinding()]
param(
    [string]$InstallerPath = '',
    [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not $Version) {
    $Version = (Get-Content (Join-Path $root 'VERSION') -Raw).Trim()
}
$assemblyVersion = "$Version.0"
if (-not $InstallerPath) {
    $InstallerPath = Join-Path $root 'dist\vbClock-Setup.exe'
}
$InstallerPath = (Resolve-Path -LiteralPath $InstallerPath).Path

$appId = '{EE1401A7-81F5-4ECD-923A-D73CBDD25F6F}'
$uninstallKeyName = "${appId}_is1"
$uninstallRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
    'HKCU:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)

function Find-UninstallKey {
    foreach ($rootKey in $uninstallRoots) {
        $candidate = Join-Path $rootKey $uninstallKeyName
        if (Test-Path -LiteralPath $candidate) {
            return $candidate
        }
    }
    return $null
}

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) {
        throw "Assertion failed: $Message"
    }
}

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

function Wait-Until([scriptblock]$Condition, [int]$TimeoutSeconds, [string]$FailureMessage) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (& $Condition) {
            return
        }
        Start-Sleep -Milliseconds 250
    }
    throw "Timed out: $FailureMessage"
}

function Invoke-Installer([string]$TargetDir, [string]$Tasks = '') {
    $arguments = @(
        '/VERYSILENT',
        '/SUPPRESSMSGBOXES',
        '/NORESTART',
        '/SP-',
        "/TASKS=$Tasks",
        "/DIR=$TargetDir"
    )
    Write-Host "Installing to $TargetDir ..."
    $process = Start-Process -FilePath $InstallerPath -ArgumentList $arguments -PassThru
    if (-not $process.WaitForExit(300000)) {
        try { $process.Kill() } catch { }
        throw 'The installer did not finish within 5 minutes.'
    }
    if ($process.ExitCode -ne 0) {
        throw "The installer exited with code $($process.ExitCode)."
    }
}

function Invoke-Uninstaller([string]$InstallDir) {
    $uninstaller = Join-Path $InstallDir 'unins000.exe'
    if (-not (Test-Path -LiteralPath $uninstaller)) {
        throw "Uninstaller not found at $uninstaller"
    }
    Write-Host 'Uninstalling ...'
    $process = Start-Process -FilePath $uninstaller -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') -PassThru
    if (-not $process.WaitForExit(180000)) {
        try { $process.Kill() } catch { }
        throw 'The uninstaller did not finish within 3 minutes.'
    }
    if ($process.ExitCode -ne 0) {
        throw "The uninstaller exited with code $($process.ExitCode)."
    }
    Wait-Until {
        (-not (Test-Path -LiteralPath $InstallDir)) -and
        (-not (Find-UninstallKey)) -and
        (-not (Test-Path -LiteralPath $script:StartMenuShortcut))
    } 60 'the uninstaller did not remove program files, shortcut and registry entry'
}

function Get-RelativeFileMap([string]$Directory) {
    # Normalise the base through Get-Item so 8.3 short paths in %TEMP%
    # (for example C:\Users\RUNNER~1\...) match the long paths PowerShell
    # reports for child items.
    $base = (Get-Item -LiteralPath $Directory).FullName.TrimEnd('\')
    $map = @{}
    foreach ($file in Get-ChildItem -LiteralPath $base -Recurse -File) {
        $relative = $file.FullName.Substring($base.Length + 1)
        $map[$relative] = $file.FullName
    }
    return $map
}

function Get-NormalizedPath([string]$Path) {
    $trimmed = $Path.TrimEnd('\')
    if ($trimmed -and (Test-Path -LiteralPath $trimmed)) {
        return (Get-Item -LiteralPath $trimmed).FullName.TrimEnd('\')
    }
    return $trimmed
}

function Assert-Shortcut([string]$ShortcutPath, [string]$InstallDir) {
    Assert-True (Test-Path -LiteralPath $ShortcutPath) "shortcut is missing: $ShortcutPath"
    $wsh = New-Object -ComObject WScript.Shell
    $shortcut = $wsh.CreateShortcut($ShortcutPath)
    $expectedTarget = Get-NormalizedPath (Join-Path $InstallDir 'vbClock.exe')
    $actualTarget = Get-NormalizedPath $shortcut.TargetPath
    Assert-True ($actualTarget -eq $expectedTarget) "shortcut $ShortcutPath points at '$($shortcut.TargetPath)', expected '$expectedTarget'"
    $expectedWorkDir = Get-NormalizedPath $InstallDir
    $actualWorkDir = Get-NormalizedPath $shortcut.WorkingDirectory
    Assert-True ($actualWorkDir -eq $expectedWorkDir) "shortcut $ShortcutPath working directory is '$($shortcut.WorkingDirectory)', expected '$expectedWorkDir'"
}

function Assert-InstalledPayload([string]$InstallDir) {
    $requiredFiles = @(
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
        'unins000.exe'
    )
    foreach ($relative in $requiredFiles) {
        Assert-True (Test-Path -LiteralPath (Join-Path $InstallDir $relative)) "installed file is missing: $relative"
    }

    $installedVersion = [System.Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $InstallDir 'vbClock.exe')).FileVersion
    Assert-True ($installedVersion -eq $assemblyVersion) "installed vbClock.exe version is $installedVersion, expected $assemblyVersion"

    foreach ($binary in @('vbClock.exe', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')) {
        Assert-True ((Get-Sha256 (Join-Path $InstallDir $binary)) -eq (Get-Sha256 (Join-Path $root $binary))) "installed $binary does not match the build output"
    }

    $sourceApp = Join-Path $root 'app'
    $installedApp = Join-Path $InstallDir 'app'
    $sourceFiles = Get-RelativeFileMap $sourceApp
    $installedFiles = Get-RelativeFileMap $installedApp
    $missingFiles = @($sourceFiles.Keys | Where-Object { -not $installedFiles.ContainsKey($_) } | Sort-Object)
    $extraFiles = @($installedFiles.Keys | Where-Object { -not $sourceFiles.ContainsKey($_) } | Sort-Object)
    Assert-True (($missingFiles.Count -eq 0) -and ($extraFiles.Count -eq 0)) ("installed app\ file list differs from the source app\ folder. Missing: [$($missingFiles -join ', ')] Extra: [$($extraFiles -join ', ')]")
    foreach ($relative in $sourceFiles.Keys) {
        Assert-True ((Get-Sha256 $installedFiles[$relative]) -eq (Get-Sha256 $sourceFiles[$relative])) "installed app\$relative differs from source"
    }

    Assert-Shortcut $script:StartMenuShortcut $InstallDir

    $key = Find-UninstallKey
    Assert-True ($null -ne $key) 'uninstall registry entry was not created'
    $registration = Get-ItemProperty -LiteralPath $key
    Assert-True ($registration.DisplayName -eq 'vbClock') "unexpected DisplayName: $($registration.DisplayName)"
    Assert-True ($registration.DisplayVersion -eq $Version) "unexpected DisplayVersion: $($registration.DisplayVersion)"
    $registeredDir = Get-NormalizedPath $registration.InstallLocation
    $expectedDir = Get-NormalizedPath $InstallDir
    Assert-True ($registeredDir -eq $expectedDir) "unexpected InstallLocation: $($registration.InstallLocation)"
    Assert-True ($registration.UninstallString -match 'unins000\.exe') "unexpected UninstallString: $($registration.UninstallString)"
}

function Invoke-SmokeTest([string]$InstallDir, [string]$TestRoot) {
    $exe = Join-Path $InstallDir 'vbClock.exe'
    $smokeData = Join-Path $TestRoot 'smoke-userdata'
    $report = Join-Path $TestRoot 'smoke-report.json'
    Remove-Item -LiteralPath $smokeData -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $report -Force -ErrorAction SilentlyContinue

    Write-Host 'Running installed vbClock.exe --smoke-test ...'
    $process = Start-Process -FilePath $exe -ArgumentList @('--smoke-test', "--user-data-dir=$smokeData", "--smoke-report=$report") -PassThru
    if (-not $process.WaitForExit(60000)) {
        try { $process.Kill() } catch { }
        throw 'The installed smoke test did not finish within 60 seconds.'
    }
    Assert-True ($process.ExitCode -eq 0) "smoke test exited with code $($process.ExitCode)"
    Assert-True (Test-Path -LiteralPath $report) 'smoke test did not write a report'
    $result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
    Assert-True ($result.ok -eq $true) 'smoke test report did not report ok=true'
    Assert-True ($result.details.title -eq 'vbClock') 'smoke test title check failed'
    Assert-True ($result.details.pageTitle -eq 'Clock') 'smoke test page title check failed'
    Assert-True ($result.details.railButtons -eq 4) 'smoke test navigation check failed'
    Assert-True ($result.details.clock -eq $true) 'smoke test analog clock check failed'
    Assert-True ($result.details.storage -eq $true) 'smoke test storage check failed'
    Assert-True ($result.details.bridge -eq $true) 'smoke test WebView2 bridge check failed'
    Assert-True ($result.details.updater -eq $true) 'smoke test updater UI check failed'
    Write-Host 'Smoke test passed.'
}

function Invoke-NormalLaunchTest([string]$InstallDir, [string]$TestRoot) {
    $exe = Join-Path $InstallDir 'vbClock.exe'
    $normalData = Join-Path $TestRoot 'normal-userdata'
    Remove-Item -LiteralPath $normalData -Recurse -Force -ErrorAction SilentlyContinue

    Write-Host 'Launching installed vbClock.exe normally ...'
    $process = Start-Process -FilePath $exe -ArgumentList @('--no-update', '--exit-on-close', "--user-data-dir=$normalData") -PassThru
    try {
        $deadline = [DateTime]::UtcNow.AddSeconds(25)
        $windowSeen = $false
        while ([DateTime]::UtcNow -lt $deadline) {
            $process.Refresh()
            if ($process.HasExited) {
                throw "normal launch exited early with code $($process.ExitCode)"
            }
            if ($process.MainWindowHandle -ne 0 -and $process.MainWindowTitle -match 'vbClock') {
                $windowSeen = $true
                break
            }
            Start-Sleep -Milliseconds 250
        }
        Assert-True $windowSeen 'normal launch did not show a vbClock window'
        Write-Host "Normal window appeared: '$($process.MainWindowTitle)'"

        [void]$process.CloseMainWindow()
        if (-not $process.WaitForExit(15000)) {
            throw 'normal launch did not close gracefully within 15 seconds'
        }
        Assert-True ($process.ExitCode -eq 0) "normal launch exited with code $($process.ExitCode)"
        Assert-True (Test-Path -LiteralPath (Join-Path $normalData 'window.ini')) 'normal launch did not save window.ini in its user data directory'
        Assert-True (Test-Path -LiteralPath (Join-Path $normalData 'WebView2')) 'normal launch did not create its WebView2 user data directory'
    } finally {
        if (-not $process.HasExited) {
            try { $process.Kill() } catch { }
        }
    }
}

if (Find-UninstallKey) {
    throw 'vbClock is already registered for the current user. Refusing to overwrite an existing installation during this test.'
}

$testRoot = Join-Path $env:TEMP 'vbclock-installer-test'
$installDir = Join-Path $testRoot 'install'
$script:StartMenuShortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\vbClock.lnk'
$script:DesktopShortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'vbClock.lnk'
if (Test-Path -LiteralPath $script:StartMenuShortcut) {
    throw "A Start Menu shortcut already exists at $script:StartMenuShortcut. Refusing to overwrite it during this test."
}
if (Test-Path -LiteralPath $script:DesktopShortcut) {
    throw "A Desktop shortcut already exists at $script:DesktopShortcut. Refusing to overwrite it during this test."
}
if (Test-Path -LiteralPath $testRoot) {
    Remove-Item -LiteralPath $testRoot -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $testRoot | Out-Null

$dataDir = Join-Path $env:LOCALAPPDATA 'vbClock'
$createdDataDir = -not (Test-Path -LiteralPath $dataDir)
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$sentinel = Join-Path $dataDir ("installer-test-" + [guid]::NewGuid().ToString('N') + '.txt')
Set-Content -LiteralPath $sentinel -Value 'vbClock user data must survive install and uninstall.' -Encoding utf8
$windowIni = Join-Path $dataDir 'window.ini'
$windowIniExisted = Test-Path -LiteralPath $windowIni
$windowIniHash = if ($windowIniExisted) { Get-Sha256 $windowIni } else { $null }
$installed = $false

try {
    Write-Host "Testing $InstallerPath"
    Invoke-Installer $installDir
    $installed = $true
    Assert-InstalledPayload $installDir
    Assert-True (-not (Test-Path -LiteralPath $script:DesktopShortcut)) 'desktop shortcut should be unchecked by default'

    Invoke-SmokeTest $installDir $testRoot
    Invoke-NormalLaunchTest $installDir $testRoot

    # Reinstall/upgrade over the existing per-user installation, this time opting into the desktop shortcut.
    Write-Host 'Reinstalling over the existing copy with the optional desktop shortcut ...'
    Invoke-Installer $installDir 'desktopicon'
    Assert-InstalledPayload $installDir
    Assert-Shortcut $script:DesktopShortcut $installDir
    Invoke-SmokeTest $installDir $testRoot

    Invoke-Uninstaller $installDir
    $installed = $false

    Assert-True (-not (Test-Path -LiteralPath $installDir)) 'install directory still exists after uninstall'
    Assert-True (-not (Find-UninstallKey)) 'uninstall registry entry still exists after uninstall'
    Assert-True (-not (Test-Path -LiteralPath $script:StartMenuShortcut)) 'Start Menu shortcut still exists after uninstall'
    Assert-True (-not (Test-Path -LiteralPath $script:DesktopShortcut)) 'desktop shortcut still exists after uninstall'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\vbClock'))) 'Start Menu group still exists after uninstall'

    Assert-True (Test-Path -LiteralPath $sentinel) 'user data sentinel was removed by install/uninstall'
    if ($windowIniExisted) {
        Assert-True ((Get-Sha256 $windowIni) -eq $windowIniHash) 'window.ini was modified by install/uninstall'
    }
    Assert-True (Test-Path -LiteralPath (Join-Path $testRoot 'smoke-report.json')) 'smoke test data outside the install directory was removed by uninstall'

    Write-Host ''
    Write-Host 'Installer test passed: install, launch, smoke test, reinstall, uninstall, data preservation.'
} finally {
    if ($installed -and (Test-Path -LiteralPath (Join-Path $installDir 'unins000.exe'))) {
        try {
            $cleanup = Start-Process -FilePath (Join-Path $installDir 'unins000.exe') -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') -PassThru
            [void]$cleanup.WaitForExit(120000)
        } catch {
            Write-Warning "Cleanup uninstall failed: $_"
        }
    }
    Remove-Item -LiteralPath $sentinel -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $script:DesktopShortcut) {
        Remove-Item -LiteralPath $script:DesktopShortcut -Force -ErrorAction SilentlyContinue
    }
    if ($createdDataDir -and (Test-Path -LiteralPath $dataDir)) {
        $remaining = @(Get-ChildItem -LiteralPath $dataDir -Force -ErrorAction SilentlyContinue)
        if ($remaining.Count -eq 0) {
            Remove-Item -LiteralPath $dataDir -Force -ErrorAction SilentlyContinue
        }
    }
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
}
