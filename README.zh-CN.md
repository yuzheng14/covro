<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/covro-logo-dark.svg" />
    <img src="docs/assets/covro-logo.svg" alt="Covro" width="266" height="64" />
  </picture>
</p>

<h1 align="center">在浏览器里，用你的 Codex CLI。</h1>

<p align="center">
  <strong>Covro 是 Codex CLI 的自部署 Web UI。</strong><br />
  在桌前发起任务，用手机查看改动、处理审批，接着推进下一步。
</p>

<p align="center"><strong>自行部署 · 电脑与手机 · 沿用 Codex 登录 · MIT 开源</strong></p>

<p align="center">
  <a href="#开始使用">🚀 开始使用</a> ·
  <a href="#你可以做什么">✨ 功能介绍</a> ·
  <a href="#从其他设备访问">🌐 远程访问</a> ·
  <a href="README.md">English</a>
</p>

![Covro 桌面工作台：会话与 Markdown 文档并排阅读](docs/assets/workspace-desktop.png)

<p align="center"><sub>截图来自实际运行的应用，使用示例项目与测试夹具生成的会话。</sub></p>

<a id="你可以做什么"></a>

## ✨ 你可以做什么

- 📱 **随时随地跟进任务。** 用电脑或手机发送截图、查看改动、[账户额度](docs/account-usage.md)与[会话上下文用量](docs/runtime-settings.md#会话上下文与-token266)，在当前项目或全部项目中跨会话逐条审批，并[按需查找并跳过待回答问题](docs/async-questions.md)。关闭页面后任务仍会继续。可在桌面侧栏查看剩余额度，应用工具位于桌面左侧窄栏或手机抽屉，可在**设置 → AI 配置**中管理[新会话默认值](docs/global-defaults.zh-CN.md)。
- 🗂️ **集中管理项目与会话。** 收起项目侧栏可腾出对话空间，也可无需项目直接开始任务，[收起项目会话列表](docs/workspaces.md#折叠项目会话列表)以专注当前工作，接续或 Fork Codex CLI 会话，并用 [@](docs/file-references.md) 引用服务器工作区文件、用 [$](docs/skills.md) 引用技能。托管会话中的代理可[创建关联或未关联项目的会话](docs/managed-mcp.md#tools)，也可[查找并联系其他会话](docs/managed-mcp.md#direct-agent-messages)，包括先[取消归档](docs/managed-mcp.md#session-archive)再发信。仓库可在后台克隆并从侧栏[在 GitHub 中打开](docs/workspaces.md#快捷打开-github-仓库)，设置中可[编辑全局 AGENTS.md 指令](docs/global-instructions.md)。
- 📖 **一边看产出，一边讨论。** 可[设置预览目录](docs/usage.zh-CN.md#文件预览权限)，在电脑上并排查看文档（含 [Skill 说明](docs/usage.zh-CN.md#skill-文档)）、[生成的图片](docs/usage.zh-CN.md#图片输入与预览)、[会话音频](docs/usage.zh-CN.md#会话音频预览)和[视频](docs/usage.zh-CN.md#会话视频预览)、[语法高亮的代码](docs/markdown-code-blocks.md)、风格统一的图表和代码变更，在手机上全屏预览，也可直接[复制本地目录、ZIP 和受限文件的路径](docs/file-references.md)。上下文压缩期间仍可查看已提交消息，新回复实时到达时已加载的历史正文保持完整，macOS、Linux 和 Windows x64 主机还可启用[开发预览代理](docs/dev-preview.zh-CN.md)，在隔离标签页中打开会话的开发服务。
- 🔔 **及时收到待办提醒。** 在支持通知的桌面或 Android 浏览器中，接收工作结束、需要回答或审批的提醒，也可[按会话仅接收 Agent 主动通知](docs/managed-mcp.md#session-notifications)。需保持页面在线；页面冻结或关闭期间不推送通知。

在**设置 → 通用**中可为当前浏览器[自定义新建会话和提交自由回答的快捷键](docs/usage.zh-CN.md#自定义快捷键)。更多操作见[使用指南](docs/usage.zh-CN.md)、[Slash 命令说明](docs/slash-commands.md)、[会话循环与归档说明](docs/session-loops.md)和[配置生效时机](docs/session-live-settings.md)。

<details>
  <summary><strong>📱 手机上也能舒服地使用</strong></summary>
  <img src="docs/assets/workspace-mobile.png" alt="手机屏幕上的 Covro 会话" width="320" />
</details>

<a id="开始使用"></a>

## 🚀 开始使用

需要 **Node.js 24.x，版本不低于 24.19**，以及已经安装、登录的 **Codex CLI**。界面支持简体中文、英语、日语和韩语。

<!-- codex-compatibility:start -->

推荐 Codex CLI：**0.177.4**。已验证版本：`0.177.4`。

<!-- codex-compatibility:end -->

其他 Codex 版本及使用确认要求见[兼容性说明](docs/compatibility.md)。

<a id="npm-安装"></a>

### 📦 npm 安装

```sh
npm install -g @covro/covro
covro
```

`covro` 在后台启动，使用 `covro stop` 停止，使用 `covro --help` 查看命令和选项。配置、日志与登录自启见[安装指南](docs/distribution.md)。

打开 **<http://127.0.0.1:8787>**，点击 **未关联项目** 旁的 **＋** 开始任务，或通过 **添加项目** [导入目录或克隆仓库](docs/project-clone.md)。

<a id="从源码运行"></a>

### 🛠️ 从源码运行

参与开发或从源码部署时，使用 **pnpm 12.11.2**：

```sh
git clone https://github.com/yuzheng14/covro.git
cd covro
pnpm install --frozen-lockfile
cp config.example.json config.local.json
pnpm build
pnpm start -- --config ./config.local.json
```

本地开发可以改用 `pnpm dev`，打开 <http://127.0.0.1:5173>。

<a id="从其他设备访问"></a>

## 🌐 从其他设备访问

新安装默认只监听回环地址。从其他设备访问时，请按[部署指南](docs/deployment.md)配置 **Tailscale Serve** 或 **Cloudflare Tunnel 与 Access**。

运行服务的电脑需要保持唤醒并在线。远程添加项目时，填写的仍是这台电脑上的目录。在**设置 → 服务与数据**中检查配置更改。项目基础目录保存后立即生效，其他服务配置在重启后生效。

## 更新与版本渠道

在 **设置 → 更新** 或通过 `covro update` 选择稳定、预览或开发渠道。Covro 品牌旁与桌面收起侧栏后的更新入口均直达同一页，可对比当前版本与重启后的版本，并进入路径设置。受管升级支持 **macOS 和 Linux 的 npm 全局安装**，其他安装方式沿用原更新方法。默认 Node 变更后，可切换到已安装全局 Covro 的受支持环境，Covro 同版本也可迁移。自动升级默认关闭。开启后，Covro 会选择订阅范围内与重启后的 Codex CLI 已验证兼容的最高可升级版本。仍可手动查看渠道最新版，尝试未验证组合需明确确认。升级后无需等待下次检查即可查看已安装版本的发布说明。默认直接查询 GitHub，也可使用宿主机上已登录的 GitHub CLI。Covro 不会升级 Codex CLI。升级排障与复制失败详情的方法见[更新与恢复](docs/distribution.md)。

自动升级等待任务空闲时，仍可检查当前订阅渠道。

## 你的电脑，你的工作台

Covro 通过 `codex app-server` 连接已有 CLI，沿用你的 Codex 登录与配置。任务在运行服务的电脑上执行，项目和 Codex 历史也留在那里；登录凭据不会复制到浏览器，Codex 仍会访问你配置的模型提供方。

Covro 面向单用户。[Shell 面板](docs/shell.md)沿用 Codex 配置的沙箱执行非交互命令。交互终端、文件编辑器、Git 图形界面与多人团队管理不在当前范围内。

DB Schema **15** 独立于应用版本，旧应用不能打开更新的数据库。备份只覆盖 Covro 数据库和服务配置，不包含项目文件、Codex 历史或凭据；恢复需停服。详见[备份](docs/backups.md)与[数据库兼容规则](docs/database.md)。

## 开发与参与

开发环境、检查命令与 PR 约定见[贡献指南](docs/contributing.md)。欢迎[提交 Issue](https://github.com/yuzheng14/covro/issues) 或范围明确的 PR；面向使用者的变更需同步更新两份 README。

<a id="文档导航"></a>

## 📚 文档导航

| 主题       | 指南                                                                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 日常使用   | [使用指南](docs/usage.zh-CN.md) · [命令](docs/slash-commands.md) · [技能](docs/skills.md) · [文件引用](docs/file-references.md) · [提问与回答](docs/async-questions.md) · [Shell](docs/shell.md) · [容量重试](docs/capacity-retry.md) |
| 项目与会话 | [导入与克隆](docs/project-clone.md) · [工作目录](docs/workspaces.md) · [历史加载](docs/session-history.md) · [提交恢复](docs/submission-recovery.md#简体中文) · [托管 MCP 工具](docs/managed-mcp.md)                                  |
| 安装与访问 | [安装与更新](docs/distribution.md) · [部署](docs/deployment.md) · [服务重启](docs/service-restart.md) · [日志与排障](docs/logging.md) · [界面语言](docs/i18n.md)                                                                      |
| 数据与兼容 | [备份](docs/backups.md) · [数据库](docs/database.md) · [Codex 兼容性](docs/compatibility.md)                                                                                                                                          |
| 开发与发布 | [贡献](docs/contributing.md) · [架构](docs/architecture.md) · [验证](docs/verification.md) · [发版](docs/releases.md) · [品牌素材](docs/brand.md)                                                                                     |

## 许可证

[MIT](LICENSE)。Covro 是独立项目，与 OpenAI 无隶属关系。
