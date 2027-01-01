using System.Diagnostics;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TraceDesktop;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        using var main = new ReviewWindow(args.FirstOrDefault());
        Application.Run(main);
    }
}

internal sealed class ReviewWindow : Form
{
    // Private WebView2 mapping to packaged static files. No service is bound to this address.
    private const string Host = "trace.invalid";
    private const string Page = "https://" + Host + "/index.html";
    private readonly WebView2 view = new() { Dock = DockStyle.Fill, AllowExternalDrop = false };
    private readonly string? initialRepo;
    private readonly string dataFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TraceReview");
    private readonly HashSet<int> running = [];
    private readonly HashSet<int> applying = [];
    private readonly SemaphoreSlim writeLock = new(1,1);
    private Process? engine;
    private bool closing;
    private bool failed;
    private string language = "nl";
    private string Localized(string nl, string fr, string en) => language switch
    {
        "fr" => fr, "en" => en, _ => nl
    };
    private (Rectangle Bounds, FormWindowState State)? beforeFullScreen;

    public ReviewWindow(string? repo)
    {
        initialRepo = repo;
        Text = "Trace";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        var area = Screen.PrimaryScreen?.WorkingArea.Size ?? new Size(1440, 900);
        Size = new Size(Math.Min(1580, area.Width * 9 / 10), Math.Min(1040, area.Height * 9 / 10));
        MinimumSize = new Size(740, 530);
        if (area.Width <= 1500 || area.Height < 850) WindowState = FormWindowState.Maximized;
        BackColor = Color.White;
        Controls.Add(view);
        Shown += LoadApp;
        FormClosing += ConfirmClose;
        FormClosed += StopEngine;
    }

    private async void LoadApp(object? sender, EventArgs args)
    {
        try
        {
            var ui = Path.Combine(AppContext.BaseDirectory, "ui");
            if (!File.Exists(Path.Combine(ui, "index.html")))
                throw new FileNotFoundException("De map ui ontbreekt naast Trace.exe. Houd de programmamappen samen.");
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataFolder, "WebView"));
            if (closing) return;
            await view.EnsureCoreWebView2Async(environment);
            if (closing) return;
            var core = view.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = true;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.SetVirtualHostNameToFolderMapping(Host, ui, CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting += (_,e) => e.Cancel = e.Uri != Page;
            core.NewWindowRequested += (_,e) => e.Handled = true;
            core.DownloadStarting += (_,e) => e.Cancel = true;
            core.PermissionRequested += (_,e) => e.State = CoreWebView2PermissionState.Deny;
            core.DocumentTitleChanged += (_,_) => Text = core.DocumentTitle;
            core.WebMessageReceived += ReceiveMessage;
            core.NavigationCompleted += (_,e) =>
            {
                if (!e.IsSuccess) ShowFailure("De lokale weergave kon niet starten. " + e.WebErrorStatus);
            };
            StartEngine();
            core.Navigate(Page);
        }
        catch (Exception ex) { ShowFailure(ex.Message); }
    }

    private void StartEngine()
    {
        var runtime = Path.Combine(AppContext.BaseDirectory, "runtime");
        var utf8 = new UTF8Encoding(false);
        var info = new ProcessStartInfo(Path.Combine(runtime, "node.exe"))
        {
            WorkingDirectory = runtime,
            UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardInputEncoding = utf8, StandardOutputEncoding = utf8, StandardErrorEncoding = utf8,
            CreateNoWindow = true
        };
        info.ArgumentList.Add("engine.mjs");
        if (!string.IsNullOrWhiteSpace(initialRepo)) info.ArgumentList.Add("--repo=" + Path.GetFullPath(initialRepo));
        engine = Process.Start(info) ?? throw new Exception("Kan de lokale reviewcode niet starten.");
        engine.StandardInput.AutoFlush = true;
        engine.BeginErrorReadLine();
        _ = Listen(engine);
    }

    private async Task Listen(Process process)
    {
        try
        {
            while (await process.StandardOutput.ReadLineAsync() is { } line)
            {
                if (closing) return;
                using var msg = JsonDocument.Parse(line);
                if (msg.RootElement.GetProperty("requestId").TryGetInt32(out int id))
                {
                    running.Remove(id);
                    applying.Remove(id);
                }
                view.CoreWebView2.PostWebMessageAsJson(line);
            }
            if (!closing) ShowFailure(Localized("Het lokale reviewproces is gestopt. Start Trace opnieuw.",
                "Le processus de revue local s’est arrêté. Redémarrez Trace.", "The local review process stopped. Restart Trace."));
        }
        catch (Exception e) { ShowFailure(e.Message); }
    }

    private void SetFullScreen(bool enabled)
    {
        if (enabled == beforeFullScreen.HasValue) return;
        if (enabled)
        {
            var screen = Screen.FromControl(this);
            beforeFullScreen = (WindowState == FormWindowState.Normal ? Bounds : RestoreBounds, WindowState);
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = screen.Bounds;
        }
        else if (beforeFullScreen is { } previous)
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = previous.Bounds;
            WindowState = previous.State;
            beforeFullScreen = null;
        }
    }

    private readonly SemaphoreSlim captures = new(1, 1);
    private static readonly HttpClient probe = new(new HttpClientHandler
    {
        AllowAutoRedirect = false, UseCookies = false, UseProxy = false
    }) { Timeout = TimeSpan.FromSeconds(4), MaxResponseContentBufferSize = 1024 * 1024 };

    private static async Task<(Uri Page, bool RequiresLogin)> DevelopmentPage(JsonElement plan)
    {
        var port = plan.GetProperty("port").GetInt32();
        var route = plan.GetProperty("route").GetString() ?? "";
        var marker = plan.GetProperty("marker").GetString() ?? "";
        if (port < 1024 || port > 65535 || route.Length > 512 || route.Contains("//") ||
            !System.Text.RegularExpressions.Regex.IsMatch(route, @"^/[A-Za-z0-9_/-]*\z") ||
            marker.Length < 3 || marker.Length > 100) throw new IOException();
        var origin = new Uri($"http://localhost:{port}/");
        using var response = await probe.GetAsync(origin);
        if ((int)response.StatusCode is 301 or 302 or 303 or 307 or 308 or 401 or 403)
            return (new Uri(origin, route), true);
        if (!response.IsSuccessStatusCode || response.Content.Headers.ContentType?.MediaType != "text/html")
            throw new IOException();
        var index = await response.Content.ReadAsStringAsync();
        if (!index.Contains(marker is "_next" or "/@vite/client" ? marker : "<" + marker, StringComparison.OrdinalIgnoreCase))
            throw new IOException();
        return (new Uri(origin, route), false);
    }

    private static string ContentType(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".html" or ".htm" => "text/html; charset=utf-8", ".css" => "text/css; charset=utf-8",
        ".png" => "image/png", ".jpg" or ".jpeg" => "image/jpeg", ".gif" => "image/gif",
        ".svg" => "image/svg+xml", ".webp" => "image/webp", ".woff" => "font/woff", ".woff2" => "font/woff2",
        _ => "application/octet-stream"
    };

    internal static void RestrictPreview(CoreWebView2 core)
    {
        core.Settings.IsWebMessageEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.AreDefaultScriptDialogsEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.Settings.AreDevToolsEnabled = false;
        core.IsMuted = true;
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        core.DownloadStarting += (_, e) => e.Cancel = true;
        core.BasicAuthenticationRequested += (_, e) => e.Cancel = true;
    }

    private readonly Dictionary<(Guid Tab, string Root, int Port), PreviewLogin> logins = new();

    private readonly Dictionary<Guid, HashSet<CancellationTokenSource>> pendingLogins = new();

    private void CloseLogins(Guid tab)
    {
        if (pendingLogins.Remove(tab, out var pending))
            foreach (var request in pending) request.Cancel();
        foreach (var key in logins.Keys.Where(key => key.Tab == tab).ToArray())
            if (logins.Remove(key, out var login)) login.Close();
    }

    private static (Guid Tab, string Root, int Port) LoginKey(JsonElement data, Uri url) =>
        (data.GetProperty("tabId").GetGuid(), data.GetProperty("root").GetString() ?? "", url.Port);

    private async Task<object> Login(JsonElement data, CancellationToken token)
    {
        var (url, _) = await DevelopmentPage(data.GetProperty("plan"));
        if (closing || token.IsCancellationRequested) return new { cancelled = true };
        var key = LoginKey(data, url);
        if (logins.TryGetValue(key, out var previous))
        {
            if (!previous.SignedIn) { previous.Activate(); return new { cancelled = true }; }
            previous.Close();
        }
        var window = new PreviewLogin(url,
            Localized("Inloggen voor Visuals", "Connexion pour les visuels", "Sign in for Visuals"),
            Localized("Ik ben ingelogd, ga verder", "Connexion effectuée, continuer", "I’ve signed in, continue"));
        logins[key] = window;
        window.FormClosed += (_, _) => logins.Remove(key);
        try
        {
            await window.Open(this, view.CoreWebView2.Environment);
            return new { signedIn = true };
        }
        catch (Exception) when (window.IsDisposed) { return new { cancelled = true }; }
        catch { window.Close(); throw; }
    }

    private async Task<object> CapturePage(JsonElement data)
    {
        var plan = data.GetProperty("plan");
        var offline = plan.TryGetProperty("page", out var page);
        Uri url;
        if (offline)
            url = new Uri("https://snapshot.invalid/" + string.Join("/", page.GetString()!.Split('/').Select(Uri.EscapeDataString)));
        else
        {
            var live = await DevelopmentPage(plan);
            url = live.Page;
            if (logins.TryGetValue(LoginKey(data, url), out var session)) return await session.CapturePage(url);
            if (live.RequiresLogin) return new { error = "redirect" };
        }
        var files = new Dictionary<string, byte[]>();
        if (offline)
        {
            foreach (var file in plan.GetProperty("files").EnumerateObject())
            {
                if (files.Count >= 50 || file.Value.GetString()!.Length > 1500000) throw new IOException();
                files[file.Name] = file.Value.GetBytesFromBase64();
            }
        }
        await Task.Yield();
        using var preview = new WebView2 { Size = new Size(1440, 900), TabStop = false, AllowExternalDrop = false };
        Controls.Add(preview);
        preview.SendToBack();
        var environment = view.CoreWebView2.Environment;
        var options = environment.CreateCoreWebView2ControllerOptions();
        options.ProfileName = "LocalPreview";
        options.IsInPrivateModeEnabled = true;
        await preview.EnsureCoreWebView2Async(environment, options);
        var core = preview.CoreWebView2;
        core.Settings.IsScriptEnabled = !offline;
        RestrictPreview(core);
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, e) =>
        {
            if (Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var resource) && resource.Scheme == url.Scheme &&
                resource.Authority == url.Authority && resource.UserInfo.Length == 0 && e.Request.Method == "GET")
            {
                if (!offline) return;
                var key = Uri.UnescapeDataString(resource.AbsolutePath.TrimStart('/'));
                if (files.TryGetValue(key, out var bytes))
                {
                    e.Response = environment.CreateWebResourceResponse(new MemoryStream(bytes), 200, "OK",
                        "Content-Type: " + ContentType(key) + "\r\nCache-Control: no-store\r\n" +
                        "Content-Security-Policy: default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'");
                    return;
                }
            }
            e.Response = environment.CreateWebResourceResponse(null, 403, "Blocked", "");
        };
        var redirected = false;
        var loaded = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        core.NavigationStarting += (_, e) =>
        {
            e.Cancel = !Uri.TryCreate(e.Uri, UriKind.Absolute, out var next) || next != url;
            if (e.Cancel) redirected = true;
        };
        core.NavigationCompleted += (_, e) =>
        {
            if (e.HttpStatusCode is 401 or 403) redirected = true;
            loaded.TrySetResult(e.IsSuccess && e.HttpStatusCode < 400);
        };
        core.Navigate(url.AbsoluteUri);
        if (!await loaded.Task.WaitAsync(TimeSpan.FromSeconds(15)))
        {
            if (!offline && redirected) return new { error = "redirect" };
            throw new IOException();
        }
        if (!offline)
        {
            var ready = 0;
            for (var i = 0; i < 24 && ready < 3; i++)
            {
                await Task.Delay(350);
                var state = await PreviewLogin.State(core, url);
                if (redirected || state == "redirect") return new { error = "redirect" };
                ready = state == "ready" ? ready + 1 : 0;
            }
            if (ready < 3) return new { error = "redirect" };
        }
        else await Task.Delay(200);
        using var png = new MemoryStream();
        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, png).WaitAsync(TimeSpan.FromSeconds(10));
        if (!offline && (redirected || await PreviewLogin.State(core, url) != "ready")) return new { error = "redirect" };
        return new { png = Convert.ToBase64String(png.ToArray()) };
    }

    private async void ReceiveMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (closing || e.Source != Page || engine is null) return;
        int requestId = 0;
        try
        {
            using var msg = JsonDocument.Parse(e.WebMessageAsJson);
            var request = msg.RootElement;
            requestId = request.GetProperty("requestId").GetInt32();
            var endpoint = request.GetProperty("endpoint").GetString();
            if (request.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object &&
                data.TryGetProperty("language", out var selectedLanguage) && selectedLanguage.ValueKind == JsonValueKind.String &&
                selectedLanguage.GetString() is string code && code is "nl" or "fr" or "en")
                language = code;
            if (endpoint == "endPreview")
            {
                CloseLogins(data.GetProperty("tabId").GetGuid());
                Reply(new { requestId, value = true });
                return;
            }
            if (endpoint == "previewLogin")
            {
                var tab = data.GetProperty("tabId").GetGuid();
                using var pending = new CancellationTokenSource();
                if (!pendingLogins.TryGetValue(tab, out var requests)) pendingLogins[tab] = requests = [];
                requests.Add(pending);
                await Task.Yield();
                try { Reply(new { requestId, value = await Login(data, pending.Token) }); }
                catch { Reply(new { requestId, value = new { error = "unavailable" } }); }
                finally
                {
                    requests.Remove(pending);
                    if (requests.Count == 0) pendingLogins.Remove(tab);
                }
                return;
            }
            if (endpoint == "capturePage")
            {
                await captures.WaitAsync();
                try { Reply(new { requestId, value = await CapturePage(data) }); }
                catch (Exception) { Reply(new { requestId, value = new { error = "unavailable" } }); }
                finally { captures.Release(); }
                return;
            }
            if (endpoint == "codeFullScreen")
            {
                var enabled = request.GetProperty("data").GetProperty("enabled").GetBoolean();
                SetFullScreen(enabled);
                Reply(new { requestId, value = enabled });
                return;
            }
            if (endpoint == "pickFolder")
            {
                // Leave the WebView2 callback before starting a modal Windows dialog.
                string? start = request.GetProperty("data").TryGetProperty("path", out var path) ? path.GetString() : null;
                await Task.Yield();
                if (closing) return;
                using var dialog = new FolderBrowserDialog
                {
                    Description = Localized("Kies een lokale Git-repository", "Choisissez un dépôt Git local", "Choose a local Git repository"),
                    UseDescriptionForTitle = true,
                    ShowNewFolderButton = false,
                    InitialDirectory = start is not null && Directory.Exists(start) ? start : Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
                };
                var selected = dialog.ShowDialog(this) == DialogResult.OK ? dialog.SelectedPath : null;
                Reply(new { requestId, value = selected });
                return;
            }
            if (endpoint is "chat" or "plan" or "explain" or "quality" or "second" or "assessment") running.Add(requestId);
            if (endpoint is "perform" or "gitApply" or "gitSync" or "commitApply" or "approve") applying.Add(requestId);
            var json = JsonSerializer.Serialize(request);
            await writeLock.WaitAsync();
            try { await engine.StandardInput.WriteLineAsync(json); }
            finally { writeLock.Release(); }
        }
        catch (Exception ex)
        {
            running.Remove(requestId);
            applying.Remove(requestId);
            Reply(new { requestId, error = ex.Message });
        }
    }

    private void Reply(object payload)
    {
        if (!closing) view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(payload));
    }

    private void ConfirmClose(object? sender, FormClosingEventArgs e)
    {
        if (applying.Count > 0 && !failed && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            MessageBox.Show(this, Localized("Trace voert nog een Git-actie uit. Sluit het venster zodra de bewerking klaar is.",
                "Une opération Git est en cours. Fermez la fenêtre une fois l’opération terminée.",
                "Trace is running a Git operation. Close this window once it finishes."),
                Localized("Git-actie bezig", "Opération Git en cours", "Git operation in progress"), MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        if (running.Count > 0 && !failed && e.CloseReason == CloseReason.UserClosing &&
            MessageBox.Show(this, Localized("Er loopt een opdracht. Wil je die stoppen en Trace sluiten? Reeds geschreven wijzigingen blijven bewaard.",
                "Une tâche est en cours. Voulez-vous l’arrêter et fermer Trace ? Les modifications déjà écrites seront conservées.",
                "A task is running. Stop it and close Trace? Changes already written will be kept."),
                Localized("Trace sluiten", "Fermer Trace", "Close Trace"), MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
        {
            e.Cancel = true;
            return;
        }
        closing = true;
    }

    private void StopEngine(object? sender, FormClosedEventArgs e)
    {
        if (engine is null) return;
        try
        {
            if (!engine.HasExited)
            {
                if (running.Count != 0) engine.Kill(entireProcessTree: true);
                else
                {
                    engine.StandardInput.Close();
                    if (!engine.WaitForExit(1500)) engine.Kill(entireProcessTree: true);
                }
            }
        }
        catch (InvalidOperationException) { }
        finally { engine.Dispose(); }
    }

    private void ShowFailure(string message)
    {
        if (closing || failed) return;
        failed = true;
        BeginInvoke(() =>
        {
            MessageBox.Show(this, message, "Trace", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        });
    }
}
