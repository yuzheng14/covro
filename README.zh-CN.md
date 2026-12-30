<p align="center">
  <a href="README.md">English</a> ·
  <strong>简体中文</strong> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/covro-logo-dark.svg" />
    <img src="docs/assets/covro-logo.svg" alt="Covro" width="266" height="64" />
  </picture>
</p>

<h1 align="center">电脑上跑 Codex，手机上接着用。</h1>

<p align="center">
  <a href="https://github.com/the-shop/mitnc/blob/v1.0/LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="License: MITNC-1.0" /></a>
</p>

<p align="center">
  <strong>Covro 是一款可自行部署的 Codex CLI 网页客户端。</strong><br />
  出门前让 Codex 跑测试，路上用手机看结果、处理审批，再让它修复失败的用例。
</p>

<p align="center">
  <a href="#开始使用">🚀 快速开始</a> ·
  <a href="#你可以做什么">✨ 功能亮点</a> ·
  <a href="#从其他设备访问">📱 手机访问</a> ·
  <a href="docs/README.md#中文指南">📚 使用指南</a>
</p>

![Covro 上的同一次排查。电脑端并排查看代码和测试计划，手机端接着对话。](docs/assets/workspace.zh-CN.png)

<p align="center">
  <a href="docs/assets/workspace-desktop.zh-CN.png">查看桌面原图</a> ·
  <a href="docs/assets/workspace-mobile.zh-CN.png">查看手机原图</a>
</p>

<a id="开始使用"></a>

## 🚀 开始使用

在同一台电脑上安装 **Node.js 24.x（最低 24.19.0）** 和 **Codex CLI**，并登录 Codex。

<!-- codex-compatibility:start -->

推荐 Codex CLI：**0.180.0**。已验证版本：`0.180.0`。

<!-- codex-compatibility:end -->

<a id="npm-安装"></a>

```sh
npm install -g @covro/covro
covro
```

打开 <http://127.0.0.1:8787>，点「添加项目」，填入电脑上的项目路径或[克隆仓库](docs/project-clone.md)。试试问一句「这个项目的测试怎么跑？」

还没选好项目？点「未关联项目」旁的 **＋** 就能开始对话。发送第一条消息后，可用 **Shell** 在该会话的独立目录中执行命令。之后可[在其他项目继续](docs/continue-in-project.md#简体中文)，用已有历史新建会话，原会话和文件留在原处。

Covro 在后台运行。用 `covro stop` 停止服务，用 `covro --help` 查看所有命令。

<a id="你可以做什么"></a>

## ✨ 你可以做什么

- ⏳ **关掉网页，任务照跑。** 重新打开会话，就能看结果、补充要求。
- 🛡️ **集中处理审批与提醒。** 在当前页面允许或拒绝其他会话的命令，点击 Agent 主动通知可直达原消息。接收系统提醒需开启浏览器通知并保持页面在线。
- 📖 **边看文件边讨论。** 电脑上可以在对话旁打开代码、流程图、SVG 图片和[文档](docs/preview-access.md)，手机上可以全屏看。允许目录中的文件都能下载，即使无法预览也能保存原件。
- 🤝 **让几个会话分工。** 你可以让负责发版的 Agent [核对当前运行的版本](docs/managed-mcp.md#核对运行实例)，再[让另一个会话](docs/managed-mcp.md)跑回归测试，在主会话[回答提问和处理审批](docs/managed-mcp.md#处理委派会话的请求)。开启 Teams 后，可[直接在项目会话里让 Agent 组队并担任负责人](docs/managed-mcp.md#从项目会话组队)、查看分工、进展与成果，也可从负责人会话的团队简报打开成员的[原审批请求](docs/managed-mcp.md#审批和恢复)。

<a id="从其他设备访问"></a>

## 📱 从其他设备访问

默认只有安装 Covro 的电脑能打开网页。可以配置 [Tailscale Serve 或带 Access 的 Cloudflare Tunnel](docs/deployment.md)，使用 HTTPS 反向代理时，也可以在**设置 → 登录与安全**中[开启密码与通行密钥登录](docs/login.md)。使用期间，电脑需要保持联网，不能休眠。

Covro 供单人使用，沿用你电脑上的 Codex 登录和配置。命令在电脑上执行，项目文件和凭据也留在那里。Codex 仍会向你配置的模型服务发送请求。

## 🔄 更新与备份

在 macOS 或 Linux 上通过 npm 全局安装后，可在「设置 → 更新」里选择正式版、beta 或 dev。自动更新默认关闭。[Covro](docs/distribution.md) 和 [Codex CLI](docs/compatibility.md) 需要分别更新。

[备份](docs/backups.md)只包含数据库和服务配置。项目文件、音视频附件、Codex 历史和凭据请另行保存。当前为 DB Schema **22**。回退到旧版本前，请先检查[数据库兼容性](docs/database.md)。

<a id="文档导航"></a>

## 📚 文档导航

[界面语言](docs/i18n.md)支持简体中文、英语、日语和韩语。

[全部指南](docs/README.md#中文指南) · [参与开发](docs/contributing.md) · [反馈问题](https://github.com/yuzheng14/covro/issues)

<a id="从源码运行"></a>

<details>
<summary>从源码运行</summary>

从源码运行还需要 **pnpm 12.11.2**。

```sh
git clone https://github.com/yuzheng14/covro.git
cd covro
pnpm install --frozen-lockfile
cp config.example.json config.local.json
pnpm build
pnpm start -- --config ./config.local.json
```

开发时可以把最后两条命令换成 `pnpm dev`，再打开 <http://127.0.0.1:5173>。

</details>

## 许可证

Covro 的源代码按 [MIT + NO CLAUDE（MITNC-1.0）](LICENSE) 提供。许可证允许商用，授权范围排除 Anthropic 及第 2 条定义的其他主体。再分发时须保留该排除条款。既有 MIT 授权和第三方许可见 [NOTICE](NOTICE)。

Covro 是独立项目，与 OpenAI 无隶属关系。
