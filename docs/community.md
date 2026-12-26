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

停止并移除本实例的容器和网络前，清除外部 COMPOSE_PROJECT_NAME 覆盖并核对当前目录及项目名。执行 `docker compose -f compose.yaml down`。镜像名记录在 compose.yaml，仅在确认无其他引用时移除该标签。保留 state、tls 和 compose.yaml，勿删除数据目录。state 含数据库、密钥和本机备份，必须配套保护。此候选不提供自动升级或数据清除。
