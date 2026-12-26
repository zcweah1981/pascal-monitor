# Linux Agent 单次只读采集

[入口](../cmd/pascal-agent/main_linux.go) · [采集器](../internal/agent/) · [快照 v1–v4](discovery.md)

## 本机服务只读接入

在设备的安装或采集范围中选「主机和本机 systemd 服务」或包含容器及代理的完整范围。对应 `systemd` 和 `full`，原 `auto` 不扩权。先预检再复扫。在发现明细中核对同名服务、项目和运行预期，预览确认后才建立检查。无需修改本机服务。回退到旧 Agent 前先把范围恢复至原值。

读取助手仅运行固定的 systemctl 列表查询，识别本地普通单元文件和本地套接字激活目标，不采集环境、命令、描述与日志。未加载且无激活证据的单元及模板实例不在范围内。设备健康沿用原读数映射，服务只上报 active、failed、inactive 和 unknown。持续运行的服务未激活或失败按异常处理，读不到或状态过渡时为未知。按需激活或执行完退出的服务可能正常处于 inactive，建议仅保留候选。撤销、断开与重新配对会重置相关检查起点。

本页描述默认采集路径。构建使用 Go 1.24+。单独的 [ops 本机维护命令](operations.md) 使用独立授权，不参与采样、发现或初始化。

## 快捷安装的权限与自动检测

[控制台向导](console.md) 提供一条命令安装、预检、升级和卸载。[自动检测](../internal/agent/inventory.go) 沿用原有字段白名单，默认输出快照 v2，同一代理存在可核对的跳转目标时使用 v3。各项诊断只在本机显示。

- 安装使用系统管理员权限，目录为 `/opt/pascal-<主机标识的摘要前缀>`，同名安装不会覆盖。常驻服务无 Docker 组权限，原始 Docker 套接字在其挂载命名空间中不可见。身份使用 systemd LoadCredential 传入。
- 本机读取助手由专用套接字触发。入口位于仅 root 可进入的私有父目录，通过只读绑定供常驻服务使用。助手只接收本地资源键数组，没有互联网套接字权限，无法读取该设备的身份文件。它使用管理员权限访问获准的本机来源，Docker 使用固定列表接口。启用[容器监控](monitoring.md)后只对本机列表匹配的实例追加只读检查和单次统计请求，设备服务不接触 Docker 套接字。授权这个模块意味着信任助手程序本身，Docker 原始套接字并不提供只读权限。
- 标准 Docker 接口为 `/run/docker.sock`。Caddy 检查 `/etc/caddy/Caddyfile`，Nginx 检查 `/etc/nginx/nginx.conf` 与 `/etc/nginx/conf.d` 下的普通 .conf 文件。会匹配运行中容器映射到对应位置的只读 bind 挂载。预检与常驻助手都使用私有临时目录，跳过 `/tmp` 和 `/var/tmp` 中的临时挂载。未挂载、可写挂载、非标准路径和不支持的语法可能需要改用普通用户安装并单独指定授权来源。
- Nginx 识别受支持的 HTTPS server 块内的字面上游。不要把动态配置、变量或未解析的 include 当作完整拓扑。不同入口重复声明的域名跳过，宿主机配置没有容器共享网络证据时不连接到业务容器。
- 低权限常驻服务的首次就绪要求本地助手返回合法快照并被接入服务接受。没有授权某模块或模块无法读取时，快照仍可被接受，页面分别显示未检查或权限不足。新版快捷安装按空间策略每 15 至 300 秒（默认 30 秒）上报版本、CPU、内存、根分区、网络累计收发及运行时间。可按[授权说明](tasks.md)另启维护服务。
- [独立公网探针](multi-host.md)复用 Linux 分发包。`probe-pair` 和 `probe` 只在普通用户下运行，使用独立身份与本机域名清单，无需主机采集和维护权限。

## 测试环境

使用授权的隔离 Linux 主机或虚拟机。amd64、arm64 均可交叉构建。普通用户可执行二进制、读取基础系统文件并查询根分区即可。无需安装 Go、开端口、设置常驻服务或发放 sudo。容器内运行时读数受当前命名空间和挂载影响。

在仓库根目录用 PowerShell 构建，换架构时把 amd64 换为 arm64。

```powershell
go test ./...
go vet ./...
$env:GOOS='linux'
$env:GOARCH='amd64'
$env:CGO_ENABLED='0'
go build -trimpath -buildvcs=false -ldflags='-s -w' -o .tools/bin/pascal-agent-linux-amd64 ./cmd/pascal-agent
Remove-Item Env:GOOS,Env:GOARCH,Env:CGO_ENABLED
```

在获准的测试目录内将对应二进制命名为 `pascal-agent`。使用稳定的非敏感测试标识。只需基础采样时运行第一条。

```sh
./pascal-agent -host lab-01
./pascal-agent -host lab-01 -snapshot
./pascal-agent -host lab-01 -docker-socket /run/lab/list.sock \
  -format caddy -config /etc/lab/Caddyfile -proxy edge -network webnet
./pascal-agent -host lab-01 -docker-socket /run/lab/list.sock \
  -format caddy -config /etc/lab/Caddyfile -proxy edge
```

## 权限与输出

| 模块 | 本地读取范围 | 输出与限制 |
| --- | --- | --- |
| CPU | 间隔约一秒读取两次 /proc/stat 聚合行 | 前八个计数的增量中，扣除 idle 和 iowait 后的比例。计数倒退或无增量时省略 |
| 内存、运行时间、磁盘 | /proc/meminfo、/proc/uptime、根分区 statfs | 内存与根分区总量和可用字节、运行秒数。没有进程列表或原始系统文件 |
| 容器 | 显式指定 Unix 套接字，基础列表 GET /containers/json?all=1，4 秒、4 MiB 上限，拒绝跳转 | 容器名、实例 ID、状态、网络名、Compose 项目/服务/槽位及一次性标签。测试环境和数据库分别使用显式标签 pascal.monitor.environment=test 和 pascal.monitor.kind=database。无完整身份时按实例列出 |
| 代理 | 指定单个普通文件，最多 1 MiB，拒绝文件末级软链接，不跟随文件引用 | 提取站点与转发元数据，结合指定代理和共享网络归类。无证书证据时不生成证书 |

优先使用仅允许列举并裁剪字段的本地接口。在隔离测试中可以用模拟 Unix 服务提供 Docker 列表格式。不要为此把用户加入 docker 组或直接暴露高权限套接字。单次采集不访问外部服务、不持久化数据。另行配对后的 [connect 模式](intake.md) 只主动发送心跳和脱敏快照，不接收命令。输出可能含域名、资源标识等业务元数据，分享前须复核。不要在名称、标签标识或网络名称中放置秘密。

```caddyfile
docs.example {
    reverse_proxy web:8080
}
```

```nginx
server {
    listen 443 ssl;
    server_name docs.example;
    location / { proxy_pass http://web:8080; }
}
```

Nginx 根路径允许在唯一静态 proxy_pass 前后配置 proxy_http_version 1.0 或 1.1，以及 `Host $host`、`X-Real-IP $remote_addr`、`X-Forwarded-For $proxy_add_x_forwarded_for`、`X-Forwarded-Proto $scheme` 四类标准 proxy_set_header。动态上游、其他请求头、额外引用和多目标不自动连边。

指定 `-network` 使用 v1 简单模式，支持上方块的重复组合和注释。Nginx 使用 `-format nginx` 且需要指定网络。这些片段用于测试，不用于部署。

Caddy 省略 `-network` 时启用 v2。只读解析单文件、分行书写的具名站点块。支持默认与带匹配器的 reverse_proxy、单层 handle 或 handle_path、redir 及已定义的简单 tls、encode 片段引用。先从只读挂载核对入口容器名，再用 `-proxy` 指定。仅根据 Docker 列表中的网络交集及精确名称判断归属。

解析器不执行配置，不读取外部 import、环境变量、认证记录或证书内容用于归类。不能识别的多上游、动态上游、复杂路由块或外部导入使代理模块退回未检查。非路由指令不提取，纯静态站点暂不建模。只检查代理时保留待确认站点。磁盘配置与已加载配置可能不同，结果不证明 DNS、运行时转发或端到端可用性。

**隔离授权**　受信任的本机启动器可将 Docker 列表裁剪到实例、名称、状态、必要标签和网络名称，再把列表和指定配置分别通过 `-docker-list-fd`、`-config-fd` 交给普通用户进程。使用从 3 起的两个不同只读普通文件描述符，可采用密封的内存文件。同一来源不能再指定套接字或文件路径。大小上限与路径模式相同，读取后关闭。启动器负责限制来源和权限，Agent 不需要 Docker 控制权或目录浏览权。

默认输出本地报告 v1，包含 metrics、preview 和可选 issues。内部 preview 版本与快照一致。`-snapshot` 跳过性能采样，输出可直接交给 discovery-preview 的发现快照 v1 或 v2。未启用模块为 unchecked。启用后权限不足为 denied，超时、格式错误或不可用为 unchecked 并给出固定错误码，成功且无资源为 ok 和空数组。缺失指标不填零。退出码 0 表示请求项均成功，1 表示参数或输出失败，2 表示部分失败且仍输出可用数据。不得用部分结果推断资源被删除。

## 验收

- 验证输入中加入非白名单标签、命令和注释，核对输出及诊断没有原文。重复采集比较稳定键和边，不比较时间戳。
- 使用两个测试项目和一台共享代理，分别撤销和恢复容器列表、代理文件读取权限。检查独立模块继续工作，恢复后无重复项。
- 实机测试前单独确认授权。人工清点运行、停止、一次性、无标签和共享服务，记录遗漏与错归。模拟接口不能验证真实 Compose 标签、复杂路由兼容性、召回率或 24 小时资源占用。

## 单机只读复核方法

1. 从一次 Docker 列表读取状态、Compose 项目、服务、槽位、网络名。通过挂载源与目标核对授权的入口文件，避免仅凭镜像名选错代理。保持原有文件权限及服务状态。
2. 由测试机本地启动器按白名单裁剪列表，通过只读描述符传入列表和配置。在无附加组、无额外权限的普通进程内执行。原始输入、实例标识和业务映射不进入仓库。
3. 独立列出域名、默认与条件分支，逐项核对识别目标、代理和上游网络交集，比较去重后的节点、端点与证据。部署栈数量与业务项目数量分开记录。只做重定向、套接字转发及已退出上游的入口不能按健康网站计数。
4. 重新读取数据，比较实例、状态、配置摘要、候选和关系。发生变动时记录时间窗口，不能把两次相同的快照当作全时段无变化。只读验证不执行重载、容器内命令或主动流量测试。

## 已配对设备调整范围

在设备管理打开「管理 Agent」，先预检，再选「调整只读采集范围」。安装脚本的 scope 操作复用安装时的范围白名单，核对原服务文件并加锁，通过预检后仅更新读取助手和原配置副本，重载失败尝试恢复。回到设备管理复扫。恢复到 host 可关闭容器及代理读取。原设备身份不变，候选仍需预览确认。Caddy 单独的 HTTP 跳转块不会生成第二条 HTTPS 路由。

## 代理网络别名

仅授权 Docker 列表时不读取别名。自动或代理模式遇到列表中无法按服务名或容器名匹配的上游时，读取助手仅对与代理共享网络的运行实例按完整 64 位十六进制 ID 追加本机 GET /containers/{id}/json。每轮最多 64 个实例，3 秒后停止发起新读取，单次保留原有超时和响应大小限制。Docker 原始响应可能包含敏感字段，本机仅解析 NetworkSettings.Networks 下的 Aliases，不保存或上报响应、别名清单或环境。无权限、歧义或缺失时不作推断。确认唯一匹配后使用已有容器名复核网络关系。
