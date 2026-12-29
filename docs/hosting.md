# M1.5.3 托管应用接入

[正式控制台](https://www.biztint.com/) · [浅色授权](design/qa/hosted-light.png) · [深色预览](design/qa/hosted-dark.png) · [A04 验收](acceptance.md)

## 用户路径

控制台 v1 的交互式授权、预览、确认和更新遇到请求超时可返回 `Hosted.Issue=timeout`。没有核实权限时先重试，401、403 仍提示核对权限。旧版客户端可按未知读取错误处理。定时同步继续使用原有不可用状态，不把超时当作撤权，不改变已有检查策略。

1. 所有者或管理员在「安装与集成 → 连接来源」点击「连接云平台」或「连接 DNS」，无需预建 Pascal 项目。本地原型在 `/?view=install`，无需提供真实令牌，演示预览失败与网站仍可访问并存。
2. 在供应商创建限时、最小范围的 API 令牌。只在正式控制台的 HTTPS 表单输入，不发给客服或聊天助手。当前支持令牌授权，未开放 OAuth。Pascal 只调用读取接口，无法保证用户提供的令牌本身没有写权限。
3. 验证授权并选择区域，或平台项目及环境。读取结果后选择业务归属，可勾选公网入口一起预览和确认。每个环境分别确认。目录变化时返回上一步重新预览。
4. 在项目概览或接入中心展开关联。同项目下相同主机名的网址可查看独立读数。未关联时点「接入网址」，核对路径，预览并确认后才创建[公网检查](website.md)。部署失败和网站不可用分开判断。
5. 已关联项目更换令牌时，在「安装与集成 → 已连接来源 → 已连接平台与授权管理」展开原关联，选择「更新授权」，填入新令牌并点「验证并更新授权」。同一令牌被多个环境使用时逐项更新。确认所有引用都已更新后，由凭据所有者决定何时在供应商处注销旧令牌。平台、账号范围、环境、项目、资源键和依赖保持原样。数据库直连仍由运维修改服务端配置。
6. v16 会把关联加入[项目拓扑](cross-source.md)，可共享到其他项目。断开将归档该节点并移除所有关联依赖。在接入中心逐项断开，删除该关联及本地在用凭据，保留公网检查。备份在保留期内可能仍含密文。彻底撤销须到平台注销原令牌，注意同一令牌的其他使用方。

| 平台及说明 | 表单范围 | 读取内容与限制 |
| --- | --- | --- |
| [Vercel](https://vercel.com/docs/accounts/access-tokens) | 团队填 Team ID，个人可留空 | 项目、生产或预览部署、已验证生产域名。排除自定义环境 |
| [Railway · 单环境](https://docs.railway.com/integrations/api) | 项目的 Project ID 与指定环境的 Project Token | 只列出令牌绑定环境。该令牌可能拥有写权限，Pascal 仅使用固定查询。需要最小只读权限时优先使用 Viewer 账号 |
| [Railway](https://docs.railway.com/integrations/api) | Viewer 账号或工作空间 API Token，Project ID 可选 | GraphQL 查询服务、实际环境、最近部署和域名。Project ID 仅过滤结果。单环境令牌使用下方入口 |
| [Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/api/) | Account ID，Cloudflare Pages Read | 生产和预览环境分别读取 |
| [Cloudflare Workers](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/methods/list/) | Account ID，Workers Scripts Read | 当前流量部署与自定义域名，无独立预览环境推断 |
| [Cloudflare DNS](https://developers.cloudflare.com/api/dns/records/methods/list/) | Zone ID，Zone Read 与 DNS Read | 前 100 条记录中的 A、AAAA、CNAME 主机名 |
| [DigitalOcean DNS](https://docs.digitalocean.com/reference/api/reference/domain-records/) | 托管区域域名，domain:read | 前 200 条记录中的 A、AAAA、CNAME，最多 100 个不同主机名。仅通过接口模拟测试，待真账号验收 |

## 接口和数据保护

单环境接入时，在 Railway 项目设置创建指定环境的独立令牌。选择「Railway · 单环境」，填写 Project ID 和令牌。核对项目、服务和环境后再确认。撤权后 Pascal 保留上次成功证据，当前状态未知，停止轮询并产生独立授权事件。恢复时在原关联使用同一项目和环境的新令牌。更新授权不能证明之前的部署故障也已恢复。独立网址继续检查。

沿用控制台 v1 的会话、工作空间和 POST 请求。只读成员通过 catalog 的 hosted 查看结果。旧客户端可以忽略新增字段。管理接口均要求所有者或管理员，服务端在平台调用后复核身份。

- `hosted-list` 接收 space 和 access（Provider、Scope、Token），返回 Hosted.Choices。Provider 为 vercel、railway、pages、workers 或 dns。Railway 的 Scope 使用 `project:<项目 ID>` 时仅发 Project-Access-Token，先核对 projectToken 的项目和环境，再查服务实例。普通 ID 或空值仍用 Bearer。服务端只对单环境令牌的确切撤权错误、HTTP 401/403 或明确拒绝码判定 denied，普通内部错误不等于撤权。旧服务端不支持新格式。
- `hosted-preview` 追加 target（平台服务或项目标识）、operation（环境），无需 name，返回 Hosted.Snapshot 和 Hosted.Digest。列举和预览不保存令牌。
- `hosted-bind` 提交 generation、digest 和已有项目 name 或新业务 title。可附加 web-preview 返回的 previewId，在同一事务中确认平台和选定 HTTPS 入口。旧版仅绑定已有项目的请求仍兼容。重新核对角色、授权范围、部署和域名，目录过期、域名变化、入口不匹配或重复关联返回 409，整批回滚。按工作空间、平台、远端项目、对象和环境去重。每空间最多 50 个关联。使用 channels.key 加密并绑定空间与关联 ID。与数据库配套保护和恢复。
- `hosted-renew` 传 space、name（Pascal 项目标识）、target（关联 ID）、generation 和 access（仅 Provider、Token）。旧客户端不调用。服务端从已有密文和快照解析范围、对象及环境，重新列举并读取，提交前复核角色和目录版本。授权或读取失败时原记录保持不变。公开 Supabase 要求 Auth 与 REST 均通过。成功后仅替换本关联的加密凭据和最新证据，追加审计并恢复轮询。监控点沿用原采样间隔，不强制提前关闭告警。供应商端权限没有变化。
- `hosted-revoke` 传 space、target（关联 ID）与 name（Pascal 项目标识）。在途请求返回不会重新插入已删除的关联。
- 请求错误包括格式 400、未登录 401、权限不足 403、冲突 409。平台读取问题检查 Hosted.Issue，拒绝或对象消失停止轮询，原对象恢复可见后可更新授权；换成不同对象时需单独接入。网络异常保留上次证据，约每 5 分钟重试。收到 HTTP 429 或已识别的 GraphQL 限流错误时，当前关联立即标记证据过期，保留最后成功时间，自动轮询从本次尝试起至少间隔 15 分钟，重启后仍生效。成功后恢复 5 分钟周期。调度积压可能推迟实际执行。未出现读取错误但超过 10 分钟无新数据也会标记过期。限制单次响应 4 MiB、选择项 500、每项域名 100，分页接口只取首批，不能据此推断资源已删除。

## 2026-12-23 隔离验证

代码 `27c48c4`，SIGN 镜像 `354eddd2d5528d0c`。SQLite v13 → v14、备份恢复和切回旧版配套备份在禁网副本演练。PostgreSQL 16 隔离测试覆盖加密关联跨库恢复。公网三种宽度登录页、静态文件比对和未登录接口拒绝通过。正式空间未保存测试关联。

SERVERHOST-TEST 使用同版本临时容器、内存状态目录与回环隧道。浏览器从激活、建项目到连续授权、刷新和逐项断开。Vercel 生产和预览均 READY，分别读到 4 和 1 个域名。Railway 一个环境两个服务均 SUCCESS，分别 0 和 1 个域名。Cloudflare DNS 读到 27 个主机名。刷新保留 5 项，从 DNS 进入网址预览并确认 www.biztint.com/ready，首次 HTTP 200。断开 5 项后关联归零，3 项检查保留，47 秒后再次采样 HTTP 200。

2026-12-26 在 SERVERHOST-TEST 只读查询指定 Vercel 项目，最近 100 条中生产 90 条含 2 次 ERROR，预览 10 条含 3 次 ERROR，最新均 READY。测试 TestDeploymentFailureRuns 分别取两种状态片段，使用合成时间、项目名及部署标识，每轮只让一个环境变化。生产两次间隔失败形成两个事件，预览连续三次失败只形成一个事件，各自恢复，另一环境未误报。该测试不能证明平台上每次短暂失败均会被五分钟轮询捕获。

### 临时项目实测

2026-12-26 在授权工作空间另建临时 Vercel 与 Railway 项目，使用 SERVERHOST-TEST 隔离控制台。Vercel 生产与预览均先部署成功，只使预览构建退出失败。Railway 仅在临时 preview 部署独立服务，用不存在的健康检查路径使部署失败。正式轮询分别捕获 ERROR 与 FAILED，两个事件分别确认后再次部署成功，Chrome 回放定位到各自失败的部署。Vercel 生产实例未变，公网检查连续 13 次返回 200。Railway 验证的是部署健康检查失败，未把它视为所有业务请求中断。

在另两个空库分别验证 Vercel 项目限定令牌自然过期和 Railway 单环境令牌由平台撤销。授权事件规则为 `authorization`，不合并到部署失败事件。确认后更新原关联，检查资源键、告警和恢复收件。Railway 只对项目令牌模式的 `INTERNAL_SERVER_ERROR` 加精确消息 `Project Token not found` 作撤权判断，不持久化错误正文。项目授权、API 令牌均由服务器处理，产品不调用平台部署、撤权或删除接口。旧版回退前先处理新接入的单环境关联，旧版不能解析新范围。

A04 仍缺 Cloudflare Pages 权限与 Workers 实例、各平台限流和长周期轮询实证。已有 Cloudflare、Supabase 配置仅用于读取，与临时应用无真实流量依赖。

### 前端到数据库的运行时故障

2026-12-26 使用两个新建的隔离项目。Vercel 静态首页请求同源 `/api/report`，经重写转发到 Railway 的 Python API，再通过 Railway 私网向独立 PostgreSQL 16 发起只读事务，对 1 至 7 求和。仅返回固定格式的汇总或不可用提示。Pascal 分别绑定 Vercel 生产环境与 Railway 服务，确认首页、转发路径和 API 直连，后两项设为 HTTP 200 且包含 `weekly-total-28`。部署与请求分别监控。

1. 三项首次正常后，在隔离 API 的查询中改用不存在的数据库函数。进程仍能接收请求。部署状态显示就绪，采样频率低于网站检测，不能据此推断每一秒的部署状态。
2. 两条请求分别返回 503，首页 200。两条事件归为一组，分别确认。恢复正确查询后两条事件均持续 121 秒并关闭，两个内容断言重新通过。
3. 从本地及 SERVERHOST-TEST 复查两条路径的内容。Vercel 请求标识分别以 sfo、cle1 开头，只证明本次走过不同边缘节点。解除平台关联后，三个网址保留独立读数，Chrome 仍可回放原 503 和影响面。

该链路验证生产服务处理请求时的 SQL 故障。临时应用使用平台分配域名及私网 PostgreSQL，不涉及已有 Cloudflare 域名、Supabase 实例或业务数据。与独立工作室的跨机 PostgreSQL 测试分别计证。

### Cloudflare 子域名与 Supabase 登录依赖

2026-12-26 在空白项目 CloudLogin 接入独立首页和登录路径，按实际调用方向确认四段依赖。Cloudflare 只管理临时子域名的 DNS，未代理流量。Railway 部署临时入口，登录路径读取 Supabase Auth 公开的 OpenID Connect 发现文档并校验签发方及授权端点。控制台按公开项目地址对应的项目标识关联 Supabase 管理 API，另关联实际 Cloudflare 区域和 Railway 生产服务。Cloudflare 读取配置后仍显示未知，另看 DNS 与 HTTPS 实测结果。

首次应用误将授权路径写作 `/authorize`，实际文档给出 `/oauth/authorize`，导致登录路径 503。更正后事件在 182 秒关闭。第二次仅将临时应用的发现请求改为不存在的路径，随后还原。首页一直正常，登录故障在 61 秒后关闭。两次均为应用配置故障，未变更 Supabase 项目。未提交用户登录、读取业务表或制造供应商停服。

| UTC 测试时间 | 美西 us-west2 首页 / 登录 | 欧洲西部 europe-west4-drams3a 首页 / 登录 |
| --- | --- | --- |
| 15:49:11 | 200 / 200 | 200 / 200 |
| 15:49:28 | 200 / 503 | 200 / 503 |
| 15:50:20 | 200 / 200 | 200 / 200 |

两个临时检查服务只接受固定目标。首次配置后读取运行实例的地区发现都在美东，排除该轮。通过 [Railway 多地区配置](https://docs.railway.com/config-as-code/reference) 指定各自单副本，并逐次检查运行时地区和响应正文。SERVERHOST-TEST 的正式网站监控也记录到 200、503 和恢复。这是两个云区域的应用层对照，未把临时检查服务当作已配对的 Pascal 探针或多物理主机 Agent。

Vercel 临时项目要求父域验证，本轮未写入父域记录。改用 [Railway 自定义域名](https://docs.railway.com/integrations/api/manage-domains)，仅在本轮子域名及其验证名称写入 CNAME、TXT。解除三个关联后两条网址仍正常。清理核对项目归属、记录名称、值和标注，再删除本轮记录和项目。

### 2026-12-27 Cloudflare 权限复查

| 操作 | 实际结果 | 可判定的范围 |
| --- | --- | --- |
| Pages 项目列表 | HTTP 403，10000 | Pascal 返回 denied，不能判定账号没有项目 |
| Workers 脚本列表 | HTTP 200，空数组 | Pascal 无候选，不代表域名及部署接口可读 |
| Workers 指定测试名的部署、域名 | HTTP 403 | 未验证真实运行版本和自定义域名 |
| 运维侧尝试上传仅返回静态内容的独立测试脚本 | HTTP 403 | 未创建脚本，未添加路由 |

接入时使用对应账号的 Pages Read 和 Workers Scripts Read，分别核对列表及详情的实际响应。需要账号中存在独立测试项目和脚本。新建测试资源的编辑权限不应交给 Pascal。已增加 TestCloudflarePartialAccess，模拟脚本部署可读但域名被拒绝的情况，不能抵扣真实联调。要求见 [Pages REST API](https://developers.cloudflare.com/pages/configuration/api/) 和 [Workers 部署列表](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/methods/list/)。

## 2026-12-27 连续刷新与重启验证

SERVERHOST-TEST 独立空间，使用 SIGN 同摘要服务。只读关联指定 Vercel 项目生产环境、Railway 两项生产服务、同一 Supabase 项目的管理 API 和公开接口。账号、域名、项目标识和表名不入库到验收文档。首检后保持正式轮询，第二轮后重启隔离控制台进程，第三轮核对相同关联 ID、成功时间、样本和通知。停止条件为五个关联均有重启后首次读数。

| 来源 | 首检与三次刷新，Unix 秒 | 末次状态 |
| --- | --- | --- |
| Vercel | 1798308831 / 1798309133 / 1798309436 / 1798309740 | READY |
| Railway 服务一 | 1798308850 / 1798309153 / 1798309456 / 1798309760 | SUCCESS |
| Railway 服务二 | 1798308851 / 1798309154 / 1798309457 / 1798309760 | SUCCESS |
| Supabase 管理 | 1798308830 / 1798309131 / 1798309434 / 1798309738 | HEALTHY |
| Supabase 公开 | 1798308830 / 1798309132 / 1798309435 / 1798309739 | HEALTHY |

首检到末次每项 908–910 秒，间隔 301–304 秒。没有重复样本或关联丢失。额外接入的公开发现网址末次 HTTP 200。未通过大量请求诱发供应商限流。TestHostedIndependentPolling 在 SQLite 与 PostgreSQL 17 使用模拟时钟和 Vercel 测试响应，核对生产环境 429 后退避 900 秒、预览继续检查、同一时刻重复调用不新增采样，再推进 288 轮，两个关联共 576 条新增样本。该测试不折算为真实 24 小时运行。

## 2026-12-27 五关联真实持续采样（已结束）

SERVERHOST-TEST 单次隔离进程 `pm-day-92af`，固定程序 `b1f043939e65f14c`。北京时间 02:37:46–02:37:50 首检，Vercel、两个 Railway 环境、Supabase 管理和公开接口各自累计，未拼接其他试验。前四轮 20 条，最大间隔 304 秒。Railway 第二环境在 1798310573 返回 BUILDING，前后 SUCCESS，记录为部署中，其余 19 条正常。采样连续性与应用健康分别复核。

启动时约定在测试机只读查看 `/var/tmp/pm-day-92af/out/result.json`。逐项核对 first、last、gap、count、ok 和 issue。五项首末真实采样跨度均 ≥86400 秒才算覆盖一天，最长间隔 >330 秒、有异常状态或关联问题会进入 review。

单进程最长 25 小时，工作内存盘余量低于 24 MiB、宿主盘低于 3072 MiB 或启动 600 秒后缺少关联则提前结束。无定时任务、无公开端口。容器退出自动回收，凭据和数据库随内存盘释放。12 月 28 日复核容器已退出，保留脱敏结果以供复核。

| 关联 | 首末跨度（秒） | 最大间隔（秒） | 正常 / 总样本 |
| --- | ---: | ---: | ---: |
| Railway 环境一 | 86450 | 304 | 285 / 287 |
| Railway 环境二 | 86460 | 304 | 286 / 287 |
| Supabase 管理 | 86464 | 306 | 287 / 287 |
| Supabase 公开 | 86457 | 304 | 287 / 287 |
| Vercel | 86456 | 304 | 286 / 287 |

总运行 86483 秒，五项 issue 均为 false。已达到逐项 24 小时覆盖标准。1435 条中 1431 条正常，4 条非正常均在前次[只读复核](delivery.md)中记录为部署中，结果保留 review。该窗口仅归属上方固定版本，不能作为后续候选的连续运行证据。
