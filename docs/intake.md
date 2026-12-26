# M1.3 设备接入与候选拓扑

[接入服务](../cmd/pascal-server/) · [Agent 出站连接](../internal/uplink/) · [存储与 API](../internal/intake/) · [快照协议](discovery.md)

## 运行边界

服务端默认 SQLite，支持[专用 PostgreSQL](storage.md)。Agent 不包含数据库驱动。配对、心跳和快照都是 Agent 主动发出的 HTTPS 请求。设备主动拉取[限定维护任务](tasks.md)，不接收任意命令。系统仅在管理员或所有者确认后登记监控计划。管理员可通过[管理控制台](console.md)或本地命令签发配对码、检查设备和撤销授权。静态浏览器原型仍独立运行。

以下为 Linux 上同机联调示例。构建时需要 Go 1.24+，运行时不需要 Go。使用独立非特权账户和已准备好的测试证书，证书须包含实际连接的地址。状态和设备目录均须归各自进程所有，权限为 0700。示例中的地址、证书和路径按实际环境替换。

```sh
npm ci
npm run build:agents
npm run build:console
go build -trimpath -o pascal-server ./cmd/pascal-server
go build -trimpath -o pascal-agent ./cmd/pascal-agent
mkdir -m 700 server-state device-state
./pascal-server serve -state server-state -listen 127.0.0.1:9443 \
  -cert server.crt -key server.key
```

另开终端完成注册。将配对码直接通过管道传递，避免写入参数、日志或命令历史。分机运行时使用受保护的通道传输配对码。配对成功后设备文件包含服务地址、主机标识、可选信任根和设备凭据，按秘密文件管理。

```sh
./pascal-server invite -state server-state -workspace studio -host lab-01 |
  ./pascal-agent pair -identity device-state/agent.json -host lab-01 \
    -server https://127.0.0.1:9443 -ca ca.crt
./pascal-agent connect -identity device-state/agent.json
```

上述 `connect` 用于验证心跳和发现，默认只上报主机发现快照。需要持续性能读数时使用[常驻安装](console.md#一条命令快捷安装)，并在初始化预览中确认启用主机监控。设备在线不代表已经收到性能样本。需要 Docker 与代理时，为 `connect` 添加与[单次发现](linux-agent.md)相同的显式选项，例如 `-docker-socket /run/lab/list.sock -format caddy -config /srv/lab/Caddyfile -proxy edge`。仅接入限制为列举并裁剪字段的本地接口。循环复扫不接受一次性文件描述符，不给采集账号 Docker 控制权。

配对省略 `-server` 时使用 `https://www.biztint.com`，仅在已配置接入路由时可用。公网证书默认使用系统信任根。指定 `-ca` 时只信任传入的证书集合。拒绝 HTTP、地址中的凭据和重定向。服务端默认启用 TLS，显式 `-local-http` 仅能用于回环监听，供同机 HTTPS 网关转发。仅接入设备时，网关需转发下文六个设备 POST 路径，保留 Authorization，禁用缓存及请求体、认证头日志。使用快捷安装还需开放[控制台和安装包下载路径](console.md#一条命令快捷安装)。

## 独立部署

[默认入口](https://www.biztint.com/) 在浏览器中显示登录界面。`GET /ready` 以及未请求 HTML 的 `GET /` 检查接入进程和当前数据库连接，正常返回 200 和服务名、就绪状态，连接失败返回 503，均禁止缓存。它不验证写入、设备心跳或被监控网站的可用性。初始化与恢复所有者的命令仅可在服务器本地执行。

[Compose 配置](../deploy/compose.yaml) 使用独立项目和本地镜像。准备与目标架构相符的静态二进制，镜像只放该文件和公网 TLS 校验所需的可信 CA 证书包。以下示例在 Linux amd64 上执行，先在仓库构建，再将二进制和 Compose 文件单独放到部署目录。不要上传仓库或本地环境文件。

```sh
npm ci
npm run build:agents
npm run build:console
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -buildvcs=false -ldflags='-s -w' -o pascal-server ./cmd/pascal-server
```

部署目录仅限管理员进入。初次部署创建 `state/`（19643:19643，0700）和 `tls/`（root:19643，0750）。在目标机生成私钥并申请包含入口域名的证书，将 `server.key` 和 `server.crt` 放入 `tls/`（root:19643，0640）。部署机的 `.env` 只记录镜像版本。以下命令在部署目录执行。

```sh
chmod 0555 pascal-server
version=$(sha256sum pascal-server | cut -c1-16)
tar -cf - pascal-server -C / etc/ssl/certs/ca-certificates.crt | docker import - "pascal-monitor/server:$version"
printf 'PASCAL_VERSION=%s\n' "$version" > .env
docker compose config -q && docker compose up -d --no-deps --pull never server
docker compose exec -T server /pascal-server status -state /state -workspace studio -host lab-01
```

最后一条命令仅适用于已配对的示例设备。公网使用 Cloudflare 代理的 A 记录，HTTPS 回源规则仅匹配该主机名，将请求送到独立端口 19443，容器内 TLS 监听 9443。保留严格证书校验。证书需在到期前更新，替换文件后单独重启接入服务并复测。当前没有自动续签。

升级前保存旧版本号与镜像，停写后备份私有状态目录。数据库兼容时将版本号改回旧值并再次执行上述 Compose 启动命令。初次上线需要撤回时，先恢复该域名原解析并停用专属回源规则，再停止本项目的 server，保留状态目录。勿清理共享 Docker 资源。

## 接口 v1

| 路径 | 认证及输入 | 成功结果 |
| --- | --- | --- |
| `/api/pascal/v1/pair` | Bearer 一次性配对码，正文只有 host | 返回随机设备凭据，数据库只存 SHA-256 摘要 |
| `/api/pascal/v1/disconnect` | Bearer 本机设备凭据，正文为空对象 | 仅撤销当前凭据并写入审计，重复提交或已轮换的旧凭据均返回成功，不影响新凭据或待用配对码 |
| `/api/pascal/v1/health` | Bearer 设备凭据，版本、架构、运行时间和主机指标 | 更新当前身份的最近读数，返回已确认的容器键 Watch 和采样秒数 Interval。可选 At 和 Containers 用于[监控入库](monitoring.md) |
| `/api/pascal/v1/tasks` | Bearer 设备凭据，Choices 授权列表或 Receipt 回执，限制 64 KiB 以内 | 返回至多一个绑定该设备的预检或执行租约，或确认回执 |
| `/api/pascal/v1/heartbeat` | Bearer 设备凭据，正文为空对象 | 服务端按接收时间更新心跳，待复扫时响应另含 `rescan: true`，见[复扫协议](rescan.md) |
| `/api/pascal/v1/snapshots` | Bearer 设备凭据，正文为原始脱敏快照 v1 或 v2 | 服务端独立归类并返回扫描版本 revision |

配对码有效期 5 分钟，同一空间与主机重新签发会使旧码失效。错误主机不能消费配对码。消费和注册在同一事务内完成。重新配对成功后替换设备凭据，保留历史。设备身份文件禁止覆盖。若配对响应丢失，重新签发并使用新的私有文件。控制台管理员撤销同时作废未使用配对码和当前凭据。

接口成功返回 200。400 表示输入不合规，401 表示凭据无效，403 表示主机不匹配，409 表示时间过旧、超前或同一采集时刻的数据冲突，503 表示接入暂时不可用。快照限制 4 MiB，最多 1024 个服务、1024 条路由，路由及其绑定合计最多 4096。拒绝超过 5 分钟或超前 30 秒的采集结果。快照不接受工作空间、环境变量、日志正文等额外字段。快照协议版本与扫描版本相互独立。

## 检查状态与撤销

```sh
./pascal-server status -state server-state -workspace studio -host lab-01
./pascal-server status -state server-state -workspace studio -host lab-01 -revision 1
./pascal-server revoke -state server-state -workspace studio -host lab-01
```

- 配对后尚未收到心跳为 `paired`。正常时为 `online`，距离上次心跳满 90 秒为 `offline`，撤销后为 `revoked`。状态按查询时刻计算。离线后历史拓扑仅代表最近一次发现，不代表当前容器或公网网站健康。
- 首次连接立即发送心跳和快照。正常情况下约每 30 秒心跳、5 分钟复扫。连接失败后按秒级指数退避并加入随机延迟，最长 30 秒。恢复连接后重新采集最新快照。401 或 403 终止连接，避免持续重试无效凭据。当前不补传离线期间的中间状态。
- `intake.sqlite` 使用 `user_version=10`，打开版本 1 至 9 时执行[控制台迁移](console.md)，不认识的版本拒绝打开。按工作空间、主机、扫描版本保存快照字段和服务端计算的候选拓扑。采集时间单列为 Unix 纳秒，心跳及接收时间使用 Unix 秒。拓扑内含候选资源、项目归属、实例 ID、依赖边及证据。同一快照重放不产生新版本。服务、路由、网络和分支的枚举顺序不影响版本。内容相同但采集时间更新时刷新时间，内容变化产生新版本。权限不足时保留旧版本，禁止据此删除资源。发现历史长期保留，监控样本按工作空间策略保留。升级前备份私有状态目录，包括渠道密钥 `channels.key`。
- 数据库目录含设备认证摘要和主机业务元数据。整目录复制前停写并妥善保护副本。在线数据库快照与隔离恢复见[运行可靠性](reliability.md)。存储版本、双库契约及跨库回退见[存储与恢复](storage.md)。

## 验证记录

- 本地使用真实 HTTPS 测试服务和 SQLite 文件，覆盖配对码过期、并发消费、同名主机跨空间隔离、凭据轮换和撤销、503 重试、重复和乱序快照、数据库关闭后复制恢复及未来版本拒绝打开。
- 在授权测试机上使用临时测试证书和仅监听回环的接入进程。两个无端口、无网络的临时容器提供真实实例 ID。测试程序经受限 Unix 接口提供裁剪后的列表、模拟网络和 Caddy 路由。Agent 和服务端均以无附加组的普通身份运行。
- 首次上报生成版本 1 和三条关系。停止接入服务并替换临时容器，90 秒后查询为离线。重启同一数据库的服务端，同一个 Agent 进程自动重连。版本 2 更新实例 ID，资源键和关系不变，版本 1 仍可读取。撤销后旧凭据不能再次连接。
- 临时 Cloudflare HTTPS 隧道实测使用专用测试身份，未认证请求返回 401。配对后重用同一配对码失败，首次快照包含 5 个候选资源和 3 条关系。两次心跳相隔 30 秒。接入进程停止 90 秒后设备离线，原 Agent 进程自动重连并生成版本 2，随后再次收到心跳。撤销凭据后 Agent 停止连接。
- 默认域名实测通过 Cloudflare 代理直接回源，未使用 Worker 或临时隧道。HTTP 跳转至 HTTPS，根路径返回 200，三个接口未认证均返回 401。独立 Agent 使用系统信任根完成配对，旧码无法复用。两次心跳相隔 30 秒。仅断开测试 Agent 容器网络，满 90 秒状态为离线。恢复网络后同一进程自动重连，第 2 版仅更新被替换的临时容器实例，5 个候选资源归属同一测试项目，域名、网站、代理和上游间的 3 条关系未变，第 1 版仍可查询。再次收到心跳后撤销凭据，Agent 退出。测试使用临时容器实例和隔离的代理样本，未验证业务站点对外可用性。
