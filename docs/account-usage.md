# Account usage / 账户额度

Click or tap the quota indicator to open **Settings → Account**. You can also focus the indicator and press Enter or Space. The panel reads the account of the running Codex instance; switching conversations does not change its scope. It shows independent quota groups, primary/secondary windows, and reported plan/model names. Each measured window shows the remaining percentage in both the label and progress bar, with its reset time below in the interface language and browser time zone. Credits, individual spend limits, backend permission for included usage, and earned-reset counts appear only when reported. Spend amounts preserve the reported precision and show USD or credits. An unlimited spend cap shows the amount used and the unlimited label.

The desktop sidebar and phone drawer show the lowest known remaining percentage across quota windows. The rings stay visible when you collapse the sidebar. Hover over the indicator or focus it with the keyboard to see the quota group, each window’s remaining percentage, and roughly how long until it resets. The countdown updates while you read and when you return to the tab. Under one minute it shows “Resets soon”. Open Account for the exact local date and time. The longer window uses the outer ring and the shorter window uses the inner ring. With one reported window, there is one ring. The rail shows the Codex quota group, falling back to the sole group when the response has no Codex group. A dotted ring marks an unknown percentage, and a solid unfilled ring marks 0% remaining. When the quota read fails, the rail shows the error and Settings can still show the last successful snapshot.

When a window runs out, the expanded sidebar shows the same group’s reported Credits balance, availability or unlimited status beside the rings. The rings still measure the quota windows. Hover or focus for the full balance, including any digits that do not fit, or to check whether credits are depleted or unreported. The percentage returns when the window recovers. These values do not tell you whether credits are being charged.

**Refresh** reads the account and its quotas again. The displayed data time is the last successful complete read. A failed refresh preserves that snapshot with an explicit failure message; an offline connection hides the snapshot. Account and app-server changes invalidate the previous account's data and in-flight reads. A passed reset time asks you to refresh; it never resets a progress bar or claims quota has recovered. Unlimited credits apply only to the reported credits field, not to other quota windows. Missing fields remain unknown, rather than becoming zero or unlimited.

This is a read-only view. It does not sign in, change credentials, buy credits, redeem resets, or expose billing controls. It does not call `account/usage/read` or add `/usage`. Thread tokens and context size are separate session metrics tracked in #266.

## 中文

点击或轻触侧栏额度入口即可打开「设置 → 账户」，也可以聚焦后按 Enter 或空格键。数据属于当前运行的 Codex 实例，不随会话切换。面板分别展示上游报告的各额度分组、主/次窗口、计划与模型名称。有使用比例的窗口以文字和进度条展示剩余比例，下方保留重置时间，沿用界面语言和浏览器时区。Credits、个人支出限制、订阅内用量许可和已获重置次数仅在上游报告时显示。支出值保留原始精度，并标明 USD 或 credits。无上限时展示已用金额和无限额度。

桌面侧栏和手机抽屉会显示各窗口中已知的最低剩余百分比。收起桌面侧栏后仍可查看圆环。悬停或用键盘聚焦圆环，可查看额度分组、各窗口的剩余百分比和距重置的大致时长。摘要在停留期间和返回标签页时更新，不足一分钟时显示「即将重置」。在「账户」中可核对精确的本地日期和时间。较长的窗口在外环，较短的在内环。只报告一个窗口时显示单环。侧栏优先显示 Codex 额度分组，未报告该分组时使用返回的唯一分组。虚线环表示比例未知，无填充的实线环表示剩余 0%。读取失败时，侧栏显示错误，设置中仍可查看上次成功读取的快照。

任一窗口耗尽后，展开的侧栏在圆环旁显示同一分组报告的 Credits 余额、可用或无限状态。圆环仍只表示窗口剩余比例。悬停或聚焦可以查看完整余额，包括侧栏放不下的位数，也能区分已耗尽和未报告余额。窗口恢复后重新显示百分比。仅凭这些数值无法判断是否正在扣费。

「刷新」重新读取账户与额度。数据时间代表最近一次完整读取成功的时间；刷新失败会保留该次快照并标明失败，离线则隐藏旧快照。账户或 app-server 变化会清空旧数据，并丢弃过期请求结果。重置时间经过后提示刷新确认，不自动归零或宣称恢复。无限 credits 只适用于该 credits 字段，不代表其他窗口无限；缺失字段保持未知，不当作零或无限。

此面板只读，不提供登录、凭据修改、购买、重置兑换或账单管理。不调用 `account/usage/read`，不新增 `/usage`；会话 token 与上下文由 #266 独立跟踪。

## Protocol and verification scope

The integration uses `account/read` with `refreshToken: false`, `account/rateLimits/read`, `account/updated`, and `account/rateLimits/updated`. Sparse rolling notifications trigger a full read; the legacy bucket is deduplicated against the multi-bucket map. Codex 0.175.0 added individual spend units. Responses without a unit are interpreted as credits. Account email, account ID, upsell payloads, and upstream error diagnostics are excluded from the public quota snapshot. [0.175.0 verification](codex-0.175.0-verification.md) · [official protocol change](https://github.com/openai/codex/pull/65193)

- Repository fixture tests cover protocol reads and notifications, multiple groups, unsupported methods, signed-out accounts, missing fields, unlimited/depleted credits, exhausted windows, refresh failures, identity races, offline state, and four-language keyboard/narrow-screen rendering.
- Verified the installed real **0.164.0** binary with a fresh temporary `CODEX_HOME`, without credentials or inference: `account/read` returned `account: null, requiresOpenaiAuth: true`; `account/rateLimits/read` returned `-32600` (account authentication required), confirming the method is recognized. Live authenticated quota values and actual service resets were not verified.
