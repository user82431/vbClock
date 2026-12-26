using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace VbClock
{
    internal static class Program
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

        [STAThread]
        private static int Main(string[] args)
        {
            bool smokeTest = false;
            bool updatesDisabled = false;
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

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            try
            {
                Application.Run(new MainForm(smokeTest, userDataDir, smokeReportFile, updatesDisabled));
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
