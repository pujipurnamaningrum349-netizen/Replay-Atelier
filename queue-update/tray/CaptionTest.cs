using System;
using System.IO;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class AtelierWindow {
    void Log(string s) { File.AppendAllText(Path.Combine(Root,"qa.log"),s+"\n"); }
    async Task TestWindow() {
        try {
            Directory.CreateDirectory(Data);
            await InitializeBrowser();
            browser.Source = Home;
            for(int i=0;i<100 && !integratedCaption;i++) await Task.Delay(100);
            if(!integratedCaption || trayButton.Visible) throw new Exception("No integrated caption");
            await Task.Delay(600);
            var view=browser.CoreWebView2;
            Log(await view.ExecuteScriptAsync("document.querySelector('.atelier-caption')?.outerHTML.slice(0,180)"));
            if(await view.ExecuteScriptAsync("document.querySelectorAll('[data-window-command]').length")!="4")
                throw new Exception("Missing buttons");
            await view.ExecuteScriptAsync("document.querySelector('a[href=\"/queue\"]').click()");
            await Task.Delay(700);
            if(!integratedCaption || await view.ExecuteScriptAsync("document.querySelector('.atelier-caption [data-testid=workspace-returns] button')?.offsetHeight")!="28")
                throw new Exception("Navigation lost header");
            await view.ExecuteScriptAsync("document.querySelector('[data-window-command=tray]').click()");
            await Task.Delay(400);
            if(!tray.Visible || Visible) throw new Exception("Tray shortcut failed");
            ShowAtelier();
            await Task.Delay(300);
            if (!Visible || !integratedCaption) throw new Exception("Tray restore failed");
            Log("PASS integrated WebView2 caption, navigation and tray");
        } catch (Exception error) {Log("FAIL "+error.ToString());}
        finally {allowClose=true;Close();}
    }
}
