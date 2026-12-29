; vbClock Windows installer (Inno Setup 6).
; Built by packaging\windows\build-installer.ps1.

#ifndef MyAppVersion
  #define MyAppVersion "2.2.0"
#endif
#ifndef StageDir
  #define StageDir "..\..\.build\installer\stage"
#endif
#ifndef RuntimeInstaller
  #define RuntimeInstaller "..\..\.build\runtime\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
#endif

#define MyAppName "vbClock"
#define MyAppPublisher "user82431"
#define MyAppURL "https://github.com/user82431/vbClock"
#define MyAppExeName "vbClock.exe"
#define MyAppId "{{EE1401A7-81F5-4ECD-923A-D73CBDD25F6F}"
#define RuntimeFileName "MicrosoftEdgeWebView2RuntimeInstallerX64.exe"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}/releases
VersionInfoVersion={#MyAppVersion}.0
VersionInfoProductVersion={#MyAppVersion}
VersionInfoProductName={#MyAppName}
VersionInfoDescription={#MyAppName} Setup
VersionInfoCompany={#MyAppPublisher}
VersionInfoCopyright=Copyright (c) 2026 {#MyAppPublisher}
DefaultDirName={localappdata}\Programs\vbClock
DefaultGroupName=vbClock
DisableProgramGroupPage=yes
DisableWelcomePage=no
AllowNoIcons=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.18362
OutputDir=..\..\dist
OutputBaseFilename=vbClock-Setup
SetupIconFile=..\..\assets\vbclock.ico
UninstallDisplayIcon={app}\vbClock.exe
UninstallDisplayName={#MyAppName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
SetupLogging=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#StageDir}\vbClock.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\Microsoft.Web.WebView2.Core.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\Microsoft.Web.WebView2.WinForms.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\WebView2Loader.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\THIRD-PARTY-NOTICES.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\licenses\*"; DestDir: "{app}\licenses"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#RuntimeInstaller}"; DestDir: "{tmp}"; DestName: "{#RuntimeFileName}"; Flags: dontcopy

[Icons]
Name: "{autoprograms}\vbClock"; Filename: "{app}\vbClock.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\vbClock"; Filename: "{app}\vbClock.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\vbClock.exe"; Description: "{cm:LaunchProgram,vbClock}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\vbClock.exe"; Flags: nowait; Check: IsAutoUpdateRelaunch

[Code]
const
  WebView2ClientKey = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  WebView2ClientKeyWow = 'Software\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  RuntimeInstallerName = '{#RuntimeFileName}';

function IsAutoUpdateRelaunch(): Boolean;
begin
  Result := GetEnv('VBCLOCK_AUTOUPDATE') = '1';
end;

function IsUsableRuntimeVersion(const Version: String): Boolean;
begin
  Result := (Version <> '') and (Version <> '0.0.0.0');
end;

function IsWebView2RuntimeInstalled(): Boolean;
var
  Version: String;
begin
  Result := False;

  if RegQueryStringValue(HKLM32, WebView2ClientKey, 'pv', Version) and IsUsableRuntimeVersion(Version) then
    Result := True;
  if RegQueryStringValue(HKLM64, WebView2ClientKey, 'pv', Version) and IsUsableRuntimeVersion(Version) then
    Result := True;
  if RegQueryStringValue(HKLM, WebView2ClientKeyWow, 'pv', Version) and IsUsableRuntimeVersion(Version) then
    Result := True;
  if RegQueryStringValue(HKLM, WebView2ClientKey, 'pv', Version) and IsUsableRuntimeVersion(Version) then
    Result := True;
  if RegQueryStringValue(HKCU, WebView2ClientKey, 'pv', Version) and IsUsableRuntimeVersion(Version) then
    Result := True;
  if RegQueryStringValue(HKCU, WebView2ClientKeyWow, 'pv', Version) and IsUsableRuntimeVersion(Version) then
    Result := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  RuntimePath: String;
  ResultCode: Integer;
begin
  Result := '';
  NeedsRestart := False;

  if IsWebView2RuntimeInstalled() then
    Exit;

  RuntimePath := ExpandConstant('{tmp}\' + RuntimeInstallerName);
  ExtractTemporaryFile(RuntimeInstallerName);

  if not Exec(RuntimePath, '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
  begin
    Result := 'vbClock needs the Microsoft Edge WebView2 Runtime, but the bundled runtime installer could not be started.';
    Exit;
  end;

  if (ResultCode <> 0) and (ResultCode <> 3010) then
  begin
    Result := 'The Microsoft Edge WebView2 Runtime installer failed with exit code ' + IntToStr(ResultCode) +
      '. Install the WebView2 Runtime from https://developer.microsoft.com/microsoft-edge/webview2/ and run setup again.';
    Exit;
  end;

  if not IsWebView2RuntimeInstalled() then
  begin
    Result := 'The Microsoft Edge WebView2 Runtime installer finished, but the runtime was not detected. ' +
      'Install it from https://developer.microsoft.com/microsoft-edge/webview2/ and run setup again.';
    Exit;
  end;
end;

