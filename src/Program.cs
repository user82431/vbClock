using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace VbClock
{
    internal static class Program
    {
        private const string SingleInstanceMutexName = "Local\\VbClock.Desktop.SingleInstance";
        private const string ShowEventName = "Local\\VbClock.Desktop.Show";

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

        [STAThread]
        private static int Main(string[] args)
        {
            bool smokeTest = false;
            bool updatesDisabled = false;
            bool startInBackground = false;
            bool exitOnClose = false;
            string userDataDir = null;
            string smokeReportFile = null;

            foreach (string arg in args)
            {
                if (string.Equals(arg, "--smoke-test", StringComparison.OrdinalIgnoreCase))
                {
                    smokeTest = true;
                }
                else if (string.Equals(arg, "--no-update", StringComparison.OrdinalIgnoreCase))
                {
                    updatesDisabled = true;
                }
                else if (string.Equals(arg, "--exit-on-close", StringComparison.OrdinalIgnoreCase))
                {
                    exitOnClose = true;
                }
                else if (string.Equals(arg, "--background", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(arg, "--autostart", StringComparison.OrdinalIgnoreCase))
                {
                    startInBackground = true;
                }
                else if (arg.StartsWith("--user-data-dir=", StringComparison.OrdinalIgnoreCase))
                {
                    userDataDir = arg.Substring("--user-data-dir=".Length).Trim('"');
                }
                else if (arg.StartsWith("--smoke-report=", StringComparison.OrdinalIgnoreCase))
                {
                    smokeReportFile = arg.Substring("--smoke-report=".Length).Trim('"');
                }
            }

            try
            {
                SetCurrentProcessExplicitAppUserModelID("VbClock.Desktop.1");
            }
            catch
            {
            }

            bool ownsMutex = false;
            Mutex singleInstance = null;
            EventWaitHandle showEvent = null;
            if (!smokeTest)
            {
                try
                {
                    singleInstance = new Mutex(true, SingleInstanceMutexName, out ownsMutex);
                    showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName);
                    if (!ownsMutex)
                    {
                        try { showEvent.Set(); } catch { }
                        return 0;
                    }
                }
                catch
                {
                    // If single-instance plumbing fails, continue rather than blocking launch.
                    ownsMutex = true;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            try
            {
                try
                {
                    Application.Run(new MainForm(smokeTest, userDataDir, smokeReportFile, updatesDisabled, startInBackground, exitOnClose, showEvent));
                }
                finally
                {
                    try { if (showEvent != null) showEvent.Dispose(); } catch { }
                    try
                    {
                        if (singleInstance != null)
                        {
                            if (ownsMutex)
                            {
                                try { singleInstance.ReleaseMutex(); } catch { }
                            }
                            singleInstance.Dispose();
                        }
                    }
                    catch
                    {
                    }
                }
            }
            catch (Exception ex)
            {
                Environment.ExitCode = 1;
                if (smokeTest)
                {
                    try
                    {
                        if (!string.IsNullOrEmpty(smokeReportFile))
                        {
                            string directory = System.IO.Path.GetDirectoryName(smokeReportFile);
                            if (!string.IsNullOrEmpty(directory))
                            {
                                System.IO.Directory.CreateDirectory(directory);
                            }
                            System.IO.File.WriteAllText(
                                smokeReportFile,
                                "{\"ok\":false,\"error\":\"" + ex.Message.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"}");
                        }
                    }
                    catch
                    {
                    }
                }
                else
                {
                    MessageBox.Show(
                        "vbClock could not start.\r\n\r\n" + ex.Message,
                        "vbClock",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
            }

            return Environment.ExitCode;
        }
    }
}
