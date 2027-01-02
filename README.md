# <img src="web/icon.svg" width="36" height="36" alt=""> Trace

**Review AI-generated code one change at a time.** Use Trace on Windows, Linux and macOS to review local Git changes and pull requests from GitHub and Azure DevOps. Follow a change to its callers, inspect related tests and ask Codex or Claude Code about the exact lines you’re reviewing.

[Download Trace](https://github.com/Nyffels-Open-Source/trace-review/releases) · [First review](#your-first-review) · [Pull requests](#pull-requests) · [Contributing](#contributing) · [Nederlandse handleiding](README.nl.md)

## One line changes. Who notices?

An agent lowers the free shipping threshold from 75 to 50. The diff is one line. For an order of 60, checkout now shows free shipping. Does the invoice agree? What about the order summary?

![Trace showing the shipping threshold diff and links from deliveryFee to checkout, invoice and orderSummary](docs/doorwerking.png)

*The Impact view in a sample project. The interface is available in English, Dutch and French.*

Select a caller to read the relevant code, even when its file has no changes. Open **Tests** to look for coverage at 49.99, 50 and 75. If you still have a question, attach it to the block and come back to it before approval.

Trace distinguishes compiler references in C# and TypeScript from weaker clues such as matching names and routes. Static analysis can miss dynamic calls and dependencies in other repositories. A link tells you where to look. It cannot tell you which path ran in production.

## Desktop builds

[Download a development build](https://github.com/Nyffels-Open-Source/trace-review/releases) for your platform and extract the full archive. Each push to `main` publishes a separate prerelease after all three builds and tests pass. [Manual builds](https://github.com/Nyffels-Open-Source/trace-review/actions/workflows/desktop.yml) only produce temporary artifacts. Stable releases are published manually.

On Ubuntu 24.04, if Trace stops with a sandbox error, ask your administrator to allow user namespaces for the installed Trace executable using an [AppArmor profile](https://documentation.ubuntu.com/release-notes/24.04/).

| Target | Archive | Start |
| --- | --- | --- |
| Windows x64 | `Trace-windows-x64.zip` | `Trace.exe` |
| Linux x64 | `Trace-linux-x64.tar.gz` | `./Trace-linux-x64/Trace` |
| macOS Apple Silicon | `Trace-macos-arm64.zip` | `Trace.app` |

Linux and macOS builds use Electron with the same review UI and bundled Node.js engine. Install Git and the .NET 10 runtime for C# analysis. These are development builds. The macOS app has an ad hoc signature and no Apple notarization. To build locally on Linux or macOS, install Node.js 24+ and the .NET 10 SDK, then run the same npm commands below. The packaged app is under `dist/packages`.

## Build on Windows

Use **Windows x64**, Git, Node.js x64 **24 or later**, the **.NET 10 SDK** and the **WebView2 Runtime**. From the repository root in PowerShell, with Trace closed, run

```powershell
npm ci --ignore-scripts
npm run build
npm test
npm start
```

The build creates `dist\Trace.exe` and bundles Node.js. To run a built copy, keep the whole `dist` folder together. The target machine needs Git, the .NET 10 Desktop Runtime and WebView2. You can drag a repository folder onto `Trace.exe`.

Trace starts in Dutch. Use the **NL** menu in the toolbar to switch to **English** or **Français**. Local diffs, impact analysis and review decisions work without an AI account.

## Your first review

1. **Open a trusted Git repository** with `Ctrl+O`. Choose **HEAD** for staged and unstaged changes together, **Index** for unstaged changes, or a branch or tag to compare from the common ancestor. Local reviews include untracked files that Git hasn’t ignored.
2. **Choose a route through the diff.** Browse **Folders**, switch to **Functional changes**, or choose **Overview → Start review** for a guided pass. Your progress follows the code across these views.
3. **Inspect a block.** For modified files, switch between the entire file and just the changes, stacked or side by side. Added and deleted files appear in a single column, in green and red respectively. A green plus marks new files in the tree. Use **Impact** to follow references. Leave a line comment if something needs work. An unresolved comment blocks approval of that selection.
4. **Approve only what you checked.** In **Code**, use **Approve block** beside a change, or **Approve file** in the footer to approve all remaining blocks in the displayed file across review items. The number in parentheses counts pending blocks. If only some changes are shown, open the whole file first. File approval is unavailable when the review selection excludes blocks in that file. When the code changes, Trace can reopen affected blocks, including ones whose callers changed. Approving a local change normally stages the reviewed lines. Confirm renames or executable permission changes separately, or choose **Approve without staging**. Possible secrets can only be approved locally. **Skip** keeps an item open and returns to the overview after the last item. Reopening it removes only staging recorded by Trace. Pull request approvals stay local.

Open **View** in the file header to switch diff layouts. On wide screens, drag a divider or focus it and use the arrow keys. Double-click or press Home to reset the width. Trace remembers widths per worktree. Use **Resume skipped items** in the overview to revisit open items in this review. A file mentioned in chat opens at the top unless Trace has a direct block reference.

Use `Ctrl+T` for another review and `Ctrl+Tab` to switch. Two tabs on the same working tree, branch and base share review progress. Each keeps its own conversation and selection. Local reviews refresh automatically. A stale approval or edit request needs a fresh decision.

[See the review overview](docs/reviewoverzicht.png) · [See an inline explanation](docs/mappen-en-uitleg.png)

## Branches and worktrees

Click the branch name to switch a clean checkout, open an existing worktree in another tab or create a sibling worktree on a new branch from HEAD. Point each coding agent at its own worktree. Changing the comparison base only changes the review.

**History and graph** shows commit parents, dates, authors and refs. Click **Review commit** below **Group with AI** to inspect staged diffs. Files staged outside Trace or requiring another review start unchecked. Excluded files stay staged. If available, the selected coding agent receives the selected staged diff and recent commit subjects to suggest an editable message. You can also write it yourself.

**Commit & Push** saves the local commit first. **Sync** and **Push** fetch before updating the branch. A clean branch that is only behind fast-forwards. Divergent histories require confirmation before rebasing. If local changes would interfere, pause coding agents before consenting to a temporary stash. A failed push retains the commit. The branch menu offers an optional five-minute fetch for the active project. Before a commit, pull, merge or rebase, Trace saves the previous HEAD when available. Create a recovery branch with `git branch recovery <ref>` using the displayed ref.

For a text conflict, edit the file yourself or request an AI suggestion. This sends the file to the selected agent for a read-only proposal. Check the result, save and stage, then continue or abort. Handle binary, sensitive or oversized files externally. Pull request reviews stay read-only.

## Start a project

Choose **Start project** next to Sync in a local checkout, even with no diff. The selected agent prepares the service list and startup order, with local detection as a fallback. Check the first-run summary and choose **Trust and start**. Subsequent clicks start missing services without AI. Use the dropdown settings to customize the profile. Only approve trusted projects. Scripts run with your local privileges and can modify files or data. The profile is saved locally per working tree. Changes to launch configuration require a new review. Pull request snapshots have no launcher.

Use the dropdown to start missing services, open a local app, view filtered logs or stop and restart individual services. Trace shares the service list between tabs of the same checkout and stops its managed processes on exit. An occupied port is a conflict unless the expected response matches or you explicitly monitor an external endpoint. Without a URL, Trace only reports process status. Configure separate ports, API URLs and database names for each worktree as supported by your app. Never enter credentials. See the [Dutch guide](README.nl.md#projectservices) for examples.

## Screenshots and diagrams

In **Folders**, select **/** or the icon next to a folder to open **Visuals** and **Diagram** in the review pane. Search filters apply to all subfolders. **Open** excludes approved blocks. Select a file to return to its review. You can continue reviewing while a screenshot or diagram is being prepared.

Choose **Visuals → Request screenshots** to start a background capture. Navigation and review refreshes never start a capture. **Visuals** shows up to four matching pages. Detection uses file types and changed lines and can miss indirect effects. The selection identifies pages, and the screenshots show complete pages, including changes outside the selection. Images stay in memory for the review. Pull requests are excluded.

For static HTML and linked CSS, Trace renders the comparison base and working tree privately with scripts disabled. For supported Angular, Next.js and Vite routes, Trace detects the port and checks an already running local development server. Only the reachable current page is shown. Trace cannot verify its Git version. Trace does not start project commands. If a page requires authentication, choose **Sign in** and verify the site shown in the private window. Sign in directly with the application. Trace resumes capture when you return to the requested page. If you land on a dashboard, choose **I’ve signed in, continue**. Close the review tab to end its private session.

**Diagram → Request diagram** sends the visible blocks and limited impact context to the read-only agent. The result is a before-and-after interpretation of one scenario. Check file, block and skipped counts for folders. **Refresh diagram** replaces the diagram after a successful request. Trace stores up to 40 diagrams locally per comparison. Trace checks diagram freshness against the selected blocks and marks screenshots **Out of date** when the corresponding blocks change. Choose **Refresh screenshots** to capture them again.

## Ask your coding agent

Install and sign in to the local **Codex** or **Claude Code** CLI. Restart Trace after installing a CLI. Choose **Chat → Choose session** to continue an existing conversation, or use **Explain this block** to ask about a change directly in the diff. For multi-step blocks, **Step by step** follows the overview and explains individual operations using the old or new file’s line numbers.

- **Ask** requests a read-only response. **Edit** asks for confirmation before allowing changes to the working tree. A selected block provides context. An edit may affect other files.
- **This session** and **Last task** filter the diff using available edit history. A filename alone cannot establish authorship. Check **Uncertain attribution** for mixed or incomplete evidence, then **All changes** before you finish.
- **Review history** keeps local review notes and answers separate from the linked conversation. Linking a session sends no message. Explanations, diagrams, AI grouping, task checks and second reviews use independent, temporary read-only sessions in Codex and Claude Code. Continue reviewing while they run and stop individual requests under **AI tasks**. Click a diff line or choose **Ask a follow-up** in an inline explanation for a separate, read-only exchange about that line. The popup retains recent replies in this tab for the same review. Use **Steer** during a Codex task started here. When another client owns the linked session, read-only questions use a temporary conversation with recent context and are marked **Only in Trace**. Edits are never automatically retried.

## Pull requests

Click **PR** to search open pull requests by number, title or author. You can also paste a PR link into **Open pull request** in a new tab.

| Source | Sign in before opening a PR |
| --- | --- |
| GitHub.com | GitHub CLI (`gh`) |
| Azure DevOps Services | Azure CLI for Windows (MSI) with the `azure-devops` extension |

Git also needs HTTPS read access to the repository. Trace fetches a separate copy and compares the PR head with the merge base of the source and target. Your current branch, index and working files stay in place. Press `R` to check for a newer PR version.

**PR reviews stay local.** Trace does not post comments, submit approvals or merge PRs. Project checks, Git edits and agent writes are disabled in PR tabs.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `?` | Show shortcuts |
| `Ctrl+F` | Search changes |
| `J` / `K` | Move between changes in the current filter |
| `1` / `2` / `3` | Open Impact, Code or Tests |
| `F11` / `Esc` | Enter or leave full-screen code view |
| `Ctrl+Enter` | Approve the current item during review |
| `R` | Refresh the current review |

## Where your code goes

- **On this PC** — Trace uses a local window and a bundled Node.js process. It keeps review data in `%LOCALAPPDATA%\TraceReview` on Windows and `~/.local/share/TraceReview` on Linux and macOS. The SQLite database, recovery snapshots and cached PR copies can contain source code, prompts and file paths. Keep them out of public issues and repositories.
- **With an AI provider** — An AI action sends your request and relevant code to the selected CLI. The agent can read additional project files. Trace filters some sensitive filenames, but ordinary source files can still contain secrets. Check the context before sending it.
- **During checks** — Local build and test commands run project code with your account’s access. Run them only in repositories you trust.

## Contributing

Start with a small example that reproduces the problem. Include your operating system and version, comparison base and expected result. For UI changes, show the result using a disposable project. Keep private diffs, real session IDs and authentication output out of reports.

The Windows host lives in [desktop](desktop), the Linux and macOS host in [desktop/portable](desktop/portable), the UI in [web](web) and the review engine in [engine.mjs](engine.mjs) and [lib](lib). Use [the tests](test) as examples for isolated Git fixtures and simulated agents. Run `npm test` before submitting a code change. Rebuild before testing the desktop app.

[Development guide](AGENTS.md) · [Claude Code instructions](CLAUDE.md) · [Design research and validation (Dutch)](ONTWERP.md)

## License

Trace is available under the [MIT License](LICENSE). Bundled dependencies retain their own licenses and notices.
