# Builds vbClock.exe — no SDK or npm required.
# Uses the C# compiler shipped with Windows and the WebView2 SDK from NuGet.
$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
$webView2Version = '1.0.4370.26'
$webView2Sha512 = 'EB2FAF9A00433FFD5879266242DF494528F7C397DF7622FFBAEFD2C08437852832BEA727446BA784EBF01861B958EAC3A75E741BA30FF098D11BC02D5B9159E7'
$roslynVersion = '4.14.0'
$roslynSha512 = '879184C42DDFC747E6D2A1F0F2B43ACB9734BA4E9C0A202CA2B2E5F47ABFF55968B44BECBFFA16EB444DA3C1CE600A6FEBA90DA89AB8060FD391202C8100306D'
$libDir = Join-Path $root 'lib'
$icon = Join-Path $root 'assets\vbclock.ico'
$manifest = Join-Path $root 'src\app.manifest'
$exe = Join-Path $root 'vbClock.exe'

if (-not (Test-Path (Join-Path $root 'app\index.html'))) {
    throw "app\index.html is missing."
}
if (-not (Test-Path $icon)) {
    & (Join-Path $root 'tools\make-icon.ps1')
}

# Use the pinned Roslyn compiler so builds are deterministic (identical inputs
# produce identical binaries, which also reduces antivirus false positives).
$buildDir = Join-Path $root '.build'
$roslynDir = Join-Path $buildDir 'roslyn'
$roslynPackage = Join-Path $roslynDir 'roslyn.nupkg'
$roslynExpanded = Join-Path $roslynDir 'expanded'
$csc = Join-Path $roslynExpanded 'tasks\net472\csc.exe'
New-Item -ItemType Directory -Force -Path $roslynDir | Out-Null

if (-not (Test-Path $roslynPackage)) {
    Write-Output 'Fetching the pinned Roslyn compiler...'
    $roslynUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.net.compilers.toolset/$roslynVersion/microsoft.net.compilers.toolset.$roslynVersion.nupkg"
    Invoke-WebRequest -Uri $roslynUrl -OutFile $roslynPackage -UseBasicParsing -TimeoutSec 180
}
$roslynHash = (Get-FileHash -Path $roslynPackage -Algorithm SHA512).Hash
if ($roslynHash -ne $roslynSha512) {
    Remove-Item -Force $roslynPackage -ErrorAction SilentlyContinue
    throw 'Roslyn compiler package hash verification failed.'
}
if (-not (Test-Path $csc)) {
    Expand-Archive -Path $roslynPackage -DestinationPath $roslynExpanded -Force
}
if (-not (Test-Path $csc)) {
    throw "Roslyn C# compiler not found at $csc"
}

New-Item -ItemType Directory -Force -Path $libDir | Out-Null

$coreDll = Join-Path $libDir 'Microsoft.Web.WebView2.Core.dll'
$formsDll = Join-Path $libDir 'Microsoft.Web.WebView2.WinForms.dll'
$loaderDll = Join-Path $libDir 'WebView2Loader.dll'

if (-not (Test-Path $coreDll) -or -not (Test-Path $formsDll) -or -not (Test-Path $loaderDll)) {
    Write-Output 'Fetching the WebView2 SDK...'
    $package = Join-Path $buildDir 'webview2.zip'
    $expanded = Join-Path $buildDir 'webview2'
    New-Item -ItemType Directory -Force -Path $buildDir | Out-Null

    $needsDownload = -not (Test-Path $package)
    if (-not $needsDownload) {
        $actualHash = (Get-FileHash -Path $package -Algorithm SHA512).Hash
        if ($actualHash -ne $webView2Sha512) {
            Write-Warning "WebView2 package hash mismatch; re-downloading."
            Remove-Item -Force $package
            if (Test-Path $expanded) { Remove-Item -Recurse -Force $expanded }
            $needsDownload = $true
        }
    }
    if ($needsDownload) {
        $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$webView2Version/microsoft.web.webview2.$webView2Version.nupkg"
        Invoke-WebRequest -Uri $url -OutFile $package -UseBasicParsing -TimeoutSec 180
        $actualHash = (Get-FileHash -Path $package -Algorithm SHA512).Hash
        if ($actualHash -ne $webView2Sha512) {
            Remove-Item -Force $package -ErrorAction SilentlyContinue
            throw "WebView2 package hash verification failed."
        }
    }
    if (-not (Test-Path $expanded)) {
        Expand-Archive -Path $package -DestinationPath $expanded -Force
    }

    Copy-Item (Join-Path $expanded 'lib\net462\Microsoft.Web.WebView2.Core.dll') $coreDll -Force
    Copy-Item (Join-Path $expanded 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') $formsDll -Force
    Copy-Item (Join-Path $expanded 'runtimes\win-x64\native\WebView2Loader.dll') $loaderDll -Force
}

# Runtime DLLs must sit next to the exe.
Copy-Item $coreDll (Join-Path $root 'Microsoft.Web.WebView2.Core.dll') -Force
Copy-Item $formsDll (Join-Path $root 'Microsoft.Web.WebView2.WinForms.dll') -Force
Copy-Item $loaderDll (Join-Path $root 'WebView2Loader.dll') -Force

$sources = Get-ChildItem (Join-Path $root 'src\*.cs') | ForEach-Object { $_.FullName }
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'

$arguments = @(
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/deterministic+',
    '/nowarn:1701,1702',
    "/out:$exe",
    "/win32icon:$icon",
    "/win32manifest:$manifest",
    '/reference:System.dll',
    '/reference:System.Core.dll',
    '/reference:System.Drawing.dll',
    '/reference:System.Windows.Forms.dll',
    "/reference:$(Join-Path $framework 'System.Web.Extensions.dll')",
    "/reference:$(Join-Path $root 'Microsoft.Web.WebView2.Core.dll')",
    "/reference:$(Join-Path $root 'Microsoft.Web.WebView2.WinForms.dll')"
) + $sources

& $csc $arguments
if ($LASTEXITCODE -ne 0) {
    throw "Compilation failed with exit code $LASTEXITCODE"
}

Write-Output ''
Write-Output "Built $exe"
Write-Output "Run it with:  .\vbClock.exe"
