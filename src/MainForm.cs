using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;
using Timer = System.Windows.Forms.Timer;

namespace VbClock
{
    public sealed class MainForm : Form
    {
        private const string AppTitle = "vbClock";
        private const string VirtualHost = "vbclock.local";
        private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunValueName = "vbClock";
        private const int WakePollMs = 15000;
        private const int SuspendDelayMs = 900;
        private static readonly JavaScriptSerializer JsonSerializer = new JavaScriptSerializer();

        private readonly WebView2 webView;
        private readonly Label loadingLabel;
        private readonly string stateFile;
        private readonly bool smokeTest;
        private readonly string smokeReportFile;
        private readonly bool startInBackground;
        private readonly bool exitOnClose;
        private readonly Timer smokeTimer;
        private readonly UpdateManager updater;
        private readonly Timer wakeTimer;
        private readonly Timer suspendTimer;
        private readonly Timer instanceTimer;
        private readonly EventWaitHandle showEvent;
        private readonly NotifyIcon trayIcon;
        private readonly ContextMenuStrip trayMenu;
        private readonly ToolStripMenuItem trayOpenItem;
        private readonly ToolStripMenuItem trayUpdateItem;
        private readonly ToolStripMenuItem trayExitItem;
        private bool smokeCompleted;
        private bool closingForUpdate;
        private bool allowClose;
        private bool trayReady;
        private bool pendingWake;
        private bool runInBackground = true;
        private long nextWakeAtUtcTicks;
        private Icon appIcon;

        private string currentTheme = "light";
        private string currentAccent = "#0067c0";

        [DllImport("dwmapi.dll", PreserveSig = true)]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        public MainForm(bool smokeTest, string userDataDir, string smokeReportFile, bool updatesDisabled, bool startInBackground, bool exitOnClose, EventWaitHandle showEvent)
        {
            this.smokeTest = smokeTest;
            this.smokeReportFile = smokeReportFile;
            this.startInBackground = startInBackground && !smokeTest;
            this.exitOnClose = exitOnClose;
            this.showEvent = showEvent;

            Text = AppTitle;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(1040, 760);
            MinimumSize = new Size(760, 560);
            BackColor = Color.FromArgb(243, 243, 243);
            AutoScaleMode = AutoScaleMode.Dpi;
            DoubleBuffered = true;
            if (smokeTest)
            {
                ShowInTaskbar = false;
            }
            try
            {
                appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                Icon = appIcon;
            }
            catch
            {
            }

            string appData = string.IsNullOrWhiteSpace(userDataDir)
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "vbClock")
                : Path.GetFullPath(userDataDir);
            Directory.CreateDirectory(appData);
            stateFile = Path.Combine(appData, "window.ini");
            LoadWindowState();

            if (!smokeTest && !updatesDisabled)
            {
                updater = new UpdateManager(appData, OnUpdateStatus, OnUpdateInstallLaunched);
            }

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.Visible = false;
            webView.DefaultBackgroundColor = BackgroundColorForTheme(currentTheme);
            webView.CreationProperties = new CoreWebView2CreationProperties
            {
                UserDataFolder = Path.Combine(appData, "WebView2"),
                // Allow alarm audio to play even when the app was started in the
                // background/tray without a prior user gesture.
                AdditionalBrowserArguments = "--autoplay-policy=no-user-gesture-required"
            };
            webView.CoreWebView2InitializationCompleted += OnWebViewInitialized;
            webView.NavigationCompleted += OnNavigationCompleted;
            webView.WebMessageReceived += OnWebMessageReceived;

            wakeTimer = new Timer();
            wakeTimer.Interval = WakePollMs;
            wakeTimer.Tick += OnWakeTimerTick;

            suspendTimer = new Timer();
            suspendTimer.Interval = SuspendDelayMs;
            suspendTimer.Tick += OnSuspendTimerTick;

            if (this.showEvent != null)
            {
                instanceTimer = new Timer();
                instanceTimer.Interval = 400;
                instanceTimer.Tick += OnInstanceTimerTick;
                instanceTimer.Start();
            }

            trayMenu = new ContextMenuStrip();
            trayOpenItem = new ToolStripMenuItem("Open vbClock", null, OnTrayOpenClick);
            trayUpdateItem = new ToolStripMenuItem("Check for updates", null, OnTrayCheckUpdatesClick);
            trayExitItem = new ToolStripMenuItem("Exit", null, OnTrayExitClick);
            trayMenu.Items.Add(trayOpenItem);
            trayMenu.Items.Add(trayUpdateItem);
            trayMenu.Items.Add(new ToolStripSeparator());
            trayMenu.Items.Add(trayExitItem);

            trayIcon = new NotifyIcon();
            trayIcon.Text = AppTitle;
            trayIcon.Icon = appIcon != null ? appIcon : SystemIcons.Application;
            trayIcon.ContextMenuStrip = trayMenu;
            trayIcon.Visible = !smokeTest;
            trayIcon.DoubleClick += OnTrayOpenClick;
            trayReady = !smokeTest;

            if (this.startInBackground)
            {
                ShowInTaskbar = false;
                WindowState = FormWindowState.Minimized;
                Opacity = 0;
            }

            loadingLabel = new Label();
            loadingLabel.Dock = DockStyle.Fill;
            loadingLabel.Text = AppTitle;
            loadingLabel.TextAlign = ContentAlignment.MiddleCenter;
            loadingLabel.Font = new Font("Segoe UI", 22F, FontStyle.Regular);
            loadingLabel.ForeColor = Color.FromArgb(90, 90, 90);
            loadingLabel.BackColor = BackgroundColorForTheme(currentTheme);

            Controls.Add(webView);
            Controls.Add(loadingLabel);
            loadingLabel.BringToFront();

            if (smokeTest)
            {
                smokeTimer = new Timer();
                smokeTimer.Interval = 30000;
                smokeTimer.Tick += OnSmokeTimeout;
                smokeTimer.Start();
            }
        }

        private static Color BackgroundColorForTheme(string theme)
        {
            return theme == "dark" ? Color.FromArgb(27, 27, 27) : Color.FromArgb(243, 243, 243);
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            ApplyTheme(currentTheme);
            ApplyAccent(currentAccent);
            try
            {
                webView.EnsureCoreWebView2Async(null);
            }
            catch (Exception ex)
            {
                ShowFatal(ex);
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (startInBackground)
            {
                BeginInvoke(new Action(HideToTray));
            }
        }

        private void OnWebViewInitialized(object sender, CoreWebView2InitializationCompletedEventArgs e)
        {
            if (!e.IsSuccess)
            {
                ShowFatal(e.InitializationException != null
                    ? e.InitializationException
                    : new InvalidOperationException("WebView2 could not start."));
                return;
            }

            CoreWebView2 core = webView.CoreWebView2;
            CoreWebView2Settings settings = core.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            settings.AreHostObjectsAllowed = false;

            core.DocumentTitleChanged += OnDocumentTitleChanged;
            core.NavigationStarting += OnNavigationStarting;
            core.NewWindowRequested += OnNewWindowRequested;
            core.PermissionRequested += OnPermissionRequested;
            core.ProcessFailed += OnProcessFailed;

            string webRoot = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");
            string indexPath = Path.Combine(webRoot, "index.html");
            if (!File.Exists(indexPath))
            {
                ShowFatal(new FileNotFoundException(
                    "The application files are missing. Keep the 'app' folder next to vbClock.exe.", indexPath));
                return;
            }

            try
            {
                core.SetVirtualHostNameToFolderMapping(
                    VirtualHost, webRoot, CoreWebView2HostResourceAccessKind.DenyCors);
                core.Navigate("https://" + VirtualHost + "/index.html");
            }
            catch (Exception ex)
            {
                ShowFatal(ex);
            }
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
            {
                ShowFatal(new InvalidOperationException("The interface could not be loaded (" + e.WebErrorStatus + ")."));
                return;
            }

            loadingLabel.Visible = false;
            webView.Visible = true;
            webView.BringToFront();
            SendStartupStatus();

            if (pendingWake)
            {
                pendingWake = false;
                PostToWebView(new Dictionary<string, object> { { "type", "vbclock:wake" } });
            }

            if (smokeTest)
            {
                VerifySmokeTestAsync();
            }
        }

        private void OnSmokeTimeout(object sender, EventArgs e)
        {
            FailSmoke("The interface did not load within 30 seconds.");
        }

        private async void VerifySmokeTestAsync()
        {
            if (smokeCompleted)
            {
                return;
            }

            try
            {
                const string script =
                    "(function () {" +
                    "  var storeOk = false;" +
                    "  try {" +
                    "    localStorage.setItem('vbclock.smoke', '1');" +
                    "    storeOk = localStorage.getItem('vbclock.smoke') === '1';" +
                    "    localStorage.removeItem('vbclock.smoke');" +
                    "  } catch (err) { storeOk = false; }" +
                    "  return {" +
                    "    title: document.title," +
                    "    pageTitle: (document.querySelector('#pageTitle') || {}).textContent || ''," +
                    "    railButtons: document.querySelectorAll('.rail-btn[data-view]').length," +
                    "    clock: !!document.querySelector('#analogClock')," +
                    "    settingsRows: document.querySelectorAll('#settingsRoot .setting-row').length," +
                    "    storage: storeOk," +
                    "    bridge: !!(window.chrome && window.chrome.webview && window.chrome.webview.postMessage)," +
                    "    updater: typeof window.initUpdater === 'function'" +
                    "  };" +
                    "})()";

                string raw = await webView.CoreWebView2.ExecuteScriptAsync(script);
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                Dictionary<string, object> result = serializer.Deserialize<Dictionary<string, object>>(raw);
                if (result == null)
                {
                    throw new InvalidOperationException("The interface returned no verification data.");
                }

                bool ok = Convert.ToString(result["title"]) == AppTitle &&
                    Convert.ToString(result["pageTitle"]) == "Clock" &&
                    Convert.ToInt32(result["railButtons"]) >= 4 &&
                    Convert.ToBoolean(result["clock"]) &&
                    Convert.ToInt32(result["settingsRows"]) > 0 &&
                    Convert.ToBoolean(result["storage"]) &&
                    Convert.ToBoolean(result["bridge"]) &&
                    Convert.ToBoolean(result["updater"]);
                if (!ok)
                {
                    throw new InvalidOperationException("The interface did not pass its smoke checks: " + raw);
                }

                smokeCompleted = true;
                if (smokeTimer != null)
                {
                    smokeTimer.Stop();
                }
                WriteSmokeReport("{\"ok\":true,\"details\":" + raw + "}");
                Environment.ExitCode = 0;
                Close();
            }
            catch (Exception ex)
            {
                FailSmoke(ex);
            }
        }

        private void FailSmoke(Exception error)
        {
            FailSmoke(error != null ? error.Message : "Unknown smoke-test failure.");
        }

        private void FailSmoke(string message)
        {
            if (smokeCompleted)
            {
                return;
            }

            smokeCompleted = true;
            if (smokeTimer != null)
            {
                smokeTimer.Stop();
            }
            WriteSmokeReport("{\"ok\":false,\"error\":" + new JavaScriptSerializer().Serialize(message) + "}");
            Environment.ExitCode = 1;
            Close();
        }

        private void WriteSmokeReport(string json)
        {
            if (string.IsNullOrEmpty(smokeReportFile))
            {
                return;
            }

            try
            {
                string directory = Path.GetDirectoryName(smokeReportFile);
                if (!string.IsNullOrEmpty(directory))
                {
                    Directory.CreateDirectory(directory);
                }
                File.WriteAllText(smokeReportFile, json, new UTF8Encoding(false));
            }
            catch
            {
            }
        }

        private void OnDocumentTitleChanged(object sender, object e)
        {
            try
            {
                string title = webView.CoreWebView2.DocumentTitle;
                if (!string.IsNullOrEmpty(title))
                {
                    Text = title;
                }
            }
            catch
            {
            }
        }

        private static bool IsTrustedAppUri(string uri)
        {
            if (string.IsNullOrEmpty(uri))
            {
                return false;
            }

            return uri.StartsWith("https://" + VirtualHost + "/", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(uri, "https://" + VirtualHost, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsSafeExternalUri(string uri)
        {
            Uri parsed;
            if (!Uri.TryCreate(uri, UriKind.Absolute, out parsed))
            {
                return false;
            }

            return parsed.Scheme == Uri.UriSchemeHttps || parsed.Scheme == Uri.UriSchemeHttp;
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            // Allow only the app's own virtual-host pages. Block unexpected navigations.
            if (!IsTrustedAppUri(e.Uri))
            {
                e.Cancel = true;
            }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            try
            {
                // Only open safe web links in the user's default browser. Never launch file/custom protocols.
                if (IsSafeExternalUri(e.Uri))
                {
                    Process.Start(e.Uri);
                }
            }
            catch
            {
            }
        }

        private void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            e.State = CoreWebView2PermissionState.Deny;
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            {
                ShowFatal(new InvalidOperationException("The application process stopped unexpectedly."));
            }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                // Accept messages only from the app's own page.
                if (!IsTrustedAppUri(e.Source))
                {
                    return;
                }

                Dictionary<string, object> message =
                    JsonSerializer.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (message == null)
                {
                    return;
                }

                object value;
                if (message.TryGetValue("theme", out value))
                {
                    ApplyTheme(Convert.ToString(value));
                }
                if (message.TryGetValue("accent", out value))
                {
                    ApplyAccent(Convert.ToString(value));
                }
                if (message.TryGetValue("type", out value))
                {
                    string type = Convert.ToString(value);
                    if (string.Equals(type, "vbclock:update", StringComparison.Ordinal))
                    {
                        HandleUpdateMessage(message);
                    }
                    else if (string.Equals(type, "vbclock:schedule", StringComparison.Ordinal))
                    {
                        long nextAt = 0;
                        if (message.TryGetValue("nextAt", out value) && value != null)
                        {
                            try { nextAt = Convert.ToInt64(value, CultureInfo.InvariantCulture); } catch { nextAt = 0; }
                        }
                        ScheduleNextWake(nextAt);
                    }
                    else if (string.Equals(type, "vbclock:ring", StringComparison.Ordinal))
                    {
                        HandleRingMessage(message);
                    }
                    else if (string.Equals(type, "vbclock:ring-dismissed", StringComparison.Ordinal))
                    {
                        if (IsUiHidden()) ScheduleSuspend();
                    }
                    else if (string.Equals(type, "vbclock:startup", StringComparison.Ordinal))
                    {
                        HandleStartupMessage(message);
                    }
                    else if (string.Equals(type, "vbclock:background", StringComparison.Ordinal))
                    {
                        bool enabled = true;
                        if (message.TryGetValue("enabled", out value) && value != null)
                        {
                            try { enabled = Convert.ToBoolean(value, CultureInfo.InvariantCulture); } catch { enabled = true; }
                        }
                        runInBackground = enabled;
                    }
                }
            }
            catch
            {
            }
        }

        private void HandleStartupMessage(Dictionary<string, object> message)
        {
            object value;
            string action = message.TryGetValue("action", out value) ? Convert.ToString(value) : "";
            if (string.Equals(action, "get", StringComparison.Ordinal))
            {
                SendStartupStatus();
                return;
            }
            if (string.Equals(action, "set", StringComparison.Ordinal))
            {
                bool enabled = false;
                if (message.TryGetValue("enabled", out value) && value != null)
                {
                    try { enabled = Convert.ToBoolean(value, CultureInfo.InvariantCulture); } catch { enabled = false; }
                }
                string error = SetStartupEnabled(enabled);
                bool actual = IsStartupEnabled();
                Dictionary<string, object> status = new Dictionary<string, object>();
                status["type"] = "vbclock:startup-status";
                status["supported"] = true;
                status["enabled"] = actual;
                status["error"] = error == null ? "" : error;
                PostToWebView(status);
            }
        }

        private void HandleUpdateMessage(Dictionary<string, object> message)
        {
            if (updater == null)
            {
                Dictionary<string, object> disabled = new Dictionary<string, object>();
                disabled["type"] = "vbclock:update-status";
                disabled["state"] = "unsupported";
                disabled["message"] = "Update checks are disabled for this session.";
                disabled["currentVersion"] = "";
                disabled["latestVersion"] = null;
                disabled["canInstall"] = false;
                disabled["installLabel"] = "";
                disabled["progress"] = null;
                disabled["releaseUrl"] = "";
                disabled["auto"] = false;
                OnUpdateStatus(disabled);
                return;
            }

            object value;
            string action = message.TryGetValue("action", out value) ? Convert.ToString(value) : "";
            if (string.Equals(action, "get", StringComparison.Ordinal))
            {
                OnUpdateStatus(updater.GetStatus());
                return;
            }
            if (string.Equals(action, "check", StringComparison.Ordinal))
            {
                bool auto = false;
                if (message.TryGetValue("auto", out value) && value != null)
                {
                    try
                    {
                        auto = Convert.ToBoolean(value, CultureInfo.InvariantCulture);
                    }
                    catch
                    {
                        auto = false;
                    }
                }
                updater.Check(auto);
                return;
            }
            if (string.Equals(action, "install", StringComparison.Ordinal))
            {
                updater.Install();
            }
        }

        private void OnUpdateStatus(Dictionary<string, object> status)
        {
            try
            {
                if (IsDisposed || !IsHandleCreated)
                {
                    return;
                }
                if (InvokeRequired)
                {
                    BeginInvoke(new Action<Dictionary<string, object>>(OnUpdateStatus), status);
                    return;
                }
                if (webView != null && webView.CoreWebView2 != null)
                {
                    webView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(status));
                }
            }
            catch
            {
            }
        }

        private void OnUpdateInstallLaunched()
        {
            try
            {
                if (IsDisposed || !IsHandleCreated)
                {
                    return;
                }
                if (InvokeRequired)
                {
                    BeginInvoke(new Action(OnUpdateInstallLaunched));
                    return;
                }
                closingForUpdate = true;
                allowClose = true;
                Close();
            }
            catch
            {
            }
        }

        private void OnTrayOpenClick(object sender, EventArgs e)
        {
            ShowFromTray();
        }

        private void OnTrayCheckUpdatesClick(object sender, EventArgs e)
        {
            ShowFromTray();
            if (updater != null)
            {
                updater.Check(false);
            }
            else
            {
                Dictionary<string, object> status = new Dictionary<string, object>();
                status["type"] = "vbclock:update-status";
                status["state"] = "unsupported";
                status["message"] = "Update checks are disabled for this session.";
                status["currentVersion"] = "";
                status["latestVersion"] = null;
                status["canInstall"] = false;
                status["installLabel"] = "";
                status["progress"] = null;
                status["releaseUrl"] = "";
                status["auto"] = false;
                OnUpdateStatus(status);
            }
        }

        private void OnTrayExitClick(object sender, EventArgs e)
        {
            ExitApplication();
        }

        private void ExitApplication()
        {
            allowClose = true;
            if (trayIcon != null)
            {
                trayIcon.Visible = false;
            }
            Close();
        }

        private bool IsUiHidden()
        {
            return !Visible || WindowState == FormWindowState.Minimized || Opacity == 0;
        }

        private void HideToTray()
        {
            if (smokeTest || allowClose || closingForUpdate) return;
            try
            {
                ShowInTaskbar = false;
                Hide();
                Opacity = 1;
                if (trayIcon != null) trayIcon.Visible = true;
                PostToWebView(new Dictionary<string, object>
                {
                    { "type", "vbclock:visibility" },
                    { "hidden", true }
                });
                ScheduleSuspend();
            }
            catch
            {
            }
        }

        private void ShowFromTray()
        {
            if (IsDisposed) return;
            try
            {
                if (InvokeRequired)
                {
                    BeginInvoke(new Action(ShowFromTray));
                    return;
                }
                ResumeWebViewIfNeeded();
                Opacity = 1;
                ShowInTaskbar = true;
                if (!Visible) Show();
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                // Re-apply DWM title bar theme/accent when restoring from tray.
                ApplyTheme(currentTheme);
                ApplyAccent(currentAccent);
                Activate();
                BringToFront();
                PostToWebView(new Dictionary<string, object>
                {
                    { "type", "vbclock:visibility" },
                    { "hidden", false }
                });
                PostToWebView(new Dictionary<string, object> { { "type", "vbclock:wake" } });
            }
            catch
            {
            }
        }

        private void PostToWebView(Dictionary<string, object> payload)
        {
            try
            {
                if (webView == null || webView.CoreWebView2 == null) return;
                ResumeWebViewIfNeeded();
                webView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(payload));
            }
            catch
            {
            }
        }

        private void ResumeWebViewIfNeeded()
        {
            try
            {
                if (webView == null || webView.CoreWebView2 == null) return;
                // TrySuspendAsync/Resume are available in the WebView2 SDK we ship.
                // Use them only when the control is hidden to save memory/CPU.
                if (webView.CoreWebView2.IsSuspended)
                {
                    webView.CoreWebView2.Resume();
                }
            }
            catch
            {
            }
        }

        private void ScheduleSuspend()
        {
            if (smokeTest || suspendTimer == null) return;
            if (!IsUiHidden()) return;
            suspendTimer.Stop();
            suspendTimer.Start();
        }

        private async void OnSuspendTimerTick(object sender, EventArgs e)
        {
            suspendTimer.Stop();
            if (smokeTest || allowClose || closingForUpdate) return;
            if (!IsUiHidden()) return;
            if (webView == null || webView.CoreWebView2 == null) return;
            try
            {
                if (webView.CoreWebView2.IsSuspended) return;
                await webView.CoreWebView2.TrySuspendAsync();
            }
            catch
            {
            }
        }

        private void OnWakeTimerTick(object sender, EventArgs e)
        {
            if (nextWakeAtUtcTicks <= 0)
            {
                wakeTimer.Stop();
                return;
            }
            long now = DateTime.UtcNow.Ticks;
            if (now + TimeSpan.FromSeconds(1).Ticks < nextWakeAtUtcTicks)
            {
                // Keep polling; also keep interval reasonable for sleep/resume drift.
                return;
            }
            TriggerScheduledWake();
        }

        private void OnInstanceTimerTick(object sender, EventArgs e)
        {
            if (showEvent == null || allowClose || closingForUpdate) return;
            try
            {
                if (showEvent.WaitOne(0))
                {
                    ShowFromTray();
                }
            }
            catch
            {
            }
        }

        private void TriggerScheduledWake()
        {
            wakeTimer.Stop();
            nextWakeAtUtcTicks = 0;
            ResumeWebViewIfNeeded();
            PostToWebView(new Dictionary<string, object> { { "type", "vbclock:wake" } });
        }

        private void ScheduleNextWake(long nextAtUnixMs)
        {
            try
            {
                if (wakeTimer == null) return;
                if (nextAtUnixMs <= 0)
                {
                    nextWakeAtUtcTicks = 0;
                    wakeTimer.Stop();
                    if (IsUiHidden()) ScheduleSuspend();
                    return;
                }
                long nowUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                long delayMs = nextAtUnixMs - nowUnixMs;
                if (delayMs <= 0)
                {
                    TriggerScheduledWake();
                    return;
                }
                nextWakeAtUtcTicks = DateTime.UtcNow.Ticks + (delayMs * TimeSpan.TicksPerMillisecond);
                wakeTimer.Stop();
                // Poll periodically so sleep/hibernate/resume can't miss the due time.
                wakeTimer.Interval = (int)Math.Max(1000, Math.Min(WakePollMs, delayMs));
                wakeTimer.Start();

                // If hidden and the next wake is far away, allow suspension to save memory.
                if (IsUiHidden())
                {
                    if (delayMs > 60000)
                    {
                        ScheduleSuspend();
                    }
                    else
                    {
                        suspendTimer.Stop();
                        ResumeWebViewIfNeeded();
                    }
                }
            }
            catch
            {
            }
        }

        private void HandleRingMessage(Dictionary<string, object> message)
        {
            object value;
            string kind = message.TryGetValue("kind", out value) ? Convert.ToString(value) : "alarm";
            string title = message.TryGetValue("title", out value) ? Convert.ToString(value) : (kind == "timer" ? "Timer complete" : "Alarm");
            string sub = message.TryGetValue("sub", out value) ? Convert.ToString(value) : "";
            if (!string.IsNullOrEmpty(title) && title.Length > 120) title = title.Substring(0, 120);
            if (!string.IsNullOrEmpty(sub) && sub.Length > 200) sub = sub.Substring(0, 200);

            ResumeWebViewIfNeeded();
            ShowFromTray();
            try
            {
                TopMost = true;
                TopMost = false;
                Activate();
            }
            catch
            {
            }

            try
            {
                if (trayIcon != null && !smokeTest)
                {
                    trayIcon.Visible = true;
                    trayIcon.BalloonTipTitle = title;
                    trayIcon.BalloonTipText = string.IsNullOrEmpty(sub) ? AppTitle : sub;
                    trayIcon.BalloonTipIcon = ToolTipIcon.Info;
                    trayIcon.ShowBalloonTip(10000);
                }
            }
            catch
            {
            }
        }

        private static string GetStartupCommand()
        {
            string exe = Application.ExecutablePath;
            return "\"" + exe + "\" --background";
        }

        private static bool IsStartupEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKeyPath, false))
                {
                    if (key == null) return false;
                    string value = key.GetValue(RunValueName) as string;
                    return !string.IsNullOrEmpty(value);
                }
            }
            catch
            {
                return false;
            }
        }

        private static string SetStartupEnabled(bool enabled)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RunKeyPath))
                {
                    if (key == null) return "Could not open the startup registry key.";
                    if (enabled)
                    {
                        key.SetValue(RunValueName, GetStartupCommand());
                    }
                    else
                    {
                        try
                        {
                            key.DeleteValue(RunValueName, false);
                        }
                        catch
                        {
                        }
                    }
                }
                return "";
            }
            catch (Exception ex)
            {
                return ex.Message;
            }
        }

        private void SendStartupStatus()
        {
            bool enabled = IsStartupEnabled();
            Dictionary<string, object> status = new Dictionary<string, object>();
            status["type"] = "vbclock:startup-status";
            status["supported"] = true;
            status["enabled"] = enabled;
            status["error"] = "";
            PostToWebView(status);
        }

        private void ApplyTheme(string theme)
        {
            currentTheme = theme == "dark" ? "dark" : "light";
            bool dark = currentTheme == "dark";
            int useDark = dark ? 1 : 0;

            try
            {
                DwmSetWindowAttribute(Handle, 20, ref useDark, sizeof(int));
                DwmSetWindowAttribute(Handle, 19, ref useDark, sizeof(int));
            }
            catch
            {
            }

            Color background = BackgroundColorForTheme(currentTheme);
            BackColor = background;
            if (webView != null)
            {
                webView.DefaultBackgroundColor = background;
            }
            if (loadingLabel != null)
            {
                loadingLabel.BackColor = background;
                loadingLabel.ForeColor = dark ? Color.FromArgb(210, 210, 210) : Color.FromArgb(90, 90, 90);
            }
        }

        private void ApplyAccent(string accent)
        {
            if (string.IsNullOrEmpty(accent) || accent.Length != 7 || accent[0] != '#')
            {
                return;
            }

            int red;
            int green;
            int blue;
            if (!int.TryParse(accent.Substring(1, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out red) ||
                !int.TryParse(accent.Substring(3, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out green) ||
                !int.TryParse(accent.Substring(5, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out blue))
            {
                return;
            }

            currentAccent = accent;
            int colorRef = red | (green << 8) | (blue << 16);
            try
            {
                // DWMWA_BORDER_COLOR — Windows 11 only, harmless elsewhere.
                DwmSetWindowAttribute(Handle, 34, ref colorRef, sizeof(int));
            }
            catch
            {
            }
        }

        private void LoadWindowState()
        {
            try
            {
                if (!File.Exists(stateFile))
                {
                    return;
                }

                Dictionary<string, string> values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                foreach (string line in File.ReadAllLines(stateFile))
                {
                    int split = line.IndexOf('=');
                    if (split > 0)
                    {
                        values[line.Substring(0, split).Trim()] = line.Substring(split + 1).Trim();
                    }
                }

                string raw;
                int x = 0;
                int y = 0;
                int width = 0;
                int height = 0;
                bool hasBounds =
                    values.TryGetValue("x", out raw) && int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out x) &&
                    values.TryGetValue("y", out raw) && int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out y) &&
                    values.TryGetValue("width", out raw) && int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out width) &&
                    values.TryGetValue("height", out raw) && int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out height);

                if (hasBounds && width >= MinimumSize.Width && height >= MinimumSize.Height)
                {
                    Rectangle bounds = new Rectangle(x, y, width, height);
                    if (IsVisibleOnScreen(bounds))
                    {
                        StartPosition = FormStartPosition.Manual;
                        Bounds = bounds;
                    }
                }

                if (values.TryGetValue("maximized", out raw) && raw == "1")
                {
                    WindowState = FormWindowState.Maximized;
                }
                if (values.TryGetValue("theme", out raw) && raw == "dark")
                {
                    currentTheme = "dark";
                }
                if (values.TryGetValue("accent", out raw) && raw.Length == 7 && raw[0] == '#')
                {
                    currentAccent = raw;
                }
            }
            catch
            {
            }
        }

        private static bool IsVisibleOnScreen(Rectangle bounds)
        {
            foreach (Screen screen in Screen.AllScreens)
            {
                Rectangle overlap = Rectangle.Intersect(screen.WorkingArea, bounds);
                if (overlap.Width >= 120 && overlap.Height >= 120)
                {
                    return true;
                }
            }
            return false;
        }

        private void SaveWindowState()
        {
            try
            {
                Rectangle bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                StringBuilder text = new StringBuilder();
                text.AppendLine("x=" + bounds.X.ToString(CultureInfo.InvariantCulture));
                text.AppendLine("y=" + bounds.Y.ToString(CultureInfo.InvariantCulture));
                text.AppendLine("width=" + bounds.Width.ToString(CultureInfo.InvariantCulture));
                text.AppendLine("height=" + bounds.Height.ToString(CultureInfo.InvariantCulture));
                text.AppendLine("maximized=" + (WindowState == FormWindowState.Maximized ? "1" : "0"));
                text.AppendLine("theme=" + currentTheme);
                text.AppendLine("accent=" + currentAccent);
                File.WriteAllText(stateFile, text.ToString());
            }
            catch
            {
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (closingForUpdate)
            {
                SaveWindowState();
            }
            else if (smokeTest)
            {
                if (!smokeCompleted)
                {
                    smokeCompleted = true;
                    if (smokeTimer != null)
                    {
                        smokeTimer.Stop();
                    }
                    WriteSmokeReport("{\"ok\":false,\"error\":\"The window closed before the smoke test finished.\"}");
                    Environment.ExitCode = 1;
                }
            }
            else if (!allowClose)
            {
                if (runInBackground && !exitOnClose)
                {
                    e.Cancel = true;
                    SaveWindowState();
                    HideToTray();
                    return;
                }
                SaveWindowState();
            }
            else
            {
                SaveWindowState();
            }

            if (trayIcon != null)
            {
                trayIcon.Visible = false;
                trayIcon.Dispose();
            }
            base.OnFormClosing(e);
        }

        private void ShowFatal(Exception error)
        {
            if (smokeTest)
            {
                FailSmoke(error);
                return;
            }

            string message = "vbClock could not start.\r\n\r\n" + error.Message +
                "\r\n\r\nvbClock uses the Microsoft Edge WebView2 Runtime included with Windows 10 and 11. " +
                "If it is missing, install it from https://developer.microsoft.com/microsoft-edge/webview2/";

            if (loadingLabel != null)
            {
                loadingLabel.Text = "vbClock could not start.\r\n\r\n" + error.Message;
                loadingLabel.Visible = true;
                loadingLabel.BringToFront();
            }
            MessageBox.Show(message, AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
