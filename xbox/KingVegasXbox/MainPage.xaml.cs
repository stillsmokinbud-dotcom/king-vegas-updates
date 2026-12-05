using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Windows.ApplicationModel;
using Windows.Data.Json;
using Windows.Storage;
using Windows.Storage.Streams;
using Windows.System;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;

namespace KingVegasXbox
{
    // The Xbox half of the bridge (web\bridge-xbox.js is the other half). The page sends
    // {id, name, body}; we answer {id, v} or {id, error}. Game pictures are served from
    // https://media.kingvegas/<drive letter>/<path>.
    public sealed partial class MainPage : Page
    {
        public static MainPage Current;
        const string AppHost = "app.kingvegas";
        const string MediaHost = "media.kingvegas";
        readonly string logPath;

        public MainPage()
        {
            InitializeComponent();
            Current = this;
            logPath = Path.Combine(ApplicationData.Current.LocalFolder.Path, "kingvegas.log");
            Loaded += async (s, e) => await Start();
        }

        async Task Start()
        {
            try
            {
                Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF08060E");
                await Web.EnsureCoreWebView2Async();
                var core = Web.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                var web = Path.Combine(Package.Current.InstalledLocation.Path, "web");
                core.SetVirtualHostNameToFolderMapping(AppHost, web, CoreWebView2HostResourceAccessKind.Allow);
                core.AddWebResourceRequestedFilter("https://" + MediaHost + "/*", CoreWebView2WebResourceContext.All);
                core.WebResourceRequested += OnMediaRequested;
                core.WebMessageReceived += OnMessage;
                Web.Source = new Uri("https://" + AppHost + "/index.html");
                Log("started");
            }
            catch (Exception ex)
            {
                Problem.Text = "King Vegas could not start its screen (WebView2): " + ex.Message;
                Problem.Visibility = Visibility.Visible;
                Log("start failed: " + ex);
            }
        }

        public void SendEvent(string name, IJsonValue data)
        {
            if (Web?.CoreWebView2 == null) return;
            var o = new JsonObject { ["event"] = JsonValue.CreateStringValue(name) };
            if (data != null) o["data"] = data;
            var _ = Dispatcher.RunAsync(Windows.UI.Core.CoreDispatcherPriority.Normal, () => Web.CoreWebView2.PostWebMessageAsString(o.Stringify()));
        }

        // ---------- requests from the page ----------
        async void OnMessage(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            JsonObject req;
            try { req = JsonObject.Parse(args.TryGetWebMessageAsString()); } catch { return; }
            var id = req.GetNamedNumber("id", 0);
            var reply = new JsonObject { ["id"] = JsonValue.CreateNumberValue(id) };
            try
            {
                var body = req.GetNamedObject("body", new JsonObject());
                reply["v"] = await Handle(req.GetNamedString("name", ""), body);
            }
            catch (Exception ex)
            {
                reply["error"] = JsonValue.CreateStringValue(ex.Message);
            }
            sender.PostWebMessageAsString(reply.Stringify());
        }

        static string Str(JsonObject b, string k) => b.ContainsKey(k) && b[k].ValueType == JsonValueType.String ? b.GetNamedString(k) : "";

        async Task<IJsonValue> Handle(string name, JsonObject b)
        {
            switch (name)
            {
                case "info":
                    return new JsonObject
                    {
                        ["platform"] = JsonValue.CreateStringValue("xbox"),
                        ["dataDir"] = JsonValue.CreateStringValue(ApplicationData.Current.LocalFolder.Path),
                        ["appDir"] = JsonValue.CreateStringValue(Package.Current.InstalledLocation.Path),
                        ["uiScaleAuto"] = JsonValue.CreateNumberValue(100),
                    };
                case "list": return await Task.Run(() => List(Str(b, "p")));
                case "read": return await Task.Run(() => { var p = Str(b, "p"); try { return File.Exists(p) ? (IJsonValue)JsonValue.CreateStringValue(File.ReadAllText(p)) : JsonValue.CreateNullValue(); } catch { return JsonValue.CreateNullValue(); } });
                case "write": await Task.Run(() => WriteAtomic(Str(b, "p"), Encoding.UTF8.GetBytes(Str(b, "text")))); return JsonValue.CreateBooleanValue(true);
                case "writeb64": await Task.Run(() => WriteAtomic(Str(b, "p"), Convert.FromBase64String(Str(b, "b64")))); return JsonValue.CreateBooleanValue(true);
                case "exists": return await Task.Run(() => { var p = Str(b, "p"); return Directory.Exists(p) ? JsonValue.CreateStringValue("dir") : File.Exists(p) ? JsonValue.CreateStringValue("file") : JsonValue.CreateNullValue(); });
                case "drives":
                    {
                        var arr = new JsonArray();
                        await Task.Run(() => { for (char c = 'D'; c <= 'Z'; c++) { var d = c + ":\\"; try { if (Directory.Exists(d)) arr.Add(JsonValue.CreateStringValue(d)); } catch { } } });
                        return arr;
                    }
                case "launchUri":
                    {
                        var uri = Str(b, "uri");
                        Log("launch: " + uri);
                        bool ok;
                        try { ok = await Launcher.LaunchUriAsync(new Uri(uri)); } catch (Exception ex) { Log("launch failed: " + ex.Message); ok = false; }
                        return new JsonObject { ["ok"] = JsonValue.CreateBooleanValue(ok) };
                    }
                case "quit": Application.Current.Exit(); return JsonValue.CreateBooleanValue(true);
                case "ready": return JsonValue.CreateBooleanValue(true);
                case "log": Log("page: " + Str(b, "m")); return JsonValue.CreateBooleanValue(true);
            }
            throw new Exception("unknown request " + name);
        }

        static IJsonValue List(string p)
        {
            try
            {
                if (!Directory.Exists(p)) return JsonValue.CreateNullValue();
                var arr = new JsonArray();
                var di = new DirectoryInfo(p);
                foreach (var e in di.EnumerateFileSystemInfos())
                {
                    var isDir = (e.Attributes & System.IO.FileAttributes.Directory) != 0;
                    var o = new JsonObject
                    {
                        ["name"] = JsonValue.CreateStringValue(e.Name),
                        ["dir"] = JsonValue.CreateBooleanValue(isDir),
                        ["size"] = JsonValue.CreateNumberValue(isDir ? 0 : ((FileInfo)e).Length),
                        ["mtime"] = JsonValue.CreateNumberValue((e.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds),
                    };
                    arr.Add(o);
                }
                return arr;
            }
            catch { return JsonValue.CreateNullValue(); }
        }

        static void WriteAtomic(string p, byte[] data)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(p));
            var tmp = p + ".kvtmp";
            File.WriteAllBytes(tmp, data);
            if (File.Exists(p)) File.Delete(p);
            File.Move(tmp, p);
        }

        // ---------- pictures, videos and manuals from the game drives ----------
        static readonly Dictionary<string, string> Types = new Dictionary<string, string>
        {
            [".png"] = "image/png", [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg", [".gif"] = "image/gif", [".webp"] = "image/webp",
            [".svg"] = "image/svg+xml", [".bmp"] = "image/bmp", [".mp4"] = "video/mp4", [".webm"] = "video/webm", [".mp3"] = "audio/mpeg",
            [".ogg"] = "audio/ogg", [".wav"] = "audio/wav", [".pdf"] = "application/pdf",
        };

        async void OnMediaRequested(CoreWebView2 sender, CoreWebView2WebResourceRequestedEventArgs args)
        {
            var deferral = args.GetDeferral();
            try
            {
                var uri = new Uri(args.Request.Uri);
                var parts = uri.AbsolutePath.TrimStart('/').Split('/').Select(Uri.UnescapeDataString).ToArray();
                if (parts.Length < 2 || parts[0].Length != 1) throw new FileNotFoundException();
                var path = parts[0].ToUpperInvariant() + ":\\" + string.Join("\\", parts.Skip(1));
                var ext = Path.GetExtension(path).ToLowerInvariant();
                if (!Types.ContainsKey(ext) || parts.Any(x => x == "..")) throw new FileNotFoundException();
                var bytes = await Task.Run(() => File.ReadAllBytes(path));
                var mem = new InMemoryRandomAccessStream();
                await mem.WriteAsync(bytes.AsBuffer());
                mem.Seek(0);
                args.Response = sender.Environment.CreateWebResourceResponse(mem, 200, "OK", "Content-Type: " + Types[ext] + "\nCache-Control: max-age=3600\nAccess-Control-Allow-Origin: *");
            }
            catch
            {
                args.Response = sender.Environment.CreateWebResourceResponse(null, 404, "Not Found", "");
            }
            finally { deferral.Complete(); }
        }

        void Log(string m)
        {
            try { File.AppendAllText(logPath, DateTime.Now.ToString("s") + " " + m + "\r\n"); } catch { }
        }
    }
}
