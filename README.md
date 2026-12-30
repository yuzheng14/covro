<p align="center">
  <strong>English</strong> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/covro-logo-dark.svg" />
    <img src="docs/assets/covro-logo.svg" alt="Covro" width="266" height="64" />
  </picture>
</p>

<h1 align="center">Take Codex CLI with you.</h1>

<p align="center">
  <a href="https://github.com/the-shop/mitnc/blob/v1.0/LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="License: MITNC-1.0" /></a>
</p>

<p align="center">
  <strong>Covro is a self-hosted web UI for Codex CLI.</strong><br />
  Start a test run at your desk. Check the results, approve a command, and ask for a fix from your phone.
</p>

<p align="center">
  <a href="#get-started">🚀 Quick start</a> ·
  <a href="#what-you-can-do">✨ Features</a> ·
  <a href="#access-from-another-device">📱 Phone setup</a> ·
  <a href="docs/README.md">📚 Guides</a>
</p>

![The same Covro session on desktop and phone, with code alongside a checkout test plan](docs/assets/workspace.png)

<p align="center">
  <a href="docs/assets/workspace-desktop.png">Desktop screenshot</a> ·
  <a href="docs/assets/workspace-mobile.png">Mobile screenshot</a>
</p>

<a id="get-started"></a>

## 🚀 Get started

On the computer that will run Covro, install **Node.js 24.x (at least 24.19.0)** and sign in to **Codex CLI**.

<!-- codex-compatibility:start -->

Recommended Codex CLI: **0.180.0**. Verified versions: `0.180.0`.

<!-- codex-compatibility:end -->

<a id="npm-installation"></a>

```sh
npm install -g @covro/covro
covro
```

Open <http://127.0.0.1:8787>, choose **Add project**, and enter the path to a project folder or [clone a repository](docs/project-clone.md). Try asking “How do I run the tests for this project?”

To start without a project, click **+** next to **Unassigned**. After the first message, **Shell** runs commands in that session’s own directory. Later, [continue in another project](docs/continue-in-project.md#english) with the saved history in a new session. The original session and files stay in place.

Covro runs in the background. Run `covro stop` to shut it down or `covro --help` to see all commands.

<a id="what-you-can-do"></a>

## ✨ What you can do

- ⏳ **Close the tab while Codex works.** Reopen the session later to read the result or send a follow-up.
- 🛡️ **Review requests in one place.** Approve or reject commands across sessions and open Agent alerts at the original message. For system alerts, enable browser notifications and keep the page online.
- 📖 **Read files alongside the chat.** Open code, diagrams, SVG images and [documents](docs/preview-access.md) side by side on desktop or full screen on mobile. Download files in any format from allowed folders, even without a preview.
- 🤝 **Split the work across sessions.** Your [release agent](docs/managed-mcp.md) can [check the running build](docs/managed-mcp.md#running-instance) and delegate regression tests to another session while you [answer its questions and review requests](docs/managed-mcp.md#review-a-delegated-session) from the original conversation. With Teams enabled, [ask the current project session to form and lead a team](docs/managed-mcp.md#prepare-a-team-in-the-current-project), track work and results, and open a member’s [original approval request](docs/managed-mcp.md#approvals-and-recovery) from the leader’s briefing.

<a id="access-from-another-device"></a>

## 📱 Access from another device

By default, only the host computer can reach Covro. Use [Tailscale Serve or Cloudflare Tunnel with Access](docs/deployment.md), or open **Settings → Sign-in & security** to [enable password and passkey login behind an HTTPS proxy](docs/login.md). Keep the host awake and online.

Covro is for one person and uses your existing Codex login and settings. Commands run on the host, where your files and credentials stay. Codex still sends requests to your configured model provider.

## 🔄 Updates and backups

If you installed Covro globally with npm on macOS or Linux, use **Settings → Updates** to choose stable, beta, or dev. Automatic updates are off by default. Update [Covro](docs/distribution.md) and [Codex CLI](docs/compatibility.md) separately.

[Backups](docs/backups.md) cover only the database and service configuration. Save project files, media attachments, Codex history, and credentials separately. This build uses DB Schema **22**. Check [database compatibility](docs/database.md) before downgrading.

<a id="documentation"></a>

## 📚 Documentation

The [interface](docs/i18n.md) supports English, Simplified Chinese, Japanese, and Korean.

[All guides](docs/README.md) · [Contributing](docs/contributing.md) · [Report an issue](https://github.com/yuzheng14/covro/issues)

<a id="run-from-source"></a>

<details>
<summary>Run from source</summary>

Install **pnpm 12.11.2** alongside the prerequisites above.

```sh
git clone https://github.com/yuzheng14/covro.git
cd covro
pnpm install --frozen-lockfile
cp config.example.json config.local.json
pnpm build
pnpm start -- --config ./config.local.json
```

For live reload, run `pnpm dev` in place of the last two commands and open <http://127.0.0.1:5173>.

</details>

## License

Covro is source-available under [MIT + NO CLAUDE (MITNC-1.0)](LICENSE). The license permits commercial use and excludes Anthropic and the other parties defined in section 2. Redistributors must preserve the exclusion. See [NOTICE](NOTICE) for earlier MIT grants and third-party licenses.

Covro is an independent project and is not affiliated with OpenAI.
