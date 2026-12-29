# Pascal Monitor

面向独立开发者、OPC、小型工作室与 AI 产品团队的项目监控平台。按项目查看可用性与依赖，按资源反查影响。VPS 自动发现和网址直接接入同等优先，平台集成与任务监控的实际支持程度见交付台账。

**开发从这里开始**　[产品与上线基线](PLAN.md) · [未闭环事项与执行计划](docs/closure-plan.md) · [当前任务和证据](docs/delivery.md) · [用户验收场景](docs/acceptance.md) · [上线与回退](docs/launch.md)

Linux Agent 默认只读。另有可选的[本机维护命令](docs/operations.md)，支持容器状态与重启、单个 Compose 服务镜像升级与回退、目录备份、校验和隔离恢复。变更预览提供影响分析，可关联本机发现快照。新版快捷安装支持[设备详情与远程任务](docs/tasks.md)。主机管理员单独配置维护策略并启用后，控制台可预览、确认、追踪白名单内操作，支持核对并升级 Agent。发现和初始化不会开启维护。

[Linux Agent](docs/linux-agent.md) 可单次采集本机指标，从显式授权的容器列表和代理配置生成发现预览。Go 预览命令也可独立读取脱敏快照。[设备接入服务](docs/intake.md) 支持一次性配对、设备认证、心跳重连、发现上报及候选拓扑历史。[正式控制台](docs/console.md) 提供所有者激活、账号登录、工作空间、成员权限、设备管理、[Linux Agent 一条命令快捷安装](docs/console.md#一条命令快捷安装)、Docker 与代理自动检测、预检、常驻、升级与卸载、真实发现、项目归属纠正和初始化。预览确认后将项目、资源、依赖和检查计划写入工作空间数据库。[监控与告警](docs/monitoring.md) 提供主机和容器采样、公网检查、域名注册及证书到期、今日简报、项目拓扑、分钟与小时趋势、事件确认及恢复通知。管理员可在[监控策略与通知中心](docs/monitoring.md)设置采样间隔、阈值、维护窗口、保留范围和五种通知渠道。[项目监控工作台](docs/workbench.md)提供概览、拓扑图、明细表、性能和回放，可沿时间线检查故障发生时的读数，并按项目和资源覆盖监控策略。[监控稳定性与智能诊断](docs/stability.md)支持切换历史拓扑版本、查看根因候选、每日汇总、Agent 主进程开销和 Webhook 收件回执。[运行可靠性](docs/reliability.md)提供每日备份、独立恢复、控制台健康和数据容量评估。可对照[采集容量与诊断价值](docs/capacity.md)，在本地打开[离线测算表](docs/capacity.html)比较不同采集间隔的回看时长、备份空间和短时故障识别能力。正式入口与演示原型分开，支付尚未实现。

## 管理控制台

[打开控制台](https://www.biztint.com/) · [首次登录与权限](docs/console.md) · [部署和回退](docs/intake.md)

[多主机监控与独立探针](docs/multi-host.md)支持按分组或标签管理设备，批量签发每台主机独立的配对码。确认入库后，可在同一项目按主机查看拓扑，标明跨主机调用关系，在资源详情核对生效策略、读数和影响路径。使用不同网络的普通 Linux 用户接入外部探针，可将 DNS、HTTP 和 TLS 结果与控制台对照。

[资源复扫与并发初始化](docs/rescan.md)支持按设备批量复扫、对照已确认配置、保留项目纠正和跳过记录。Compose 替换后可在资源详情展开实例历史。多台主机可同时预览和确认，重复确认不会重复创建资源或检查。

[跨来源拓扑](docs/cross-source.md)将网站、VPS 服务、任务和托管资源关联到项目，支持共享依赖反查及历史回放。

[任务与 AI 助手](docs/jobs.md)支持按项目接收串行任务的主动回执，区分心跳、漏跑、执行超时和恢复。

在仓库根目录执行 `npm ci`、`npm run build:agents`、`npm run build:console`，然后执行 `go build ./cmd/pascal-server`。正式界面随服务端二进制交付。每次前端改动后重新构建，使用 HTTPS 访问。

## Community 公开测试版

[下载 v0.1.0-beta.1](https://github.com/zcweah1981/pascal-monitor/releases/tag/v0.1.0-beta.1) · [验签与安装](docs/community.md) · [Apache-2.0](LICENSE) · [第三方声明](THIRD-PARTY-NOTICES.txt)

本次仅供隔离试用，长测与独立用户试用尚未完成。仅支持 Linux amd64，ARM64 为实验包。提交贡献沿用 Apache-2.0，第三方组件与商标归各权利人。安全问题请私下联系仓库维护者，公开反馈请移除凭据与业务数据。

### 本地构建

完成上述 Agent 和控制台构建后，以 Python 3 执行 `python scripts/community-package.py amd64` 或 `python scripts/community-package.py arm64`。输出位于已忽略的 `.tools/community/`，终端显示包摘要。运行 `python tests/community-package.py <压缩包路径>` 核对内容、校验和与 Compose 约束，需要本机有 Docker Compose。按[隔离安装手册](docs/community.md)从新目录启动。本地构建不会自动签名。

## 交互原型

**先发现、后归类、再确认监控**　[从空空间连接来源 · 蓝白](http://127.0.0.1:5206/?discover&empty&light&view=install) · [墨绿](http://127.0.0.1:5206/?discover&empty&night&view=install) · [查看设计与流程](design-qa.md#先发现再确认监控)

1. 先选 VPS、DNS、云平台或直接输入网址。可从任一来源开始，不用建项目。只使用演示数据和模拟授权。
2. 在发现结果页点「添加来源」继续连接。试用 Cloudflare DNS 默认账号与 Vercel 生产环境，打开星桥商城的「预览拓扑」，选择 www.shop.example.com，点击 Shop Web 核对域名绑定。可跳过节点、排除连线或调整环境。
3. 确认单个项目或批量确认，再点「模拟首次检查」进入项目拓扑。在「安装与集成 → 发现结果」点「模拟复扫」查看变化。两套主题共用这个浏览器的演示进度。

[按项目确认发现结果 · 蓝白](http://127.0.0.1:5206/?find&light&view=install&mode=results) · [墨绿](http://127.0.0.1:5206/?find&night&view=install&mode=results) · [交互与验收截图](design-qa.md#按项目确认发现结果)

首次打开会看到三个候选项目。点击「4 个来源」查看星桥商城的关联依据。先「批量确认」蓝鲸相册和星桥商城，核对范围并模拟首次检查。再为松果文档点「去确认」，选择 pine-web 的环境或跳过该项。接入后点「模拟复扫」查看新增项目与新增资源。两套主题共用浏览器内的演示记录，可用新的浏览器上下文从头体验。服务器与 DNS 接入页保留「逐项核对」。

[智能体或 VPS 终端安装](http://127.0.0.1:5206/?quick&empty&light&view=install&mode=host) · [多服务商 DNS 发现](http://127.0.0.1:5206/?quick&empty&night&view=install&mode=dns)。两者共用独立的浏览器演示空间。无需真实凭据，不安装任何软件。选择「模拟连接并扫描」查看服务器发现结果，或从 DNS 批量发现网站。正式安装命令由正式控制台动态生成，配对码单独输入。

[跨平台只读接入](http://127.0.0.1:5206/?bridge&light&view=install&mode=links) · [生产环境故障定位](http://127.0.0.1:5206/?linked&failure&night&view=map&id=shop&focus=pine-live-db) · [测试环境拓扑](http://127.0.0.1:5206/?linked&light&view=map&id=shop&env=测试&focus=pine-test-db) · [设计与验收](design-qa.md#跨平台关联与故障影响)

在「安装与集成 → 跨平台关联」点击「体验全部平台」，核对项目、生产或测试环境，逐条确认、纠正或忽略建议。预览后确认接入，再点「模拟首次检查」。也可以直接打开故障样例，点击 Shop DB 的「影响分析」，对照独立公网读数，模拟恢复后回看故障拓扑。三个链接分别使用独立的浏览器本地数据，重复访问保留改动。使用新的浏览器上下文可从初始场景体验。无需真实令牌、服务器或外部账号。

[首次接入与环境核对](http://127.0.0.1:5206/?envdemo&empty&conflict&light&view=install&mode=host) · [跨环境共享的 Redis](http://127.0.0.1:5206/?envdemo&night&view=map&id=agency&env=测试&focus=cache) · [测试环境默认策略](http://127.0.0.1:5206/?envdemo&view=policy&mode=template)。首次接入点击“模拟连接并扫描”，把标记冲突的 pine-web 选为测试，核对预览后确认并模拟首次检查。前者使用独立空白空间，后两者共用另一份有数据的示例。演示修改仅保存在当前浏览器。

新版项目工作台可直接打开 [AgencyScope 生产拓扑](http://127.0.0.1:5206/?workbench&light&view=map&id=agency)、[故障回看](http://127.0.0.1:5206/?workbench&night&view=map&id=agency&mode=slow&focus=agencyweb)、[性能趋势](http://127.0.0.1:5206/?workbench&view=perf&id=agency)和[测试环境事件](http://127.0.0.1:5206/?workbench&view=incidents&id=agency&env=测试)。`?workbench` 使用独立本地样例。已有演示空间不会被重置，未存档的旧事件无法回放。

使用 Node.js 22 或 24 与 npm，在仓库根目录执行。首次检出运行 `npm ci`，已有本项目服务时直接打开页面。

```powershell
npm run dev
```

[今日简报](http://127.0.0.1:5206/?light) · [墨绿拓扑图](http://127.0.0.1:5206/?night&view=map&id=weekly) · [安装与集成](http://127.0.0.1:5206/?view=install) · [资源总表](http://127.0.0.1:5206/?view=assets) · [成员权限](http://127.0.0.1:5206/?view=members)

蓝白与墨绿主题共用蓝色 P，左下角切换。项目默认打开拓扑，选中节点后可进入专属详情。资源按类别展开，监控策略在左下角统一管理。右上角账户菜单提供空间、权限与原型演练。[新版验收记录](design-qa.md) · [旧版原型](http://127.0.0.1:5206/?classic) · [旧版费用演示](http://127.0.0.1:5206/?classic&view=cloud)

已体验过旧样例时，可用独立的本地演示空间打开[业务拓扑](http://127.0.0.1:5206/?review&view=map&id=weekly&night)、[四台服务器](http://127.0.0.1:5206/?review&view=devices&light)、[共享数据库](http://127.0.0.1:5206/?review&view=asset&id=db&cat=数据库与缓存)和[工作空间策略](http://127.0.0.1:5206/?review&view=policy)。这些入口共用一份本地演示状态，不覆盖旧样例。另有[首次接入体验](http://127.0.0.1:5206/?empty&view=brief)。

[首次接入](http://127.0.0.1:5206/?empty=1) 使用单独的本地示例空间。添加网站前先创建项目，或选择服务器模拟扫描并核对归属。确认后选择“模拟首次检查”查看读数。在简报中进入异常事件，确认告警并查看资源，选择“模拟复测通过”后在通知中心查看投递记录。操作仅写入当前浏览器，不要输入真实凭据。

```powershell
npm run offline
npm test
```

`npm run offline` 先运行 `npm run build`，再生成根目录单文件 `Pascal-Monitor.html`。只验证静态托管时可运行 `npm run build` 和 `npm run test:sites`。`npm test` 运行托管和工作空间测试，需要已构建的 `dist/`。`npm run test:workspace` 可单独运行模型测试。

## 存储与资源管理

正式控制台默认使用 SQLite，支持通过私有连接文件选择 PostgreSQL 16。新建、升级、跨库备份恢复、回退及隔离测试见[存储与恢复](docs/storage.md)。同一状态目录固定使用一种存储。

在「资源」可筛选在管、待核对、已归档和已移除的资源。归档前核对影响，恢复时需要新发现和明确选择。详见[资源生命周期](docs/lifecycle.md)。

## 正式控制台类型检查

运行 `npm run typecheck`。TypeScript 仅作为开发依赖，使用 `src/console/monitoring.ts` 描述当前用到的目录字段。严格检查覆盖今日简报与链接、项目影响路径和根因候选排序、探针结果对照、安装命令与业务归类辅助函数。现有 JavaScript 使用 JSDoc 引用类型，保留 Node.js 22 与 24 直接执行测试的入口。其余 JSX 和发现归类主流程仍未纳入。类型检查不验证线上响应，修改接口还需要 Go 契约测试和浏览器验证。

## 发现预览

使用 Go 1.26 或更高版本。预览命令与 Agent 仅依赖标准库，服务端和联调测试使用 modernc.org/sqlite 及 github.com/lib/pq。以下为 PowerShell 命令，若 Go 未在 PATH 中，可用本机 Go 可执行文件路径代替 `go`。

```powershell
go test ./...
go vet ./...
Get-Content -Raw -Encoding utf8 internal/discovery/testdata/orion.json | go run ./cmd/discovery-preview
```

[Orion-01 样本](internal/discovery/testdata/orion.json) 应得到 13 项候选、10 项推荐和 8 条关系。共享主机和代理各计一次。命令只读标准输入，不扫描本机、不连接 Docker、不创建监控。详见 [快照与归类规则](docs/discovery.md)。

修改 Go 归类算法或脱敏输入后，用 `node scripts/sync-discovery.mjs` 更新原型样本。运行 `npm run check:discovery` 对照正常及未授权预览，两条命令都需要 PATH 中的 Go。

## 浏览器回归

确认本项目开发服务正在 127.0.0.1:5206 运行，使用已有 Chrome 与 Playwright CLI。在仓库根目录执行以下 PowerShell 命令。CLI 仅用于本地验证，无需在前端添加运行依赖。

```powershell
New-Item -ItemType Directory -Path output/playwright -Force | Out-Null
Push-Location output/playwright
try {
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check open http://127.0.0.1:5206/ --browser=chrome
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/studio.browser.js --raw
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/studio-profiles.browser.js --raw
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/workbench.browser.js --raw
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/environments.browser.js --raw
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/platforms.browser.js --raw
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/quick.browser.js --raw
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/findings.browser.js --raw
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/discover.browser.js --raw
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check run-code --filename=../../tests/prototype.browser.js --raw
} finally {
  npx --yes --package @playwright/cli playwright-cli --session=pascal-check close
  Pop-Location
}
```

[回归脚本](tests/prototype.browser.js) 在独立浏览器上下文中执行，成功时输出六组通过的场景。检查结果中不能有 `### Error`。测试不会连接真实主机、投递通知或扣费。

## 仓库导航

| 入口 | 用途 |
| --- | --- |
| [开发交接](docs/HANDOFF.md) · [产品计划](PLAN.md) · [开发规范](AGENTS.md) | 接手顺序、里程碑和验收边界 |
| [工作空间模型](docs/workspace.md) · [模型实现](src/prototype/workspace.js) | 项目、资源、关系、权限和监控状态 |
| [浏览器入口](src/main.jsx) · [新版工作台](src/prototype/studio/App.jsx) · [旧版工作台](src/prototype/Console.jsx) | 原型交互、导航与状态 |
| [全局栏](src/prototype/Shell.jsx) · [示例数据](src/prototype/data.js) · [图表](src/prototype/Charts.jsx) | 账号、订阅与场景演练 |
| [设计验收](docs/design/design-qa.md) · [对照页](http://127.0.0.1:5206/docs/design/review.html) | 历史截图与明暗主题比对，对照页加 `?night` 查看深色 |
| [预览命令](cmd/discovery-preview/main.go) · [发现核心](internal/discovery/) | 输入输出、协议、归类及 Go 测试 |
| [构建工具](scripts/) · [静态 Worker](worker/index.js) · [托管测试](tests/sites-worker.test.mjs) | Sites 静态包与离线文件 |
