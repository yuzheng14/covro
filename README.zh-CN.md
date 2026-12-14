<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/covro-logo-dark.svg" />
    <img src="docs/assets/covro-logo.svg" alt="Covro" width="266" height="64" />
  </picture>
</p>

<h1 align="center">在浏览器里用 Codex CLI</h1>

<p align="center">
  Covro 运行在你自己的电脑上，沿用现有的 Codex 登录和配置。<br />
  出门前把任务交给 Codex，路上用手机看改动、处理审批、接着聊。
</p>

<p align="center">
  <a href="#开始使用">开始使用</a> ·
  <a href="#从其他设备访问">手机访问</a> ·
  <a href="docs/README.md#中文指南">使用指南</a> ·
  <a href="README.md">English</a>
</p>

![在 Covro 里排查重复下单问题，右侧同时打开结算流程测试计划](docs/assets/workspace-desktop.zh-CN.png)

<sub>截图来自 <code>main</code> 分支，使用示例数据。npm 正式版的界面可能略有不同。</sub>

<details>
  <summary>看看同一段对话在手机上的样子</summary>
  <img src="docs/assets/workspace-mobile.zh-CN.png" alt="在手机深色模式下查看重复下单的排查结果" width="300" />
</details>

## 开始使用

在同一台电脑上安装 **Node.js 24.x（最低 24.19.0）** 和 **Codex CLI**，并登录 Codex。

<!-- codex-compatibility:start -->

推荐 Codex CLI：**0.177.4**。已验证版本：`0.177.4`。

<!-- codex-compatibility:end -->

<a id="npm-安装"></a>

```sh
npm install -g @covro/covro
covro
```

打开 <http://127.0.0.1:8787>，点「添加项目」，填入电脑上的项目路径或[克隆仓库](docs/project-clone.md)。试试问一句「这个项目的测试怎么跑？」

还没选好项目？点「未关联项目」旁的 **＋** 就能开始对话。

Covro 在后台运行。用 `covro stop` 停止服务，用 `covro --help` 查看所有命令。

## 你可以做什么

- **关掉网页，任务照跑。** 重新打开会话，就能看结果、补充要求。
- **集中处理审批。** 其他会话需要执行命令时，在当前页面就能允许或拒绝。开启浏览器通知后，还需保持页面在线。
- **边看文件边讨论。** 电脑上可以在对话旁打开代码、流程图和[文档](docs/preview-access.md)，手机上可以全屏看。
- **让几个会话分工。** 你可以让负责发版的 [Agent](docs/managed-mcp.md) 把回归测试交给另一个会话，再汇总失败的用例。

## 从其他设备访问

默认只有安装 Covro 的电脑能打开网页。按照[远程访问指南](docs/deployment.md)配置 Tailscale Serve 或带 Access 的 Cloudflare Tunnel，就能从手机访问。使用期间，电脑需要保持联网，不能休眠。

Covro 供单人使用。命令在运行 Covro 的电脑上执行，项目文件和登录凭据也留在那里。Codex 仍会向你配置的模型服务发送请求。

## 更新与备份

在 macOS 或 Linux 上通过 npm 全局安装后，可在「设置 → 更新」里选择正式版、beta 或 dev。自动更新默认关闭。[Covro](docs/distribution.md) 和 [Codex CLI](docs/compatibility.md) 需要分别更新。

[备份](docs/backups.md)只包含数据库和服务配置。项目文件、音视频附件、Codex 历史和凭据请另行保存。当前为 DB Schema **15**。回退到旧版本前，请先检查[数据库兼容性](docs/database.md)。

## 文档导航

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

[MIT](LICENSE)。Covro 是独立项目，与 OpenAI 无隶属关系。
