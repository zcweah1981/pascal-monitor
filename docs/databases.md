# M1.5.4 数据服务检查

从「安装与集成 → 托管应用与数据库 → 连接平台」进入。先创建 Pascal 项目，预览检查结果后确认关联。管理员和所有者可以接入或断开，只读成员在项目概览查看最近一次证据。演示原型在 `/?view=install`，不接收真实密钥。

## Supabase 两种授权

- 公开 API 模式填写标准项目网址和 [Publishable Key](https://supabase.com/docs/guides/getting-started/api-keys)。只接受 `sb_publishable_` 前缀。固定请求 Auth 健康路径和 REST 根路径，只读 HTTP 状态码。REST 根路径可能限制匿名访问，401 或 403 不代表业务请求失败。未检查表、行级权限、备份或 SQL。
- 管理 API 模式使用有权读取目标项目及服务健康的管理令牌，Project Ref 可选。通过 [Management API](https://supabase.com/docs/reference/api/v1-get-services-health) 列项目并查询 rest 和 db 的 status。只访问固定域名，不跟随重定向。管理令牌可能自带其他权限，应使用独立最小权限身份。
- 需要验证实际数据库连接时，另行授权 PostgreSQL 直连，绑定到同一个 Pascal 项目。三种证据独立展示。不得用 service_role 或数据库管理员密码替代公开密钥。

## 数据库直连

由实例运维将目标配置在服务端状态目录的 `databases.json`，目录仅服务账号可访问，文件权限 0600，Windows 需限制 ACL。生产使用可验证的 TLS 和最小权限专用账号。配置示意如下，替换示例后再使用。

```json
[
  {
    "Space": "工作空间内部标识",
    "Name": "文档数据库",
    "Engine": "postgres",
    "Host": "db.example.org",
    "Port": 5432,
    "Database": "docs",
    "User": "monitor_reader",
    "Password": "在服务器本地配置"
  }
]
```

服务端按空间过滤，浏览器只能选预先登记的对象。文件含敏感信息，单独保管和恢复，不提交、不加入镜像。只更换密码不改变关联，改主机、账号、名称或端口须重新确认。断开后停止当前关联的轮询，需运维在源端撤销不再使用的账号。只有独立临时网络允许显式设置 Plaintext 为 true。禁止把任意外部目标或查询语句透传给服务端。

| Engine | 基础检查 | 可选指标与证据范围 |
| --- | --- | --- |
| postgres | 登录指定库、SELECT 1 | pg_stat_database 当前库连接数，pg_database_size 当前库大小 |
| mysql | 登录指定库、SELECT 1 | SHOW GLOBAL STATUS 的 Threads_connected 为实例值，容量未知 |
| redis | 使用 ACL 用户连接并 PING，再测 PING | INFO clients 和 memory 的连接数与已用内存，无需业务键权限 |

固定检查不读取表内容、业务 SQL 或缓存键。耗时为服务端到目标的实测值，包含网络开销。Redis 首次耗时含握手及首次 PING。缺少可选指标时显示未知，不据此判定查询失败。备份恢复能力需另行验证。

## 接口与判断

复用[托管应用接口](hosting.md)与 v14 关联表。新增 provider 为 supabase_public、supabase、database。公开模式的 Scope 是由网址提取的项目标识，Token 是公开密钥。直连的 Scope 和 Token 均为空。列表阶段不连接数据库，预览和确认均重新检查。历史客户端不识别新来源时应同步更新控制台。

Snapshot.Health 记录对应来源的状态、耗时和汇总数值。约 5 分钟刷新，保留最近快照。上游权限失效或配置消失后需重新关联。故障定位以关联项目为可能影响范围，独立网址读数可用于对照，不推断整站不可用。该版本不生成数据库专属告警或长期性能曲线。

## 2026-12-23 验证记录

实现 `dd81249`，SIGN 镜像 `9e5d708edd3ef11b`。控制台和 SERVERHOST-TEST 运行同一份程序。公网入口在 1440、1280 和 390 宽度完成登录页检查，JS、CSS 与构建结果一致，未登录管理请求均被拒绝。正式空间未写入测试数据。

部署前后分别在测试机临时实例走浏览器流程。首次激活、创建项目、验证授权、预览、确认、刷新、断开全部 4 项，第二轮复用临时项目。数据库故障只在隔离容器的专用账号上演练，通过重新预览核对变化与恢复。未等待整轮定时采样。

| 验证项 | 正常与异常证据 |
| --- | --- |
| Supabase 公开 API | Auth 200，REST 根路径 401，呈现访问受限。当时管理 API 仅验证模拟响应。M1.5.5 使用补充的管理令牌通过独立工作空间列举、预览和确认，REST 和数据库服务均为 ACTIVE_HEALTHY。两个授权对应不同项目，仍缺同项目直连和真实撤权证据 |
| PostgreSQL 17 | 连接与查询成功，读取 1 个连接和 7771827 字节。取消 LOGIN 后授权被拒，恢复后查询成功 |
| MySQL 8.4 | 专用测试身份在 information_schema 执行 SELECT 1，读到 1 个连接。原版本锁定账号显示连接失败，解锁后恢复。新版本判定见下文 |
| Redis 7 | PING 与 INFO 成功。取消 INFO 后两项指标未知，取消 PING 后连接正常、查询被拒，恢复后读数重新出现 |

A05 部分通过。自建实例在独立临时网络内验证，未验证生产 CA 与 Supabase 数据库网络，也未在用户项目上撤销真实平台密钥。

Supabase 公开探测遇到 HTTP 429 时按[平台限流](hosting.md)处理，Auth 已限流时跳过本轮 REST 请求。不会用限流响应认定数据库故障，也不会用不完整结果覆盖上次成功记录。

### MySQL 登录诊断

托管接口沿用 v1。按 [MySQL 错误编号](https://dev.mysql.com/doc/mysql-errors/8.4/en/server-error-reference.html)区分管理员锁定（3118，LOCKED）、临时锁定（3955，TEMP_LOCKED）、密码过期（1862，PASSWORD_EXPIRED）和授权被拒（1044、1045，DENIED）。其他连接失败保留 FAILED，不按错误正文猜测原因。旧控制台对新增状态显示未知，整体仍为 DEGRADED，升级时同步替换控制台。

连接未成功时查询与容量未知。先请数据库管理员核对专用账号，在接入中心重新预览，核对项目下独立网站检测。不要据此推断数据库进程已停止或重启服务。监控不会自动解锁或修改凭据。
