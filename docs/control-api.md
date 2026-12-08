# Control API（fork 增量）

`botmux control-api` 是给 Manager Service 使用的本机控制面。它不执行 shell
子进程，也不暴露 `bots.json` 中的 App Secret；创建请求直接进入 botmux 既有的
scripted setup 与开放平台自动配置流程。

## 启动

```sh
botmux control-api serve --token-file /run/secrets/botmux-control-token
```

监听地址默认是 `127.0.0.1:7892`，可用 `--address` 改为其他 loopback 地址。token
文件必须是 botmux 的安全宿主文件（当前用户所有、普通文件、权限 0600），内容至少 32 字节。
所有请求都必须带：

```text
Authorization: Bearer <token>
```

## 首版接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/v1/health` | Control API 与已配置 bot 数量 |
| `GET` | `/v1/bots` | 脱敏后的 bot 配置投影 |
| `POST` | `/v1/setup-sessions` | 开始创建飞书 bot |
| `GET` | `/v1/setup-sessions/{id}` | 查询创建状态与当前二维码 |
| `DELETE` | `/v1/setup-sessions/{id}` | 取消尚未结束的创建 |
| `GET` | `/v1/events` | Server-Sent Events，当前发送 `setup.updated` |

创建请求体：

```json
{
  "owner": "name@company.com",
  "appName": "Agent Resource",
  "cli": "codex",
  "defaultWorkingDirectory": "/srv/virtual-team"
}
```

当状态为 `awaiting_scan` 时，响应与 SSE 事件含有 `qrPayload` 和 `qrText`。Manager
应在自己的 HTML 页面将其渲染为二维码；二维码、cookie、App Secret 都不能写入审计库或日志。
每个 Control API 实例同一时刻只允许一个未结束的 setup session，以避免飞书网页登录态与
`bots.json` 的并发创建互相覆盖。
