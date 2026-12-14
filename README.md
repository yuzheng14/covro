<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/covro-logo-dark.svg" />
    <img src="docs/assets/covro-logo.svg" alt="Covro" width="266" height="64" />
  </picture>
</p>

<h1 align="center">Codex CLI in your browser</h1>

<p align="center">
  Covro runs on your own computer and uses your existing Codex login and settings.<br />
  Start a task at your desk, then review the diff or approve a command from your phone.
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#access-from-another-device">Phone setup</a> ·
  <a href="docs/README.md">Guides</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

![Covro showing a duplicate order investigation alongside the checkout test plan](docs/assets/workspace-desktop.png)

<sub>Captured from a build of <code>main</code> with sample data. The npm release may look different.</sub>

<details>
  <summary>See the same conversation on a phone</summary>
  <img src="docs/assets/workspace-mobile.png" alt="The duplicate order investigation in dark mode on a phone" width="300" />
</details>

## Get started

On the computer that will run Covro, install **Node.js 24.x (at least 24.19.0)** and sign in to **Codex CLI**.

<!-- codex-compatibility:start -->

Recommended Codex CLI: **0.177.4**. Verified versions: `0.177.4`.

<!-- codex-compatibility:end -->

<a id="npm-installation"></a>

```sh
npm install -g @covro/covro
covro
```

Open <http://127.0.0.1:8787>, choose **Add project**, and enter the path to a project folder or [clone a repository](docs/project-clone.md). Try asking “How do I run the tests for this project?”

To start without a project, click **+** next to **Unassigned**.

Covro runs in the background. Run `covro stop` to shut it down or `covro --help` to see all commands.

## What you can do

- **Close the tab while Codex works.** Reopen the session later to read the result or send a follow-up.
- **Review requests in one place.** Approve or reject commands across sessions without leaving your conversation. For alerts, enable browser notifications and keep the page online.
- **Read files alongside the chat.** Open code, diagrams, and [documents](docs/preview-access.md) side by side on desktop or full screen on mobile.
- **Split the work across sessions.** Your [release agent](docs/managed-mcp.md) can ask another session to run the regression suite and report back with a summary of failures.

## Access from another device

By default, only the host computer can reach Covro. Set up [Tailscale Serve or Cloudflare Tunnel with Access](docs/deployment.md) to connect from your phone. Keep the host awake and online.

Covro is designed for one person. Commands run on the host, where your files and Codex login stay. Codex still sends requests to your configured model provider.

## Updates and backups

If you installed Covro globally with npm on macOS or Linux, use **Settings → Updates** to choose stable, beta, or dev. Automatic updates are off by default. Update [Covro](docs/distribution.md) and [Codex CLI](docs/compatibility.md) separately.

[Backups](docs/backups.md) cover only the database and service configuration. Save project files, media attachments, Codex history, and credentials separately. This build uses DB Schema **15**. Check [database compatibility](docs/database.md) before downgrading.

## Documentation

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

[MIT](LICENSE). Covro is an independent project and is not affiliated with OpenAI.
