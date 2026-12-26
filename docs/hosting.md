# M1.5.3 托管应用接入

[正式控制台](https://www.biztint.com/) · [浅色授权](design/qa/hosted-light.png) · [深色预览](design/qa/hosted-dark.png) · [A04 验收](acceptance.md)

## 用户路径

1. 所有者或管理员在「安装与集成」创建或选择已有的 Pascal 项目，展开「托管应用 → 连接平台」。本地原型在 `/?view=install`，无需提供真实令牌，演示预览失败与网站仍可访问并存。
2. 在供应商创建限时、最小范围的 API 令牌。只在正式控制台的 HTTPS 表单输入，不发给客服或聊天助手。当前支持令牌授权，未开放 OAuth。Pascal 只调用读取接口，无法保证用户提供的令牌本身没有写权限。
3. 验证授权，选择平台项目或服务、环境、Pascal 项目。预览部署、时间、域名后再确认关联。每个环境分别确认。目录变化时返回上一步重新预览。
4. 在项目概览或接入中心展开关联。同项目下相同主机名的网址可查看独立读数。未关联时点「接入网址」，核对路径，预览并确认后才创建[公网检查](website.md)。部署失败和网站不可用分开判断。
5. 已关联项目更换令牌时，在「安装与集成 → 托管应用与数据库」展开原关联，选择「更新授权」，填入新令牌并点「验证并更新授权」。同一令牌被多个环境使用时逐项更新。确认所有引用都已更新后，由凭据所有者决定何时在供应商处注销旧令牌。平台、账号范围、环境、项目、资源键和依赖保持原样。数据库直连仍由运维修改服务端配置。
6. v16 会把关联加入[项目拓扑](cross-source.md)，可共享到其他项目。断开将归档该节点并移除所有关联依赖。在接入中心逐项断开，删除该关联及本地在用凭据，保留公网检查。备份在保留期内可能仍含密文。彻底撤销须到平台注销原令牌，注意同一令牌的其他使用方。

| 平台及说明 | 表单范围 | 读取内容与限制 |
| --- | --- | --- |
| [Vercel](https://vercel.com/docs/accounts/access-tokens) | 团队填 Team ID，个人可留空 | 项目、生产或预览部署、已验证生产域名。排除自定义环境 |
| [Railway](https://docs.railway.com/integrations/api) | Viewer 账号或工作空间 API Token，Project ID 可选 | GraphQL 查询服务、实际环境、最近部署和域名。Project ID 仅过滤结果，单环境 Project Token 不适用 |
| [Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/api/) | Account ID，Cloudflare Pages Read | 生产和预览环境分别读取 |
| [Cloudflare Workers](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/methods/list/) | Account ID，Workers Scripts Read | 当前流量部署与自定义域名，无独立预览环境推断 |
| [Cloudflare DNS](https://developers.cloudflare.com/api/dns/records/methods/list/) | Zone ID，Zone Read 与 DNS Read | A、AAAA、CNAME 主机名，不把 DNS 当作部署证据 |

## 接口和数据保护

沿用控制台 v1 的会话、工作空间和 POST 请求。只读成员通过 catalog 的 hosted 查看结果。旧客户端可以忽略新增字段。管理接口均要求所有者或管理员，服务端在平台调用后复核身份。

- `hosted-list` 接收 space 和 access（Provider、Scope、Token），返回 Hosted.Choices。Provider 为 vercel、railway、pages、workers 或 dns。
- `hosted-preview` 追加 target（平台服务或项目标识）、operation（环境）和 name（Pascal 项目标识），返回 Hosted.Snapshot。列举和预览不保存令牌。
- `hosted-bind` 追加预览时的 generation，重新查询授权范围和部署。按工作空间、平台、远端项目、对象和环境去重。每空间最多 50 个关联。使用 channels.key 加密并绑定空间与关联 ID。与数据库配套保护和恢复。
- `hosted-renew` 传 space、name（Pascal 项目标识）、target（关联 ID）、generation 和 access（仅 Provider、Token）。旧客户端不调用。服务端从已有密文和快照解析范围、对象及环境，重新列举并读取，提交前复核角色和目录版本。授权或读取失败时原记录保持不变。公开 Supabase 要求 Auth 与 REST 均通过。成功后仅替换本关联的加密凭据和最新证据，追加审计并恢复轮询。监控点沿用原采样间隔，不强制提前关闭告警。供应商端权限没有变化。
- `hosted-revoke` 传 space、target（关联 ID）与 name（Pascal 项目标识）。在途请求返回不会重新插入已删除的关联。
- 请求错误包括格式 400、未登录 401、权限不足 403、冲突 409。平台读取问题检查 Hosted.Issue，拒绝或对象消失停止轮询，原对象恢复可见后可更新授权；换成不同对象时需单独接入。网络异常保留上次证据，约每 5 分钟重试。收到 HTTP 429 或已识别的 GraphQL 限流错误时，当前关联立即标记证据过期，保留最后成功时间，自动轮询从本次尝试起至少间隔 15 分钟，重启后仍生效。成功后恢复 5 分钟周期。调度积压可能推迟实际执行。未出现读取错误但超过 10 分钟无新数据也会标记过期。限制单次响应 4 MiB、选择项 500、每项域名 100，分页接口只取首批，不能据此推断资源已删除。

## 2026-12-23 隔离验证

代码 `27c48c4`，SIGN 镜像 `354eddd2d5528d0c`。SQLite v13 → v14、备份恢复和切回旧版配套备份在禁网副本演练。PostgreSQL 16 隔离测试覆盖加密关联跨库恢复。公网三种宽度登录页、静态文件比对和未登录接口拒绝通过。正式空间未保存测试关联。

SERVERHOST-TEST 使用同版本临时容器、内存状态目录与回环隧道。浏览器从激活、建项目到连续授权、刷新和逐项断开。Vercel 生产和预览均 READY，分别读到 4 和 1 个域名。Railway 一个环境两个服务均 SUCCESS，分别 0 和 1 个域名。Cloudflare DNS 读到 27 个主机名。刷新保留 5 项，从 DNS 进入网址预览并确认 www.biztint.com/ready，首次 HTTP 200。断开 5 项后关联归零，3 项检查保留，47 秒后再次采样 HTTP 200。

2026-12-26 在 SERVERHOST-TEST 只读查询指定 Vercel 项目，最近 100 条中生产 90 条含 2 次 ERROR，预览 10 条含 3 次 ERROR，最新均 READY。测试 TestDeploymentFailureRuns 分别取两种状态片段，使用合成时间、项目名及部署标识，每轮只让一个环境变化。生产两次间隔失败形成两个事件，预览连续三次失败只形成一个事件，各自恢复，另一环境未误报。该测试不能证明平台上每次短暂失败均会被五分钟轮询捕获。

A04 部分通过。Pages 返回权限不足，Workers 无可选脚本，Railway 缺独立预览环境。现有授权未确认全为独立测试账号。未对用户项目制造失败、吊销供应商令牌或改变部署。平台故障、限流与授权过期仍需在独立测试项目补齐实证，未验证长周期真实轮询。
