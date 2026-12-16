# Covro 安装与运行

Covro 通过 npm 分发已构建的前后端与数据库迁移，用户使用现有 Node.js 24.19.x 和已登录的 Codex。npm 包名为 `@covro/covro`，命令为 `covro`。

```sh
npm install -g @covro/covro
covro
covro status
covro doctor
covro logs
covro stop
covro run
covro service install
covro service uninstall
```

默认命令等同 `start`，后台启动后输出版本、进程、访问地址与配置位置，重复启动返回同一实例。`run` 在前台运行。安装 npm 包本身不启动进程、不创建登录项。

`covro -h` 和 `covro --help` 都列出可用命令和全局选项。用 `covro logs -h`、`covro update -h`、`covro backup restore -h` 或 `covro service install -h` 查看具体命令的参数和默认行为。帮助命令只打印用法，以退出码 `0` 结束。

默认配置是 `~/.covro/config.json`，数据保存在该配置旁的 `data/`；`COVRO_HOME` 可调整应用管理目录。所有管理命令支持 `--config /absolute/path/config.json`，原来的配置文件及相对 dataDir 解析规则保持兼容。若路径字面值为 `-h` 或 `--help`，请使用 `./-h`、`./--help` 或绝对路径。不同配置使用不同管理 socket，但同一 dataDir 仍受实例锁保护。

首次运行写入回环地址和空项目列表；在页面添加项目。CLI 不登录或升级 Codex，后台环境需要通过 `codex.binary` 指定 Codex 的绝对路径，并确保 PATH 包含项目使用的工具。

macOS 使用当前用户的 launchd，Linux 使用 `systemd --user`，`service install` 显式启用登录自启并启动服务。它记录当前 Node、CLI 的绝对路径及 PATH；移动 Node 安装后需要重新安装该服务。结构化日志按实例保存并自动轮转，`covro logs` 默认显示最近 200 条，可按会话、事件、级别和时间筛选并实时跟随；`covro status` / `doctor` 返回日志写入健康状态。详见[日志与排障](logging.md)。Windows 支持前台和后台运行，登录自启尚未提供。

<a id="macos-sessions-and-credentials"></a>

## macOS 会话与凭证诊断

有桌面登录会话时，默认后台启动使用 `gui/<uid>` 的临时 Aqua LaunchAgent。任务定义保存在当前实例状态目录，退出桌面会话后不会在下次登录自动启动；只有 `covro service install` 才会写入 `~/Library/LaunchAgents` 并启用登录自启。`covro stop` 正常关闭实例并卸载任务，但保留显式安装的登录项供下次登录使用。不同配置的任务与生命周期锁互相独立。

临时后台启动通过权限为 `0600` 的本地 socket 在内存中继承调用进程的环境和工作目录，启动完成即移除 socket，不把 `GH_TOKEN`、API key 等环境凭证写入 plist 或日志。登录自启没有可继承的终端环境，因此只记录 Node/CLI 绝对路径、`PATH`、`COVRO_HOME` 和已设置的 `CODEX_HOME`；其他环境配置应遵循原有系统服务的部署方式。升级、回滚和 `update repair` 复用相同启动逻辑；旧版已运行的实例需要在安装修复后执行一次 `covro stop` 和 `covro start`。

没有 GUI 登录会话时，未安装登录服务的实例仍可 headless 后台运行，但不保证能够读取桌面钥匙串。GUI 域查询或加载失败会直接报错，不会静默切换到另一种安全会话。登录服务需要桌面登录会话，不能作为系统启动前的 LaunchDaemon 使用。

`covro status` 的 `launchContext` 来自运行实例。`covro doctor` 同样通过私有控制 socket 在实例内部执行检查，而不是检查当前终端；它尝试读取 GitHub 凭证，并仅在读取成功后请求 `github.com/user`，不输出令牌、原始命令输出或账户资料：

| `result`                  | 含义与下一步                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `authenticated`           | 实例普通子进程的凭证读取与认证请求成功                                              |
| `credential-unavailable`  | 凭证读取失败；分别检查启动会话、钥匙串/沙箱访问和是否配置了凭证，尚不能判断令牌失效 |
| `authentication-rejected` | 凭证已读取，但 GitHub 返回 401；检查撤销、失效或环境变量覆盖                        |
| `request-forbidden`       | GitHub 返回 403；检查权限、组织策略或限额                                           |
| `request-failed`          | 凭证已读取，但网络、代理或服务请求未成功；不能据此判断令牌失效                      |
| `gh-unavailable`          | 运行实例的 `PATH` 中没有 GitHub CLI                                                 |

`credentialSource=stored` 表示读取 GitHub CLI 已保存的凭证，不区分钥匙串与内联配置；`environment` 表示设置了优先使用的 `GH_TOKEN` 或 `GITHUB_TOKEN`。macOS 的 `manager=Background` 等非 Aqua 值说明启动上下文可能限制钥匙串访问；它本身不证明钥匙串已锁定或令牌无效。

诊断结果的 `scope=daemon-child-process`、`sandbox=not-tested` 明确限定检查范围。Agent 和 Shell 继续使用 Codex 原有权限策略。若实例诊断成功，而只有受限命令读取失败，应继续检查该命令的实际沙箱与审批环境；不要通过关闭全局沙箱、保存明文令牌或反复登录来代替定位。关于原始复现与验证边界，见 [macOS 后台会话验证](macos-background-verification.md)。

配置、数据库和项目文件不存放在 npm 安装目录，更新 npm 包不会替换业务数据。开发源码继续使用 `pnpm dev`，生产源码仍可使用 `pnpm build` 和 `pnpm start -- --config ...`。

通过 Covro CLI 运行的 macOS 或 Linux 实例，可以在网页服务设置里预约[空闲后重启](service-restart.md)，重新加载 Covro 和 Codex 配置。

## 更新与发布渠道

在网页中打开 **设置 → 更新**，也可点击 Covro 品牌旁的更新入口直接到达。桌面收起项目侧栏后，更新入口显示在左侧窄栏。手机上先打开项目与会话抽屉。离开更新页后，可回到这里查看正在进行的升级及结果。通过页内的 **路径设置** 或 **设置 → 服务与数据 → 项目与 Codex 路径**，可以查看数据目录并编辑项目基础目录、Codex 可执行文件和 Codex 主目录。网络、路径和高级限制共用一份草稿。导入文件先预览，再应用到草稿。检查更改并确认保存后，项目基础目录立即生效，其他配置需重启。

Open **Settings → Updates** in the web app, or use the update shortcut next to the Covro brand. When the desktop project sidebar is collapsed, the shortcut appears in the left rail. On phones, open the projects and sessions drawer first. Return to Updates to see progress and results after leaving the page. Open **Path settings** from Updates or find it under **Settings → Service & data → Project and Codex paths** to view the data directory and edit the project base directory, Codex executable, and Codex home. Network settings, paths and advanced limits share one draft. Preview an imported file before applying it to the draft. After you review and confirm the changes, the project base directory applies immediately. Other settings take effect after restart.

开发渠道可用 `npm install -g @covro/covro@dev` 安装。

```sh
covro update status
covro update
covro update --channel dev
covro update --channel stable --allow-downgrade
covro update --allow-unverified-codex
covro update repair
```

手动检查按 SemVer 比较 npm 官方 registry 中订阅允许的标签。稳定版只看 `latest`，预览版比较 `beta` 和 `latest`，开发版比较 `dev` 和 `latest`。同基线的正式版优先于预发布版。安装稳定版后保留原订阅。某个标签不存在时仍可检查其他来源，来源查询失败时不使用不完整的结果。

自动升级默认关闭，开启后在启动时和每 30 分钟检查一次。若渠道最新版不符合条件，Covro 会检查 npm 发布历史。每个来源只考虑不高于相应标签、严格高于当前安装的版本，按 SemVer 选择有明确来源提交、与重启后的 Codex CLI 已验证兼容的最高版本。缺失或无效的兼容声明不能作为升级依据。查询失败、标签与历史不一致或无法确认重启身份时停止自动选版，不沿用缓存候选，也不会用较旧的版本覆盖目标 Node 中的预装版本。

例如，开发版用户安装了 `0.20.1-dev.1`，重启后使用 Codex `0.177.1`。若 `dev.2` 已验证该 CLI，而 `dev.3` 只验证了 `0.177.3`，自动升级会安装 `dev.2`。手动检查仍显示 `dev.3`，尝试未验证组合需单独确认。切换到 Codex `0.177.3` 后，下次自动检查可以选择 `dev.3`。同一自动升级目标与 CLI 版本组合失败后不会反复尝试，仍可手动重试。

自动升级等待空闲时只保留一个计划。手动查询可以刷新订阅渠道，查询失败或没有更新时计划仍等到空闲再复核。空闲后会重新检查发布记录、Node/npm 环境和重启后的 Codex 身份。若又有任务则继续等待。关闭自动升级、取消计划或更改订阅会使旧计划失效，重新开启不会复活旧计划。安装前锁定版本、来源提交、兼容声明和运行环境，此后标签移动不改变目标。手动确认和发布说明对应页面主卡片所示版本，计划执行期间发布说明随计划目标更新。

Automatic updates select the highest newer release in your subscription verified for the Codex CLI that will run after restart. If the latest release is unverified, Covro checks earlier releases up to each allowed npm tag. Manual checks still show the latest release. Before installation, Covro checks again when idle and pins the release, source commit and restart identity. A failed combination is not retried automatically with the same CLI version.

平时选择其他渠道只预览版本。同版本且不迁移 Node 时，可仅切换订阅。等待空闲的自动计划可单独取消，也可保存新订阅后重新检查。开始安装后，即使再次等待空闲也不能取消或更改目标。离开更新页会清除降级和未验证组合的确认。

Selecting another channel previews its candidate. For the same version without a Node migration, you can change the subscription without restarting. While an automatic plan waits for idle, cancel just this attempt or save a new subscription and recheck. Once installation starts, the target stays locked even during a second wait. Leaving Updates clears both downgrade and compatibility confirmations.

### 发布说明与 GitHub 查询方式 / Release notes and GitHub query method

在 **设置 → 更新** 展开 **发布说明**。标题显示正在执行或等待中的升级计划目标。没有计划时，显示所选渠道的候选版本。没有候选时，显示已安装版本，升级后无需先检查更新。链接指向该版本的 `v<版本>` 标签。

**GitHub 查询方式** 是独立设置项，可选择 **直接查询**（默认）或 **GitHub CLI**。选择保存在 Covro 服务的数据目录，立即生效。使用 CLI 时可在此查看认证状态和重试。部分预览版和开发版没有 GitHub Release。找不到 Release、正文为空或查询失败时，可以重试，也可以照常检查和安装更新。

Open **Release notes** in **Settings → Updates**. The heading identifies the target of a running or waiting update plan. Without a plan, it shows the selected channel’s candidate. If there’s no candidate, you can read the installed version’s notes right after an upgrade without checking for updates. The link opens the exact `v<version>` tag.

Use the separate **GitHub query method** setting to choose **Direct** (the default) or **GitHub CLI**. Covro saves the choice in its service data directory and applies it immediately. The CLI option shows the authentication status and lets you retry a failed check. Some Beta and Dev versions have no GitHub Release. If the release or description is missing or the query fails, you can retry and still check for and install updates.

CLI 查询由 Covro 服务用户执行，复用该用户可访问的 GitHub CLI 登录态。若终端能运行 `gh` 而页面提示不可用，请检查启动服务时的 `PATH`，包括版本管理器的 shim。若页面提示未登录或认证失败，请在宿主机上用相同的服务账号和环境运行 `gh auth status --hostname github.com` 检查，或切回直接查询。Covro 只读查询 GitHub 上的 Covro 仓库，使用已有登录态，认证信息留在宿主机。两种查询方式都有各自的限流期限。

The Covro service runs GitHub CLI using its own account and environment. If `gh` works in your terminal, check the service’s `PATH` and any version manager shims. If authentication fails, run `gh auth status --hostname github.com` on the host as the service account with the same environment, or switch back to Direct. Covro uses the existing credentials on the host for read-only queries to the Covro repository. Rate limits apply to both query methods.

[GitHub CLI API manual](https://cli.github.com/manual/gh_api) · [GitHub REST API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)

等待期间也可以更改订阅渠道、关闭自动升级或取消当前计划。取消只影响本次计划，不会关闭自动升级；相同目标不会自动反复尝试。安装事务开始后，网页检查入口和计划控制不可用，迟到的查询结果不会改变安装目标。`covro update status` 仍可读取当前进度，期间暂停查询 registry。

安装前，更新面板展示所选目标版本的 GitHub Release 说明，支持 Markdown 和原文链接。说明对应确切目标版本；部分 Beta / Dev 版本没有对应 Release，说明缺失或 GitHub 连接失败不会阻止更新。

升级前核对目标包的 Codex 兼容声明，以目标 Node、配置、PATH 和服务管理器环境下实际解析的 Codex 为依据；面板单独展示正在运行的 Codex，探测不会提前停止会话。安装前、等待空闲期间和关闭服务前再次核对启动来源及版本，变化时需重新检查；重启后核对 app-server 握手版本及启动身份，偏差时沿用回滚流程。无法确认目标来源时阻止升级，不回退到旧进程缓存或其他安装。方案、服务支持边界与验证方式见[升级 Codex 身份](update-codex-identity.md)。自动安装仅接受已验证的确切组合；未知版本、缺失/无效声明及明确不支持的版本都会阻止升级。未验证组合需在网页明确勾选，或在 CLI 使用 `--allow-unverified-codex`；此选项只确认本次检查得到的 Codex 与目标 Covro，版本变化时必须重新检查。它不能绕过明确不支持或缺失声明，也不会自动升级全局 Codex。详情见[兼容声明](compatibility.md#发行版兼容声明)。

完整 CLI 与服务一起作为一个 npm 包发布。macOS/Linux 的 npm 全局安装支持受管升级：先将同一 npm 包安装到私有候选 prefix，检查入口与原生 SQLite 模块，再核对候选迁移是否覆盖当前已应用的完整历史。所有配置共用该 npm 安装时，需先停止其他实例。源码、容器、pnpm 全局等安装方式只展示版本检查和原部署方式提示；Windows 暂不提供受管自动升级。

候选准备期间旧版继续服务。升级等待所有受管任务、审批、输入、在途及待核对操作结束；同步关闭新操作入口后才停止服务。旧 npm 安装、SQLite 文件和配置快照保留在应用管理目录及 npm 包旁的私有备份目录。新版迁移和就绪验证期间拒绝业务写入，确认提交后才重新开放。启动失败会恢复旧安装及快照；确认响应丢失时先检查持久提交记录，不回退已开放写入的数据。Codex 历史与实际项目文件不参与应用数据库回退。

后台工作进程不依赖浏览器连接，升级进度与最终结果在重启后可读取。使用了登录自启的实例由原系统服务重新启动，普通后台实例由升级进程启动。若进程异常失联，等待陈旧锁释放后使用 `covro update repair`；备份不会被失败重试自动删除。数据库历史不兼容时拒绝降级，改用兼容版本或独立测试配置，不重建数据库。

上次升级失败或回滚后，更新面板会在新候选版本上方显示当时的起始版本和目标版本。重试前请核对服务最近报告的版本，升级失败本身不表示恢复成功。展开「技术详情」并点击「复制详情」，即可把当前升级记录的阶段、版本、错误文本和已有输出片段作为纯文本粘贴到 Agent 输入框。浏览器无法写入剪贴板时，可直接选中详情并手动复制。实例与升级日志仍可按需在宿主机查看。

If the last update failed or rolled back, **Settings → Updates** shows its original and target versions above the next candidate. Check the version last reported by the service and expand **Technical details** before retrying. A failed attempt alone does not confirm that recovery succeeded.

### 切换默认 Node 环境

先在新的终端确认默认 Node 受支持，并在该环境用 npm 全局安装 Covro，再从仍运行的实例执行 `covro update` 或在更新面板检查更新。Covro 版本相同时，按钮显示“切换 Node 并重启”，仍执行兼容性、空闲等待、备份和维护状态下的启动验证。自动更新不会单独触发同版本 Node 迁移。若新环境已有更高的 Covro 版本，优先采用该安装，避免被较旧的渠道标签覆盖；降级仍需明确允许且通过数据库检查。目标安装必须包含运行身份报告能力，旧发行版缺少报告时会拒绝激活并恢复。

目标环境取自用户登录 shell 在 HOME 中启动后的 `node` 和 `PATH`，支持 bash、zsh、sh/dash 和 fish。检查清除旧进程的 nvm/fnm 活跃版本路径，解析 Node、npm 和 Covro 符号链接，并用目标 Node 显式执行同安装中的 npm CLI，记录 npm 版本、全局 prefix 和安装目录。支持标准 npm Unix 全局布局及在登录 shell 中正确初始化的 nvm/fnm；这些管理器的配置文件、HOME 中的版本文件和 shell 初始化会影响选中的默认版本。探测有 15 秒超时。它不修改默认 Node 或版本管理器配置。

无法解析到实际 npm CLI 的 shim、Node/npm 混用、缺失 Covro、源码链接、只读目录及不受支持的 Node 会阻止切换。Volta/asdf/mise 等 shim 只有解析后符合相同 Node/npm 安装与标准 npm 布局时才可使用，不保证覆盖各管理器的全部配置。此时在新终端检查 `node --version`、`npm --version`、`npm prefix -g` 与 `npm root -g`，修复默认环境并执行 `npm install -g @covro/covro` 后重新检查；不必先停止旧服务。诊断失败不会退回旧进程的 PATH 猜测目标。

普通后台实例将新 Node、入口和 PATH 保存在该配置的实例状态中，即使用旧 CLI 再次执行 stop/start，也继续使用新环境。Covro 安装的 launchd 登录服务与 systemd 用户服务会先核对启动来源，切换时只更新 Node、入口和 PATH，保留其他服务设置；失败时恢复原文件。自定义 systemd drop-in、来源不匹配以及检测到的 PM2/Supervisor 等外部管理器会拒绝受管切换，应在原管理器中修改实际启动命令并重启。外部管理器没有统一识别协议，未登记为 Covro 登录服务的自定义部署仍应使用原部署方式更新。不要在验证完成前删除旧 Node 或旧 Covro 安装，它们是回滚来源。

`covro status` 的 `runtime` 报告当前进程实际的 Node 版本、可执行文件和 Covro 入口。`covro update status` 和面板的安装来源/技术详情还报告目标 npm 与全局安装来源，以及成功激活后的实际运行身份。更新记录随实例保留，不随 npm 安装目录切换而丢失。启动验证失败时先查看实例日志与升级日志；需要恢复失联事务时，在原 Node 环境运行 `covro update repair --config ...`，或用下方独立工作进程。修复仍拒绝覆盖已重新开放业务写入的数据。

若系统恰好在两次目录切换之间中断，npm 的 `covro` 入口可能暂时不可用。保留在应用管理目录中的独立工作进程仍可恢复；根据该安装的 `context.json` 确认目录后执行（自定义 `COVRO_HOME` 时替换路径）：

```sh
covro_update_dir="$HOME/.covro/updates/<安装ID>"
node "$covro_update_dir/worker.cjs" "$covro_update_dir" --repair
```

修复会验证备份身份并等待旧服务就绪。若服务已经恢复业务写入，会拒绝用旧快照覆盖现有数据，保留现场供检查。未完成激活且恢复失败的候选版本不能直接作为普通服务启动。

首版保留每次升级的安装与数据库备份，不自动轮转。确认新版本稳定后可清理不再需要的旧备份，保留最近一次以供修复；频繁使用开发渠道时需要自行管理这部分磁盘占用。
