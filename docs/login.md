# Sign in to Covro · 登录 Covro

## Set up a single administrator

Use this mode when one person needs to reach a private Covro instance through an HTTPS reverse proxy. A signed-in browser has the operator's full workspace privileges. Keep the instance private until you have tested the sign-in page. Leave an existing Cloudflare Access deployment in its own mode.

### From Settings

1. In local mode, restrict **every** route to trusted operators before setup. Anyone who can use the workspace can set its first password. Open **Settings → Sign-in & security** from an HTTPS address or loopback. A proxy must preserve the original Host and port. The gateway checks the configured origins and tests a short-lived secure cookie in this browser. It does not contact your other addresses.
2. Enter your password twice and select **Enable password sign-in**. If a password already exists, enter it to re-enable sign-in. The current access rules stay in effect until restart. The supported CLI service waits for idle. If you see a manual restart notice, restart the instance on its host.
3. After restart, sign in with the password before adding a passkey. To return to local mode, restrict all routes again, choose **Disable password sign-in** and confirm with the current password. Existing passwords and passkeys are retained. Re-enabling signs out old devices.

When setting or changing a password, use 15–256 characters. Spaces count. If a field needs attention, Covro focuses it and shows the error below it. Correct the entry and submit again.

If you opened an HTTP link, use one of the suggested HTTPS links or configure HTTPS for that address. All non-loopback entries must use HTTPS. Update older entries under **Service & data → Network and access**, then restart the host service to apply network changes. If a save is interrupted, check the state again before trying to save.

### From the host

1. On the host, run `covro auth init`. Use `covro auth init --config /absolute/path/config.json` for an existing custom instance. Enter 15–256 characters twice at the terminal. The command accepts no password argument. It creates the default config if missing and leaves the active mode unchanged.
2. Edit the same config on the host. Keep your existing data directory and other settings. Merge in the fields below and replace the domain with the exact HTTPS address, including any nondefault port.
3. Restart that instance with your usual service manager. Check the configuration before exposing the proxy. A fresh browser should see a login screen and an unauthenticated request to `/api/projects` should return 401. A missing administrator password stops startup in password mode.
4. Keep the host bound to loopback. Terminate TLS on the same host, preserve the original Host and Origin, and forward WebSocket upgrades. Use a dedicated hostname. HTTP is accepted only for loopback development. Use the production build for login.

## 设置单管理员登录

适合一个人通过 HTTPS 反向代理访问自己的 Covro。登录后拥有完整工作区权限。在确认登录页生效前，请勿公开代理入口。已有 Cloudflare Access 部署可以继续沿用原模式。

### 在设置中开启

1. 本机模式下，任何能操作工作区的人都可以设置第一个密码。请先限制所有入口，只允许可信人员访问。从 HTTPS 域名或本机回环地址打开**设置 → 登录与安全**。代理要保留原始 Host 和端口。Covro 会检查已配置的地址，用短期 Cookie 验证当前浏览器，不会主动连接其他地址。
2. 输入两次新密码，点击**开启密码登录**。以前设过密码时，输入原密码即可。重启前仍沿用当前访问方式。支持预约重启的 CLI 服务会等待任务空闲。若页面提示需手动重启，请在主机上重启该实例。
3. 重启后先用密码登录，再添加通行密钥。要恢复本机模式，先确认所有入口已限制访问，选择**关闭密码登录**并验证当前密码。原密码和通行密钥会保留，重新开启时旧设备需要重新登录。

首次设置和修改密码时，新密码都需要 15 至 256 个字符，空格也计入长度。提交后若有输入错误，焦点会移到对应输入框，错误提示显示在下方。修正后请重新提交。

如果当前打开的是 HTTP 地址，可以点击页面列出的 HTTPS 地址，或为当前地址配置 HTTPS。所有非回环地址都要使用 HTTPS。旧地址可在**服务与数据 → 网络与访问**中更新，修改网络配置后先在主机上重启。保存时如果断线，请先重新检查状态再操作。

### 在主机上开启

1. 在主机终端运行 `covro auth init`。已有自定义配置时用 `covro auth init --config /绝对路径/config.json`。输入两次 15–256 个字符的密码。命令不接受密码参数。首次运行可创建默认配置，初始化本身不会开启登录。
2. 在主机上编辑同一份配置。保留原有数据目录及其他设置，合并下方字段。将域名换成实际 HTTPS 地址，使用非默认端口时一并写入。
3. 通过原来的服务管理方式重启该实例。先用新的浏览器确认显示登录页，未登录访问 `/api/projects` 应返回 401，再开放代理。密码模式缺少管理员凭证时，服务会拒绝启动。
4. Covro 监听回环地址，使用生产构建。请在同一主机使用专用域名终止 TLS，保留原始 Host 和 Origin，转发 WebSocket 升级。仅本机回环地址允许 HTTP。

```json
{
  "host": "127.0.0.1",
  "port": 8787,
  "publicOrigin": ["https://covro.example.com"],
  "auth": { "mode": "password" }
}
```

### Nginx

Inside the existing HTTPS server block, use this location and keep the browser's Origin header intact. See [Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html).
在已有的 HTTPS server 块内可使用以下配置。请保留浏览器发来的 Origin。上传较大附件时也要核对代理的请求体大小限制。

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

### Passkeys

1. Sign in with your password on the HTTPS hostname you plan to keep using. Open **Settings → Sign-in & security → Add passkey**. Give it a name and follow your device’s prompt. After five minutes, Covro asks you to verify your password before adding or removing a key.
2. On your next visit, choose **Sign in with a passkey** and verify on your device. Covro stores a public key. Your device handles the PIN or biometric check. Use a browser with WebAuthn JSON support. For local testing use `localhost`. IP addresses support password login only.
3. Remove a lost device’s passkey and sign out its browser session separately. Changing your password in the browser signs out every device and keeps your passkeys.

### 通行密钥

1. 首次用密码登录，使用今后访问 Covro 的固定 HTTPS 域名。在**设置 → 登录与安全**中添加通行密钥，给它取个名字，按设备提示完成验证。上次验证超过 5 分钟时，添加或移除密钥前需要再次输入密码。
2. 下次访问时选择**使用通行密钥登录**，在设备上完成验证。Covro 保存公钥，PIN 或生物识别由设备处理。浏览器需支持 WebAuthn JSON 接口。本机测试请用 `localhost`，直接访问 IP 地址时只能用密码登录。
3. 设备丢失时，请移除对应密钥，并单独注销该设备上的登录。在网页修改密码会注销全部设备，已注册的通行密钥会保留。

### Sessions and recovery · 登录与恢复

- Tabs in the same browser profile share a host-only, Secure, HttpOnly cookie. A regular session lasts at most 24 hours. In **Settings → Sign-in & security**, set the number of days to stay signed in (1–365, default 30). Save the new value or restore 30 days and save. Only future password and passkey sign-ins with the checkbox selected use the new duration. Devices already signed in keep their expiry dates. Browsers can restore session cookies. Sign out on shared computers. Revocation disconnects the browser without interrupting server tasks.
- Use `covro auth reset` on the host if you lose access. Select the same config as before. Reset signs out all browsers and removes all passkeys. The private credential database at `dataDir/login/login.sqlite` is separate from application backups. Protect the directory and its backups. Web configuration imports cannot switch password mode on or off.
- 同一浏览器配置中的标签页共享登录。普通登录最长 24 小时。在「设置 → 登录与安全」中可将保持登录时长设为 1 至 365 天，也可恢复默认的 30 天。保存后，只有之后勾选保持登录的密码或通行密钥登录才会使用新时长。已登录设备的到期时间不变。浏览器可能恢复会话 Cookie，共用电脑请主动退出。撤销登录只断开浏览器连接，后台任务继续。
- 无法登录时，在主机运行 `covro auth reset`，使用与初始化相同的配置路径。重置会注销全部设备并移除全部通行密钥。凭证库 `dataDir/login/login.sqlite` 独立于应用备份，请单独保护该目录和备份。网页配置导入不能开启或关闭密码模式。
