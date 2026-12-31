using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TraceDesktop;

// Keep the site's own cookies and sessionStorage in one private browser.
// No WebView messaging, credentials or callback URLs cross into the review.
internal sealed class PreviewLogin : Form
{
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill, AllowExternalDrop = false };
    private readonly Label location = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true };
    private readonly Button resume = new() { Dock = DockStyle.Right, AutoSize = true };
    private readonly Uri target;
    private readonly CancellationTokenSource lifetime = new();
    private readonly HashSet<string> origins = [];
    private bool returned, retry, redirected, firstCapture = true;
    public bool SignedIn { get; private set; }

    internal PreviewLogin(Uri target, string title, string continueText)
    {
        this.target = target;
        Text = title + " · " + target.Authority;
        StartPosition = FormStartPosition.CenterParent;
        Size = new Size(1080, 780);
        MinimumSize = new Size(600, 440);
        var bar = new Panel { Dock = DockStyle.Top, Height = 54, Padding = new Padding(12, 8, 12, 8) };
        resume.Text = continueText;
        resume.Enabled = false;
        resume.Click += (_, _) => retry = true;
        bar.Controls.Add(location);
        bar.Controls.Add(resume);
        Controls.Add(browser);
        Controls.Add(bar);
        FormClosed += (_, _) => lifetime.Cancel();
    }

    private static bool Allowed(Uri uri) => uri.UserInfo.Length == 0 &&
        (uri.Scheme == "https" || uri.Scheme == "http" && uri.IsLoopback);

    internal static bool AtPage(string source, Uri page) =>
        Uri.TryCreate(source, UriKind.Absolute, out var current) && current.GetLeftPart(UriPartial.Authority) == page.GetLeftPart(UriPartial.Authority)
        && current.AbsolutePath.TrimEnd('/') == page.AbsolutePath.TrimEnd('/') && current.Fragment.Length == 0
        && current.Query.Length == 0;

    // Only inspect readiness on the requested application page, never the identity provider.
    internal static async Task<string> State(CoreWebView2 core, Uri page)
    {
        if (!AtPage(core.Source, page)) return "redirect";
        const string check = """
            (() => {
              const b=document.body
              if(!b||document.readyState!=='complete')return 'loading'
              if(b.querySelector('input[type=password],input[autocomplete=username],input[autocomplete=one-time-code],form[action*="login" i]'))return 'redirect'
              if(b.querySelector('.startup-preloader,[aria-busy=true]'))return 'loading'
              return b.innerText.trim()||b.querySelector('canvas,svg,img')?'ready':'loading'
            })()
            """;
        return await core.ExecuteScriptAsync(check) switch
        {
            "\"ready\"" => "ready", "\"redirect\"" => "redirect", _ => "loading"
        };
    }

    internal async Task Open(Form owner, CoreWebView2Environment environment)
    {
        var token = lifetime.Token;
        Show(owner);
        var options = environment.CreateCoreWebView2ControllerOptions();
        options.ProfileName = "Preview" + Guid.NewGuid().ToString("N");
        options.IsInPrivateModeEnabled = true;
        await browser.EnsureCoreWebView2Async(environment, options);
        token.ThrowIfCancellationRequested();
        var core = browser.CoreWebView2;
        ReviewWindow.RestrictPreview(core);
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, e) =>
        {
            if (Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var uri) && Allowed(uri))
            {
                var origin = uri.GetLeftPart(UriPartial.Authority);
                if (!SignedIn) { origins.Add(origin); return; }
                if (origins.Contains(origin) && e.Request.Method is "GET" or "OPTIONS") return;
            }
            e.Response = environment.CreateWebResourceResponse(null, 403, "Blocked", "");
        };
        core.NavigationStarting += (_, e) =>
        {
            if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var next) || !Allowed(next) ||
                SignedIn && next.GetLeftPart(UriPartial.Authority) != target.GetLeftPart(UriPartial.Authority))
            {
                e.Cancel = true;
                redirected = true;
                return;
            }
            if (!AtPage(e.Uri, target)) returned = true;
            location.Text = next.GetLeftPart(UriPartial.Authority);
        };
        core.SourceChanged += (_, _) =>
        {
            if (!AtPage(core.Source, target)) returned = true;
            if (Uri.TryCreate(core.Source, UriKind.Absolute, out var uri) && Allowed(uri))
                location.Text = uri.GetLeftPart(UriPartial.Authority);
        };
        core.Navigate(target.AbsoluteUri);
        resume.Enabled = true;
        var ready = 0;
        while (ready < 4)
        {
            await Task.Delay(350, token);
            if (retry)
            {
                retry = false;
                returned = true;
                if (!AtPage(core.Source, target)) core.Navigate(target.AbsoluteUri);
                ready = 0;
            }
            var state = await State(core, target);
            if (state == "redirect") returned = true;
            ready = returned && state == "ready" ? ready + 1 : 0;
        }
        token.ThrowIfCancellationRequested();
        SignedIn = true;
        Hide();
        browser.Dock = DockStyle.None;
        browser.Size = new Size(1440, 900);
    }

    internal async Task<object> CapturePage(Uri page)
    {
        if (!SignedIn) return new { error = "redirect" };
        var core = browser.CoreWebView2;
        redirected = false;
        if (!firstCapture || !AtPage(core.Source, page))
        {
            var loaded = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            void Finished(object? sender, CoreWebView2NavigationCompletedEventArgs e) =>
                loaded.TrySetResult(e.IsSuccess && e.HttpStatusCode < 400);
            core.NavigationCompleted += Finished;
            try
            {
                core.Navigate(page.AbsoluteUri);
                if (!await loaded.Task.WaitAsync(TimeSpan.FromSeconds(15), lifetime.Token)) return new { error = "redirect" };
            }
            finally { core.NavigationCompleted -= Finished; }
        }
        firstCapture = false;
        var ready = 0;
        for (var i = 0; i < 24 && ready < 3; i++)
        {
            await Task.Delay(350, lifetime.Token);
            var state = await State(core, page);
            if (redirected || state == "redirect") return new { error = "redirect" };
            ready = state == "ready" ? ready + 1 : 0;
        }
        if (ready < 3) return new { error = "redirect" };
        using var png = new MemoryStream();
        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, png).WaitAsync(TimeSpan.FromSeconds(10));
        if (redirected || await State(core, page) != "ready") return new { error = "redirect" };
        return new { png = Convert.ToBase64String(png.ToArray()) };
    }
}
