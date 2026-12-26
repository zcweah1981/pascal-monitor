# Community 内部候选安装手册

仅供授权隔离环境试用。尚未签名或公开发行。适用 Linux、原生 Docker Engine 和 Compose v2，主机需要 Bash、GNU tar、OpenSSL、curl 和 /etc/ssl/certs/ca-certificates.crt。使用对应架构安装包。服务端和两种 Linux Agent 均在包内，安装无需拉取镜像。

## 从新目录启动

从可信的内部构建记录独立核对压缩包 SHA-256。以 root 在新的 0700 私有目录解压，不能在共享可写目录安装。运行以下命令。

```sh
bash install.sh
```

可在命令后指定空闲端口，例如 `bash install.sh 29443`。默认只监听 127.0.0.1:19443。安装会创建独立 Compose 项目、本地镜像和 instance 目录。若目录已存在将拒绝安装，不用于升级、密码恢复或复装。出错先检查端口、Docker 权限和可用磁盘，保留已有状态，在新的空目录重试。

通过本机或 SSH 本地端口转发打开 https://127.0.0.1:19443/ 。将浏览器看到的证书指纹与服务器执行 `openssl x509 -in instance/tls/server.crt -noout -sha256 -fingerprint` 的结果核对。安装生成的回环证书有效期 30 天，不能用于公开域名或远程 Agent。对外访问需独立配置受信任证书和反向代理。

首次选择“使用邀请码”，账号为 admin，工作空间为 Community。通过安全终端读取 instance/owner.code，七天内使用一次并设置新密码，成功后移除该文件。不要将激活码写入工单、日志或版本库。

## 检查与停止

进入 instance 目录执行 `docker compose -f compose.yaml ps`。使用默认端口时，`curl --cacert tls/server.crt https://127.0.0.1:19443/ready` 应返回 ready。用 `docker compose -f compose.yaml restart server` 重启，登录后核对原项目仍存在。

## 手动备份和离线恢复校验

适用于本安装包创建的 SQLite 实例。回到安装包目录，先确认在线实例正常，用新的备份名执行以下两条命令。名称限 1 至 48 个英文字母、数字、连字符或下划线，首字符必须是字母或数字。

```sh
bash install.sh backup before-update
bash install.sh verify-backup before-update
```

备份位于 `instance/state/manual-before-update`，同名不会覆盖。含数据库、配套渠道密钥、摘要及存在时的 notifications.json，可能包含用户和设备授权信息。手动备份不会随每日备份轮换。单独保护数据库目标配置 databases.json、证书和实例配置。将核验过的备份另存到受保护的异地位置，妥善管理保留期限。

校验时使用原镜像，在无网络的临时容器中将只读备份恢复到全新目录，检查摘要、数据库完整性、外键和受保护的渠道与托管授权，退出后移除临时副本。此操作不覆盖当前数据库，不启动告警或远程维护。两条命令均要求原镜像仍在、可用空间超过数据库大小的两倍加 256 MiB。请在卸载前完成校验。摘要只能校验一致性，不能证明来源可信。

需要留存离线恢复副本时，原镜像仍在的情况下执行以下命令。沿用上述备份名、权限和空间要求。

```sh
bash install.sh restore-copy before-update
```

校验成功后生成独立的 `instance/restored-manual-before-update`，同名目录不会覆盖。副本含数据库和配套密钥，不含证书、外部数据库目标配置或后续写入。此目录不会自动清理，需按敏感数据管理。原实例继续使用 `instance/state`，`resume` 也只启动原实例。不要同时启动两份服务，以免重复探测、通知或执行维护任务。

真实切换前须保全现有状态，核对备份时间之后的新增写入、撤销、未决通知和维护任务。禁止把校验当作自动回退，或直接在旧目录覆盖恢复。

## 保留数据卸载和原版本复装

仅适用于本版脚本新建且保留 instance/install.info 的实例。先做好独立备份。卸载会中断本实例监控，已安装在外部的 Agent 仍会尝试重连，应另行安排。回到原安装包所在目录执行以下命令。

```sh
bash install.sh uninstall
```

脚本核对安装位置、程序摘要、原 Compose 配置、项目名、容器归属和镜像。仅停止并移除本实例的容器和网络，没有其他容器引用时移除本实例镜像标签。保留整个 instance 目录，包括数据库、密钥、证书、配置和本机备份。尚未使用的激活码仍受原有效期限制。

需要重新运行时，在相同路径使用相同版本，保持原端口可用。执行以下命令。

```sh
bash install.sh resume
```

从本地包重新载入镜像，沿用原账号、设备和证书，不生成新激活码。检查 /ready 后用原账号登录并核对项目和首次新读数。若仍在运行、配置变化、状态文件缺失或证书已过期，先核对原因，勿删除目录强制重装。原有的无 install.info 实例仍需人工核对后用原 Compose 项目停止与启动。此功能不提供版本升级、跨机迁移或数据清除。
