# Linux Agent 单次只读采集

[入口](../cmd/pascal-agent/main_linux.go) · [采集器](../internal/agent/) · [快照 v1](discovery.md)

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
```

## 权限与输出

| 模块 | 本地读取范围 | 输出与限制 |
| --- | --- | --- |
| CPU | 间隔约一秒读取两次 /proc/stat 聚合行 | 前八个计数的增量中，扣除 idle 和 iowait 后的比例。计数倒退或无增量时省略 |
| 内存、运行时间、磁盘 | /proc/meminfo、/proc/uptime、根分区 statfs | 内存与根分区总量和可用字节、运行秒数。没有进程列表或原始系统文件 |
| 容器 | 显式指定 Unix 套接字，仅 GET /containers/json?all=1，4 秒、4 MiB 上限，拒绝跳转 | 容器名、实例 ID、状态、网络名、Compose 项目/服务/槽位及一次性标签。测试环境和数据库分别使用显式标签 pascal.monitor.environment=test 和 pascal.monitor.kind=database。无完整身份时按实例列出 |
| 代理 | 指定单个普通文件，最多 1 MiB，拒绝文件末级软链接，不跟随引用 | 仅提取 HTTPS 根域名、上游服务名，结合指定代理名和网络归类。无证书证据时不生成证书。仅支持下方简单块的重复组合及注释 |

优先使用仅允许列举并裁剪字段的本地接口。在隔离测试中可以用模拟 Unix 服务提供 Docker 列表格式。不要为此把用户加入 docker 组或直接暴露高权限套接字。Agent 不下发命令、不访问外部服务、不持久化数据。输出可能含域名、资源标识等业务元数据，分享前须复核。不要在名称、标签标识或网络名称中放置秘密。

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

Nginx 使用 `-format nginx`。这些片段描述可识别的路由结构，不用于部署。暂不处理导入、变量、多上游、其他路径、指令混排和证书文件。一个文件使用同一代理和网络。存在无法识别的内容时整个模块退回未检查，不把部分数据视作全量。若只检查代理，站点保留为待确认。

默认输出本地报告 v1，包含 metrics、preview 和可选 issues。仅 `-snapshot` 跳过性能采样，输出可直接交给 discovery-preview 的发现快照 v1。未启用模块为 unchecked。启用后权限不足为 denied，超时、格式错误或不可用为 unchecked 并给出固定错误码，成功且无资源为 ok 和空数组。缺失指标不填零。退出码 0 表示请求项均成功，1 表示参数或输出失败，2 表示部分失败且仍输出可用数据。不得用部分结果推断资源被删除。

## 验收

- 验证输入中加入非白名单标签、命令和注释，核对输出及诊断没有原文。重复采集比较稳定键和边，不比较时间戳。
- 使用两个测试项目和一台共享代理，分别撤销和恢复容器列表、代理文件读取权限。检查独立模块继续工作，恢复后无重复项。
- 部署到真实测试栈前单独确认授权。人工清点运行、停止、一次性、无标签和共享服务，记录遗漏与错归。模拟接口不能验证真实 Compose 标签、复杂路由兼容性、召回率或 24 小时资源占用。
