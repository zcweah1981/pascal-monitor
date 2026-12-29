<p align="center">
  <img src="assets/readme/topology.svg" width="100%" alt="Pascal Monitor 自托管项目监控。共享 Caddy 停止时，沿拓扑定位受影响的生产与测试环境。"/>
</p>

<p align="center">
  <a href="https://github.com/zcweah1981/pascal-monitor/releases/tag/v0.1.0-beta.1"><strong>下载 Beta</strong></a> ·
  <a href="docs/community.md">验签与安装</a> ·
  <a href="docs/workbench.md">项目拓扑</a>
</p>

**Pascal Monitor** 是为独立开发者和小团队设计的自托管监控平台。输入一个网址，或连接一台 VPS，就能开始。它把域名、网站、容器和共享服务放在同一张项目拓扑图里，帮你判断哪里出了问题、哪些项目可能受影响。

## 一台代理停了，哪些项目要查？

一次[隔离实测](docs/archive/2026-12-29/beta1-review.md)中，我们停掉了两个项目共用的 Caddy。三个应用容器仍在运行，但两个项目的生产入口和其中一个测试入口都依赖这台代理。

- **先查哪里？** 今日简报显示「容器停止」。点「查看影响路径」，定位到共享 Caddy。独立网站和定时任务仍正常。
- **网站真的打不开了吗？** 三个入口都没有公网读数，页面提示需要核对。仅凭代理停止无法判定整站中断。
- **恢复了吗？** 代理重新启动并通过检查后，原事件关闭。独立接收端共收到一次告警和一次恢复通知。

## 安装 Community

**[v0.1.0-beta.1](https://github.com/zcweah1981/pascal-monitor/releases/tag/v0.1.0-beta.1)** 供隔离试用。已在 Linux amd64 上验证，ARM64 仅提供实验构建。需要 Docker Engine、Compose v2 和[手册列出的系统工具](docs/community.md)。安装包已包含控制台和 Agent。

1. 从发行页下载 **两个架构的压缩包**、`SHA256SUMS` 和 `SHA256SUMS.sig`。本版验签工具会核对整份清单。
2. 按[安装手册](docs/community.md#从新目录启动)独立核实公钥并验签。通过后，只解压本机架构的包到全新的 root 私有目录，权限设为 `0700`。
3. 以 root 在解压目录执行以下命令。

```bash
bash install.sh
```

通过本机或 SSH 端口转发打开 `https://127.0.0.1:19443/`，核对证书指纹。点击 **使用邀请码**，账号填 `admin`，用 `instance/owner.code` 中的一次性激活码设置密码。成功后移除该文件。

> **连接另一台 VPS 前**，请先为控制台配置目标机器可达的 HTTPS 地址和受信任证书。从该地址重新打开控制台，再复制安装命令。默认回环地址只指向执行命令的机器。

## 开始第一次监控

**不需要先建项目。** 先发现资源，再核对归属，最后确认监控。

- **只有一个网址**　从今日简报点「监控网址」，输入域名，点「识别网址」→「预览拓扑」→「确认并开始监控」。无需安装 Agent。首检后分别查看 HTTP 响应、DNS 解析和 TLS 证书。
- **已经有 VPS**　从「安装与集成」连接 [Linux Agent](docs/linux-agent.md)，按需授权读取 Docker 和 Caddy 或 Nginx 配置。在「发现结果」核对生产、测试和共享资源。若多个环境共用代理，请展开「集中核对」，确认代理和主机都已选中。
- **还想收到告警**　在[通知中心](docs/monitoring.md)配置渠道，先试发并核对实收，再启用。未启用渠道时，仍可在控制台查看事件。

## 继续探索

| 使用场景 | 操作指南 |
| --- | --- |
| 检查网站返回内容，追踪证书和域名到期 | [网站与域名](docs/website.md) |
| 把云端部署、数据库和 VPS 关联到同一项目 | [托管平台](docs/hosting.md) · [数据库](docs/databases.md) · [跨来源拓扑](docs/cross-source.md) |
| 区分任务在线、按时完成和消息送达 | [Worker、Hermes、OpenClaw 与 n8n](docs/jobs.md) |
| 查看多台主机、独立探针和历史变化 | [多主机监控](docs/multi-host.md) · [资源复扫](docs/rescan.md) |

当前 Beta 的长测与独立用户试用尚未完成。自动关联依据可见配置和检查证据，无法从域名绑定推断真实后台调用。请在[反馈问题](https://github.com/zcweah1981/pascal-monitor/issues)前移除凭据、私有地址和业务数据。安全问题请私下联系维护者。

[开发与原型指南](DEVELOPMENT.md) · [交接文档](docs/HANDOFF.md) · [第三方声明](THIRD-PARTY-NOTICES.txt) · [Apache-2.0](LICENSE)
