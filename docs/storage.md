# M1.4 存储与恢复

单机部署默认继续使用 SQLite。需要独立数据库时，服务端可选择 PostgreSQL。两者共用控制台、设备协议、资源键和监控任务。一个工作实例选择一种存储，一个状态目录只对应一个数据库。当前运行一个调度进程，不支持双写、在线切库或多个调度实例同时投递。

## 新建 PostgreSQL 实例

验证基线为 PostgreSQL 16。准备独立的空数据库，Pascal 专用登录角色需要连接数据库、创建并拥有 `pascal` 模式及其对象的权限。无需超级用户或创建其他数据库的权限。仅向该角色授予该库所需权限。首次接入会拒绝存在其他用户关系的库。

由部署系统在服务端准备私有状态目录和独立连接文件。Linux 目录权限为 0700，文件权限为 0600。连接文件只写一条 URL。用户名、口令和路径如包含保留字符要先按 URL 规则转义。示例中的地址、数据库、账户和口令均为占位值。

```text
postgresql://monitor:REPLACE_ME@db.example.invalid:5432/pascal?sslmode=verify-full&sslrootcert=%2Frun%2Fsecrets%2Fdb-ca.crt
```

- 默认校验证书链和主机名。仅数字回环地址允许显式 `sslmode=disable`。不接受多地址、重复参数、连接串中的会话选项或自定义搜索路径。
- 不把连接内容放入命令行、前端、Agent、日志、代码仓库或备份包。连接文件应独立于状态目录，客户端只传文件路径。
- 启动前按 [README](../README.md) 构建并嵌入控制台及 Agent。先在私有终端生成所有者激活文件，再运行服务，激活完成后安全清理该文件。

```sh
umask 077
pascal-server bootstrap -state /srv/pascal/state -postgres-file /run/secrets/pascal-db \
  -workspace studio -user admin > /srv/pascal/owner-code
pascal-server serve -state /srv/pascal/state -postgres-file /run/secrets/pascal-db \
  -listen 127.0.0.1:9443 -cert /run/secrets/server.crt -key /run/secrets/server.key
```

同一部署的 `recover-owner`、`invite`、`status`、`revoke` 和 `backup` 也需传入上述两个路径。首次创建时在状态目录写入 `postgres.id` 并绑定服务器端 `pascal_meta`。启动与后续连接均核对标识和版本。已有 SQLite 文件的目录不能绑定 PostgreSQL。已有 PostgreSQL 标识的目录漏传参数会拒绝打开。数据库故障时不自动切换存储。若首次提交结果不明，保留原库和状态目录核实绑定，勿删除标识强制重建。

## 数据契约

- v18 在 SQLite 与 PostgreSQL 新增 `discovery_desks`，按工作空间和成员隔离草稿，成员移除时级联清理。来源令牌使用服务端密钥与空间、用户和来源绑定加密。便携备份包含此表，恢复时需配套原有 `channels.key`。v17 旧库首次启动自动升级，不调整已有项目和检查。若必须退回 v17，先停止写入并备份，确认仅发生此次加表迁移后在事务中回调版本至 17，保留独立草稿表供再次升级。旧版不支持读取草稿或迁移该表，回退期间避免跨库恢复。
- v19 新增 `gap_states` 和 `gap_reads`，分别保存空间内盲区基线、待确认项、通知开关及成员已读版本。移除成员时级联清理已读位置。SQLite、PostgreSQL 与便携备份使用同一表清单。升级不调整已有检查或订阅。退回 v18 需停止服务并先备份新库，确认没有新增探针等需保留的新版操作。在事务内仅移除这两张新表并还原版本号，SQLite 使用 user_version，PostgreSQL 使用 pascal_meta。此操作会丢失盲区阅读状态与开关，历史采样保留。
- v17 新增 `project_environments` 和 `dismissed_dependencies`。SQLite 与 PostgreSQL 均从 v16 事务升级，按空间外键约束，加入便携备份。原有项目不自动配对，检查计划、历史、托管关联和 Agent 免迁移。创建环境与纠正依赖见[项目与环境](cross-source.md)。
- 回退先停止 Pascal 写入并保留当前一致备份。仅当两张新表均为空且数据库版本为 17 时，可在事务中移除这两张表并将 SQLite user_version 或 PostgreSQL pascal_meta.version 恢复为 16，校验完整性后启动旧版本。已有新数据时保留 v17 库，优先前向修复。禁止用发布前副本直接覆盖新增监控记录。

- SQLite 沿用原迁移链。PostgreSQL 在事务内创建等效的 v10 基线，再复用 v11 的生命周期表与在管资源视图。已存在的 v10 库升级后，原资源均为在管。失败则回滚，未来版本拒绝打开。
- v12 在资源与导入凭据上允许独立公网来源。网址的设备字段为空、快照版本为 NULL，独立资源键使用 `@web/` 前缀。其他设备必须有非空快照版本并通过空间、设备、版本组合外键。SQLite 在独占的启动连接中重建两表和索引，提交前检查外键并恢复连接约束。PostgreSQL 在事务中修改约束。表清单和列顺序保持不变，跨库演练检查网址资源和已确认凭据均可恢复。
- v13 增加 `http_assertions`，按空间与资源联合主键及外键保存期望状态码和公开匹配文本。旧检查没有断言，恢复默认或移除资源时删除对应行，归档保留。两种数据库共用建表语句，跨库清单在资源之后复制该表，无新增序列或触发器。v12 不能直接打开 v13，回退需配套旧程序与升级前备份。
- v16 将已确认的托管关联投影为[跨来源资源](cross-source.md)，两库按绑定 ID 在同一事务写资源、项目归属、检查计划和拓扑版本。沿用原表、序列、触发器及导出清单，不导入旧快照作为历史采样。旧程序不识别新版本，回退须保全 v16 的新增记录，再从 v15 备份和配套密钥恢复到独立目录。
- v15 新增 [任务回执](jobs.md) 表 `job_monitors` 与到期索引。两库按空间、资源外键关联，备份包含令牌摘要、到期时间和状态，无新增序列或触发器。恢复后原有上报凭据继续有效，须保护备份。回退到 v14 使用旧程序和迁移前的库及配套密钥，避免覆盖升级后新增数据。
- v14 新增 `hosted_apps`，两库按空间和平台身份唯一，引用同空间项目，随项目合并迁移。跨库导出包含加密授权和最近部署快照，无新增序列或触发器。恢复须配套 `channels.key`，回退 v13 使用升级前备份和旧程序。
- SQLite 在首次巡检或查询策略时按空间统计原始、外部探针、分钟、小时、每日五档行数。随后由[连接内的临时触发器](../internal/intake/sqlite_usage.go)在同一事务内增减，回滚同时撤销计数。重复采样被忽略、汇总只更新正文时均不增行。空间与汇总周期是不可变键。重连或恢复后首次使用重新计数，其他连接提交后也要重算。此时仍会读取历史索引。计算结果不进主库或备份，该优化不改变存储版本。参见 SQLite 的 [TEMP 触发器作用范围](https://www.sqlite.org/lang_createtrigger.html#temp_triggers_on_non_temp_tables) 和 [data_version](https://www.sqlite.org/pragma.html#pragma_data_version)。
- 资源按空间和逻辑身份唯一，项目成员关系、检查、设备凭据、探针租约、复扫与导入重放均受空间约束。归档及恢复语义见[资源生命周期](lifecycle.md)。
- PostgreSQL 通过事务级锁保护写入边界。不同设备可以并行上报，每台设备在事务中锁定对应的设备行。确认导入、切换策略或撤销授权等变更等待在途报告提交，并再次检查权限和版本。只读目录及历史查询使用一致快照。内部查询参数均独立传值。
- PostgreSQL 把设备成本、过期配对、历史拓扑版本、事件和投递清理保留在巡检事务中。原始、汇总和外部探针读数按工作空间另开可重复读事务，先按期限删除，再统计并裁减超限记录。过期和超额清理共用一致快照，均不持有设备上报所需的全局写锁。新到读数留给下一轮。每档汇总从该空间该档最早的桶起查，避免其他档的更早日期扩大扫描范围。
- 策略保存会递增空间版本。无论按期限还是按行数删除了采样，提交前均用 `FOR SHARE NOWAIT` 复核空间行。若版本已变或正在写入，回滚这个空间本轮的采样清理并在下一轮重试。其他空间独立处理。策略变更不能找回已经提交删除的数据。原理见 [PostgreSQL 行锁与可重复读](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS)。SQLite 的期限清理和行数限制仍在同一写事务中完成。
- 调度进程报告的磁盘余量指状态和备份目录所在文件系统。[采样容量](capacity.md)按不同引擎和精度计算，已计入基准索引开销。PostgreSQL 的 WAL、表膨胀及远端磁盘仍需单独观测。每日备份的空间保护按实际库大小计算。

## 在线备份和离线恢复

```sh
pascal-server backup -state /srv/pascal/state -postgres-file /run/secrets/pascal-db \
  -backup /srv/private-copies/snapshot
pascal-server restore -backup /srv/private-copies/snapshot -state /srv/pascal/rehearsal-sqlite
pascal-server restore -backup /srv/private-copies/snapshot -state /srv/pascal/rehearsal-postgres \
  -postgres-file /run/secrets/pascal-rehearsal-db
```

1. 备份目标为尚不存在的目录。SQLite 使用一致副本，PostgreSQL 在一次只读可重复读事务中按依赖顺序导出，游标每次最多读取 4,096 行。两种来源都生成 `intake.sqlite`、`channels.key`、可选的 `notifications.json` 和 `sha256.json`。不导出数据库登录凭据和原库标识。备份仍含账户、设备及加密通知配置，必须按敏感数据保护。
2. 恢复目标目录必须不存在。默认恢复到 SQLite。带 `-postgres-file` 时，先独立校验摘要、外键、数据库完整性和通知密钥，再向一个全新的专用库事务导入并校正序列。每批 `COPY` 最多提交给服务器 4,096 行。各批共用一个事务，提交前为采样和汇总表执行 `ANALYZE`，让恢复后的首次保留期检查使用新统计信息。后续批次失败时整次建库和导入一起回滚。新目录会绑定新库。恢复命令不启动探测、通知和维护任务。
3. 演练时务必隔离网络、设备和真实收件人。恢复数据可能含有效会话、设备凭据摘要、待处理任务和投递记录。用离线查询比对设备、拓扑版本、事件原文、采样、归档、审计和渠道可解密性，防止两个实例消费同一份任务。
4. 真实切换前停止旧实例写入，保留原库、原状态目录、密钥、配置、对应二进制和最后一致快照。迁移到另一种存储也走备份和新目录恢复。回退前停止新实例，单独保全切换后的写入，再恢复原版本及配套状态。旧版 v10、v11 程序不能直接打开 v12，切换后的写入需要另行核对。每日保留规则见[运行可靠性](reliability.md)。

## 切换前后的离线增量核对

使用新版服务端的 `compare` 子命令。两个输入都必须是可信的完整 Pascal 备份目录。准备一个专用 0700 空目录，预留两份解压副本、迁移和 SQLite 日志所需空间。不得把数据库连接串、生产状态目录或正在写入的文件当作输入。

```sh
pascal-server compare -state /srv/private-compare \
  -backup /srv/private-copies/frozen -against /srv/private-copies/restored
```

- 先在私有临时目录分别执行原有恢复校验与版本迁移，再只读核对同版便携表。以第一份为基准，按各表完整主键比较第二份的新增、删除和内容变动。跨工作空间的同名项目不会互相覆盖。主键变化视为删除和新增。只返回表名、行数、渠道密钥与通知文件是否有变，不输出行值、凭据或业务正文。
- 退出 0 表示所比内容一致。退出 2 表示两份可读但有差异，查看 Changes 中的 Added、Removed、Changed 及 KeyChanged、NotificationsChanged。退出 1 表示未完成有效核对，排查权限、清单、完整性、主键和表结构。即使是会话、审计或采样变化也不静默忽略。
- 命令比较两个时间点的净变化。期间的先增后删、先改后还原、序列位置、索引及外部 databases.json、证书、PostgreSQL 连接文件均需另行核对。命令不访问在用服务，不自动补写、合并或切换。正常退出清理临时目录，异常中断后应检查是否仍有受保护的 .compare- 目录。

### PostgreSQL 跨版本操作顺序

1. 停止原调度和写入并冻结管理入口，用原程序生成最后备份。保留旧程序、旧连接文件、状态目录、原库和回退记录。第一次在线备份与最后备份之间有增量时使用最后备份。旧库保持停止写入。
2. 在空白 PostgreSQL 数据库和全新目录中使用新版 restore，连接文件单独提供。用新版 backup 对目标离线回读，和停写快照 compare。核对通过再启动调度。不得启动两个指向相同渠道和设备的调度实例。
3. 用原账号检查工作空间、项目、事件、设备及最新回执。回退前再次停写并保存新版快照，核对增量。若已新增资源、撤销账号、执行任务或发出通知，须先解决差异，优先前向修复。禁止把旧程序指向已迁移的数据库。回退只可重启保留的原库和原状态，独有写入保留在各自的库中。
4. 2026-12-28 在 SERVERHOST 使用 [隔离启动脚本](../tests/postgres-cutover.sh)和[场景脚本](../tests/postgres-cutover.py)。运行前需私有 0700 目录，放置经摘要核验的 Linux amd64 服务端 old（v16，52ad73c887b32b05）、new（v17，7c576ae64cdacbbf）和两个脚本。预备本地 postgres:16-alpine、postgres:17-alpine 和 python:3.12-slim-bookworm 镜像，以 root 在该目录执行 `bash postgres-cutover.sh`。两个临时数据库只监听隔离网络内的回环地址，业务连接使用非超级用户，数据存放于临时内存盘。
5. PostgreSQL 16.16 到 17.12 的停写核对、17.12 到 SQLite 及 SQLite 再到新建 17.12 库的回读均为 42 表一致。旧库活动任务告警在新库保持相同事件编号，原令牌上报成功后恢复。新增环境与重命名分别识别。回切旧库并另写项目后，项目表相对新版新增、删除和修改各一条。再次登录独立恢复库确认新版状态仍在。本次刻意在隔离环境制造并保留两侧差异，不代表生产增量已自动合并。

## 隔离测试

[双库实测记录](archive/2026-12-29/m14-validation.md)包含 TLS、在线备份时并发写入、跨库恢复与 20、50、100 个设备身份的负载数据。

`go test ./...` 默认跑 SQLite。启用 PostgreSQL 的测试进程只接受一次性本机实例，环境变量 `PASCAL_TEST_PG` 取值格式为 `postgres://pmtest:REPLACE_ME@127.0.0.1:PORT/postgres?sslmode=disable`，由测试工具通过进程环境提供。此处专用的测试角色需要在该临时实例内建库。用例创建随机 `pascal_test_*` 库，退出时只删除自己创建的数据库。勿传正式连接。

```powershell
go test ./... -count=1 -timeout=12m
go test ./internal/intake -run 'Test(Postgres|DailyBackup|Lifecycle|Dormant|Concurrent)' -count=1
```

在该临时实例上运行 `go test ./internal/intake -run '^TestPostgresPortableBackup$' -count=1`，分别将 SQLite 和 PostgreSQL 的快照恢复到全新 PostgreSQL 库。使用恢复后的所有者重新登录，写入任务失败、重复回执、确认和成功，再备份至全新 SQLite 目录复查。两份恢复结果须保留同一条已恢复事件、确认记录、两条读数及两条尚未尝试的通知，原库与旁路副本未发生这些写入。测试不启动通知或维护执行器。

可选的 `PASCAL_FLEET_SCALE=1` 与 `PASCAL_BROWSER=1` 运行规模和浏览器用例，前提见[复扫验证](rescan.md)。数据库用例也覆盖迁移冲突回滚、并发登录和授权、重连时库标识变化、不同空间同名资源、归档后历史、跨库备份回读及错误的通知密钥。
