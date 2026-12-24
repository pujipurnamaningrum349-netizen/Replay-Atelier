using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal sealed partial class AtelierWindow
{
    // Keep the system caption during startup, renderer recovery and on older runtimes.
    private bool integratedCaption;
    private bool? lastZoom;
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();
    [DllImport("user32.dll", EntryPoint = "SendMessageW")]
    private static extern IntPtr SendFrameMessage(IntPtr hwnd, int message, IntPtr wp, IntPtr lp);

    private void SetIntegratedCaption(bool enable) {
        if (enable == integratedCaption || !IsHandleCreated || IsDisposed) return;
        integratedCaption = enable;
        lastZoom = null;
        if (enable) trayButton.Hide();
        // Recalculate only the frame. Do not recreate the WebView or change window placement.
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x0027 | 0x0010);
        UpdateTrayButton();
    }

    protected override void WndProc(ref Message msg) {
        const int WM_NCCALCSIZE = 0x83;
        if (integratedCaption && msg.Msg == WM_NCCALCSIZE && msg.LParam != IntPtr.Zero) {
            // Let Windows calculate its DPI-dependent resize borders and maximized overscan.
            int left = Marshal.ReadInt32(msg.LParam, 0), top = Marshal.ReadInt32(msg.LParam, 4);
            base.WndProc(ref msg);
            int frame = Math.Max(0, Marshal.ReadInt32(msg.LParam, 0) - left);
            Marshal.WriteInt32(msg.LParam, 4, top + (IsZoomed(msg.HWnd) ? frame : 1));
            msg.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref msg);
    }

    private void SyncWindowState() {
        if (!integratedCaption || IsDisposed || !IsHandleCreated || WindowState == FormWindowState.Minimized) return;
        bool zoom = IsZoomed(Handle);
        if (lastZoom == zoom) return;
        try {
            browser.CoreWebView2.PostWebMessageAsString(zoom ? "atelier-window|maximized" : "atelier-window|normal");
            lastZoom = zoom;
        } catch (InvalidOperationException) { SetIntegratedCaption(false); }
          catch (COMException) { SetIntegratedCaption(false); }
    }

    private void HandleWindowCommand(string command) {
        if (closing || exitAfterStartup || IsDisposed || !Enabled) return;
        if (command == "ready") {
            try { browser.CoreWebView2.Settings.IsNonClientRegionSupportEnabled = true; }
            catch (NotImplementedException) { return; }
            catch (COMException) { return; }
            catch (InvalidOperationException) { return; }
            SetIntegratedCaption(true);
            lastZoom = null;
            SyncWindowState();
            return;
        }
        if (command == "detach") { SetIntegratedCaption(false); return; }
        if (!integratedCaption) return;
        switch (command) {
            case "tray": HideToTray(); break;
            case "minimize": WindowState = FormWindowState.Minimized; break;
            case "maximize": WindowState = IsZoomed(Handle) ? FormWindowState.Normal : FormWindowState.Maximized; SyncWindowState(); break;
            case "close": BeginInvoke(new Action(Close)); break;
            case "drag":
            case "resize-top":
                // Enter the Windows move/resize loop after WebMessageReceived returns.
                BeginInvoke(new Action(delegate {
                    const int WM_NCLBUTTONDOWN = 0xA1, HTCAPTION = 2, HTTOP = 12;
                    if (IsDisposed || !integratedCaption || (Control.MouseButtons & MouseButtons.Left) == 0) return;
                    if (command == "resize-top" && IsZoomed(Handle)) return;
                    var p = Cursor.Position;
                    ReleaseCapture();
                    SendFrameMessage(Handle, WM_NCLBUTTONDOWN, new IntPtr(command == "drag" ? HTCAPTION : HTTOP),
                        new IntPtr((p.X & 65535) | (p.Y << 16)));
                }));
                break;
        }
    }

    // Only operate on the current user's shortcuts that point to this installation.
    private static bool AppShortcut(string path, string action) {
        if (!File.Exists(path) && action != "create") return false;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic link = null;
        try {
            link = shell.CreateShortcut(path);
            if (File.Exists(path)) {
                bool ours = String.Equals((string)link.TargetPath, Application.ExecutablePath, StringComparison.OrdinalIgnoreCase)
                    && String.IsNullOrEmpty((string)link.Arguments);
                if (!ours && action != "read") throw new IOException("Shortcut name already in use.");
                if (action == "remove") { File.Delete(path); return false; }
                return ours;
            }
            link.TargetPath = Application.ExecutablePath;
            link.WorkingDirectory = Root;
            link.IconLocation = Application.ExecutablePath + ",0";
            link.Description = "回放工坊 (Replay Atelier)";
            link.Save();
            return File.Exists(path);
        } finally {
            if (link != null) Marshal.FinalReleaseComObject((object)link);
            Marshal.FinalReleaseComObject((object)shell);
        }
    }

    private static string ShortcutStatus(string command, string programs, string startup) {
        if (String.IsNullOrEmpty(programs) || String.IsNullOrEmpty(startup)) throw new IOException("Missing shell folder");
        string start = Path.Combine(programs, "回放工坊.lnk");
        string installed = Path.Combine(programs, "回放工坊 (Replay Atelier)", "回放工坊 (Replay Atelier).lnk");
        if (!File.Exists(start) && AppShortcut(installed, "read")) start = installed;
        string auto = Path.Combine(startup, "Replay-Atelier.lnk");
        bool enabled = AppShortcut(auto, command == "enable" ? "create" : command == "disable" ? "remove" : "read");
        bool menu = AppShortcut(start, command == "menu" || command == "pin" ? "create" : "read");
        if (command == "pin" && menu) {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"),
                Arguments = "/select,\"" + start + "\"", UseShellExecute = false
            });
        }
        return (enabled ? "1" : "0") + "|" + (menu ? "1" : "0");
    }

    private void HandleShortcuts(string command) {
        if (closing || IsDisposed || !Enabled) return;
        if (command != "get" && command != "enable" && command != "disable" && command != "menu" && command != "pin") return;
        string result;
        try {
            result = ShortcutStatus(command, Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                Environment.GetFolderPath(Environment.SpecialFolder.Startup));
        } catch (Exception) { result = "error"; }
        browser.CoreWebView2.PostWebMessageAsString("atelier-shortcuts|" + command + "|" + result);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct CaptionBounds { public int Left, Top, Right, Bottom; }
    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out CaptionBounds bounds, int size);
    [DllImport("user32.dll", EntryPoint = "SendMessage")]
    private static extern IntPtr QueryTitleBarInfo(IntPtr window, int message, IntPtr wParam, [In, Out] int[] data);
    private sealed class TrayButton : Form
    {
        private readonly ToolTip hint = new ToolTip { InitialDelay = 350, ShowAlways = true };
        private readonly System.Windows.Forms.Timer fadeTimer = new System.Windows.Forms.Timer { Interval = 16 };
        private bool hover;
        private bool pressed;
        private bool windowActive = true;
        private float hoverProgress;
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams {
            get {
                var cp = base.CreateParams;
                cp.ExStyle |= 0x08000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
                return cp;
            }
        }
        public TrayButton() {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            DoubleBuffered = true;
            AccessibleRole = AccessibleRole.PushButton;
            AccessibleName = "收起到系统托盘";
            hint.SetToolTip(this, "收起到系统托盘，继续后台运行");
            fadeTimer.Tick += delegate {
                float target = hover ? 1f : 0f;
                float step = 0.18f;
                if (Math.Abs(hoverProgress - target) <= step) {
                    hoverProgress = target;
                    fadeTimer.Stop();
                } else {
                    hoverProgress += hover ? step : -step;
                }
                Invalidate();
            };
            MouseEnter += delegate {
                hover = true;
                if (!fadeTimer.Enabled) fadeTimer.Start();
                Invalidate();
            };
            MouseLeave += delegate {
                hover = false;
                pressed = false;
                if (!fadeTimer.Enabled) fadeTimer.Start();
                Invalidate();
            };
            MouseDown += delegate(object sender, MouseEventArgs args) {
                if (args.Button == MouseButtons.Left) {
                    pressed = true;
                    Invalidate();
                }
            };
            MouseUp += delegate(object sender, MouseEventArgs args) {
                if (args.Button == MouseButtons.Left && pressed) {
                    pressed = false;
                    Invalidate();
                }
            };
            MouseCaptureChanged += delegate {
                if (!ClientRectangle.Contains(PointToClient(Cursor.Position))) {
                    hover = false;
                    pressed = false;
                    if (!fadeTimer.Enabled) fadeTimer.Start();
                    Invalidate();
                }
            };
            VisibleChanged += delegate {
                if (!Visible) {
                    hover = false;
                    pressed = false;
                    hoverProgress = 0f;
                    fadeTimer.Stop();
                }
            };
            Disposed += delegate { fadeTimer.Dispose(); hint.Dispose(); };
        }
        public void SetWindowActive(bool active) {
            if (windowActive == active) return;
            windowActive = active;
            Invalidate();
        }
        private static Color Blend(Color baseColor, Color overlay, float amount) {
            float t = Math.Max(0f, Math.Min(1f, amount));
            return Color.FromArgb(
                255,
                (int)Math.Round(baseColor.R + (overlay.R - baseColor.R) * t),
                (int)Math.Round(baseColor.G + (overlay.G - baseColor.G) * t),
                (int)Math.Round(baseColor.B + (overlay.B - baseColor.B) * t));
        }
        protected override void OnPaint(PaintEventArgs e) {
            var g = e.Graphics;
            bool dark = BackColor.GetBrightness() < .5f;
            Color overlay = dark ? Color.White : Color.Black;
            float hoverStrength = dark ? 0.085f : 0.06f;
            float pressStrength = dark ? 0.14f : 0.095f;
            float tint = (pressed && hover) ? pressStrength : hoverStrength * hoverProgress;
            g.Clear(tint > 0.001f ? Blend(BackColor, overlay, tint) : BackColor);

            Color iconColor = (windowActive || hover || pressed) ? ForeColor : Blend(ForeColor, BackColor, 0.45f);
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
            float scale = g.DpiX / 96f;
            g.TranslateTransform(Width / 2f, Height / 2f);
            g.ScaleTransform(scale, scale);
            using (var pen = new Pen(iconColor, 1.25f)) {
                pen.StartCap = pen.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                pen.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                // A pair of descending folds, distinct from both the download
                // symbol and the adjacent horizontal minimize stroke.
                float offset = (hover && pressed) ? 0.9f : hoverProgress * 0.35f;
                for (int row = 0; row < 2; ++row) {
                    float y = -4.25f + row * 4.5f + offset;
                    g.DrawLines(pen, new[] {
                        new PointF(-4.75f, y), new PointF(0f, y + 4f), new PointF(4.75f, y)
                    });
                }
            }
        }
    }
    private sealed class TrayMenuRenderer : ToolStripRenderer
    {
        private readonly AtelierWindow owner;
        public TrayMenuRenderer(AtelierWindow owner) { this.owner = owner; }
        private bool Dark { get { return owner.desktopDark; } }
        private Color Surface { get { return Dark ? Color.FromArgb(35, 37, 40) : Color.FromArgb(255, 255, 255); } }
        private Color HoverFill { get { return Dark ? Color.FromArgb(52, 55, 60) : Color.FromArgb(238, 241, 245); } }
        private Color BorderTone { get { return Dark ? Color.FromArgb(58, 61, 66) : Color.FromArgb(214, 218, 224); } }
        private Color SeparatorTone { get { return Dark ? Color.FromArgb(50, 53, 57) : Color.FromArgb(232, 235, 239); } }
        private Color ItemText { get { return Dark ? Color.FromArgb(244, 241, 235) : Color.FromArgb(22, 24, 29); } }
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) {
            using (var brush = new SolidBrush(Surface)) e.Graphics.FillRectangle(brush, e.AffectedBounds);
        }
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) {
            if (owner.trayMenuRounded) return;
            using (var pen = new Pen(BorderTone))
                e.Graphics.DrawRectangle(pen, 0, 0, e.AffectedBounds.Width - 1, e.AffectedBounds.Height - 1);
        }
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
            if (!e.Item.Enabled || (!e.Item.Selected && !e.Item.Pressed)) return;
            var g = e.Graphics;
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            var rc = new Rectangle(3, 1, e.Item.Width - 6, e.Item.Height - 2);
            if (rc.Width <= 4 || rc.Height <= 4) return;
            using (var path = RoundBox(rc.Width, rc.Height, 5))
            using (var brush = new SolidBrush(HoverFill)) {
                g.TranslateTransform(rc.X, rc.Y);
                g.FillPath(brush, path);
                g.ResetTransform();
            }
        }
        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
            Color color = e.Item.Enabled ? ItemText : (Dark ? Color.FromArgb(130, 132, 136) : Color.FromArgb(150, 154, 162));
            var rect = new Rectangle(12, 0, Math.Max(1, e.Item.Width - 24), e.Item.Height);
            TextRenderer.DrawText(e.Graphics, e.Item.Text, e.TextFont, rect, color,
                TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
        }
        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) {
            int y = e.Item.Height / 2;
            using (var pen = new Pen(SeparatorTone))
                e.Graphics.DrawLine(pen, 10, y, e.Item.Width - 10, y);
        }
    }
    private readonly TrayButton trayButton = new TrayButton();
    private bool trayMenuRounded;
    private void UpdateTrayButton() {
        if (trayButton.IsDisposed || IsDisposed || !IsHandleCreated) return;
        if (integratedCaption || !Visible || !Enabled || WindowState == FormWindowState.Minimized || closing || exitAfterStartup) {
            trayButton.Hide();
            return;
        }
        var client = PointToScreen(Point.Empty);
        var info = new int[35];
        info[0] = 140;
        QueryTitleBarInfo(Handle, 0x033F, IntPtr.Zero, info);
        int minLeft = info[19], minTop = info[20], minRight = info[21], minBottom = info[22];
        bool minVisible = (info[7] & 0x00008000) == 0;
        Rectangle target;
        if (minVisible && minRight > minLeft && minBottom > minTop && minLeft > Left + Width / 2 && minRight <= Right) {
            int width = minRight - minLeft;
            int bottom = WindowState == FormWindowState.Maximized ? Math.Max(minBottom, client.Y) : minBottom;
            int height = bottom - minTop;
            target = new Rectangle(minLeft - width, minTop, width, height);
        } else {
            CaptionBounds buttons;
            bool located = DwmGetWindowAttribute(Handle, 5, out buttons, Marshal.SizeOf(typeof(CaptionBounds))) == 0
                && buttons.Left > Width / 2 && buttons.Right > buttons.Left && buttons.Right <= Width;
            int top = located ? Top + Math.Max(0, buttons.Top) : client.Y - SystemInformation.CaptionHeight;
            int bottom = located ? Math.Max(top + 18, Top + buttons.Bottom) : client.Y;
            int height = Math.Max(18, bottom - top);
            int width = located ? Math.Max(28, (buttons.Right - buttons.Left) / 3) : height * 2;
            int right = located ? Left + buttons.Left : client.X + ClientSize.Width - width * 3;
            target = new Rectangle(right - width, top, width, height);
        }
        if (trayButton.Bounds != target) trayButton.Bounds = target;
        if (trayButton.BackColor != dialogSurface) trayButton.BackColor = dialogSurface;
        if (trayButton.ForeColor != dialogText) trayButton.ForeColor = dialogText;
        if (!trayButton.Visible) trayButton.Show(this);
    }

    private static readonly string CloseFile = Path.Combine(Data, "desktop-close.txt");
    private string closeMode = "exit";
    private Color dialogSurface = Color.FromArgb(25,25,24);
    private Color dialogText = Foreground;
    private bool desktopDark = true;
    private bool exitAfterStartup;
    private bool choosing;
    private NotifyIcon tray;
    private ContextMenuStrip trayMenu;
    private FormWindowState previousState = FormWindowState.Normal;

    private static void RunDesktop()
    {
        bool first;
        using (var appMutex = new Mutex(false, @"Local\ReplayAtelier.Installer.Mutex"))
        using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset,
            @"Local\ReplayAtelier.Desktop.Show.19872", out first))
        {
            if (!first) { wake.Set(); return; }
            using (var window = new AtelierWindow())
            {
                RegisteredWaitHandle listener = null;
                window.Shown += delegate {
                    listener = ThreadPool.RegisterWaitForSingleObject(wake, delegate {
                        try { window.BeginInvoke(new Action(window.ShowAtelier)); }
                        catch (InvalidOperationException) { /* Already closing. */ }
                    }, null, Timeout.Infinite, false);
                };
                try { Application.Run(window); }
                finally { if (listener != null) listener.Unregister(null); }
            }
            GC.KeepAlive(appMutex);
        }
    }

    private void InitializeDesktopClose()
    {
        try {
            if (File.Exists(CloseFile)) {
                string stored = File.ReadAllText(CloseFile).Trim();
                if (ValidMode(stored)) closeMode = stored;
            }
        } catch (IOException) { }
          catch (UnauthorizedAccessException) { }
        var trayMenuFont = new Font(Font.FontFamily, 9.5F);
        trayMenu = new ContextMenuStrip {
            ShowImageMargin = false,
            Font = trayMenuFont,
            Padding = new Padding(4, 5, 4, 5),
            Renderer = new TrayMenuRenderer(this)
        };
        Action syncTrayMenuDwm = delegate {
            if (!trayMenu.IsHandleCreated) return;
            int dark = desktopDark ? 1 : 0;
            DwmSetWindowAttribute(trayMenu.Handle, UseImmersiveDarkMode, ref dark, sizeof(int));
            int round = 2; // DWMWCP_ROUND
            trayMenuRounded = DwmSetWindowAttribute(trayMenu.Handle, 33, ref round, sizeof(int)) == 0;
            int border = ColorTranslator.ToWin32(desktopDark ? Color.FromArgb(58, 61, 66) : Color.FromArgb(214, 218, 224));
            DwmSetWindowAttribute(trayMenu.Handle, BorderColor, ref border, sizeof(int));
        };
        trayMenu.HandleCreated += delegate { syncTrayMenuDwm(); };
        trayMenu.Opening += delegate {
            trayMenu.BackColor = desktopDark ? Color.FromArgb(35, 37, 40) : Color.White;
            syncTrayMenuDwm();
        };
        int itemWidth;
        using (var g = CreateGraphics()) {
            itemWidth = Math.Max(136, TextRenderer.MeasureText(g, "打开回放工坊", trayMenuFont).Width + 32);
        }
        var openItem = new ToolStripMenuItem("打开回放工坊", null, delegate { ShowAtelier(); }) {
            AutoSize = false, Size = new Size(itemWidth, 32), Margin = Padding.Empty, Padding = Padding.Empty
        };
        var sepItem = new ToolStripSeparator {
            AutoSize = false, Size = new Size(itemWidth, 9), Margin = Padding.Empty, Padding = Padding.Empty
        };
        var exitItem = new ToolStripMenuItem("彻底退出", null, delegate { RequestExit(); }) {
            AutoSize = false, Size = new Size(itemWidth, 32), Margin = Padding.Empty, Padding = Padding.Empty
        };
        trayMenu.Items.Add(openItem);
        trayMenu.Items.Add(sepItem);
        trayMenu.Items.Add(exitItem);
        Disposed += delegate { trayMenuFont.Dispose(); };
        tray = new NotifyIcon {
            Text = "回放工坊 · 正在后台运行", Icon = lightCaptionIcon ?? darkCaptionIcon, ContextMenuStrip = trayMenu
        };
        tray.MouseClick += delegate(object sender, MouseEventArgs args) {
            if (args.Button == MouseButtons.Left) ShowAtelier();
        };
        trayButton.MouseClick += delegate(object sender, MouseEventArgs args) {
            if (args.Button == MouseButtons.Left && Enabled && !closing && !exitAfterStartup) HideToTray();
        };
        Shown += delegate { UpdateTrayButton(); };
        LocationChanged += delegate { UpdateTrayButton(); };
        SizeChanged += delegate { UpdateTrayButton(); SyncWindowState(); };
        VisibleChanged += delegate { UpdateTrayButton(); };
        EnabledChanged += delegate { UpdateTrayButton(); };
        Activated += delegate { trayButton.SetWindowActive(true); UpdateTrayButton(); };
        Deactivate += delegate { trayButton.SetWindowActive(false); };
        Disposed += delegate { trayButton.Dispose(); };
        tray.BalloonTipClicked += delegate { ShowAtelier(); };
        Resize += delegate {
            if (WindowState != FormWindowState.Minimized) previousState = WindowState;
        };
        FormClosed += delegate { tray.Visible = false; };
        Disposed += delegate { tray.Dispose(); trayMenu.Dispose(); };
    }

    private static bool ValidMode(string mode)
    {
        return mode == "ask" || mode == "tray" || mode == "exit";
    }

    private void SendMode(bool saved)
    {
        try {
            if (browser.CoreWebView2 != null && browser.Source != null && IsLocal(browser.Source))
                browser.CoreWebView2.PostWebMessageAsString("atelier-close-mode|" + closeMode + (saved ? "|ok" : "|error"));
        } catch (InvalidOperationException) { }
          catch (COMException) { }
    }

    private bool SaveMode(string mode)
    {
        if (!ValidMode(mode)) return false;
        bool saved = false;
        string temp = CloseFile + "." + instance + ".tmp";
        try {
            Directory.CreateDirectory(Data);
            File.WriteAllText(temp, mode, new UTF8Encoding(false));
            if (File.Exists(CloseFile)) File.Replace(temp, CloseFile, null);
            else File.Move(temp, CloseFile);
            closeMode = mode;
            saved = true;
        } catch (IOException) { }
          catch (UnauthorizedAccessException) { }
        SendMode(saved);
        return saved;
    }

    // Called only for messages from the local Atelier origin. This bridge only
    // stores a preference. Web content cannot trigger an exit or hide a window.
    private bool HandleClosePreference(string[] parts)
    {
        if (parts[0] == "atelier-recorded" && parts.Length == 4) {
            int saved, waiting;
            if (tray.Visible && Int32.TryParse(parts[2], out saved) && Int32.TryParse(parts[3], out waiting))
                tray.ShowBalloonTip(5000, parts[1]=="success" ? "录制完成" : parts[1]=="stopped" ? "录制已停止" : "录制需要检查",
                    "已保存 " + saved + " 个视频，待录 " + waiting + " 条。点击查看。",
                    parts[1]=="failure" ? ToolTipIcon.Warning : ToolTipIcon.Info);
            return true;
        }
        if (parts[0] != "atelier-close-mode") return false;
        if (parts.Length == 2 && ValidMode(parts[1])) SaveMode(parts[1]);
        else SendMode(true);
        return true;
    }

    private void ShowAtelier()
    {
        if (IsDisposed || allowClose || closing || exitAfterStartup) return;
        if (!Visible) Show();
        if (WindowState == FormWindowState.Minimized) WindowState = previousState;
        tray.Visible = false;
        Activate();
        if (browser.Visible) browser.Focus();
    }

    private void HideToTray()
    {
        if (tray.Icon == null) {
            MessageBox.Show(this, "无法创建托盘图标，请使用最小化或选择彻底退出。", WindowName);
            return;
        }
        tray.Visible = true;
        Hide();
    }

    private void CloseAtelier(object sender, FormClosingEventArgs args)
    {
        if (allowClose || args.CloseReason == CloseReason.WindowsShutDown ||
            args.CloseReason == CloseReason.TaskManagerClosing) return;
        args.Cancel = true;
        if (choosing || closing || exitAfterStartup) return;
        choosing = true;
        BeginInvoke(new Action(async delegate {
            try {
                try {
                    if (browser.CoreWebView2 != null && browser.Source != null && IsLocal(browser.Source)) {
                        var check = browser.CoreWebView2.ExecuteScriptAsync(
                            "(() => {const d=document.querySelector('dialog[data-atelier-player][open][data-close-first=true]');if(!d)return false;if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});d.close();return true;})()");
                        if (await System.Threading.Tasks.Task.WhenAny(check, System.Threading.Tasks.Task.Delay(1200)) == check && await check == "true") return;
                    }
                } catch (InvalidOperationException) { }
                  catch (COMException) { }
                  catch (OperationCanceledException) { }
                if (IsDisposed || closing) return;
                string mode = closeMode;
                if (mode == "ask") {
                    bool remember;
                    mode = AskCloseMode(out remember);
                    if (mode == null) return;
                    if (remember && !SaveMode(mode))
                        MessageBox.Show(this, "这次选择将生效，但无法保存为默认设置。", WindowName);
                }
                if (mode == "tray") HideToTray();
                else RequestExit();
            } finally { choosing = false; }
        }));
    }

    private async void RequestExit()
    {
        if (closing || IsDisposed || allowClose) return;
        // Dismiss the window immediately, including when quitting from the tray.
        tray.Visible = false;
        Hide();
        if (starting) { exitAfterStartup = true; return; }
        exitAfterStartup = false;
        closing = true;
        try {
            if (await StopOwnedServer() && !IsDisposed) {
                allowClose = true;
                Close();
            }
        } finally {
            closing = false;
            if (!allowClose && !IsDisposed) ShowAtelier();
        }
    }

    private static System.Drawing.Drawing2D.GraphicsPath RoundBox(int width, int height, int r)
    {
        var path = new System.Drawing.Drawing2D.GraphicsPath();
        int d = r*2;
        path.AddArc(0,0,d,d,180,90);
        path.AddArc(width-d-1,0,d,d,270,90);
        path.AddArc(width-d-1,height-d-1,d,d,0,90);
        path.AddArc(0,height-d-1,d,d,90,90);
        path.CloseFigure();
        return path;
    }

    private DialogResult ChooseButton(Form dialog, string text, int x, int width,
                                      DialogResult result, bool primary)
    {
        var button = new Button {
            Text = text, Bounds = new Rectangle(x, 157, width, 36),
            DialogResult = result, FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand,
            UseVisualStyleBackColor = false,
            BackColor = primary ? Color.FromArgb(232, 132, 5) : dialog.BackColor,
            ForeColor = primary ? Color.FromArgb(32, 23, 12) : dialog.ForeColor
        };
        button.FlatAppearance.MouseOverBackColor = primary ? Color.FromArgb(246,156,40) :
            (desktopDark ? Color.FromArgb(52,52,50) : Color.FromArgb(235,235,232));
        button.FlatAppearance.BorderColor = primary ? button.BackColor :
            (desktopDark ? Color.FromArgb(84, 84, 81) : Color.FromArgb(188, 188, 185));
        button.FlatAppearance.BorderSize = 0;
        button.Paint += delegate(object sender, PaintEventArgs e) {
            e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            e.Graphics.Clear(dialog.BackColor);
            var hover = button.ClientRectangle.Contains(button.PointToClient(Cursor.Position));
            using (var shape = RoundBox(button.Width,button.Height,button.Height/5))
            using (var brush = new SolidBrush(hover ? button.FlatAppearance.MouseOverBackColor : button.BackColor))
            using (var outline = new Pen(button.Focused && !primary ? Color.DarkOrange : button.FlatAppearance.BorderColor)) {
                e.Graphics.FillPath(brush,shape);
                e.Graphics.DrawPath(outline,shape);
            }
            TextRenderer.DrawText(e.Graphics,button.Text,button.Font,button.ClientRectangle,button.ForeColor,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        };
        dialog.Controls.Add(button);
        if (result == DialogResult.Cancel) dialog.CancelButton = button;
        if (primary) dialog.AcceptButton = button;
        return result;
    }

    private string AskCloseMode(out bool remember)
    {
        remember = false;
        using (var dialog = new Form())
        using (var bold = new Font(Font.FontFamily, 12F, FontStyle.Bold))
        {
            dialog.Text = "关闭回放工坊";
            dialog.StartPosition = FormStartPosition.CenterParent;
            dialog.ShowInTaskbar = false;
            dialog.ShowIcon = false;
            dialog.MinimizeBox = dialog.MaximizeBox = false;
            dialog.FormBorderStyle = FormBorderStyle.None;
            dialog.Font = Font;
            dialog.BackColor = dialogSurface;
            dialog.ForeColor = dialogText;
            dialog.ClientSize = new Size(474, 214);
            dialog.Controls.Add(new Label { Text = "关闭窗口后要怎么做？",
                Bounds = new Rectangle(20, 18, 370, 31), Font = bold });
            var close = new Button { Bounds = new Rectangle(419,12,36,34), Text = "×",
                AccessibleName = "取消关闭", Font = bold, Cursor = Cursors.Hand, FlatStyle = FlatStyle.Flat,
                BackColor = dialog.BackColor, ForeColor = dialogText, TabStop = false };
            close.FlatAppearance.BorderSize = 0;
            close.FlatAppearance.MouseOverBackColor = desktopDark ? Color.FromArgb(56,56,53) : Color.FromArgb(230,230,226);
            close.Click += delegate { dialog.DialogResult = DialogResult.Cancel; };
            dialog.Controls.Add(close);
            dialog.Controls.Add(new Label {
                Text = "后台运行时，录制和 Demo 自动导入会继续。点击托盘图标或桌面快捷方式可重新打开窗口。",
                Bounds = new Rectangle(21, 54, 432, 46),
                ForeColor = desktopDark ? Color.FromArgb(196, 195, 190) : Color.FromArgb(82, 82, 79)
            });
            var check = new CheckBox { Text = "记住我的选择，可在「设置 → 通用」中更改",
                Bounds = new Rectangle(23, 103, 428, 28), FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand };
            check.FlatAppearance.CheckedBackColor = Color.FromArgb(232,132,5);
            dialog.Controls.Add(check);
            dialog.Controls.Add(new Panel { Bounds = new Rectangle(0,143,474,1),
                BackColor = desktopDark ? Color.FromArgb(57,57,54) : Color.FromArgb(227,227,224) });
            ChooseButton(dialog, "取消", 22, 80, DialogResult.Cancel, false);
            ChooseButton(dialog, "彻底退出", 208, 106, DialogResult.No, false);
            ChooseButton(dialog, "后台运行", 324, 128, DialogResult.Yes, true);
            using (var graphics = CreateGraphics()) {
                float scale = graphics.DpiX / 96F;
                if (scale > 1F) dialog.Scale(new SizeF(scale, scale));
            }
            int radius = Math.Max(10,dialog.Width/40);
            using (var shape = RoundBox(dialog.Width,dialog.Height,radius))
                dialog.Region = new Region(shape);
            dialog.Paint += delegate(object sender, PaintEventArgs e) {
                e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                using (var path = RoundBox(dialog.Width,dialog.Height,radius))
                using (var pen = new Pen(desktopDark ? Color.FromArgb(86,86,83) : Color.FromArgb(190,190,187),2))
                    e.Graphics.DrawPath(pen,path);
            };
            dialog.Shown += delegate {
                int dark = desktopDark ? 1 : 0;
                DwmSetWindowAttribute(dialog.Handle, UseImmersiveDarkMode, ref dark, sizeof(int));
                int surface = ColorTranslator.ToWin32(dialog.BackColor);
                int text = ColorTranslator.ToWin32(dialog.ForeColor);
                DwmSetWindowAttribute(dialog.Handle, CaptionColor, ref surface, sizeof(int));
                DwmSetWindowAttribute(dialog.Handle, CaptionTextColor, ref text, sizeof(int));
                DwmSetWindowAttribute(dialog.Handle, BorderColor, ref surface, sizeof(int));
            };
            var answer = dialog.ShowDialog(this);
            remember = check.Checked;
            if (answer == DialogResult.Yes) return "tray";
            if (answer == DialogResult.No) return "exit";
            return null;
        }
    }
}
