using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace VbClock
{
    /// <summary>
    /// Checks GitHub Releases for a newer vbClock version, downloads the Windows
    /// installer, verifies it against the release's SHA256SUMS.txt and launches
    /// the installer silently. All network access happens on a background thread;
    /// the UI only receives status dictionaries through callbacks.
    /// </summary>
    internal sealed class UpdateManager
    {
        private const string ApiUrl = "https://api.github.com/repos/user82431/vbClock/releases/latest";
        private const string ReleasePageBase = "https://github.com/user82431/vbClock/releases/tag/";
        private const string SetupAssetName = "vbClock-Setup.exe";
        private const string ChecksumsAssetName = "SHA256SUMS.txt";
        private const int MaxApiBytes = 512 * 1024;
        private const int MaxChecksumsBytes = 128 * 1024;

        private readonly object sync = new object();
        private readonly string updatesDir;
        private readonly string currentVersion;
        private readonly int[] currentVersionParts;
        private readonly Action<Dictionary<string, object>> statusCallback;
        private readonly Action installLaunchedCallback;

        private bool busy;
        private bool autoMode;
        private string state = "idle";
        private string message = "Check for updates to see if a newer version is available.";
        private string latestVersion = "";
        private bool canInstall;
        private string installLabel = "";
        private int progress = -1;
        private string releaseUrl = "";
        private ReleaseInfo pendingRelease;
        private string pendingVersion;
        private string pendingInstallerPath;

        static UpdateManager()
        {
            // GitHub requires TLS 1.2+. The C# compiler ships with .NET Framework 4.x,
            // so set the numeric value explicitly for older reference assemblies.
            try
            {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
            }
            catch
            {
            }
        }

        public UpdateManager(
            string appDataDir,
            Action<Dictionary<string, object>> statusCallback,
            Action installLaunchedCallback)
        {
            updatesDir = Path.Combine(appDataDir, "updates");
            this.statusCallback = statusCallback;
            this.installLaunchedCallback = installLaunchedCallback;

            currentVersionParts = ReadCurrentVersion();
            currentVersion = currentVersionParts[0].ToString(CultureInfo.InvariantCulture) + "." +
                currentVersionParts[1].ToString(CultureInfo.InvariantCulture) + "." +
                currentVersionParts[2].ToString(CultureInfo.InvariantCulture);
        }

        public Dictionary<string, object> GetStatus()
        {
            lock (sync)
            {
                return BuildStatusLocked();
            }
        }

        public void Check(bool auto)
        {
            lock (sync)
            {
                if (busy)
                {
                    return;
                }
                busy = true;
                autoMode = auto;
            }

            Publish("checking", "Checking for updates...", "", false, "", -1, "");
            Task.Factory.StartNew(delegate
            {
                CheckWorker(auto);
            }, TaskCreationOptions.LongRunning);
        }

        public void Install()
        {
            ReleaseInfo release = null;
            string version = null;
            Dictionary<string, object> missingStatus = null;
            lock (sync)
            {
                if (busy)
                {
                    return;
                }
                if (pendingRelease == null || string.IsNullOrEmpty(pendingVersion))
                {
                    state = "error";
                    message = "Check for updates before installing.";
                    latestVersion = "";
                    canInstall = false;
                    installLabel = "";
                    progress = -1;
                    releaseUrl = "";
                    missingStatus = BuildStatusLocked();
                }
                else
                {
                    busy = true;
                    autoMode = false;
                    release = pendingRelease;
                    version = pendingVersion;
                }
            }

            if (missingStatus != null)
            {
                WriteStatusFile(missingStatus);
                statusCallback(missingStatus);
                return;
            }

            string pageUrl = ReleasePageBase + "v" + version;
            Task.Factory.StartNew(delegate
            {
                InstallWorker(release, version, pageUrl);
            }, TaskCreationOptions.LongRunning);
        }

        private void CheckWorker(bool auto)
        {
            string latest = "";
            string pageUrl = "";
            try
            {
                ReleaseInfo release = FetchLatestRelease();
                int[] versionParts;
                string normalized;
                if (release == null || !TryParseTag(release.tag_name, out versionParts, out normalized))
                {
                    throw new InvalidDataException("The latest GitHub release does not have a valid vX.Y.Z tag.");
                }
                if (release.draft || release.prerelease)
                {
                    throw new InvalidDataException("The latest GitHub release is not a published stable release.");
                }

                if (CompareVersions(versionParts, currentVersionParts) <= 0)
                {
                    lock (sync)
                    {
                        pendingRelease = null;
                        pendingVersion = null;
                        pendingInstallerPath = null;
                        busy = false;
                        autoMode = auto;
                        state = "up-to-date";
                        message = "vbClock " + currentVersion + " is up to date.";
                        latestVersion = currentVersion;
                        canInstall = false;
                        installLabel = "";
                        progress = -1;
                        releaseUrl = ReleasePageBase + "v" + currentVersion;
                        Dictionary<string, object> status = BuildStatusLocked();
                        WriteStatusFile(status);
                        statusCallback(status);
                    }
                    CleanupCachedDownloads();
                    return;
                }

                latest = normalized;
                pageUrl = ReleasePageBase + "v" + latest;

                ReleaseAsset setupAsset = FindAsset(release, SetupAssetName);
                ReleaseAsset sumsAsset = FindAsset(release, ChecksumsAssetName);
                if (setupAsset == null || sumsAsset == null)
                {
                    throw new InvalidDataException(
                        "The latest release does not include both vbClock-Setup.exe and SHA256SUMS.txt.");
                }
                ValidateAssetUrl(setupAsset.browser_download_url, latest, SetupAssetName);
                ValidateAssetUrl(sumsAsset.browser_download_url, latest, ChecksumsAssetName);

                lock (sync)
                {
                    pendingRelease = release;
                    pendingVersion = latest;
                    pendingInstallerPath = null;
                }

                if (!auto)
                {
                    Complete(
                        "available",
                        "vbClock " + latest + " is available. You have " + currentVersion + ".",
                        latest,
                        true,
                        "Install update",
                        -1,
                        pageUrl);
                    return;
                }

                DownloadVerifyAndInstall(release, latest, pageUrl, setupAsset, sumsAsset);
            }
            catch (Exception ex)
            {
                Fail(ex, latest, pageUrl);
            }
        }

        private void InstallWorker(ReleaseInfo release, string version, string pageUrl)
        {
            try
            {
                ReleaseAsset setupAsset = FindAsset(release, SetupAssetName);
                ReleaseAsset sumsAsset = FindAsset(release, ChecksumsAssetName);
                if (setupAsset == null || sumsAsset == null)
                {
                    throw new InvalidDataException(
                        "The release does not include both vbClock-Setup.exe and SHA256SUMS.txt.");
                }
                ValidateAssetUrl(setupAsset.browser_download_url, version, SetupAssetName);
                ValidateAssetUrl(sumsAsset.browser_download_url, version, ChecksumsAssetName);
                DownloadVerifyAndInstall(release, version, pageUrl, setupAsset, sumsAsset);
            }
            catch (Exception ex)
            {
                Fail(ex, version, pageUrl);
            }
        }

        private void DownloadVerifyAndInstall(
            ReleaseInfo release,
            string version,
            string pageUrl,
            ReleaseAsset setupAsset,
            ReleaseAsset sumsAsset)
        {
            string targetDir = GetVersionDirectory(version);
            Directory.CreateDirectory(targetDir);

            Publish("downloading", "Downloading vbClock " + version + "... 0%", version, false, "", 0, pageUrl);

            string checksums = DownloadText(sumsAsset.browser_download_url, 20000, MaxChecksumsBytes);
            string expectedHash = ParseExpectedSha256(checksums, SetupAssetName);
            if (expectedHash == null)
            {
                throw new InvalidDataException(
                    "SHA256SUMS.txt does not contain a valid SHA-256 digest for vbClock-Setup.exe.");
            }

            string installerPath = Path.Combine(targetDir, SetupAssetName);
            string partPath = installerPath + ".part";
            bool cached = false;
            if (File.Exists(installerPath))
            {
                cached = VerifySha256(installerPath, expectedHash) && VerifyInstallerVersion(installerPath, version);
                if (!cached)
                {
                    TryDeleteFile(installerPath);
                }
            }

            if (!cached)
            {
                TryDeleteFile(partPath);
                try
                {
                    DownloadFile(setupAsset.browser_download_url, partPath, setupAsset.size, version, pageUrl);
                    Publish("verifying", "Verifying vbClock " + version + "...", version, false, "", 100, pageUrl);
                    if (!VerifySha256(partPath, expectedHash))
                    {
                        throw new InvalidDataException(
                            "The downloaded update did not match the published SHA-256 checksum.");
                    }
                    if (!VerifyInstallerVersion(partPath, version))
                    {
                        throw new InvalidDataException(
                            "The downloaded installer does not report version " + version + ".");
                    }
                    if (File.Exists(installerPath))
                    {
                        TryDeleteFile(installerPath);
                    }
                    File.Move(partPath, installerPath);
                }
                catch
                {
                    TryDeleteFile(partPath);
                    throw;
                }
            }
            else
            {
                Publish("verifying", "Verifying vbClock " + version + "...", version, false, "", 100, pageUrl);
            }

            lock (sync)
            {
                pendingInstallerPath = installerPath;
                state = "installing";
                message = "Installing vbClock " + version + "...";
                latestVersion = version;
                canInstall = false;
                installLabel = "";
                progress = 100;
                releaseUrl = pageUrl;
            }
            Dictionary<string, object> installing = null;
            lock (sync)
            {
                installing = BuildStatusLocked();
            }
            WriteStatusFile(installing);
            statusCallback(installing);

            LaunchInstaller(installerPath, targetDir, version);
            try
            {
                installLaunchedCallback();
            }
            catch
            {
            }
        }

        private void LaunchInstaller(string installerPath, string targetDir, string version)
        {
            string logPath = Path.Combine(targetDir, "install.log");
            ProcessStartInfo start = new ProcessStartInfo();
            start.FileName = installerPath;
            start.Arguments = "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- " +
                "/CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS /LOG=\"" + logPath + "\"";
            start.WorkingDirectory = targetDir;
            start.UseShellExecute = false;
            start.EnvironmentVariables["VBCLOCK_AUTOUPDATE"] = "1";

            Process installer = Process.Start(start);
            if (installer == null)
            {
                throw new InvalidOperationException("The update installer could not be started.");
            }
        }

        private ReleaseInfo FetchLatestRelease()
        {
            string json = DownloadText(ApiUrl, 15000, MaxApiBytes);
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            serializer.MaxJsonLength = MaxApiBytes;
            ReleaseInfo release = serializer.Deserialize<ReleaseInfo>(json);
            if (release == null)
            {
                throw new InvalidDataException("GitHub returned an empty release description.");
            }
            return release;
        }

        private string DownloadText(string url, int timeoutMs, int maxBytes)
        {
            HttpWebRequest request = CreateRequest(url);
            request.Timeout = timeoutMs;
            request.ReadWriteTimeout = timeoutMs;

            using (WebResponse response = request.GetResponse())
            using (Stream stream = response.GetResponseStream())
            using (MemoryStream memory = new MemoryStream())
            {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                {
                    if (memory.Length + read > maxBytes)
                    {
                        throw new InvalidDataException("The update server response was too large.");
                    }
                    memory.Write(buffer, 0, read);
                }
                return Encoding.UTF8.GetString(memory.ToArray());
            }
        }

        private void DownloadFile(string url, string partPath, long expectedSize, string version, string pageUrl)
        {
            if (expectedSize <= 0 || expectedSize > 1024L * 1024L * 1024L)
            {
                throw new InvalidDataException("The release's installer size is not valid.");
            }

            HttpWebRequest request = CreateRequest(url);
            request.Timeout = 30000;
            request.ReadWriteTimeout = 60000;

            using (WebResponse response = request.GetResponse())
            using (Stream input = response.GetResponseStream())
            using (FileStream output = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                long total = response.ContentLength > 0 ? response.ContentLength : expectedSize;
                byte[] buffer = new byte[65536];
                long downloaded = 0;
                int lastPercent = -1;
                DateTime lastReport = DateTime.MinValue;
                int read;
                while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                {
                    output.Write(buffer, 0, read);
                    downloaded += read;
                    if (downloaded > expectedSize)
                    {
                        throw new InvalidDataException("The downloaded installer is larger than expected.");
                    }

                    int percent = (int)Math.Min(100L, (downloaded * 100L) / total);
                    DateTime now = DateTime.UtcNow;
                    if (percent != lastPercent &&
                        (lastPercent < 0 || percent >= lastPercent + 2 ||
                         (now - lastReport).TotalMilliseconds >= 250))
                    {
                        lastPercent = percent;
                        lastReport = now;
                        Publish(
                            "downloading",
                            "Downloading vbClock " + version + "... " + percent.ToString(CultureInfo.InvariantCulture) + "%",
                            version,
                            false,
                            "",
                            percent,
                            pageUrl);
                    }
                }
                if (downloaded != expectedSize)
                {
                    throw new InvalidDataException("The downloaded installer size does not match the release asset size.");
                }
            }
        }

        private HttpWebRequest CreateRequest(string url)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || uri.Scheme != Uri.UriSchemeHttps)
            {
                throw new InvalidOperationException("Update downloads require HTTPS.");
            }
            if (!string.Equals(uri.Host, "github.com", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(uri.Host, "api.github.com", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Unexpected update server host.");
            }

            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(uri);
            request.Method = "GET";
            request.UserAgent = "vbClock/" + currentVersion;
            request.Accept = "application/vnd.github+json";
            request.AllowAutoRedirect = true;
            request.MaximumAutomaticRedirections = 5;
            request.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            if (string.Equals(uri.Host, "api.github.com", StringComparison.OrdinalIgnoreCase))
            {
                request.Headers["X-GitHub-Api-Version"] = "2022-11-28";
            }
            return request;
        }

        private void Complete(
            string newState,
            string newMessage,
            string version,
            bool canInstallNow,
            string installLabelNow,
            int progressNow,
            string pageUrl)
        {
            Dictionary<string, object> status;
            lock (sync)
            {
                busy = false;
                state = newState;
                message = newMessage;
                latestVersion = version ?? "";
                canInstall = canInstallNow;
                installLabel = installLabelNow ?? "";
                progress = progressNow;
                releaseUrl = pageUrl ?? "";
                status = BuildStatusLocked();
            }
            WriteStatusFile(status);
            statusCallback(status);
        }

        private void Publish(
            string newState,
            string newMessage,
            string version,
            bool canInstallNow,
            string installLabelNow,
            int progressNow,
            string pageUrl)
        {
            Dictionary<string, object> status;
            lock (sync)
            {
                state = newState;
                message = newMessage;
                latestVersion = version ?? "";
                canInstall = canInstallNow;
                installLabel = installLabelNow ?? "";
                progress = progressNow;
                releaseUrl = pageUrl ?? "";
                status = BuildStatusLocked();
            }
            WriteStatusFile(status);
            statusCallback(status);
        }

        private void Fail(Exception error, string version, string pageUrl)
        {
            bool retry = false;
            lock (sync)
            {
                retry = pendingRelease != null && !string.IsNullOrEmpty(pendingVersion) &&
                    string.Equals(pendingVersion, version, StringComparison.Ordinal);
            }

            Dictionary<string, object> status;
            lock (sync)
            {
                busy = false;
                state = "error";
                message = FriendlyError(error);
                latestVersion = version ?? "";
                canInstall = retry;
                installLabel = retry ? "Retry update" : "";
                progress = -1;
                releaseUrl = pageUrl ?? "";
                status = BuildStatusLocked();
            }
            WriteStatusFile(status);
            statusCallback(status);
        }

        private Dictionary<string, object> BuildStatusLocked()
        {
            Dictionary<string, object> status = new Dictionary<string, object>();
            status["type"] = "vbclock:update-status";
            status["state"] = state;
            status["message"] = message;
            status["currentVersion"] = currentVersion;
            status["latestVersion"] = string.IsNullOrEmpty(latestVersion) ? null : latestVersion;
            status["canInstall"] = canInstall;
            status["installLabel"] = installLabel ?? "";
            status["progress"] = progress >= 0 ? (object)progress : null;
            status["releaseUrl"] = releaseUrl ?? "";
            status["auto"] = autoMode;
            return status;
        }

        private void WriteStatusFile(Dictionary<string, object> status)
        {
            try
            {
                Directory.CreateDirectory(updatesDir);
                Dictionary<string, object> record = new Dictionary<string, object>(status);
                record["checkedAt"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                File.WriteAllText(
                    Path.Combine(updatesDir, "update-status.json"),
                    serializer.Serialize(record),
                    new UTF8Encoding(false));
            }
            catch
            {
            }
        }

        private void CleanupCachedDownloads()
        {
            try
            {
                if (!Directory.Exists(updatesDir))
                {
                    return;
                }
                foreach (string directory in Directory.GetDirectories(updatesDir))
                {
                    try
                    {
                        Directory.Delete(directory, true);
                    }
                    catch
                    {
                    }
                }
            }
            catch
            {
            }
        }

        private string GetVersionDirectory(string version)
        {
            int[] parts;
            string normalized;
            if (!TryParsePlainVersion(version, out parts, out normalized))
            {
                throw new InvalidOperationException("Invalid update version.");
            }
            string root = Path.GetFullPath(updatesDir).TrimEnd(Path.DirectorySeparatorChar);
            string target = Path.GetFullPath(Path.Combine(root, "v" + normalized));
            if (!target.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Invalid update directory.");
            }
            return target;
        }

        private static ReleaseAsset FindAsset(ReleaseInfo release, string name)
        {
            if (release.assets == null)
            {
                return null;
            }
            foreach (ReleaseAsset asset in release.assets)
            {
                if (asset != null && string.Equals(asset.name, name, StringComparison.Ordinal))
                {
                    return asset;
                }
            }
            return null;
        }

        private static void ValidateAssetUrl(string url, string version, string fileName)
        {
            Uri uri;
            string expectedPath = "/user82431/vbClock/releases/download/v" + version + "/" + fileName;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) ||
                uri.Scheme != Uri.UriSchemeHttps ||
                !string.Equals(uri.Host, "github.com", StringComparison.OrdinalIgnoreCase) ||
                !string.IsNullOrEmpty(uri.UserInfo) ||
                !string.IsNullOrEmpty(uri.Query) ||
                !string.IsNullOrEmpty(uri.Fragment) ||
                !string.Equals(uri.AbsolutePath, expectedPath, StringComparison.Ordinal))
            {
                throw new InvalidDataException("The release asset URL for " + fileName + " is not a trusted GitHub URL.");
            }
        }

        private static string ParseExpectedSha256(string checksums, string fileName)
        {
            if (string.IsNullOrEmpty(checksums))
            {
                return null;
            }
            string[] lines = checksums.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
            Regex pattern = new Regex(@"^([0-9a-fA-F]{64})[ \t]+\*?(.+)$");
            foreach (string rawLine in lines)
            {
                string line = rawLine.Trim();
                if (line.Length == 0)
                {
                    continue;
                }
                Match match = pattern.Match(line);
                if (!match.Success)
                {
                    continue;
                }
                string name = match.Groups[2].Value.Trim();
                if (name.StartsWith("./", StringComparison.Ordinal))
                {
                    name = name.Substring(2);
                }
                if (string.Equals(name, fileName, StringComparison.Ordinal))
                {
                    return match.Groups[1].Value.ToUpperInvariant();
                }
            }
            return null;
        }

        private static bool VerifySha256(string path, string expectedHash)
        {
            using (FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(stream);
                StringBuilder text = new StringBuilder(hash.Length * 2);
                foreach (byte value in hash)
                {
                    text.Append(value.ToString("X2", CultureInfo.InvariantCulture));
                }
                return string.Equals(text.ToString(), expectedHash, StringComparison.OrdinalIgnoreCase);
            }
        }

        private static bool VerifyInstallerVersion(string installerPath, string expectedVersion)
        {
            try
            {
                string productVersion = FileVersionInfo.GetVersionInfo(installerPath).ProductVersion;
                int[] parts;
                string normalized;
                if (!TryParsePlainVersion(productVersion, out parts, out normalized))
                {
                    return false;
                }
                return string.Equals(normalized, expectedVersion, StringComparison.Ordinal);
            }
            catch
            {
                return false;
            }
        }

        private static int[] ReadCurrentVersion()
        {
            string raw = "";
            try
            {
                raw = FileVersionInfo.GetVersionInfo(Application.ExecutablePath).FileVersion;
            }
            catch
            {
            }
            int[] parts;
            string normalized;
            if (TryParsePlainVersion(raw, out parts, out normalized))
            {
                return parts;
            }
            return new int[] { 0, 0, 0 };
        }

        private static bool TryParsePlainVersion(string text, out int[] parts, out string normalized)
        {
            parts = null;
            normalized = null;
            if (string.IsNullOrEmpty(text))
            {
                return false;
            }
            Match match = Regex.Match(text.Trim(), @"^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:\.(\d{1,6}))?$");
            if (!match.Success)
            {
                return false;
            }
            int major;
            int minor;
            int patch;
            if (!int.TryParse(match.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out major) ||
                !int.TryParse(match.Groups[2].Value, NumberStyles.None, CultureInfo.InvariantCulture, out minor) ||
                !int.TryParse(match.Groups[3].Value, NumberStyles.None, CultureInfo.InvariantCulture, out patch))
            {
                return false;
            }
            parts = new int[] { major, minor, patch };
            normalized = major.ToString(CultureInfo.InvariantCulture) + "." +
                minor.ToString(CultureInfo.InvariantCulture) + "." +
                patch.ToString(CultureInfo.InvariantCulture);
            return true;
        }

        private static bool TryParseTag(string tag, out int[] parts, out string normalized)
        {
            parts = null;
            normalized = null;
            if (string.IsNullOrEmpty(tag))
            {
                return false;
            }
            Match match = Regex.Match(tag.Trim(), @"^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$");
            if (!match.Success)
            {
                return false;
            }
            return TryParsePlainVersion(tag.Trim().Substring(1), out parts, out normalized);
        }

        private static int CompareVersions(int[] left, int[] right)
        {
            for (int index = 0; index < 3; index++)
            {
                if (left[index] < right[index])
                {
                    return -1;
                }
                if (left[index] > right[index])
                {
                    return 1;
                }
            }
            return 0;
        }

        private static string FriendlyError(Exception error)
        {
            WebException webError = error as WebException;
            if (webError != null)
            {
                HttpWebResponse response = webError.Response as HttpWebResponse;
                if (response != null)
                {
                    int code = (int)response.StatusCode;
                    if (code == 403)
                    {
                        return "GitHub rejected the update request (HTTP 403). The unauthenticated rate limit may have been reached; try again later.";
                    }
                    if (code == 404)
                    {
                        return "No published vbClock release was found on GitHub.";
                    }
                    return "The update server returned HTTP " + code.ToString(CultureInfo.InvariantCulture) + ".";
                }
                if (webError.Status == WebExceptionStatus.Timeout)
                {
                    return "The update server did not respond in time.";
                }
                if (webError.Status == WebExceptionStatus.NameResolutionFailure ||
                    webError.Status == WebExceptionStatus.ConnectFailure ||
                    webError.Status == WebExceptionStatus.ProxyNameResolutionFailure)
                {
                    return "Could not connect to GitHub to check for updates.";
                }
                if (webError.Status == WebExceptionStatus.TrustFailure ||
                    webError.Status == WebExceptionStatus.SecureChannelFailure)
                {
                    return "Could not establish a secure connection to GitHub.";
                }
            }
            if (error is InvalidDataException || error is InvalidOperationException)
            {
                return error.Message;
            }
            if (error is IOException)
            {
                return "The update could not be downloaded or saved: " + error.Message;
            }
            return "Update failed: " + (error == null ? "unknown error" : error.Message);
        }

        private static void TryDeleteFile(string path)
        {
            try
            {
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
            }
        }

        public sealed class ReleaseInfo
        {
            public string tag_name { get; set; }
            public bool draft { get; set; }
            public bool prerelease { get; set; }
            public string html_url { get; set; }
            public List<ReleaseAsset> assets { get; set; }
        }

        public sealed class ReleaseAsset
        {
            public string name { get; set; }
            public string browser_download_url { get; set; }
            public long size { get; set; }
        }
    }
}
