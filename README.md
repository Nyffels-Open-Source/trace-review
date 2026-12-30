# <img src="web/icon.svg" width="36" height="36" alt=""> Trace

**Review AI-generated code one change at a time.** Trace is a Windows desktop app for local Git changes and pull requests on GitHub and Azure DevOps. Follow a change to its callers, inspect related tests and ask Codex or Claude Code about the exact lines you’re reviewing.

[Build on Windows](#build-on-windows) · [First review](#your-first-review) · [Pull requests](#pull-requests) · [Contributing](#contributing) · [Nederlandse handleiding](README.nl.md)

## One line changes. Who notices?

An agent lowers the free shipping threshold from 75 to 50. The diff is one line. For an order of 60, checkout now shows free shipping. Does the invoice agree? What about the order summary?

![Trace showing the shipping threshold diff and links from deliveryFee to checkout, invoice and orderSummary](docs/doorwerking.png)

*The Impact view in a sample project. The interface is available in English, Dutch and French.*

Select a caller to read the relevant code, even when its file has no changes. Open **Tests** to look for coverage at 49.99, 50 and 75. If you still have a question, attach it to the block and come back to it before approval.

Trace distinguishes compiler references in C# and TypeScript from weaker clues such as matching names and routes. Static analysis can miss dynamic calls and dependencies in other repositories. A link tells you where to look. It cannot tell you which path ran in production.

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
3. **Inspect a block.** Switch between the entire file and just the changes, stacked or side by side. Use **Impact** to follow references. Leave a line comment if something needs work. An unresolved comment blocks approval of that selection.
4. **Approve only what you checked.** Approve one block or the current item. When the code changes, Trace can reopen affected blocks, including ones whose callers changed. Staging and reverting are separate, confirmed actions.

Use `Ctrl+T` for another review and `Ctrl+Tab` to switch. Two tabs on the same working tree, branch and base share review progress. Each keeps its own conversation and selection. Local reviews refresh automatically. A stale approval or edit request needs a fresh decision.

[See the review overview](docs/reviewoverzicht.png) · [See an inline explanation](docs/mappen-en-uitleg.png)

## Compare behaviour visually

Choose **Visuals → Request visual** to send the selected item’s visible changes and limited impact context to your read-only agent. The diagram compares one scenario before and after the change. It is an AI interpretation, not a screenshot or a test run.

**Up to date** requires the same blocks and Git comparison. Even edits elsewhere can mark the diagram **Out of date**. Use **Refresh visual** to replace it. Trace stores up to 40 diagrams locally per comparison. Regrouping or filtering can prevent a match.

Under **Screenshots**, capture a window or choose an image separately for **Before** and **Now**. Open the correct version yourself and check for sensitive content. Images stay in the local WebView profile. Trace tracks code changes since each image was added and cannot verify the version shown. Any stale image or diagram marks the tab **Out of date**.

## Ask your coding agent

Install and sign in to the local **Codex** or **Claude Code** CLI. Restart Trace after installing a CLI. Choose **Chat → Choose session** to continue an existing conversation, or use **Explain this block** to ask about a change directly in the diff.

- **Ask** requests a read-only response. **Edit** asks for confirmation before allowing changes to the working tree. A selected block provides context. An edit may affect other files.
- **This session** and **Last task** filter the diff using available edit history. A filename alone cannot establish authorship. Check **Uncertain attribution** for mixed or incomplete evidence, then **All changes** before you finish.
- **Review history** keeps local review notes and answers separate from the linked conversation. Linking a session sends no message. Asking for an explanation sends the selected context to the agent.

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

- **On this PC** — Trace uses a local WebView2 window and a bundled Node.js process. It keeps review data in `%LOCALAPPDATA%\TraceReview`. The SQLite database, recovery snapshots and cached PR copies can contain source code, prompts and file paths. Keep them out of public issues and repositories.
- **With an AI provider** — An AI action sends your request and relevant code to the selected CLI. The agent can read additional project files. Trace filters some sensitive filenames, but ordinary source files can still contain secrets. Check the context before sending it.
- **During checks** — Local build and test commands run project code with your account’s access. Run them only in repositories you trust.

## Contributing

Start with a small example that reproduces the problem. Include your Windows version, comparison base and expected result. For UI changes, show the result using a disposable project. Keep private diffs, real session IDs and authentication output out of reports.

The Windows host lives in [desktop](desktop), the UI in [web](web) and the review engine in [engine.mjs](engine.mjs) and [lib](lib). Use [the tests](test) as examples for isolated Git fixtures and simulated agents. Run `npm test` before submitting a code change. Rebuild before testing the desktop app.

[Development guide](AGENTS.md) · [Claude Code instructions](CLAUDE.md) · [Design research and validation (Dutch)](ONTWERP.md)

## License

Trace is available under the [MIT License](LICENSE). Bundled dependencies retain their own licenses and notices.
