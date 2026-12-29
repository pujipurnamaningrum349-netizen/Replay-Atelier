using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("众神之父赐予我视野")]
[assembly: System.Reflection.AssemblyProduct("众神之父赐予我视野")]
[assembly: System.Reflection.AssemblyVersion("2.9.10.0")]
[assembly: System.Reflection.AssemblyFileVersion("2.9.10.0")]

internal sealed class SchoolSplash : Panel
{
    private Image photo;
    public int ArtWidth { get { return photo == null ? 0 : Math.Max(0, Math.Min(Height, (int)(Width * .58))); } }
    public SchoolSplash()
    {
        DoubleBuffered = true;
        ResizeRedraw = true;
        try {
            var path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web", "yumiao.png");
            if (File.Exists(path)) photo = Image.FromFile(path);
        } catch (IOException) { }
          catch (ArgumentException) { }
          catch (OutOfMemoryException) { }
    }
    protected override void OnPaintBackground(PaintEventArgs e)
    {
        base.OnPaintBackground(e);
        int side = ArtWidth;
        if (side < 10) return;
        int top = (Height - side) / 2;
        var g = e.Graphics;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.DrawImage(photo, 0, top, side, side);
        Fade(g, new Rectangle(side * 7 / 10, top, side - side * 7 / 10 + 1, side), 0);
        if (top > 0) {
            Fade(g, new Rectangle(0, top - 1, side, side / 8), 270);
            Fade(g, new Rectangle(0, top + side - side / 8, side, side / 8 + 1), 90);
        }
    }
    private void Fade(Graphics g, Rectangle area, float angle)
    {
        using (var brush = new LinearGradientBrush(area, Color.FromArgb(0, BackColor), BackColor, angle)) {
            brush.WrapMode = WrapMode.TileFlipXY;
            brush.SetSigmaBellShape(1F);
            g.FillRectangle(brush, area);
        }
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing && photo != null) photo.Dispose();
        base.Dispose(disposing);
    }
}

internal sealed class StartupTimeline : Control
{
    private static readonly float[] ClipWidths = { 0.19F, 0.12F, 0.27F, 0.16F, 0.26F };
    private static readonly float[] Markers = { 0.10F, 0.30F, 0.43F, 0.56F, 0.71F, 0.92F };
    private static readonly Color DarkAmber = Color.FromArgb(255, 169, 65);
    private static readonly Color LightAmber = Color.FromArgb(182, 86, 0);
    private static readonly Color DarkIdle = Color.FromArgb(51, 48, 43);
    private static readonly Color LightIdle = Color.FromArgb(220, 224, 230);
    private bool darkTheme;
    internal bool DarkTheme
    {
        get { return darkTheme; }
        set { if (darkTheme != value) { darkTheme = value; Invalidate(); } }
    }
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 32 };
    private readonly Stopwatch elapsed = new Stopwatch();

    internal StartupTimeline()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
            ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        Size = new Size(424, 91);
        timer.Tick += delegate { Invalidate(); };
    }

    protected override void OnVisibleChanged(EventArgs args)
    {
        base.OnVisibleChanged(args);
        if (Visible && !SystemInformation.HighContrast)
        {
            elapsed.Restart();
            timer.Start();
        }
        else
        {
            timer.Stop();
            elapsed.Reset();
        }
    }

    protected override void OnPaint(PaintEventArgs args)
    {
        base.OnPaint(args);
        var graphics = args.Graphics;
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        graphics.ScaleTransform(ClientSize.Width / 424F, ClientSize.Height / 91F);

        const float left = 9F;
        const float width = 406F;
        const float trackY = 41F;
        const float trackHeight = 23F;
        const float cycleMs = 2200F;
        bool highContrast = SystemInformation.HighContrast;
        float progress = highContrast ? 0.36F : (elapsed.ElapsedMilliseconds % cycleMs) / cycleMs;
        float playhead = left + width * progress;
        var accent = highContrast ? SystemColors.Highlight : (darkTheme ? DarkAmber : LightAmber);
        var idle = highContrast ? SystemColors.GrayText : (darkTheme ? DarkIdle : LightIdle);

        using (var ticks = new Pen(idle))
        using (var idleFill = new SolidBrush(idle))
        using (var lit = new SolidBrush(accent))
        using (var clipGlow = new SolidBrush(Color.FromArgb(darkTheme ? 72 : 48, accent)))
        using (var playheadPen = new Pen(accent, 1.6F))
        using (var halo = new Pen(Color.FromArgb(darkTheme ? 40 : 28, accent), 6F))
        {
            for (int i = 0; i <= 40; i++)
            {
                float x = left + width * i / 40F;
                graphics.DrawLine(ticks, x, 31F, x, i % 5 == 0 ? 22F : 27F);
            }
            float clipStart = left;
            foreach (float clipWidth in ClipWidths)
            {
                float length = width * clipWidth - 4F;
                graphics.FillRectangle(idleFill, clipStart, trackY, length, trackHeight);
                float litLength = Math.Min(length, playhead - clipStart);
                if (litLength > 0)
                {
                    graphics.FillRectangle(clipGlow, clipStart, trackY, litLength, trackHeight);
                    graphics.FillRectangle(lit, clipStart, trackY + trackHeight - 2F, litLength, 2F);
                }
                clipStart += width * clipWidth;
            }
            foreach (float position in Markers)
            {
                float x = left + width * position;
                graphics.FillPolygon(progress >= position ? lit : idleFill, new[] {
                    new PointF(x, 70F), new PointF(x + 3.4F, 74F),
                    new PointF(x, 78F), new PointF(x - 3.4F, 74F),
                });
            }
            graphics.DrawLine(halo, playhead, 15F, playhead, 69F);
            graphics.DrawLine(playheadPen, playhead, 15F, playhead, 69F);
            graphics.FillPolygon(lit, new[] {
                new PointF(playhead - 5F, 11F), new PointF(playhead + 5F, 11F),
                new PointF(playhead, 18F),
            });
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) timer.Dispose();
        base.Dispose(disposing);
    }
}

internal sealed partial class AtelierWindow : Form
{
    private const string WindowName = "众神之父赐予我视野";
    private readonly Icon lightCaptionIcon;
    private readonly Icon darkCaptionIcon;
    private const int UseImmersiveDarkMode = 20;
    private const int UseImmersiveDarkModeLegacy = 19;
    private const int BorderColor = 34;
    private const int CaptionColor = 35;
    private const int CaptionTextColor = 36;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string Data = Path.Combine(Root, "local-data");
    private static readonly string ThemeFile = Path.Combine(Data, "desktop-theme.txt");
    private static readonly Uri Home = new Uri("http://127.0.0.1:19872/library");
    private static readonly Color DarkBackground = Color.FromArgb(22, 24, 27);
    private static readonly Color LightBackground = Color.FromArgb(245, 245, 247);
    private static readonly Color DarkCaption = Color.FromArgb(25, 25, 24);
    private static readonly Color LightCaption = Color.FromArgb(247, 248, 250);
    private static readonly Color DarkForeground = Color.FromArgb(244, 241, 235);
    private static readonly Color LightForeground = Color.FromArgb(22, 24, 29);
    private static readonly Color Background = DarkBackground;
    private static readonly Color Foreground = DarkForeground;
    private static readonly HttpClient Local = new HttpClient(new HttpClientHandler {
        UseProxy = false,
        AllowAutoRedirect = false
    }) { BaseAddress = Home, Timeout = TimeSpan.FromSeconds(18) };

    private readonly string instance = Guid.NewGuid().ToString("N");
    private readonly StringBuilder launchOutput = new StringBuilder();
    private readonly Label eyebrow = new Label();
    private readonly Label heading = new Label();
    private readonly Label subtitle = new Label();
    private readonly Label message = new Label();
    private readonly Button retry = new Button();
    private readonly SchoolSplash splash = new SchoolSplash();
    private readonly TableLayoutPanel splashLayout = new TableLayoutPanel();
    private readonly FlowLayoutPanel splashActions = new FlowLayoutPanel();
    private readonly StartupTimeline timeline = new StartupTimeline();
    private readonly WebView2 browser = new WebView2();
    private bool? persistedDark;
    private Process launcher;
    private bool starting;
    private bool closing;
    private bool allowClose;

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        RunDesktop();
    }

    private AtelierWindow()
    {
        bool initialDark = ReadStoredTheme();
        desktopDark = initialDark;
        dialogSurface = initialDark ? DarkCaption : LightCaption;
        dialogText = initialDark ? DarkForeground : LightForeground;

        Text = "育苗小学 · " + WindowName;
        lightCaptionIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        darkCaptionIcon = lightCaptionIcon;
        try {
            darkCaptionIcon = new Icon(Path.Combine(Root, "web", "atelier-white.ico"), 32, 32);
        } catch (IOException) {
        } catch (ArgumentException) {
        }
        Icon = initialDark ? darkCaptionIcon : lightCaptionIcon;
        Disposed += delegate {
            if (darkCaptionIcon != lightCaptionIcon) darkCaptionIcon.Dispose();
            if (lightCaptionIcon != null) lightCaptionIcon.Dispose();
        };
        Size = new Size(1350, 920);
        MinimumSize = new Size(770, 560);
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Microsoft YaHei UI", 10F);

        browser.Dock = DockStyle.Fill;
        Controls.Add(browser);

        splash.Dock = DockStyle.Fill;
        splashLayout.ColumnCount = 1;
        splashLayout.RowCount = 3;
        splashLayout.Dock = DockStyle.Right;
        splashLayout.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        splashLayout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        splashLayout.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        splashActions.FlowDirection = FlowDirection.TopDown;
        splashActions.WrapContents = false;
        splashActions.AutoSize = true;
        splashActions.Anchor = AnchorStyles.None;
        splashActions.Padding = new Padding(20);
        eyebrow.Text = "回 放 工 坊     /     REPLAY ATELIER";
        eyebrow.AutoSize = true;
        eyebrow.Font = new Font(Font.FontFamily, 10F, FontStyle.Bold);
        eyebrow.Anchor = AnchorStyles.None;
        eyebrow.Margin = new Padding(0, 0, 0, 14);
        heading.Text = "育苗小学";
        heading.AutoSize = true;
        heading.Font = new Font(Font.FontFamily, 32F, FontStyle.Bold);
        heading.Margin = new Padding(0, 0, 0, 15);
        heading.Anchor = AnchorStyles.None;
        subtitle.Text = WindowName;
        subtitle.AutoSize = true;
        subtitle.Anchor = AnchorStyles.None;
        subtitle.Margin = new Padding(0, 0, 0, 20);
        timeline.Margin = new Padding(0, 0, 0, 10);
        timeline.Anchor = AnchorStyles.None;
        message.Text = "正在打开回放工坊…";
        message.AutoSize = true;
        message.Anchor = AnchorStyles.None;
        message.MaximumSize = new Size(620, 0);
        retry.Text = "重试";
        retry.AutoSize = true;
        retry.Visible = false;
        retry.Margin = new Padding(0, 16, 0, 0);
        retry.ForeColor = LightForeground;
        retry.Click += async delegate {
            if (rendererStopped) {
                try {
                    rendererStopped = false;
                    retry.Visible = false;
                    message.Text = "正在恢复界面…";
                    browser.Reload();
                } catch (Exception) { ShowBrowserFailure(false); }
                return;
            }
            await StartAtelier();
        };
        splashActions.Controls.Add(eyebrow);
        splashActions.Controls.Add(heading);
        splashActions.Controls.Add(subtitle);
        splashActions.Controls.Add(timeline);
        splashActions.Controls.Add(message);
        splashActions.Controls.Add(retry);
        splashLayout.Controls.Add(splashActions, 0, 1);
        splash.Controls.Add(splashLayout);
        splash.SizeChanged += delegate {
            splashLayout.Width = Math.Max(1, splash.Width - splash.ArtWidth);
            int width = Math.Max(120, Math.Min(424, splashLayout.Width - splashActions.Padding.Horizontal - 36));
            timeline.Size = new Size(width, width * 91 / 424);
            message.MaximumSize = new Size(width, 0);
        };
        Controls.Add(splash);
        ApplyShellTheme(initialDark);
        Shown += async delegate { await StartAtelier(); };
        InitializeDesktopClose();
        FormClosing += CloseAtelier;
    }

    private async Task StartAtelier()
    {
        if (starting) return;
        starting = true;
        retry.Visible = false;
        message.Text = "正在打开回放工坊…";
        timeline.Visible = true;
        splash.BringToFront();
        splash.Refresh();
        try
        {
            string python = Path.Combine(Root, @"python\python.exe");
            if (!File.Exists(python) || !File.Exists(Path.Combine(Root, "launch_atelier.py")))
                throw new InvalidOperationException("程序文件不完整，请从回放工坊文件夹打开。");

            string runtime = CoreWebView2Environment.GetAvailableBrowserVersionString();
            if (String.IsNullOrWhiteSpace(runtime))
                throw new InvalidOperationException("这台电脑缺少 Microsoft Edge WebView2 Runtime。");

            await Task.WhenAll(EnsureServerReady(python), InitializeBrowser());
            browser.Source = HomeForCurrentBuild();
        }
        catch (Exception error)
        {
            ShowError(error.Message);
        }
        finally
        {
            starting = false;
            if (exitAfterStartup && !IsDisposed) BeginInvoke(new Action(RequestExit));
        }
    }

    private static bool ServerIsListening()
    {
        try
        {
            foreach (var endpoint in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners())
            {
                if (endpoint.Port == Home.Port &&
                    (IPAddress.Loopback.Equals(endpoint.Address) || IPAddress.Any.Equals(endpoint.Address) ||
                     IPAddress.IPv6Any.Equals(endpoint.Address)))
                    return true;
            }
            return false;
        }
        catch (NetworkInformationException)
        {
            return true;
        }
    }

    private async Task EnsureServerReady(string python)
    {
        if (ServerIsListening() && await ServerState() != null)
            return;

        if (!OwnsLauncher())
        {
            if (launcher != null) launcher.Dispose();
            lock (launchOutput) launchOutput.Clear();
            var settings = new ProcessStartInfo(python, "-I \"launch_atelier.py\" --no-browser") {
                WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true
            };
            settings.EnvironmentVariables["CS2_INSIGHT_INSTANCE_ID"] = instance;
            launcher = new Process { StartInfo = settings };
            launcher.OutputDataReceived += RecordLaunchOutput;
            launcher.ErrorDataReceived += RecordLaunchOutput;
            launcher.Start();
            launcher.BeginOutputReadLine();
            launcher.BeginErrorReadLine();
        }

        var timer = Stopwatch.StartNew();
        while (timer.Elapsed < TimeSpan.FromSeconds(38))
        {
            // An unbound loopback port can take seconds to reject an HTTP connection.
            if (ServerIsListening() && await ServerState() != null)
                return;
            if (launcher != null && launcher.HasExited)
                throw new InvalidOperationException("回放工坊的本地服务启动失败。");
            await Task.Delay(100);
        }
        throw new InvalidOperationException("等待回放工坊本地服务启动超时。");
    }

    // Changes apply at next launch. Never recreate the WebView mid-recording.
    private static readonly string RenderFlag = Path.Combine(Data, "desktop-software-rendering.flag");
    private bool rendererStopped;
    private bool softwareRendering;
    private DateTime lastRenderWarning;

    private bool HandleRenderPreference(string[] parts)
    {
        if (parts.Length != 2 || parts[0] != "atelier-render") return false;
        bool ok = true;
        try {
            if (parts[1] == "software") {
                Directory.CreateDirectory(Data);
                File.WriteAllText(RenderFlag, "software");
            }
            else if (parts[1] == "auto" && File.Exists(RenderFlag)) File.Delete(RenderFlag);
            else if (parts[1] != "get" && parts[1] != "auto") return true;
        } catch (IOException) { ok = false; }
          catch (UnauthorizedAccessException) { ok = false; }
        try {
            browser.CoreWebView2.PostWebMessageAsString("atelier-render|" +
                (File.Exists(RenderFlag) ? "software" : "auto") + (ok ? "|ok|" : "|error|") +
                (softwareRendering ? "software" : "auto"));
        } catch (InvalidOperationException) { }
          catch (COMException) { }
        return true;
    }

    private void LogRenderIssue(string kind)
    {
        var now = DateTime.UtcNow;
        if (kind == "RenderProcessUnresponsive") {
            if ((now - lastRenderWarning).TotalSeconds < 30) return;
            lastRenderWarning = now;
        }
        string entry = now.ToString("o") + " " + kind +
            (softwareRendering ? " software" : " auto") + " " + WindowState + Environment.NewLine;
        try {
            var directory = Path.Combine(Data, "logs");
            Directory.CreateDirectory(directory);
            var file = Path.Combine(directory, "desktop-render.log");
            if (File.Exists(file) && new FileInfo(file).Length >= 256 * 1024)
                File.WriteAllText(file, entry);
            else File.AppendAllText(file, entry);
        } catch (IOException) { }
          catch (UnauthorizedAccessException) { }
    }

    private void ShowBrowserFailure(bool canReload)
    {
        rendererStopped = canReload;
        message.Text = canReload ? "页面渲染进程已退出。可重新加载界面，未保存的编辑可能丢失。"
            : "窗口服务已退出。请彻底退出后再打开回放工坊。";
        timeline.Visible = false;
        retry.Text = "重新加载界面";
        retry.Visible = canReload;
        SetIntegratedCaption(false);
        splash.Visible = true;
        splash.BringToFront();
    }

    private async Task InitializeBrowser()
    {
        if (browser.CoreWebView2 != null) return;
        var profile = Path.Combine(Data, "desktop-browser");
        softwareRendering = File.Exists(RenderFlag);
        var options = new CoreWebView2EnvironmentOptions();
        if (softwareRendering) options.AdditionalBrowserArguments = "--disable-gpu";
        var environment = await CoreWebView2Environment.CreateAsync(null, profile, options);
        await browser.EnsureCoreWebView2Async(environment);
        try { await browser.CoreWebView2.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache); }
        catch (Exception) { }
        browser.CoreWebView2.ProcessFailed += delegate(object sender, CoreWebView2ProcessFailedEventArgs args) {
            if (allowClose || IsDisposed || browser.IsDisposed) return;
            var kind = args.ProcessFailedKind;
            LogRenderIssue(kind.ToString());
            // Transient stalls and GPU restarts normally recover in place.
            if (kind == CoreWebView2ProcessFailedKind.RenderProcessExited) ShowBrowserFailure(true);
            else if (kind == CoreWebView2ProcessFailedKind.BrowserProcessExited) ShowBrowserFailure(false);
        };
        browser.NavigationStarting += NavigateLocally;
        browser.NavigationCompleted += NavigationFinished;
        browser.CoreWebView2.Settings.AreDevToolsEnabled = false;
        browser.CoreWebView2.Settings.IsStatusBarEnabled = false;
        browser.CoreWebView2.NewWindowRequested += OpenNewWindow;
        browser.CoreWebView2.WebMessageReceived += ApplyBrowserTheme;
    }

    private bool ReadStoredTheme()
    {
        try {
            if (File.Exists(ThemeFile)) {
                string stored = File.ReadAllText(ThemeFile).Trim();
                if (String.Equals(stored, "dark", StringComparison.OrdinalIgnoreCase)) {
                    persistedDark = true;
                    return true;
                }
                if (String.Equals(stored, "light", StringComparison.OrdinalIgnoreCase)) {
                    persistedDark = false;
                    return false;
                }
            }
        } catch (IOException) { }
          catch (UnauthorizedAccessException) { }
        // Match the frontend's first-launch theme (themeStore.js / index.html).
        persistedDark = null;
        return false;
    }

    private void SaveStoredTheme(bool dark)
    {
        if (persistedDark == dark && File.Exists(ThemeFile)) return;
        string temp = ThemeFile + "." + instance + ".tmp";
        try {
            Directory.CreateDirectory(Data);
            File.WriteAllText(temp, dark ? "dark" : "light", new UTF8Encoding(false));
            if (File.Exists(ThemeFile)) File.Replace(temp, ThemeFile, null);
            else File.Move(temp, ThemeFile);
            persistedDark = dark;
        } catch (IOException) { }
          catch (UnauthorizedAccessException) { }
    }

    private void ApplyShellTheme(bool dark)
    {
        Color page = dark ? DarkBackground : LightBackground;
        Color fg = dark ? DarkForeground : LightForeground;
        BackColor = page;
        ForeColor = fg;
        browser.DefaultBackgroundColor = page;
        splash.BackColor = page;
        splashLayout.BackColor = page;
        splashActions.BackColor = page;
        eyebrow.ForeColor = dark ? Color.FromArgb(255, 178, 72) : Color.FromArgb(182, 86, 0);
        heading.ForeColor = fg;
        subtitle.ForeColor = dark ? Color.FromArgb(220, 219, 215) : Color.FromArgb(65, 69, 78);
        message.ForeColor = dark ? Color.FromArgb(179, 174, 164) : Color.FromArgb(95, 100, 112);
        timeline.BackColor = page;
        timeline.DarkTheme = dark;
        splash.Invalidate(true);
    }

    protected override void OnHandleCreated(EventArgs args)
    {
        base.OnHandleCreated(args);
        UpdateCaptionTheme(desktopDark, dialogSurface, dialogText);
    }

    private void ApplyBrowserTheme(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        Uri source;
        if (!Uri.TryCreate(args.Source, UriKind.Absolute, out source) || !IsLocal(source))
            return;

        string message;
        try { message = args.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        catch (InvalidOperationException) { return; }

        if (message.StartsWith("atelier-window|", StringComparison.Ordinal)) {
            HandleWindowCommand(message.Substring("atelier-window|".Length));
            return;
        }
        if (message.StartsWith("atelier-shortcuts|", StringComparison.Ordinal)) {
            HandleShortcuts(message.Substring("atelier-shortcuts|".Length));
            return;
        }
        if (message.StartsWith("atelier-update|install|", StringComparison.Ordinal)) {
            BeginInvoke(new Action(async delegate {
                await HandleUpdateInstall(message.Substring("atelier-update|install|".Length));
            }));
            return;
        }
        var parts = message.Split('|');
        if (HandleClosePreference(parts)) return;
        if (HandleRenderPreference(parts)) return;
        if (message == "atelier-page-error" || message == "atelier-start-error") {
            if (message == "atelier-start-error") SetIntegratedCaption(false);
            LogRenderIssue(message);
            return;
        }
        if (parts.Length != 4 || parts[0] != "atelier-theme" ||
            (parts[1] != "dark" && parts[1] != "light"))
            return;

        bool dark = parts[1] == "dark";
        Color caption = ReadColor(parts[2], dark ? DarkCaption : LightCaption);
        Color foreground = ReadColor(parts[3], dark ? DarkForeground : LightForeground);
        SaveStoredTheme(dark);
        UpdateCaptionTheme(dark, caption, foreground);
    }

    private static Color ReadColor(string value, Color fallback)
    {
        int rgb;
        if (value.Length != 7 || value[0] != '#' ||
            !Int32.TryParse(value.Substring(1), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out rgb))
            return fallback;
        return Color.FromArgb(255, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
    }

    private void UpdateCaptionTheme(bool dark, Color caption, Color foreground)
    {
        desktopDark = dark;
        dialogSurface = caption;
        dialogText = foreground;
        ApplyShellTheme(dark);
        UpdateTrayButton();
        if (!IsHandleCreated || SystemInformation.HighContrast)
            return;

        var nextIcon = dark ? darkCaptionIcon : lightCaptionIcon;
        if (nextIcon != null && Icon != nextIcon) Icon = nextIcon;
        var immersive = dark ? 1 : 0;
        if (DwmSetWindowAttribute(Handle, UseImmersiveDarkMode, ref immersive, sizeof(int)) != 0)
            DwmSetWindowAttribute(Handle, UseImmersiveDarkModeLegacy, ref immersive, sizeof(int));
        var backgroundValue = ColorTranslator.ToWin32(caption);
        var foregroundValue = ColorTranslator.ToWin32(foreground);
        DwmSetWindowAttribute(Handle, BorderColor, ref backgroundValue, sizeof(int));
        DwmSetWindowAttribute(Handle, CaptionColor, ref backgroundValue, sizeof(int));
        DwmSetWindowAttribute(Handle, CaptionTextColor, ref foregroundValue, sizeof(int));
    }

    private static Uri HomeForCurrentBuild()
    {
        var index = Path.Combine(Root, "web", "index.html");
        if (!File.Exists(index))
            return Home;
        using (var stream = File.OpenRead(index))
        using (var sha = SHA256.Create())
        {
            // WebView2 can reuse a cached document even when the desktop process restarts.
            var build = BitConverter.ToString(sha.ComputeHash(stream), 0, 8).Replace("-", "").ToLowerInvariant();
            return new UriBuilder(Home) { Query = "build=" + build }.Uri;
        }
    }

    private bool OwnsLauncher()
    {
        return launcher != null && !launcher.HasExited;
    }

    private static async Task<Dictionary<string, object>> ServerState(bool exiting = false)
    {
        try
        {
            using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3)))
            using (var identity = await Local.GetAsync("/api/app/runtime-state", timeout.Token))
            {
                if (!identity.IsSuccessStatusCode) return null;
                var state = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
                    await identity.Content.ReadAsStringAsync());
                object directory;
                if (state == null || !state.TryGetValue("data_dir", out directory) ||
                    !String.Equals(Convert.ToString(directory).TrimEnd('\\'), Data,
                                   StringComparison.OrdinalIgnoreCase)) return null;
                if (exiting) return state;
                using (var status = await Local.GetAsync("/atelier/api/status", timeout.Token))
                {
                    if (!status.IsSuccessStatusCode) return null;
                    var details = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
                        await status.Content.ReadAsStringAsync());
                    object product;
                    return details != null && details.TryGetValue("product", out product) &&
                        Convert.ToString(product) == "replay-atelier" ? state : null;
                }
            }
        }
        catch (HttpRequestException) { return null; }
        catch (TaskCanceledException) { return null; }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    private void RecordLaunchOutput(object sender, DataReceivedEventArgs args)
    {
        if (args.Data == null) return;
        lock (launchOutput)
        {
            launchOutput.AppendLine(args.Data);
            if (launchOutput.Length > 16000)
                launchOutput.Remove(0, launchOutput.Length - 16000);
        }
    }

    private void ShowError(string detail)
    {
        string log = Path.Combine(Data, "logs", "desktop-startup.log");
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(log));
            lock (launchOutput)
                File.WriteAllText(log, detail + Environment.NewLine + launchOutput, Encoding.UTF8);
            detail += Environment.NewLine + "启动日志位于 local-data\\logs\\desktop-startup.log。";
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        message.Text = detail;
        timeline.Visible = false;
        retry.Visible = true;
        SetIntegratedCaption(false);
        splash.Visible = true;
        splash.BringToFront();
    }

    private static bool IsLocal(Uri target)
    {
        return target.Scheme == Home.Scheme &&
            target.Host == Home.Host && target.Port == Home.Port;
    }

    private void NavigateLocally(object sender, CoreWebView2NavigationStartingEventArgs args)
    {
        Uri target;
        if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out target) ||
            (!IsLocal(target) && target.AbsoluteUri != "about:blank"))
            args.Cancel = true;
        else SetIntegratedCaption(false);
    }

    private void OpenNewWindow(object sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        args.Handled = true;
        Uri target;
        if (!args.IsUserInitiated || !Uri.TryCreate(args.Uri, UriKind.Absolute, out target)) return;
        if (IsLocal(target))
            browser.CoreWebView2.Navigate(target.AbsoluteUri);
        else if (target.Scheme == Uri.UriSchemeHttps || target.Scheme == Uri.UriSchemeHttp)
            Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true });
    }

    private void NavigationFinished(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (args.IsSuccess) {
            rendererStopped = false;
            retry.Text = "重试";
            splash.Visible = false;
        }
        else if (args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
            ShowError("本机页面加载失败（" + args.WebErrorStatus + "）。");
    }

    private bool shutdownAccepted;
    private async Task<bool> StopOwnedServer()
    {
        if (!OwnsLauncher()) return true;
        try
        {
            if (shutdownAccepted) return await WaitForShutdown();
            var state = await ServerState(true);
            for (int retryIndex = 0; state == null && OwnsLauncher() && retryIndex < 2; retryIndex++) {
                await Task.Delay(350);
                state = await ServerState(true);
            }
            object identity;
            if (!OwnsLauncher()) return true;
            if (state == null || !state.TryGetValue("instance_id", out identity) ||
                Convert.ToString(identity) != instance)
                throw new InvalidOperationException("暂时无法确认后台服务状态，请稍后重试。");
            {
                using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(18)))
                using (var request = new HttpRequestMessage(HttpMethod.Post, "/api/app/shutdown"))
                using (var response = await Local.SendAsync(request, timeout.Token))
                {
                    if (response.StatusCode == HttpStatusCode.Conflict)
                    {
                        throw new InvalidOperationException("请先退出工坊打开的 CS2 回放，等待游戏资源还原后再关闭工坊。");
                    }
                    response.EnsureSuccessStatusCode();
                    var result = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
                        await response.Content.ReadAsStringAsync());
                    object safe;
                    if (result == null || !result.TryGetValue("safe_to_exit", out safe) || !true.Equals(safe))
                        throw new InvalidOperationException("后台任务仍在收尾，请稍后重试。");
                }
            }
            shutdownAccepted = true;
            return await WaitForShutdown();
        }
        catch (Exception error)
        {
            if (!OwnsLauncher()) return true;
            if (IsDisposed) return false;
            Show();
            MessageBox.Show(this, "本地服务暂未退出。\n" + error.Message,
                WindowName, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return !OwnsLauncher();
        }
    }

    private async Task HandleUpdateInstall(string rawPath)
    {
        if (closing || allowClose || IsDisposed) return;
        string installerPath;
        try {
            installerPath = Path.GetFullPath((rawPath ?? "").Trim());
            string expectedDir = Path.GetFullPath(Path.Combine(Path.GetTempPath(), "Replay-Atelier-Update"))
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!installerPath.StartsWith(expectedDir, StringComparison.OrdinalIgnoreCase) ||
                !installerPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
                !File.Exists(installerPath))
            {
                PostUpdateError("未找到有效的更新安装包。");
                return;
            }
        } catch (Exception) {
            PostUpdateError("更新安装包路径无效。");
            return;
        }

        tray.Visible = false;
        Hide();
        closing = true;
        try {
            if (!await StopOwnedServer()) {
                closing = false;
                if (!IsDisposed) ShowAtelier();
                PostUpdateError("本地服务尚未完全退出，无法启动更新安装程序。");
                return;
            }
            Process.Start(new ProcessStartInfo(installerPath,
                "/VERYSILENT /SP- /NORESTART /CLOSEAPPLICATIONS /DIR=\"" + Root.TrimEnd('\\') + "\"") {
                UseShellExecute = true
            });
            if (!IsDisposed) {
                allowClose = true;
                Close();
            }
        } catch (Exception error) {
            closing = false;
            if (!IsDisposed) ShowAtelier();
            PostUpdateError("启动安装程序失败：" + error.Message);
        }
    }

    private void PostUpdateError(string text)
    {
        try {
            if (browser.CoreWebView2 != null && browser.Source != null && IsLocal(browser.Source))
                browser.CoreWebView2.PostWebMessageAsString("atelier-update|error|" + (text ?? ""));
        } catch (InvalidOperationException) { }
          catch (COMException) { }
    }

    private async Task<bool> WaitForShutdown()
    {
        // Keep the startup screen out of shutdown. Close() disposes WebView2
        // after the server exits. A timeout leaves a usable window for retry.
        if (await Task.Run(() => launcher.WaitForExit(75000))) return true;
        throw new TimeoutException("本地服务退出超时，请稍后重试。");
    }
}
