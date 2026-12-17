using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
[assembly:AssemblyTitle("Replay Atelier Setup")]
[assembly:AssemblyProduct("Replay Atelier")]
[assembly:AssemblyCompany("Sunrise")]
[assembly:AssemblyVersion("2.8.5.41")]
[assembly:AssemblyFileVersion("2.8.5.41")]

public static class BrandedSetup {
 public const string Version="2.8.5-atelier.41";
 public static byte[] Resource(string name){using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream(name)){if(input==null)throw new IOException("Missing setup resource: "+name);using(var output=new MemoryStream()){input.CopyTo(output);return output.ToArray();}}}
 public static string Quote(string value){return "\""+System.Text.RegularExpressions.Regex.Replace(System.Text.RegularExpressions.Regex.Replace(value,@"(\\*)""", "$1$1\\\""),@"(\\+)$","$1$1")+"\"";}
 public static string ExtractEngine(){
  string folder=Path.Combine(Path.GetTempPath(),"Replay-Atelier-Setup-"+Guid.NewGuid().ToString("N"));
  Directory.CreateDirectory(folder);
  try{
   using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream("SetupEngine"))
   using(var output=new FileStream(Path.Combine(folder,"engine.exe"),FileMode.CreateNew,FileAccess.Write,FileShare.None))
    input.CopyTo(output);
   return folder;
  }catch{Clean(folder);throw;}
 }
 public static int RunEngine(string folder,string arguments){using(var process=Process.Start(new ProcessStartInfo(Path.Combine(folder,"engine.exe"),arguments){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden})){process.WaitForExit();return process.ExitCode;}}
 public static void Clean(string folder){try{if(!string.IsNullOrEmpty(folder)){string full=Path.GetFullPath(folder),root=Path.GetFullPath(Path.GetTempPath()).TrimEnd('\\')+"\\";if(full.StartsWith(root+"Replay-Atelier-Setup-",StringComparison.OrdinalIgnoreCase))Directory.Delete(full,true);}}catch{}}
 [STAThread]public static int Main(string[] args){
  string folder=null;try{
   if(args.Any(a=>a.Equals("/VERYSILENT",StringComparison.OrdinalIgnoreCase)||a.Equals("/SILENT",StringComparison.OrdinalIgnoreCase))){folder=ExtractEngine();return RunEngine(folder,string.Join(" ",args.Select(Quote)));}
   Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);using(var window=new SetupWindow()){var lang=args.FirstOrDefault(a=>a.StartsWith("/LANG=",StringComparison.OrdinalIgnoreCase));if(lang!=null)window.English=lang.EndsWith("en",StringComparison.OrdinalIgnoreCase)||lang.EndsWith("english",StringComparison.OrdinalIgnoreCase);Application.Run(window);return window.Result;}
  }catch(Exception ex){MessageBox.Show("安装未完成 / Setup did not complete\n\n"+ex.Message,"Replay Atelier",MessageBoxButtons.OK,MessageBoxIcon.Error);return 1;}finally{Clean(folder);}
 }
}

public sealed class SetupButton:Control,IButtonControl {
 public bool Primary,CloseGlyph;bool hover;
 public DialogResult DialogResult{get;set;}
 public void NotifyDefault(bool value){Invalidate();}
 public void PerformClick(){if(Enabled&&Visible)OnClick(EventArgs.Empty);}
 public SetupButton(){BackColor=Color.FromArgb(246,248,252);Cursor=Cursors.Hand;TabStop=true;AccessibleRole=AccessibleRole.PushButton;SetStyle(ControlStyles.UserPaint|ControlStyles.AllPaintingInWmPaint|ControlStyles.OptimizedDoubleBuffer|ControlStyles.Selectable|ControlStyles.StandardClick,true);}
 protected override void OnPaintBackground(PaintEventArgs e){e.Graphics.Clear(FindForm()==null?BackColor:FindForm().BackColor);}
 protected override void OnGotFocus(EventArgs e){Invalidate();base.OnGotFocus(e);}protected override void OnLostFocus(EventArgs e){Invalidate();base.OnLostFocus(e);}
 protected override void OnMouseDown(MouseEventArgs e){if(e.Button==MouseButtons.Left)Focus();base.OnMouseDown(e);}
 protected override void OnKeyDown(KeyEventArgs e){if(e.KeyCode==Keys.Space)e.Handled=true;if(e.KeyCode==Keys.Enter){e.Handled=true;e.SuppressKeyPress=true;PerformClick();}base.OnKeyDown(e);}
 protected override void OnKeyPress(KeyPressEventArgs e){if(e.KeyChar==' ')e.Handled=true;base.OnKeyPress(e);}
 protected override void OnKeyUp(KeyEventArgs e){if(e.KeyCode==Keys.Space){e.Handled=true;PerformClick();}base.OnKeyUp(e);}
 protected override void OnMouseEnter(EventArgs e){hover=true;Invalidate();base.OnMouseEnter(e);}protected override void OnMouseLeave(EventArgs e){hover=false;Invalidate();base.OnMouseLeave(e);}
 protected override void OnPaint(PaintEventArgs e){e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;var r=new RectangleF(1,1,Width-2,Height-2);using(var p=SetupWindow.Round(r,Math.Min(Font.Height,Height*.32f))){using(var b=new SolidBrush(Primary?(Enabled?(hover?Color.FromArgb(12,94,171):Color.FromArgb(15,110,194)):Color.FromArgb(144,178,209)):(hover?Color.FromArgb(230,237,245):Color.FromArgb(241,245,250))))e.Graphics.FillPath(b,p);if(!Primary)using(var pen=new Pen(Color.FromArgb(215,225,237)))e.Graphics.DrawPath(pen,p);if(Focused&&!Primary)using(var pen=new Pen(Color.FromArgb(104,147,187)))e.Graphics.DrawPath(pen,p);}
  if(CloseGlyph){float cx=Width/2f,cy=Height/2f,d=Width*.12f;using(var pen=new Pen(Color.FromArgb(71,89,111),Math.Max(1.2f,Width/26f))){pen.StartCap=pen.EndCap=LineCap.Round;e.Graphics.DrawLine(pen,cx-d,cy-d,cx+d,cy+d);e.Graphics.DrawLine(pen,cx+d,cy-d,cx-d,cy+d);}return;}
  TextRenderer.DrawText(e.Graphics,Text,Font,ClientRectangle,Enabled?(Primary?Color.White:Color.FromArgb(49,66,88)):(Primary?Color.White:Color.FromArgb(137,150,167)),TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine);
 }
}
public sealed class SetupSurface:Panel {
 public SetupSurface(){DoubleBuffered=true;BackColor=Color.FromArgb(246,248,252);SetStyle(ControlStyles.ResizeRedraw,true);}
 protected override void OnPaintBackground(PaintEventArgs e){e.Graphics.Clear(FindForm()==null?BackColor:FindForm().BackColor);e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;using(var p=SetupWindow.Round(new RectangleF(1,1,Width-2,Height-2),Math.Min(16,Height/3f))){using(var b=new SolidBrush(Color.White))e.Graphics.FillPath(b,p);using(var pen=new Pen(Color.FromArgb(219,227,238)))e.Graphics.DrawPath(pen,p);}}
}
public sealed class LicenseViewer:RichTextBox {
 [DllImport("user32.dll")]static extern bool HideCaret(IntPtr handle);
 public LicenseViewer(){ReadOnly=true;BorderStyle=BorderStyle.None;TabStop=false;BackColor=Color.White;DetectUrls=false;ScrollBars=RichTextBoxScrollBars.Vertical;}
 protected override void WndProc(ref Message m){base.WndProc(ref m);if(m.Msg==0x7||m.Msg==0x202||m.Msg==0x101||m.Msg==0x200)HideCaret(Handle);}
 protected override void OnSelectionChanged(EventArgs e){base.OnSelectionChanged(e);HideCaret(Handle);}
}
public sealed class SetupProgress:Control {
 readonly Timer timer;float offset;
 public SetupProgress(){SetStyle(ControlStyles.UserPaint|ControlStyles.AllPaintingInWmPaint|ControlStyles.OptimizedDoubleBuffer,true);timer=new Timer{Interval=25};timer.Tick+=(s,e)=>{offset=(offset+0.012f)%1.4f;Invalidate();};timer.Start();}
 protected override void OnPaintBackground(PaintEventArgs e){e.Graphics.Clear(FindForm()==null?Color.FromArgb(246,248,252):FindForm().BackColor);}
 protected override void OnPaint(PaintEventArgs e){OnPaintBackground(e);e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;using(var p=SetupWindow.Round(new RectangleF(0,0,Width,Height),Height/2f)){using(var b=new SolidBrush(Color.FromArgb(224,233,244)))e.Graphics.FillPath(b,p);var clip=e.Graphics.Save();e.Graphics.SetClip(p);using(var b=new LinearGradientBrush(new Rectangle(0,0,Width,Height),Color.FromArgb(12,108,192),Color.FromArgb(87,169,230),0f))e.Graphics.FillRectangle(b,(offset-.35f)*Width,0,Width*.35f,Height);e.Graphics.Restore(clip);}}
 protected override void Dispose(bool disposing){if(disposing)timer.Dispose();base.Dispose(disposing);}
}

public sealed class SetupWindow:Form {
 [DllImport("user32.dll")]static extern bool ReleaseCapture();
 [DllImport("user32.dll")]static extern IntPtr SendMessage(IntPtr window,int message,IntPtr w,IntPtr l);
 [DllImport("gdi32.dll")]static extern IntPtr CreateRoundRectRgn(int left,int top,int right,int bottom,int width,int height);
 [DllImport("gdi32.dll")]static extern bool DeleteObject(IntPtr value);
 [DllImport("dwmapi.dll")]static extern int DwmSetWindowAttribute(IntPtr hwnd,int attribute,ref int value,int size);
 [DllImport("dwmapi.dll")]static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd,ref Margins margins);
 [StructLayout(LayoutKind.Sequential)]struct Margins{public int Left,Right,Top,Bottom;}
 readonly float scale;readonly Image logo;readonly Panel page=new Panel();readonly SetupButton next=new SetupButton{Primary=true},back=new SetupButton(),language=new SetupButton(),close=new SetupButton{CloseGlyph=true};
 readonly Label brand=new Label(),version=new Label();bool english;int step;bool installing;string installPath,engineFolder,failureDetail;bool desktop=true,agreed=false,launch=true;CheckBox agreement,desktopBox,launchBox;TextBox pathBox;Label errorLabel;int result=1;
 public int Result{get{return result;}}public int CurrentStep{get{return step;}}
 public bool English{get{return english;}set{if(installing)return;SavePageValues();english=value;Render();}}
 public static GraphicsPath Round(RectangleF r,float radius){float d=Math.Min(radius*2,Math.Min(r.Width,r.Height));var p=new GraphicsPath();p.AddArc(r.X,r.Y,d,d,180,90);p.AddArc(r.Right-d,r.Y,d,d,270,90);p.AddArc(r.Right-d,r.Bottom-d,d,d,0,90);p.AddArc(r.X,r.Bottom-d,d,d,90,90);p.CloseFigure();return p;}
 int S(float value){return (int)Math.Round(value*scale);}Font F(float pixels,bool bold=false){return new Font(english?"Segoe UI":"Microsoft YaHei UI",pixels*scale,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel);}
 string T(string zh,string en){return english?en:zh;}
 public SetupWindow(){
  using(var g=Graphics.FromHwnd(IntPtr.Zero)){scale=Math.Min(g.DpiX/96f,Math.Min((Screen.PrimaryScreen.WorkingArea.Width-40)/760f,(Screen.PrimaryScreen.WorkingArea.Height-40)/540f));}
  english=System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName!="zh";AutoScaleMode=AutoScaleMode.None;ClientSize=new Size(S(760),S(540));FormBorderStyle=FormBorderStyle.None;StartPosition=FormStartPosition.CenterScreen;Text="回放工坊 · Replay Atelier";BackColor=Color.FromArgb(246,248,252);DoubleBuffered=true;MaximizeBox=false;
  using(var stream=new MemoryStream(BrandedSetup.Resource("BrandLogo")))using(var source=Image.FromStream(stream))logo=new Bitmap(source);
  using(var stream=new MemoryStream(BrandedSetup.Resource("BrandIcon")))Icon=new Icon(stream);
  installPath=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Replay-Atelier");
  using(var key=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F6D4A1C-3E9B-4A2E-9F11-2D7A5E1C4B88}_is1")){if(key!=null&&!string.IsNullOrWhiteSpace(Convert.ToString(key.GetValue("InstallLocation"))))installPath=Convert.ToString(key.GetValue("InstallLocation")).TrimEnd('\\');}
  var smallLogo=new PictureBox{Image=logo,SizeMode=PictureBoxSizeMode.Zoom,Bounds=new Rectangle(S(28),S(22),S(34),S(34)),BackColor=Color.Transparent};Controls.Add(smallLogo);
  brand.Text="Replay Atelier";brand.Bounds=new Rectangle(S(72),S(27),S(220),S(24));brand.ForeColor=Color.FromArgb(35,52,74);brand.BackColor=Color.Transparent;Controls.Add(brand);
  version.Text="v"+BrandedSetup.Version;version.TextAlign=ContentAlignment.MiddleRight;version.Bounds=new Rectangle(S(420),S(22),S(180),S(34));version.ForeColor=Color.FromArgb(98,114,138);version.BackColor=Color.Transparent;Controls.Add(version);
  language.Bounds=new Rectangle(S(614),S(22),S(68),S(34));language.Click+=(s,e)=>English=!English;Controls.Add(language);
  close.Bounds=new Rectangle(S(696),S(22),S(34),S(34));close.AccessibleName="Close";close.Click+=(s,e)=>Close();Controls.Add(close);
  page.BackColor=Color.Transparent;page.Bounds=new Rectangle(0,S(82),ClientSize.Width,S(366));Controls.Add(page);
  back.Bounds=new Rectangle(S(32),S(474),S(104),S(42));back.Click+=(s,e)=>{SavePageValues();if(step==4&&result!=0){step=2;failureDetail=null;Render();}else if(step>0){step--;Render();}};Controls.Add(back);
  next.Bounds=new Rectangle(S(556),S(474),S(172),S(42));next.Click+=Next;Controls.Add(next);AcceptButton=next;CancelButton=close;
  MouseDown+=(s,e)=>{if(e.Button==MouseButtons.Left&&e.Y<S(78)){ReleaseCapture();SendMessage(Handle,0xA1,new IntPtr(2),IntPtr.Zero);}};
  brand.MouseDown+=(s,e)=>{if(e.Button==MouseButtons.Left){ReleaseCapture();SendMessage(Handle,0xA1,new IntPtr(2),IntPtr.Zero);}};
  FormClosing+=(s,e)=>{if(installing)e.Cancel=true;};Render();
 }
 protected override CreateParams CreateParams{get{var p=base.CreateParams;p.ClassStyle|=0x20000;return p;}}
 protected override void OnHandleCreated(EventArgs e){base.OnHandleCreated(e);IntPtr region=CreateRoundRectRgn(0,0,Width+1,Height+1,S(56),S(56));using(var r=System.Drawing.Region.FromHrgn(region))Region=r.Clone();DeleteObject(region);}
 protected override void OnPaint(PaintEventArgs e){base.OnPaint(e);e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;using(var p=Round(new RectangleF(.5f,.5f,Width-1,Height-1),S(28)))using(var pen=new Pen(Color.FromArgb(211,222,235)))e.Graphics.DrawPath(pen,p);using(var pen=new Pen(Color.FromArgb(222,229,240)))e.Graphics.DrawLine(pen,S(32),S(452),Width-S(32),S(452));}
 Label TextAt(string text,int x,int y,int width,int height,float size,bool bold=false,bool muted=false){var label=new Label{Text=text,Bounds=new Rectangle(S(x),S(y),S(width),S(height)),Font=F(size,bold),ForeColor=muted?Color.FromArgb(100,116,137):Color.FromArgb(34,51,73),BackColor=Color.Transparent,UseCompatibleTextRendering=true};page.Controls.Add(label);return label;}
 void SavePageValues(){if(pathBox!=null)installPath=pathBox.Text.Trim();if(desktopBox!=null)desktop=desktopBox.Checked;if(agreement!=null)agreed=agreement.Checked;if(launchBox!=null)launch=launchBox.Checked;}
 public void PreviewStep(int value){installing=value==3;step=value;Render();}
 void Render(){
  while(page.Controls.Count>0){var c=page.Controls[0];page.Controls.RemoveAt(0);c.Dispose();}agreement=null;desktopBox=null;pathBox=null;launchBox=null;errorLabel=null;
  brand.Text=T("回放工坊  ·  Replay Atelier","Replay Atelier");brand.Font=F(15,true);version.Font=F(11);language.Font=F(12);language.Text=english?"中文":"English";close.AccessibleName=T("关闭","Close");next.Font=back.Font=F(14,true);back.Text=step==4&&result!=0?T("重试","Retry"):T("上一步","Back");back.Visible=step==1||step==2||step==4&&result!=0;next.Enabled=!installing&&(step!=1||agreed);language.Enabled=close.Enabled=!installing;
  next.Text=step==2?T("开始安装","Install"):step==4?(launch?T("打开回放工坊","Open Replay Atelier"):T("完成","Finish")):T("继续","Continue");
  if(step==0){
   TextAt(T("安装回放工坊","Install Replay Atelier"),44,50,420,58,30,true);
   TextAt(T("从一场 CS2 比赛，到一段精彩回放。","Turn CS2 matches into highlights."),46,116,365,32,16,false,true);
   TextAt(T("导入 Demo，挑选高光片段，用 HLAE 或 OBS 录制。\n启动时会在后台检查 GitHub 更新。","Import demos, pick your clips and record with HLAE or OBS. Replay Atelier checks GitHub for updates on startup."),46,164,365,84,14,false,true);
   TextAt(T("仅供个人非商业使用，未经许可不得再分发。","For personal, non-commercial use only. No redistribution without permission."),46,284,470,40,12,false,true);
   page.Controls.Add(new PictureBox{Image=logo,SizeMode=PictureBoxSizeMode.Zoom,BackColor=Color.Transparent,Bounds=new Rectangle(S(476),S(48),S(208),S(208))});
  }else if(step==1){
   TextAt(T("使用许可","License agreement"),44,14,620,44,26,true);TextAt(T("原版、修改版和衍生版本均不得商用。","Original, modified and derivative versions may not be used commercially."),46,66,660,42,13,false,true);
   var surface=new SetupSurface{Bounds=new Rectangle(S(44),S(114),S(672),S(190))};page.Controls.Add(surface);
   string license=System.Text.Encoding.UTF8.GetString(BrandedSetup.Resource(english?"LicenseText":"LicenseTextZh")).TrimStart('\uFEFF').Replace("\r\n","\n");
   surface.Controls.Add(new LicenseViewer{Name="license-reader",Text=license,Bounds=new Rectangle(S(14),S(12),surface.Width-S(28),surface.Height-S(24)),Font=F(13),ForeColor=Color.FromArgb(53,70,91)});
   agreement=new CheckBox{Text=T("我已阅读并同意许可协议","I have read and agree to the license"),Checked=agreed,AutoSize=true,Font=F(13),ForeColor=Color.FromArgb(46,64,86),Location=new Point(S(46),S(324))};agreement.CheckedChanged+=(s,e)=>next.Enabled=agreement.Checked;page.Controls.Add(agreement);
  }else if(step==2){
   TextAt(T("安装位置","Installation location"),44,22,620,44,26,true);TextAt(T("为当前 Windows 账户安装。升级时请选择原安装目录。","Install for this Windows account. Keep the existing folder when upgrading."),46,76,650,48,13,false,true);
   var surface=new SetupSurface{Bounds=new Rectangle(S(44),S(142),S(552),S(52))};page.Controls.Add(surface);pathBox=new TextBox{Name="install-path",Text=installPath,BorderStyle=BorderStyle.None,Font=F(13),Bounds=new Rectangle(S(16),S(17),surface.Width-S(32),S(24)),BackColor=Color.White,ForeColor=Color.FromArgb(46,64,86)};surface.Controls.Add(pathBox);
   var browse=new SetupButton{Text=T("浏览…","Browse…"),Font=F(13),Bounds=new Rectangle(S(608),S(142),S(108),S(52))};browse.Click+=(s,e)=>{using(var picker=new FolderBrowserDialog{SelectedPath=pathBox.Text,Description=T("选择回放工坊安装目录","Choose the Replay Atelier installation folder")})if(picker.ShowDialog(this)==DialogResult.OK)pathBox.Text=picker.SelectedPath;};page.Controls.Add(browse);
   desktopBox=new CheckBox{Text=T("创建桌面快捷方式","Create a desktop shortcut"),Checked=desktop,AutoSize=true,Font=F(13),ForeColor=Color.FromArgb(46,64,86),Location=new Point(S(46),S(224))};page.Controls.Add(desktopBox);
   TextAt(T("升级和卸载都会保留 local-data 中的设置、Demo 库和录像。\n更换安装目录后，原有数据仍在旧目录。","Upgrades and uninstall keep your settings, demo library and recordings in local-data.\nChanging folders leaves existing data in the original location."),46,276,650,56,12,false,true);
  }else if(step==3){
   TextAt(T("正在安装","Installing"),44,54,620,48,28,true);TextAt(T("正在复制文件并创建快捷方式，请稍候。","Copying files and creating shortcuts. Please wait."),46,124,650,40,14,false,true);page.Controls.Add(new SetupProgress{Bounds=new Rectangle(S(46),S(192),S(666),S(8))});
   TextAt(T("如果缺少 WebView2，安装程序会自动下载运行环境。\n此过程需要保持网络连接。","If WebView2 is missing, Setup downloads the runtime automatically.\nKeep your Internet connection available."),46,238,650,66,12,false,true);next.Text=T("正在安装…","Installing…");next.Enabled=false;
  }else{
   bool success=result==0;TextAt(success?T("安装完成","You're ready"):T("安装未完成","Installation did not complete"),44,46,650,52,28,true);
   TextAt(success?T("Replay Atelier 已准备就绪。\n打开 Demo 库，导入第一场比赛。","Replay Atelier is ready.\nOpen the demo library to import your first match."):T("请检查安装位置、磁盘空间和网络连接，然后重试。","Check the installation folder, free disk space and connection, then retry."),46,120,650,80,15,false,true);
   if(success){launchBox=new CheckBox{Text=T("完成后打开回放工坊","Open Replay Atelier when finished"),Checked=launch,AutoSize=true,Font=F(13),ForeColor=Color.FromArgb(46,64,86),Location=new Point(S(46),S(248))};launchBox.CheckedChanged+=(s,e)=>next.Text=launchBox.Checked?T("打开回放工坊","Open Replay Atelier"):T("完成","Finish");page.Controls.Add(launchBox);}else{next.Text=T("关闭","Close");errorLabel=TextAt(T("错误代码：","Error code: ")+result+(string.IsNullOrEmpty(failureDetail)?"":"\n"+failureDetail),46,232,650,90,12,false,true);}
  }
  Invalidate(true);
 }
 async void Next(object sender,EventArgs e){
  if(installing||(step==1&&!agreement.Checked))return;if(step<2){step++;Render();return;}if(step==4){if(result==0&&launchBox!=null&&launchBox.Checked)try{Process.Start(new ProcessStartInfo(Path.Combine(installPath,"Replay-Atelier.exe")){UseShellExecute=true});}catch(Exception ex){MessageBox.Show(this,ex.Message,"Replay Atelier");}Close();return;}
  SavePageValues();try{if(!System.Text.RegularExpressions.Regex.IsMatch(installPath,@"^[A-Za-z]:[\\/]")||installPath.IndexOf('"')>=0||installPath.StartsWith(@"\\")||Path.GetFullPath(installPath).TrimEnd('\\')==Path.GetPathRoot(installPath).TrimEnd('\\'))throw new IOException(T("请选择有效的本地安装文件夹。","Choose a valid local installation folder."));installPath=Path.GetFullPath(installPath).TrimEnd('\\');}catch(Exception){if(errorLabel==null)errorLabel=TextAt(T("请选择有效的本地安装文件夹。","Choose a valid local installation folder."),46,198,650,22,12);errorLabel.ForeColor=Color.FromArgb(161,61,37);return;}
  BrandedSetup.Clean(engineFolder);engineFolder=null;failureDetail=null;installing=true;step=3;Render();try{
   engineFolder=await Task.Run(()=>BrandedSetup.ExtractEngine());string args="/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOLAUNCH /LANG="+(english?"english":"chinesesimplified")+" "+BrandedSetup.Quote("/DIR="+installPath)+" "+BrandedSetup.Quote("/TASKS="+(desktop?"desktopicon":""))+" "+BrandedSetup.Quote("/LOG="+Path.Combine(engineFolder,"installation.log"));
   int exit=await Task.Run(()=>BrandedSetup.RunEngine(engineFolder,args));result=exit==3010||exit==1641?0:exit;
  }catch(Exception ex){result=1;failureDetail=ex.Message;}finally{installing=false;step=4;Render();}
 }
 protected override void Dispose(bool disposing){if(disposing){logo.Dispose();BrandedSetup.Clean(engineFolder);}base.Dispose(disposing);}
}
