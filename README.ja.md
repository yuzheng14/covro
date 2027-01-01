<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <strong>日本語</strong> ·
  <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/covro-logo-dark.svg" />
    <img src="docs/assets/covro-logo.svg" alt="Covro" width="266" height="64" />
  </picture>
</p>

<h1 align="center">Codex の作業を、スマホでも。</h1>

<p align="center">
  <a href="https://github.com/the-shop/mitnc/blob/v1.0/LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="License: MITNC-1.0" /></a>
</p>

<p align="center">
  <strong>Covro は、自分でホストできる Codex CLI 用の Web UI です。</strong><br />
  パソコンでテストを始めたら、外出先ではスマホで結果を確認。コマンドの実行許可や修正の依頼もできます。
</p>

<p align="center">
  <a href="#get-started">🚀 はじめに</a> ·
  <a href="#what-you-can-do">✨ できること</a> ·
  <a href="#access-from-another-device">📱 スマホで使う</a> ·
  <a href="docs/README.md">📚 ガイド</a>
</p>

![パソコンとスマホで開いた同じ Covro セッション。パソコンではコードと決済機能のテスト計画を並べて表示。](docs/assets/workspace.png)

<p align="center">
  <a href="docs/assets/workspace-desktop.png">パソコンの画面</a> ·
  <a href="docs/assets/workspace-mobile.png">スマホの画面</a>
</p>

<a id="get-started"></a>

## 🚀 はじめに

Covro を動かすパソコンに **Node.js 24.x（24.19.0 以上）** と **Codex CLI** をインストールし、Codex にログインします。

<!-- codex-compatibility:start -->

Codex CLI は **0.180.0** を推奨します。検証済みのバージョンは `0.180.0` です。

<!-- codex-compatibility:end -->

<a id="npm-installation"></a>

```sh
npm install -g @covro/covro
covro
```

<http://127.0.0.1:8787> を開き、「プロジェクトを追加」を選びます。プロジェクトフォルダーのパスを入力するか、[Git リポジトリをクローン](docs/project-clone.md)します。次に「このプロジェクトのテストはどうやって実行するの？」と聞いてみましょう。

プロジェクトを指定せずに始めるには、「プロジェクト未関連付け」の横にある **＋** を押します。最初のメッセージを送信すると、**Shell** でそのセッション専用のディレクトリからコマンドを実行できます。後から[別のプロジェクトで続ける](docs/continue-in-project.md#日本語)と、履歴を引き継いだ新しいセッションが作成され、元のセッションとファイルはそのまま残ります。

Covro はバックグラウンドで動作します。停止するには `covro stop`、コマンド一覧を見るには `covro --help` を実行します。

<a id="what-you-can-do"></a>

## ✨ できること

- ⏳ **タブを閉じても作業は続く** — セッションを開き直せば、結果を確認したり、追加の指示を出したりできます。
- 🛡️ **承認と通知をまとめて確認** — 他のセッションのコマンド実行を許可または拒否し、エージェントの通知から元のメッセージに移動できます。システム通知を受け取るには、ブラウザーの通知をオンにしてページの接続を維持してください。
- 📖 **ファイルを見ながら相談** — コードや図、SVG 画像、[ドキュメント](docs/preview-access.md)をパソコンでは会話の横に、スマホでは全画面で表示できます。許可されたフォルダー内のファイルは、プレビューできない形式でもダウンロードできます。
- 🤝 **複数のセッションで分担** — [リリース担当のエージェント](docs/managed-mcp.md)が[稼働中のバージョンを確認](docs/managed-mcp.md#running-instance)し、別のセッションに回帰テストを依頼すると、元の会話から[質問への回答や承認](docs/managed-mcp.md#review-a-delegated-session)ができます。Teams を有効にすると、[プロジェクトの会話でエージェントにチームの結成と指揮を依頼](docs/managed-mcp.md#prepare-a-team-in-the-current-project)して分担や進捗、成果を確認したり、リーダーのセッションのチーム報告からメンバーの[元の承認リクエスト](docs/managed-mcp.md#approvals-and-recovery)を開いたりできます。

<a id="access-from-another-device"></a>

## 📱 他の端末から接続

初期設定では、Covro を動かすパソコンからのみアクセスできます。[Tailscale Serve または Access を併用した Cloudflare Tunnel](docs/deployment.md) を設定してください。HTTPS リバースプロキシを使う場合は、「設定 → ログインとセキュリティ」で[パスワードとパスキーによるログイン](docs/login.md)を有効にする方法もあります。使用中はパソコンがスリープしないようにし、ネットワーク接続を維持してください。

Covro は 1 人での利用を想定しており、Codex のログイン情報と設定をそのまま使います。コマンドはそのパソコンで実行され、ファイルと認証情報もそこに保存されます。Codex は引き続き、設定したモデルプロバイダーにリクエストを送信します。

## 🔄 更新とバックアップ

macOS または Linux で npm を使ってグローバルにインストールした場合は、「設定 → 更新」で安定版、プレビュー版（beta）、開発版（dev）を選べます。自動更新は初期設定ではオフです。[Covro](docs/distribution.md) と [Codex CLI](docs/compatibility.md) は個別に更新してください。

[バックアップ](docs/backups.md)の対象はデータベースとサービス設定のみです。プロジェクトファイル、添付した音声や動画、Codex の履歴、認証情報は別途保存してください。このバージョンでは DB Schema **23** を使用します。以前のバージョンに戻す前に[データベースの互換性](docs/database.md)を確認してください。

<a id="documentation"></a>

## 📚 ドキュメント

[表示言語](docs/i18n.md)は英語、簡体字中国語、日本語、韓国語から選べます。

[ガイド一覧](docs/README.md) · [開発に参加する](docs/contributing.md) · [問題を報告する](https://github.com/yuzheng14/covro/issues)

<a id="run-from-source"></a>

<details>
<summary>ソースコードから実行する</summary>

上記の環境に **pnpm 12.11.2** もインストールしてください。

```sh
git clone https://github.com/yuzheng14/covro.git
cd covro
pnpm install --frozen-lockfile
cp config.example.json config.local.json
pnpm build
pnpm start -- --config ./config.local.json
```

開発中に変更を自動で反映するには、最後の 2 つのコマンドの代わりに `pnpm dev` を実行し、<http://127.0.0.1:5173> を開きます。

</details>

## ライセンス

Covro は [MIT + NO CLAUDE（MITNC-1.0）](LICENSE) のもとでソースコードを公開しています。商用利用は可能ですが、Anthropic および第 2 条で定めるその他の主体は許諾の対象外です。再配布時にはこの除外条項を維持してください。従来の MIT ライセンスと第三者のライセンスについては [NOTICE](NOTICE) をご覧ください。

Covro は独立したプロジェクトであり、OpenAI との提携関係はありません。
