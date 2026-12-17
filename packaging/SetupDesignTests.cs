using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Drawing.Imaging;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class SetupDesignTests {
 [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr window,out Rect rect);
 [DllImport("user32.dll")]static extern bool GetClientRect(IntPtr window,out Rect rect);
 [DllImport("user32.dll")]static extern bool ClientToScreen(IntPtr window,ref Point point);
 [StructLayout(LayoutKind.Sequential)]struct Rect {public int L,T,R,B;}
 [StructLayout(LayoutKind.Sequential)]struct Range {public int Min,Max;}
 [StructLayout(LayoutKind.Sequential)]struct FormatRange {public IntPtr Dc,Target;public Rect Area,Page;public Range Characters;}
 [DllImport("user32.dll",CharSet=CharSet.Auto)]static extern IntPtr SendMessage(IntPtr window,int message,IntPtr w,ref FormatRange range);
 [DllImport("user32.dll",CharSet=CharSet.Auto)]static extern IntPtr SendMessage(IntPtr window,int message,IntPtr w,IntPtr l);
 [StructLayout(LayoutKind.Sequential)]struct GuiInfo{public int Size;public uint Flags;public IntPtr Active,Focus,Capture,MenuOwner,MoveSize,Caret;public Rect CaretRect;}
 [DllImport("kernel32.dll")]static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")]static extern bool GetGUIThreadInfo(uint thread,ref GuiInfo info);
 [DllImport("user32.dll")]static extern bool CreateCaret(IntPtr window,IntPtr bitmap,int width,int height);
 [DllImport("user32.dll")]static extern bool ShowCaret(IntPtr window);
 const BindingFlags Hidden=BindingFlags.Instance|BindingFlags.NonPublic;static int count;
 static void Check(bool ok,string text){if(!ok)throw new Exception(text);count++;Console.WriteLine("PASS: "+text);}
 static System.Collections.Generic.IEnumerable<Control> All(Control root){foreach(Control child in root.Controls){yield return child;foreach(var nested in All(child))yield return nested;}}
 static void CheckPaintCoverage(Control control,string method,Color background){
  int[] reference=null;
  foreach(var seed in new[]{Color.Black,Color.Magenta})using(var bitmap=new Bitmap(control.Width,control.Height))using(var graphics=Graphics.FromImage(bitmap)){
   graphics.Clear(seed);typeof(SetupSurface).Assembly.GetType(control.GetType().FullName).GetMethod(method,Hidden).Invoke(control,new object[]{new PaintEventArgs(graphics,control.ClientRectangle)});
   var pixels=new int[bitmap.Width*bitmap.Height];for(int y=0;y<bitmap.Height;y++)for(int x=0;x<bitmap.Width;x++)pixels[y*bitmap.Width+x]=bitmap.GetPixel(x,y).ToArgb();
   Check(pixels[0]==background.ToArgb()&&(reference==null||reference.SequenceEqual(pixels)),"owner-drawn surface fully repaints every pixel independently of "+seed.Name+" buffer: "+control.GetType().Name);reference=pixels;
  }
 }
 static void Capture(SetupWindow form,string file){Application.DoEvents();using(var bmp=new Bitmap(form.Width,form.Height)){form.DrawToBitmap(bmp,new Rectangle(Point.Empty,bmp.Size));
  // RichEdit does not implement DrawToBitmap; use its native print renderer for the actual document.
  foreach(var reader in All(form).OfType<LicenseViewer>())using(var g=Graphics.FromImage(bmp)){
   var point=form.PointToClient(reader.PointToScreen(Point.Empty));float unit=1440/g.DpiX;IntPtr dc=g.GetHdc();
   var range=new FormatRange{Dc=dc,Target=dc,Area=new Rect{L=(int)(point.X*unit),T=(int)(point.Y*unit),R=(int)((point.X+reader.ClientSize.Width-SystemInformation.VerticalScrollBarWidth)*unit),B=(int)((point.Y+reader.ClientSize.Height)*unit)},Page=new Rect{L=0,T=0,R=(int)(bmp.Width*unit),B=(int)(bmp.Height*unit)},Characters=new Range{Min=0,Max=-1}};
   try{SendMessage(reader.Handle,0x439,new IntPtr(1),ref range);}finally{SendMessage(reader.Handle,0x439,IntPtr.Zero,IntPtr.Zero);g.ReleaseHdc(dc);}
  }
  using(var output=new Bitmap(bmp.Width,bmp.Height,PixelFormat.Format32bppArgb))using(var g=Graphics.FromImage(output)){g.Clear(Color.Transparent);g.SetClip(form.Region,System.Drawing.Drawing2D.CombineMode.Replace);g.DrawImageUnscaled(bmp,0,0);output.Save(file,ImageFormat.Png);}}}
 [STAThread]public static int Main(string[] args){try{
  Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);string output=Path.GetFullPath(args[0]);Directory.CreateDirectory(output);
  using(var form=new SetupWindow()){
   form.StartPosition=FormStartPosition.Manual;form.Location=new Point(-20000,-20000);form.Show();
   Check(form.FormBorderStyle==FormBorderStyle.None&&form.Region!=null&&!form.Region.IsVisible(0,0),"installer has its own rounded frame with no legacy Windows title bar");
   Rect outer,client;GetWindowRect(form.Handle,out outer);GetClientRect(form.Handle,out client);var origin=Point.Empty;ClientToScreen(form.Handle,ref origin);
   Check(outer.R-outer.L==client.R&&outer.B-outer.T==client.B&&origin.X==outer.L&&origin.Y==outer.T,"window has no hidden nonclient offsets that crop its header or footer");
   foreach(bool english in new[]{false,true}){
    form.English=english;
    foreach(int step in new[]{0,1,2,3,4}){if(step==4)typeof(SetupWindow).GetField("result",Hidden).SetValue(form,0);form.PreviewStep(step);foreach(var surface in All(form).OfType<SetupSurface>())CheckPaintCoverage(surface,"OnPaintBackground",form.BackColor);foreach(var progress in All(form).OfType<SetupProgress>())CheckPaintCoverage(progress,"OnPaint",form.BackColor);if(step==3)Check(!((SetupButton)typeof(SetupWindow).GetField("close",Hidden).GetValue(form)).Enabled&&!((SetupButton)typeof(SetupWindow).GetField("next",Hidden).GetValue(form)).Enabled,"installation progress disables premature close and repeated install");Capture(form,Path.Combine(output,"installer-"+(english?"en":"zh")+"-"+step+".png"));}
    typeof(SetupWindow).GetField("result",Hidden).SetValue(form,5);form.PreviewStep(4);Capture(form,Path.Combine(output,"installer-"+(english?"en":"zh")+"-error.png"));((SetupButton)typeof(SetupWindow).GetField("back",Hidden).GetValue(form)).PerformClick();Check(form.CurrentStep==2,"failed installation can return to folder settings for an explicit retry");
   }
   form.English=false;form.PreviewStep(1);var page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);var agreement=page.Controls.OfType<CheckBox>().Single();var next=(SetupButton)typeof(SetupWindow).GetField("next",Hidden).GetValue(form);
   var chineseReader=page.Controls.OfType<SetupSurface>().Single().Controls.OfType<LicenseViewer>().Single();string chineseExpected=System.Text.Encoding.UTF8.GetString(BrandedSetup.Resource("LicenseTextZh")).TrimStart('\uFEFF').Replace("\r\n","\n");Check(chineseReader.Text.Replace("\r\n","\n")==chineseExpected&&chineseReader.Text.Contains("未经版权所有者"),"Chinese UI displays the complete Chinese license translation");
   Check(!agreement.Checked&&!next.Enabled,"license requires explicit consent");agreement.Checked=true;Check(next.Enabled,"agreement enables Continue");agreement.Checked=false;Check(!next.Enabled,"declining the license blocks Continue");form.English=true;
   page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);Check(!page.Controls.OfType<CheckBox>().Single().Checked&&!next.Enabled,"switching language preserves the user's license choice");
   var reader=page.Controls.OfType<SetupSurface>().Single().Controls.OfType<LicenseViewer>().Single();string englishExpected=System.Text.Encoding.UTF8.GetString(BrandedSetup.Resource("LicenseText")).TrimStart('\uFEFF').Replace("\r\n","\n");Check(reader.ReadOnly&&!reader.TabStop&&reader.Text.Replace("\r\n","\n")==englishExpected&&reader.Text.Contains("Commercial use"),"English UI displays the complete original license");
   form.English=false;page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);chineseReader=page.Controls.OfType<SetupSurface>().Single().Controls.OfType<LicenseViewer>().Single();Check(chineseReader.Text.Replace("\r\n","\n")==chineseExpected&&!page.Controls.OfType<CheckBox>().Single().Checked,"switching back restores Chinese text and preserves the agreement choice");form.English=true;page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);reader=page.Controls.OfType<SetupSurface>().Single().Controls.OfType<LicenseViewer>().Single();
   reader.Focus();Check(CreateCaret(reader.Handle,IntPtr.Zero,2,13)&&ShowCaret(reader.Handle),"caret regression fixture creates a visible insertion caret");
   var before=new GuiInfo{Size=Marshal.SizeOf(typeof(GuiInfo))};GetGUIThreadInfo(GetCurrentThreadId(),ref before);Check((before.Flags&1)!=0,"fixture confirms native caret blinking before the click handler");
   SendMessage(reader.Handle,0x202,IntPtr.Zero,IntPtr.Zero);var after=new GuiInfo{Size=Marshal.SizeOf(typeof(GuiInfo))};GetGUIThreadInfo(GetCurrentThreadId(),ref after);Check((after.Flags&1)==0,"clicking license text suppresses the native blinking caret");
   form.PreviewStep(2);page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);var desktop=page.Controls.OfType<CheckBox>().Single();desktop.Checked=false;form.English=false;
   page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);Check(!page.Controls.OfType<CheckBox>().Single().Checked,"switching language preserves the desktop shortcut choice");
   Check(BrandedSetup.Quote("/DIR=C:\\A folder\\Replay-Atelier")=="\"/DIR=C:\\A folder\\Replay-Atelier\"","engine argument quoting preserves a folder containing spaces");
   var path=page.Controls.OfType<SetupSurface>().Single().Controls.OfType<TextBox>().Single();string originalPath=path.Text;path.Text="";next.PerformClick();Check(form.CurrentStep==2&&((Label)typeof(SetupWindow).GetField("errorLabel",Hidden).GetValue(form)).Text.Length>0,"invalid installation location shows an inline error without starting installation");path.Text=originalPath;form.English=true;form.English=false;
   form.PreviewStep(0);next.PerformClick();Check(form.CurrentStep==1,"Continue opens the license step");page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);page.Controls.OfType<CheckBox>().Single().Checked=true;next.PerformClick();Check(form.CurrentStep==2,"accepting the license continues to the installation folder");((SetupButton)typeof(SetupWindow).GetField("back",Hidden).GetValue(form)).PerformClick();Check(form.CurrentStep==1,"Back returns from the folder without starting installation");
   using(var buttonImage=new Bitmap(next.Width,next.Height)){next.DrawToBitmap(buttonImage,new Rectangle(Point.Empty,buttonImage.Size));Check(buttonImage.GetPixel(0,0).ToArgb()==form.BackColor.ToArgb()&&buttonImage.GetPixel(next.Width-1,next.Height-1).ToArgb()==form.BackColor.ToArgb(),"button corners stay clean without native rectangular border fragments");}
   typeof(SetupWindow).GetField("result",Hidden).SetValue(form,0);form.PreviewStep(4);page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);page.Controls.OfType<CheckBox>().Single().Checked=false;form.English=true;page=(Panel)typeof(SetupWindow).GetField("page",Hidden).GetValue(form);Check(!page.Controls.OfType<CheckBox>().Single().Checked&&next.Text=="Finish","switching language preserves opting out of launch and the correct Finish action");
   form.Close();
  }
  Console.WriteLine(count+" custom installer design and navigation checks passed; no installation triggered.");return 0;
 }catch(Exception ex){Console.Error.WriteLine(ex);return 1;}}
}
