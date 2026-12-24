using System;
using System.Diagnostics;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Threading;
using System.Threading.Tasks;

internal sealed partial class AtelierWindow {
    static void Log(string s) { File.AppendAllText(Path.Combine(Root, "qa.log"), s + "\n"); }
    void Ensure(bool ok, string what) { if (!ok) throw new Exception(what); Log(what); }
    async Task WaitUntil(Func<bool> check) {
        for (int i=0;i<100 && !check();i++) await Task.Delay(45);
        if (!check()) throw new Exception("Timed out");
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, [System.Runtime.InteropServices.In, System.Runtime.InteropServices.Out] int[] data);
    void LogCaption() {
        var info = new int[35];
        info[0]=140;
        SendMessage(Handle, 0x033F, IntPtr.Zero, info);
        Log("title info " + String.Join(",",info));
        Log("Form "+Bounds+" client "+RectangleToScreen(ClientRectangle)+" tray "+trayButton.Bounds);
        foreach(int attr in new[]{5,9}) {
            CaptionBounds b;
            int hr = DwmGetWindowAttribute(Handle,attr,out b,16);
            Log("DWM "+attr+" hr="+hr+" "+Rectangle.FromLTRB(b.Left,b.Top,b.Right,b.Bottom));
        }
    }
    async Task TestWindow() {
        try {
            Ensure(closeMode=="exit", "Direct exit by default");
            Ensure(!desktopDark && splash.BackColor == LightBackground && dialogSurface == LightCaption && browser.DefaultBackgroundColor == LightBackground && !timeline.DarkTheme, "Light theme by default when no saved theme exists");
            Ensure(splash.ArtWidth > 0, "School splash loaded");
            foreach (var size in new[] {new Size(1350,920),new Size(820,610)}) {
                Size = size;
                using (var bitmap = new Bitmap(splash.Width,splash.Height)) {
                    splash.DrawToBitmap(bitmap, splash.ClientRectangle);
                    bitmap.Save(Path.Combine(Root, "school-light-" + size.Width + ".png"),System.Drawing.Imaging.ImageFormat.Png);
                }
            }
            UpdateCaptionTheme(true, DarkCaption, DarkForeground);
            Size = new Size(1350, 920);
            using (var bitmap = new Bitmap(splash.Width,splash.Height)) {
                splash.DrawToBitmap(bitmap, splash.ClientRectangle);
                bitmap.Save(Path.Combine(Root, "school-dark-1350.png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            Directory.CreateDirectory(Data);
            File.WriteAllText(ThemeFile, "dark");
            Ensure(ReadStoredTheme(), "Reads persisted dark theme");
            File.WriteAllText(ThemeFile, "light");
            Ensure(!ReadStoredTheme(), "Reads persisted light theme");
            File.WriteAllText(ThemeFile, "invalid");
            Ensure(!ReadStoredTheme(), "Invalid theme falls back to light");
            File.Delete(ThemeFile);
            UpdateCaptionTheme(false, LightCaption, LightForeground);
            var start = new ProcessStartInfo(Path.GetFullPath(Path.Combine(Root, @"..\..\..\python\python.exe")),
                "-I ..\\MockServer.py") { WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true };
            start.EnvironmentVariables["CS2_INSIGHT_INSTANCE_ID"]=instance;
            launcher = Process.Start(start);
            await WaitUntil(ServerIsListening);
            Ensure(await ServerState()!=null,"Test server online");
            Directory.CreateDirectory(Data);
            File.WriteAllText(RenderFlag, "software");
            await InitializeBrowser();
            var ready = new TaskCompletionSource<bool>();
            browser.NavigationCompleted += delegate { ready.TrySetResult(true); };
            browser.Source = Home;
            await ready.Task;
            Ensure(softwareRendering, "Opt-in compatibility mode starts");
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-theme|dark|#191918|#f4f1eb')");
            await WaitUntil(()=>desktopDark && File.Exists(ThemeFile) && File.ReadAllText(ThemeFile)=="dark");
            Ensure(splash.BackColor == DarkBackground && timeline.DarkTheme && browser.DefaultBackgroundColor == DarkBackground, "Dark theme message persists and updates splash");
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-theme|light|#f7f8fa|#16181d')");
            await WaitUntil(()=>!desktopDark && File.Exists(ThemeFile) && File.ReadAllText(ThemeFile)=="light");
            Ensure(splash.BackColor == LightBackground && !timeline.DarkTheme && browser.DefaultBackgroundColor == LightBackground, "Light theme message persists and updates splash");
            LogCaption();
            var flags = System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance;
            foreach(bool dark in new[]{false,true}) {
                UpdateCaptionTheme(dark, dark ? Color.FromArgb(25,25,24) : Color.FromArgb(247,248,250),
                    dark ? Color.White : Color.FromArgb(22,24,29));
                using(var strip = new Bitmap(trayButton.Width*3,trayButton.Height))
                using(var graph = Graphics.FromImage(strip)) {
                    for(int step=0;step<3;++step) {
                        if(step==1) typeof(Control).GetMethod("OnMouseEnter",flags).Invoke(trayButton,new object[]{EventArgs.Empty});
                        if(step==2) typeof(Control).GetMethod("OnMouseDown",flags).Invoke(trayButton,new object[]{new MouseEventArgs(MouseButtons.Left,1,5,5,0)});
                        await Task.Delay(200);
                        using(var bmp = new Bitmap(trayButton.Width,trayButton.Height)) {
                            trayButton.DrawToBitmap(bmp,trayButton.ClientRectangle);
                            graph.DrawImageUnscaled(bmp,step*bmp.Width,0);
                        }
                    }
                    strip.Save(Path.Combine(Root,dark?"tray-dark.png":"tray-light.png"),System.Drawing.Imaging.ImageFormat.Png);
                }
                typeof(Control).GetMethod("OnMouseLeave",flags).Invoke(trayButton,new object[]{EventArgs.Empty});
                await Task.Delay(200);
            }
            Ensure(trayButton.Visible && trayButton.Right < Right && trayButton.Left > Left+Width/2 &&
                trayButton.Bottom == PointToScreen(Point.Empty).Y, "Tray button aligned in caption");
            typeof(Control).GetMethod("OnMouseClick",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Instance)
                .Invoke(trayButton,new object[]{new MouseEventArgs(MouseButtons.Left,1,5,5,0)});
            Ensure(!Visible && !trayButton.Visible && tray.Visible && OwnsLauncher(), "Tray shortcut keeps service alive");
            ShowAtelier();
            Ensure(Visible && trayButton.Visible && !tray.Visible && closeMode == "exit","Restore keeps close preference");
            var normalClient = RectangleToScreen(ClientRectangle);
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-window|ready')");
            await WaitUntil(()=>integratedCaption && lastZoom.HasValue);
            LogCaption();
            Ensure(!trayButton.Visible && PointToScreen(Point.Empty).Y < normalClient.Top - 10,
                "One integrated caption, no duplicate tray icon");
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-window|maximize')");
            await WaitUntil(()=>WindowState == FormWindowState.Maximized && lastZoom == true);
            LogCaption();
            var work = Screen.FromHandle(Handle).WorkingArea;
            var clientArea = RectangleToScreen(ClientRectangle);
            Ensure(clientArea.Top >= work.Top - 1 && clientArea.Bottom <= work.Bottom + 1, "Maximized workspace within work area");
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-window|maximize')");
            await WaitUntil(()=>WindowState == FormWindowState.Normal && lastZoom == false);
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-window|minimize')");
            await WaitUntil(()=>WindowState == FormWindowState.Minimized);
            WindowState = FormWindowState.Normal;
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-window|tray')");
            await WaitUntil(()=>!Visible && tray.Visible);
            ShowAtelier();
            Ensure(Visible && !trayButton.Visible, "Restore keeps single caption");
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-window|detach')");
            await WaitUntil(()=>!integratedCaption && trayButton.Visible);
            Ensure(PointToScreen(Point.Empty).Y - Top > 10, "Fallback frame restored");
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-render|auto')");
            await WaitUntil(()=>!File.Exists(RenderFlag));
            Ensure(softwareRendering, "Mode changes do not interrupt current view");
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-render|software')");
            await WaitUntil(()=>File.Exists(RenderFlag));
            await browser.CoreWebView2.ExecuteScriptAsync("window.chrome.webview.postMessage('atelier-page-error')");
            await WaitUntil(()=>File.Exists(Path.Combine(Data, "logs", "desktop-render.log")));
            Ensure(File.ReadAllText(Path.Combine(Data, "logs", "desktop-render.log")).Contains("atelier-page-error software"), "Render error logged");
            ShowBrowserFailure(true);
            Ensure(splash.Visible && retry.Visible && rendererStopped, "Renderer exit shows recovery");
            retry.PerformClick();
            await WaitUntil(()=> !splash.Visible);
            Ensure(!rendererStopped && OwnsLauncher(), "Retry restores page and retains local service");
            await browser.CoreWebView2.ExecuteScriptAsync("const p=document.createElement('dialog');p.dataset.atelierPlayer='';p.dataset.closeFirst='true';document.body.append(p);p.showModal()");
            HandleClosePreference(new[]{"atelier-close-mode","tray"});
            Close();
            await WaitUntil(()=>!choosing);
            Ensure(Visible && (await browser.CoreWebView2.ExecuteScriptAsync("!document.querySelector('dialog').open"))=="true", "Window X closes video first");
            HandleClosePreference(new[]{"atelier-close-mode","ask"});
            int answers=0;
            var timer = new System.Windows.Forms.Timer { Interval = 150 };
            timer.Tick += delegate {
                var f = Form.ActiveForm;
                foreach (Form w in Application.OpenForms) if (w.Text=="关闭回放工坊") f=w;
                if(f==null || f==this || !f.Visible || f.Text!="关闭回放工坊") return;
                Button hit=null;
                foreach(Control c in f.Controls) {
                    var check=c as CheckBox;
                    if(check!=null) check.Checked=answers==1;
                    var btn=c as Button;
                    if(btn!=null && btn.DialogResult==(answers==0 ? DialogResult.Cancel:DialogResult.Yes)) hit=btn;
                }
                using (var shot=new Bitmap(f.Width,f.Height)) {
                    f.DrawToBitmap(shot, new Rectangle(0,0,shot.Width,shot.Height));
                    shot.Save(Path.Combine(Root,answers==0?"dark.png":"light.png"),System.Drawing.Imaging.ImageFormat.Png);
                }
                answers++;
                hit.PerformClick();
            };
            timer.Start();
            Close();
            await WaitUntil(()=>answers==1 && !choosing);
            Ensure(Visible && !tray.Visible, "Cancel keeps window");
            UpdateCaptionTheme(false,Color.FromArgb(247,248,250),Color.FromArgb(22,24,29));
            Close();
            await WaitUntil(()=>answers==2 && !choosing);
            timer.Stop();
            Ensure(!Visible && tray.Visible && OwnsLauncher(), "Tray retains process");
            Ensure(File.ReadAllText(CloseFile)=="tray", "Remember choice");
            using(var evt = EventWaitHandle.OpenExisting(@"Local\ReplayAtelier.Desktop.Test.28641")) evt.Set();
            await WaitUntil(()=>Visible);
            Ensure(!tray.Visible,"Shortcut restores same window");
            Close();
            await WaitUntil(()=>!Visible);
            trayMenu.Items[0].PerformClick();
            Ensure(Visible && !tray.Visible, "Tray opens window");
            HandleClosePreference(new[]{"atelier-close-mode","exit"});
            Ensure(File.ReadAllText(CloseFile)=="exit","Preference changed");
            HandleClosePreference(new[]{"atelier-close-mode","tray"});
            Close();
            await WaitUntil(()=>!Visible);
            bool testTray = Environment.GetEnvironmentVariable("TEST_CLOSE_TRAY") == "1";
            if (!testTray) {
                ShowAtelier();
                HandleClosePreference(new[]{"atelier-close-mode","exit"});
            }
            bool redisplayed = false;
            VisibleChanged += delegate { if (Visible) redisplayed = true; };
            FormClosed += delegate {
                Log(!OwnsLauncher() && !redisplayed ? "PASS silent exit after transient identity failure" : "FAIL orphan or visible shutdown");
            };
            if (testTray) trayMenu.Items[2].PerformClick();
            else Close();
            await WaitUntil(()=>closing);
            Ensure(!Visible && !tray.Visible && OwnsLauncher(), "Window hidden during cleanup");
            ShowAtelier();
            Ensure(!Visible, "Shortcut does not flash the window during cleanup");
        } catch(Exception ex){ Log("FAIL "+ex.ToString()); allowClose=true; Close(); }
    }
}
