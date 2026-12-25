using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("热力学与统计物理阅读器 · 开源版")]
[assembly: AssemblyDescription("ChatGPT和憨味米共同制作 · 离线阅读器")]
[assembly: AssemblyCompany("ChatGPT和憨味米共同制作")]
[assembly: AssemblyProduct("热力学与统计物理阅读器 · 开源版")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

internal static class Program
{
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [STAThread] private static int Main(string[] args)
    {
        try
        {
            if (args.Length == 1 && (args[0] == "--verify-release" || args[0] == "--verify-content"))
            {
                ReleaseVerifier.Verify();
                if (args[0] == "--verify-content") using (BookStore store = BookStore.Load()) store.VerifyEveryResource();
                return 0;
            }
            SetProcessDPIAware();
            Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
            RuntimeSupport.CleanupOldSessions();
            Application.Run(new ReaderForm());
            return 0;
        }
        catch (Exception error)
        {
            if (args.Length > 0) return 2;
            MessageBox.Show("阅读器无法启动。\n\n" + error.Message + "\n\n请使用完整的原版 App 文件夹。", "热力学与统计物理阅读器 · 开源版", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }
    }
}

internal sealed class ReaderForm : Form
{
    internal const string Origin = "https://open-thermo.hwm.invalid";
    private WebView2 view;
    private CoreWebView2Environment environment;
    private BookStore store;
    private readonly ToolStrip tools = new ToolStrip();
    private readonly ToolStripButton back = new ToolStripButton("← 返回");
    private readonly ToolStripButton forward = new ToolStripButton("前进 →");
    private readonly ToolStripButton home = new ToolStripButton("全书目录");
    private readonly ToolStripButton print = new ToolStripButton("打印");
    private readonly ToolStripButton verify = new ToolStripButton("版本与校验");
    private readonly ToolStripLabel status = new ToolStripLabel("正在核对资料…");
    private readonly Label loading = new Label();

    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
    private string sessionPath;

    private int browserPid;
    private readonly TaskCompletionSource<bool> runtimeExited = new TaskCompletionSource<bool>();
    private bool closing;
    private bool cleanupDone;


    private string learningFile, textbookFile;
    private string textbookPath;
    private string textbookResource;
    private readonly List<FileStream> textbookStreams = new List<FileStream>();

    internal ReaderForm()
    {

        Text = "热力学与统计物理阅读器 · 开源版 · ChatGPT和憨味米共同制作";
        Rectangle desktop = Screen.FromPoint(Cursor.Position).WorkingArea;
        ClientSize = new Size(Math.Min(1440,desktop.Width-50),Math.Min(1000,desktop.Height-70)); MinimumSize = new Size(690, 490); StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Microsoft YaHei UI", 9F); BackColor = Color.FromArgb(245, 242, 233);
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        tools.GripStyle = ToolStripGripStyle.Hidden; tools.RenderMode = ToolStripRenderMode.System;
        tools.AccessibleName = "阅读导航";
        tools.BackColor = Color.FromArgb(238, 238, 228); tools.Padding = new Padding(9, 4, 9, 4);
        tools.Items.AddRange(new ToolStripItem[] { back, forward, new ToolStripSeparator(), home, print, new ToolStripSeparator(), status });
        verify.Text = "版本与校验(&V)"; verify.Alignment = ToolStripItemAlignment.Right; tools.Items.Add(verify); tools.Dock = DockStyle.Top;
        loading.Text = "热力学与统计物理阅读器 · 开源版\n\n正在验证版本签名与内容完整性…\n\nChatGPT和憨味米共同制作";
        loading.Dock = DockStyle.Fill; loading.TextAlign = ContentAlignment.MiddleCenter; loading.Font = new Font("Microsoft YaHei UI", 14F);
        Controls.Add(loading); Controls.Add(tools); loading.BringToFront();
        back.Enabled = forward.Enabled = home.Enabled = print.Enabled = verify.Enabled = false;
        back.Click += delegate { if (view.CoreWebView2.CanGoBack) view.CoreWebView2.GoBack(); };
        forward.Click += delegate { if (view.CoreWebView2.CanGoForward) view.CoreWebView2.GoForward(); };
        home.Click += delegate { view.CoreWebView2.Navigate(Origin + "/index.html"); };
        print.Click += delegate { PrintCurrentPage(); };
        verify.Click += VerifyClicked;
        Shown += async delegate { await Initialize(); };
        FormClosing += ClosingAsync;
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == (Keys.Alt | Keys.V) && verify.Enabled && !closing)
        { VerifyClicked(this, EventArgs.Empty); return true; }
        if (view != null && view.CoreWebView2 != null && !closing) {
            if(keyData == (Keys.Alt | Keys.Left) && view.CoreWebView2.CanGoBack) { view.CoreWebView2.GoBack(); return true; }
            if(keyData == (Keys.Alt | Keys.Right) && view.CoreWebView2.CanGoForward) { view.CoreWebView2.GoForward(); return true; }
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    private async Task Initialize()
    {
        try
        {
            store = await Task.Run(() => {
                ReleaseVerifier.Verify();
                return BookStore.Load(); });
            if (closing || IsDisposed) { store.Dispose(); return; }

            sessionPath = RuntimeSupport.CreateSession();
            string appData = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (String.IsNullOrEmpty(appData) || !Regex.IsMatch(appData, @"^[A-Za-z]:[\\/]"))
                appData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string stateRoot = Path.Combine(appData, "HWM-THERMOReader-Open");


            Directory.CreateDirectory(stateRoot);

            learningFile = Path.Combine(stateRoot, "learning-state.json");
            textbookFile = Path.Combine(stateRoot, "textbook.json");

            if (File.Exists(textbookFile))
                try { textbookPath = json.Deserialize<string>(File.ReadAllText(textbookFile, Encoding.UTF8)); } catch { }
            RenewTextbookResource();
            // Do not inherit debugging or browser-executable overrides from the user's environment.
            foreach (string name in new[] { "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", "WEBVIEW2_USER_DATA_FOLDER", "WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER", "WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER" }) Environment.SetEnvironmentVariable(name, null);
            CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
            options.Language = "zh-CN"; options.ExclusiveUserDataFolderAccess = true;
            options.IsCustomCrashReportingEnabled = true;
            options.AdditionalBrowserArguments = "--disable-background-networking --disable-domain-reliability --disable-sync --disable-breakpad --host-resolver-rules=\"MAP * ~NOTFOUND\" --disable-component-update --disable-features=msEdgeShoppingAssistant,msEdgeCollections,msEdgeHubAppStore --no-first-run";
            environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(sessionPath, "profile"), options);
            environment.BrowserProcessExited += delegate { runtimeExited.TrySetResult(true); };
            if (closing || IsDisposed) return;
            view = new WebView2(); view.Dock = DockStyle.Fill; view.AllowExternalDrop = false;
            Controls.Add(view); tools.BringToFront(); view.BringToFront();
            CoreWebView2ControllerOptions controller = environment.CreateCoreWebView2ControllerOptions();
            controller.IsInPrivateModeEnabled = true; controller.ProfileName = "Reader";
            await view.EnsureCoreWebView2Async(environment, controller);
            if (closing || IsDisposed) { view.Dispose(); return; }
            CoreWebView2 core = view.CoreWebView2;
            browserPid = (int)core.BrowserProcessId;
            CoreWebView2Settings settings = core.Settings;
            settings.AreDevToolsEnabled = false; settings.AreHostObjectsAllowed = false;
            settings.AreBrowserAcceleratorKeysEnabled = false; settings.IsBuiltInErrorPageEnabled = false;
            settings.IsStatusBarEnabled = false; settings.IsGeneralAutofillEnabled = false; settings.IsPasswordAutosaveEnabled = false;
            settings.AreDefaultScriptDialogsEnabled = true; settings.IsWebMessageEnabled = true;
            // All content is signed and local; remote pages are never hosted in this isolated profile.
            settings.IsReputationCheckingRequired = false;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += ResourceRequested;
            core.NavigationStarting += NavigationStarting;
            core.FrameNavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e) {
                Uri parent, target;
                bool hasParent=Uri.TryCreate(core.Source,UriKind.Absolute,out parent) && IsInternal(parent);
                bool allowed=hasParent && Uri.TryCreate(e.Uri,UriKind.Absolute,out target) &&
                    ((ResourceName(parent)=="source-reference.html" && IsSelectedTextbook(target)) ||
                    ((ResourceName(parent)??"").StartsWith("pages/",StringComparison.Ordinal) && IsDemo(ResourceName(target))));
                e.Cancel=!(allowed || e.Uri=="about:blank");
            };
            core.NewWindowRequested += NewWindowRequested;
            core.LaunchingExternalUriScheme += delegate(object sender, CoreWebView2LaunchingExternalUriSchemeEventArgs e) { e.Cancel = true; };
            core.DownloadStarting += delegate(object sender, CoreWebView2DownloadStartingEventArgs e)
            {
                Uri download;
                bool publicNotice = Uri.TryCreate(e.DownloadOperation.Uri, UriKind.Absolute, out download) && IsInternal(download) && ResourceName(download) == "署名与使用说明.txt";
                e.Cancel = !publicNotice; e.Handled = !publicNotice;
            };
            core.PermissionRequested += delegate(object sender, CoreWebView2PermissionRequestedEventArgs e) { e.State = CoreWebView2PermissionState.Deny; };
            core.ContextMenuRequested += ContextMenuRequested;
            core.WebMessageReceived += PreferenceMessage;
            core.HistoryChanged += delegate { back.Enabled = core.CanGoBack; forward.Enabled = core.CanGoForward; };
            core.DocumentTitleChanged += delegate { if(!String.IsNullOrEmpty(core.DocumentTitle)) Text = "热力学与统计物理阅读器 · 开源版 · " + core.DocumentTitle; };
            core.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
            {
                status.Text = e.IsSuccess ? "离线阅读 · 内容已校验" : "页面未能打开，请返回目录";
                if(!String.IsNullOrEmpty(core.DocumentTitle)) Text = "热力学与统计物理阅读器 · 开源版 · " + core.DocumentTitle;
            };
            core.ProcessFailed += delegate { status.Text = "阅读组件已停止，请关闭后重新打开"; };
            await core.CallDevToolsProtocolMethodAsync("Network.enable", "{}");
            await core.CallDevToolsProtocolMethodAsync("Network.emulateNetworkConditions", "{\"offline\":true,\"latency\":0,\"downloadThroughput\":-1,\"uploadThroughput\":-1}");
            await core.CallDevToolsProtocolMethodAsync("Network.setCacheDisabled", "{\"cacheDisabled\":true}");
            await core.CallDevToolsProtocolMethodAsync("Network.setBypassServiceWorker", "{\"bypass\":true}");
            using (Stream script = Assembly.GetExecutingAssembly().GetManifestResourceStream("NativeReaderBridge"))
            using (StreamReader reader = new StreamReader(script, Encoding.UTF8)) {
                string seed = json.Serialize(LoadLearning());
                await core.AddScriptToExecuteOnDocumentCreatedAsync(reader.ReadToEnd().Replace("__READER_SEED__", seed));
            }
            await core.AddScriptToExecuteOnDocumentCreatedAsync("addEventListener('keydown',e=>{if(window===top&&location.origin==='https://open-thermo.hwm.invalid'&&e.altKey&&!e.ctrlKey&&!e.shiftKey&&e.key.toLowerCase()==='v'){e.preventDefault();window.chrome.webview.postMessage({type:'verify-content'});}},true);");
            await core.AddScriptToExecuteOnDocumentCreatedAsync("(()=>{if(window!==top||location.origin!=='https://open-thermo.hwm.invalid')return;window.print=()=>window.chrome.webview.postMessage({type:'print-page'});addEventListener('keydown',e=>{if(e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='p'){e.preventDefault();window.print();}},true);})();");
            loading.Visible = false; home.Enabled = print.Enabled = verify.Enabled = true;
            core.Navigate(Origin + "/index.html");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            if (closing || IsDisposed) return;
            loading.Text="未检测到 Microsoft Edge WebView2 Runtime。\n\n请先安装 Microsoft 提供的 x64 Evergreen Runtime，再打开阅读器。";
            loading.Visible=true; loading.BringToFront(); status.Text="缺少运行组件";
        }
        catch (Exception error)
        {
            if (closing || IsDisposed) return;
            loading.Text = "阅读器无法打开\n\n" + error.Message + "\n\n请完整复制整个 App 文件夹后再试。";
            loading.Visible = true; tools.BringToFront(); loading.BringToFront(); status.Text = "校验或初始化失败";
        }
    }

    private static bool IsInternal(Uri uri)
    { return uri != null && uri.Scheme == "https" && uri.Host == "open-thermo.hwm.invalid" && uri.Port == 443 && uri.UserInfo.Length == 0; }
    private static bool IsDemo(string name) { return name!=null && Regex.IsMatch(name,@"^demos/d[0-9]+\.html$"); }
    private static string ResourceName(Uri uri)
    {
        if (!IsInternal(uri)) return null;
        string name = Uri.UnescapeDataString(uri.AbsolutePath).TrimStart('/');
        if (name.Length == 0) name = "index.html";

        if (name.IndexOf('\\') >= 0 || name.IndexOf('\0') >= 0 || name.Split('/').Any(x => x == "." || x == "..")) return null;
        return name;
    }
    private void ResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            Uri uri; Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out uri);
            if (IsSelectedTextbook(uri) && (e.Request.Method == "GET" || e.Request.Method == "HEAD")) {
                ServeTextbook(e);
                return;
            }
            string name = ResourceName(uri); byte[] bytes = null;
            int code = 200; string reason = "OK";
            if (e.Request.Method != "GET" && e.Request.Method != "HEAD") { code = 405; reason = "Method Not Allowed"; }
            else if (name == null) { code = 403; reason = "Forbidden"; }
            else { bytes = store.Read(name); if (bytes == null) { code = 404; reason = "Not Found"; } }
            if (bytes != null && name.StartsWith("pages/", StringComparison.Ordinal) && name.EndsWith(".html", StringComparison.Ordinal))
                bytes = WithLocalMathDefinitions(name, bytes);
            string mime = Mime(name);
            string headers = "Content-Type: " + mime + "\r\nCache-Control: no-store, max-age=0\r\nPragma: no-cache\r\nExpires: 0\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n";
            if (bytes != null && mime.StartsWith("text/html", StringComparison.Ordinal)) headers += "Content-Security-Policy: " + Csp(bytes, name) + "\r\n";
            MemoryStream body = new MemoryStream(e.Request.Method == "HEAD" ? new byte[0] : (bytes ?? new byte[0]), false);
            e.Response = environment.CreateWebResourceResponse(body, code, reason, headers);
        }
        catch { e.Response = environment.CreateWebResourceResponse(null, 500, "Content Verification Failed", "Cache-Control: no-store\r\nContent-Type: text/plain"); status.Text = "阅读资源无法校验，请重新打开原版 App"; }
    }
    // One installed page has hundreds of external SVG <use> targets. WebView2
    // treats different fragments as separate loads in a no-store profile.
    // Combine only the signed page and its own signed sprite in this memory response.
    private byte[] WithLocalMathDefinitions(string name, byte[] page)
    {
        string key = "assets/math/" + Path.GetFileNameWithoutExtension(name) + ".svg";
        string html = Encoding.UTF8.GetString(page);
        string external = "href=\"../" + key + "#";
        if (!html.Contains(external)) return page;
        byte[] signedSprite = store.Read(key);
        if (signedSprite == null) throw new InvalidDataException("公式图集未找到：" + key);
        string sprite = Encoding.UTF8.GetString(signedSprite);
        if (!sprite.StartsWith("<svg ", StringComparison.Ordinal)) throw new InvalidDataException("公式图集格式不符。");
        int body = html.IndexOf("<body ", StringComparison.Ordinal);
        int where = body < 0 ? -1 : html.IndexOf('>', body);
        if (where < 0) throw new InvalidDataException("阅读页缺少正文。");
        sprite = "<svg width=\"0\" height=\"0\" aria-hidden=\"true\" focusable=\"false\" style=\"position:absolute;pointer-events:none\" " + sprite.Substring(5);
        html = html.Replace(external, "href=\"#").Insert(where + 1, sprite);
        return Encoding.UTF8.GetBytes(html);
    }

    private static string Mime(string name)
    {
        switch (Path.GetExtension(name ?? "").ToLowerInvariant())
        { case ".html": return "text/html; charset=utf-8"; case ".css": return "text/css; charset=utf-8"; case ".js": return "application/javascript; charset=utf-8"; case ".json": return "application/json; charset=utf-8"; case ".svg": return "image/svg+xml"; case ".png": return "image/png"; case ".jpg": case ".jpeg": return "image/jpeg"; case ".pdf": return "application/pdf"; case ".woff": return "font/woff"; case ".woff2": return "font/woff2"; case ".otf": return "font/otf"; case ".ttf": return "font/ttf"; case ".txt": return "text/plain; charset=utf-8"; default: return "application/octet-stream"; }
    }
    private static string Csp(byte[] html, string name)
    {
        string hashes = "";
        foreach (Match match in Regex.Matches(Encoding.UTF8.GetString(html), @"<script\b[^>]*>([\s\S]*?)</script>", RegexOptions.IgnoreCase))
            using (SHA256 h = SHA256.Create()) hashes += " 'sha256-" + Convert.ToBase64String(h.ComputeHash(Encoding.UTF8.GetBytes(match.Groups[1].Value.Replace("\r\n","\n").Replace("\r","\n")))) + "'";
        if(IsDemo(name)) return "default-src 'none'; script-src"+hashes+"; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors "+Origin+"; sandbox allow-scripts";
        string frames = name == "source-reference.html" ? Origin + "/selected-textbook/" :
            (name.StartsWith("pages/",StringComparison.Ordinal) ? Origin+"/demos/" : "'none'");
        return "default-src 'none'; script-src 'self'" + hashes + "; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; frame-src " + frames + "; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    }
    private void NavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
    {
        Uri uri; Uri.TryCreate(e.Uri, UriKind.Absolute, out uri);
        if (IsInternal(uri) && ResourceName(uri) != null && !IsDemo(ResourceName(uri))) {
            if (!IsSelectedTextbook(uri) && ResourceName(uri) != "source-reference.html") CloseTextbookStreams();
            return;
        }
        e.Cancel = true;
    }
    private void NewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
    }
    private void ContextMenuRequested(object sender, CoreWebView2ContextMenuRequestedEventArgs e)
    {
        // Keep reading operations such as copy and select-all, remove page/source export shortcuts.
        HashSet<string> allowed = new HashSet<string>(new[] { "copy", "selectAll", "copyLinkToClipboard", "copyImage", "copyImageLocation" }, StringComparer.OrdinalIgnoreCase);
        for (int i = e.MenuItems.Count - 1; i >= 0; i--) if (!allowed.Contains(e.MenuItems[i].Name)) e.MenuItems.RemoveAt(i);
    }
    private void PreferenceMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try {
            Uri source;
            if (!Uri.TryCreate(e.Source, UriKind.Absolute, out source) || !IsInternal(source) || e.WebMessageAsJson.Length > 1024 * 1024) return;
            var m = json.Deserialize<Dictionary<string,object>>(e.WebMessageAsJson);
            string kind = Convert.ToString(m["type"]);
            if (IsDemo(ResourceName(source))) return;
            if(kind == "reader-state") SaveLearning(m);
            else if(kind == "save-material" && (ResourceName(source)??"").StartsWith("pages/",StringComparison.Ordinal)) SaveMaterial(m);
            else if(kind == "print-page") PrintCurrentPage();
            else if(kind == "verify-content" && verify.Enabled && !closing) VerifyClicked(this, EventArgs.Empty);
            else if(kind == "open-pdf" || kind == "choose-pdf" || kind == "forget-pdf") {
                int page = 1;
                if(m.ContainsKey("page")) Int32.TryParse(Convert.ToString(m["page"]), out page);
                HandleTextbook(kind, Math.Max(1, Math.Min(page, 100000)));
            }
        } catch { status.Text = "本机阅读记录或教材操作未完成"; }
    }

    private void SaveMaterial(Dictionary<string,object> message)
    {
        string resource=Convert.ToString(message["path"]);
        string filename=Convert.ToString(message["name"]);
        if(!Regex.IsMatch(resource,@"^materials/a[0-9]+\.txt\z") || String.IsNullOrWhiteSpace(filename) ||
            filename.Length>200 || filename.IndexOfAny(Path.GetInvalidFileNameChars())!=-1 || filename!=Path.GetFileName(filename) ||
            !Regex.IsMatch(filename,@"\.(py|csv|json)\z",RegexOptions.IgnoreCase)) return;
        byte[] bytes=store.Read(resource);
        if(bytes==null) {status.Text="找不到此教学附件";return;}
        string ext=Path.GetExtension(filename);
        using(SaveFileDialog picker=new SaveFileDialog { Title="另存教学附件",FileName=filename, AddExtension=true,DefaultExt=ext.Substring(1), Filter="教学附件 (*"+ext+")|*"+ext, OverwritePrompt=true,RestoreDirectory=true }) {
            if(picker.ShowDialog(this)!=DialogResult.OK)return;
            string target=Path.GetFullPath(picker.FileName);
            if(!String.Equals(Path.GetExtension(target),ext,StringComparison.OrdinalIgnoreCase) ||
               !Regex.IsMatch(target,@"^[A-Za-z]:[\\/]") || new DriveInfo(Path.GetPathRoot(target)).DriveType==DriveType.Network ||
               target.Substring(2).Contains(":") || target.StartsWith(AppDomain.CurrentDomain.BaseDirectory,StringComparison.OrdinalIgnoreCase) ||
               target.StartsWith(sessionPath+"\\",StringComparison.OrdinalIgnoreCase) ||
               target.StartsWith(Path.GetDirectoryName(learningFile)+"\\",StringComparison.OrdinalIgnoreCase)) {
                status.Text="请选择程序目录之外的本机文件，保留原扩展名";return;
            }
            try { File.WriteAllBytes(target,bytes);status.Text="已保存教学附件 · "+Path.GetFileName(target); }
            catch(IOException){status.Text="无法保存附件，请选择其他位置";}
            catch(UnauthorizedAccessException){status.Text="当前目录不可写";}
        }
    }

    private static void WriteState(string path, string contents)
    {
        // A failed or interrupted write must leave the last complete record readable.
        string temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try {
            File.WriteAllText(temporary, contents, new UTF8Encoding(false));
            if (File.Exists(path)) File.Replace(temporary, path, null);
            else {
                try { File.Move(temporary, path); }
                catch (IOException) { if (!File.Exists(path)) throw; File.Replace(temporary, path, null); }
            }
        } finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private Dictionary<string, string> LoadLearning()
    {
        if (!File.Exists(learningFile)) return new Dictionary<string, string>();
        try {
            return json.Deserialize<Dictionary<string, string>>(File.ReadAllText(learningFile, Encoding.UTF8))
                ?? new Dictionary<string, string>();
        } catch (ArgumentException) { return new Dictionary<string, string>(); }
          catch (InvalidOperationException) { return new Dictionary<string, string>(); }
    }

    private void SaveLearning(Dictionary<string, object> message)
    {
        object rawKey, rawValue;
        if (!message.TryGetValue("key", out rawKey) || !(rawKey is string) || !message.TryGetValue("value", out rawValue)) return;
        string key = (string)rawKey;
        if (!key.StartsWith("thermo", StringComparison.Ordinal) || key.Length > 512 || (rawValue != null && !(rawValue is string))) return;
        string value = (string)rawValue;
        if (value != null && value.Length > 524288) return;
        using (var mutex = new System.Threading.Mutex(false, @"Local\HWM-THERMOReader-Open-Learning-" + Path.GetFileNameWithoutExtension(learningFile))) {
            try { if (!mutex.WaitOne(2000)) throw new IOException("阅读进度正在写入"); }
            catch (System.Threading.AbandonedMutexException) { }
            try {
                var saved = LoadLearning();
                if (value == null) saved.Remove(key); else saved[key] = value;
                WriteState(learningFile, json.Serialize(saved));
            } finally { mutex.ReleaseMutex(); }
        }
    }

    private void RenewTextbookResource()
    { textbookResource = "selected-textbook/" + Guid.NewGuid().ToString("N") + ".pdf"; }

    private bool IsSelectedTextbook(Uri uri)
    { return textbookPath != null && ResourceName(uri) == textbookResource; }

    private static bool IsLocalPdfPath(string path)
    {
        if (String.IsNullOrEmpty(path) || !Regex.IsMatch(path, @"^[A-Za-z]:[\\/]") ||
            !String.Equals(Path.GetExtension(path), ".pdf", StringComparison.OrdinalIgnoreCase)) return false;
        return new DriveInfo(Path.GetPathRoot(path)).DriveType != DriveType.Network;
    }

    private static FileStream OpenTextbook(string path)
    {
        if (!IsLocalPdfPath(path)) throw new IOException("请选择本机磁盘上的教材 PDF。");
        var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        try {
            byte[] header = new byte[1024];
            int count = stream.Read(header, 0, header.Length);
            if (Encoding.ASCII.GetString(header, 0, count).IndexOf("%PDF-", StringComparison.Ordinal) < 0)
                throw new InvalidDataException("所选文件缺少 PDF 文件头。");
            stream.Position = 0;
            return stream;
        } catch { stream.Dispose(); throw; }
    }

    private void CloseTextbookStreams()
    {
        foreach (FileStream stream in textbookStreams) stream.Dispose();
        textbookStreams.Clear();
    }

    private void ServeTextbook(CoreWebView2WebResourceRequestedEventArgs e)
    {
        try {
            var file = OpenTextbook(textbookPath);
            string headers = "Content-Type: application/pdf\r\nContent-Disposition: inline\r\nCache-Control: no-store\r\nAccept-Ranges: none\r\nX-Content-Type-Options: nosniff\r\nContent-Length: " + file.Length + "\r\n";
            bool head = e.Request.Method == "HEAD";
            if (head) file.Dispose(); else textbookStreams.Add(file);
            e.Response = environment.CreateWebResourceResponse(head ? null : file, 200, "OK", headers);
        } catch (Exception) {
            e.Response = environment.CreateWebResourceResponse(null, 404, "Selected PDF Unavailable", "Cache-Control: no-store\r\nContent-Type: text/plain");
            status.Text = "教材文件不可用，请返回页码说明重新选择";
        }
    }

    private void HandleTextbook(string kind, int page)
    {
        if (kind == "forget-pdf") {
            if (File.Exists(textbookFile)) File.Delete(textbookFile);
            CloseTextbookStreams(); textbookPath = null; RenewTextbookResource();
            status.Text = "已忘记所选教材"; return;
        }
        bool available = false;
        try { using (OpenTextbook(textbookPath)) available = true; } catch { }
        if (!available || kind == "choose-pdf") {
            using (var picker = new OpenFileDialog { Title = !available && textbookPath != null ? "原位置无法读取，请重新选择教材 PDF" : "选择教材 PDF", Filter = "PDF 文件 (*.pdf)|*.pdf", CheckFileExists = true, RestoreDirectory = true }) {
                if (picker.ShowDialog(this) != DialogResult.OK) { status.Text = "已返回笔记"; return; }
                try { using (OpenTextbook(picker.FileName)) { }
                    WriteState(textbookFile, json.Serialize(picker.FileName));
                } catch { status.Text = "此文件无法作为 PDF 读取，请重新选择"; return; }
                CloseTextbookStreams(); textbookPath = picker.FileName; RenewTextbookResource();
            }
        }
        status.Text = "已绑定本机教材：" + Path.GetFileName(textbookPath);
        if (kind == "open-pdf") view.CoreWebView2.Navigate(Origin + "/" + textbookResource + "#page=" + page);
    }

    private void PrintCurrentPage()
    {
        if (closing || view == null || view.CoreWebView2 == null) return;
        try { view.CoreWebView2.ShowPrintUI(CoreWebView2PrintDialogKind.Browser); }
        catch { status.Text = "无法打开系统打印窗口，请稍后重试"; }
    }
    private async void VerifyClicked(object sender, EventArgs e)
    {
        verify.Enabled = false; status.Text = "正在重新校验全部内容…";
        try
        {
            await Task.Run(() => {
                ReleaseVerifier.Verify();
                using (BookStore checkedBook = BookStore.Load()) checkedBook.VerifyEveryResource(); });
            if (closing || IsDisposed) return;
            MessageBox.Show("校验通过\n\nChatGPT和憨味米共同制作\nApp 版本：" + BuildSecrets.AppVersion + "\n内容版本：" + BuildSecrets.ContentEdition + "\n课程修订：" + BuildSecrets.ContentRevision + "\n\n" + BuildSecrets.ContentSummary + "\n版本签名、加密认证及资源指纹均通过。\n\n本校验用于识别原版内容，不是 Windows 发布者证书。", "版本与内容校验", MessageBoxButtons.OK, MessageBoxIcon.Information);
            status.Text = "离线阅读 · 内容已校验";
        }
        catch { if (!closing && !IsDisposed) MessageBox.Show("校验失败，请重新获取完整的原版阅读器。", "内容校验", MessageBoxButtons.OK, MessageBoxIcon.Error); }
        finally { if (!closing && !IsDisposed) verify.Enabled = true; }
    }
    private async void ClosingAsync(object sender, FormClosingEventArgs e)
    {
        if (cleanupDone) return;
        e.Cancel = true; if (closing) return; closing = true; Enabled = false;
        try { if (view != null && view.CoreWebView2 != null) { await Task.WhenAny(view.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new Event('pagehide'))"), Task.Delay(800)); view.CoreWebView2.Stop(); await Task.WhenAny(view.CoreWebView2.Profile.ClearBrowsingDataAsync(), Task.Delay(1600)); } } catch { }
        if (view != null) { view.Dispose(); view = null; }
        if (browserPid != 0 && environment != null)
        {
            // This event signals that the entire WebView runtime has released its profile,
            // unlike waiting only for the browser PID. Keep the environment alive until then.
            await Task.WhenAny(runtimeExited.Task, Task.Delay(8000));
        }
        environment = null;
        CloseTextbookStreams();

        if (store != null) store.Dispose();
        try { if (sessionPath != null && (browserPid == 0 || runtimeExited.Task.IsCompleted)) await Task.Run(() => RuntimeSupport.CleanupSession(sessionPath)); }
        catch
        {
            // A retained owner marker lets the next launch retry this app's known orphan session.
        }
        cleanupDone = true; Close();
    }
}
