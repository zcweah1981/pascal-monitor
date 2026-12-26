# 任务与 AI 助手 · M1.5.6 / A07

## 使用流程

1. 所有者或管理员在「安装与集成」展开「任务与 AI 助手」。先创建项目，再选择所属项目和来源。Worker、Cron、Hermes Agent、OpenClaw 和 n8n 共用主动回执。来源由用户标注，不授予平台访问权限。
2. 每个串行任务单独创建一项监控。等待开始上限为 10 秒至 30 天，首次从确认创建计时，以后从收到终态重新计时。每小时执行一次可设 3900 秒，给调度和投递留出余量。执行超时为 5 秒至 7 天，按任务通常耗时设定。此处不解析 Cron 表达式。
3. 预览并确认后把一次性显示的任务令牌存入任务侧密钥管理器。丢失或泄露时，在「资源」中预览并确认归档，旧令牌立即失效，历史保留。重新接入会生成新资源。
4. 在任务真正启动时记下 Unix 秒作为 run。开始和结束必须使用同一值。同一令牌不能并发执行，也不能在同一秒内启动两次。保持两端校时，允许 5 秒偏差，未来时间不延长执行期限。
5. 项目概览展开「任务回执」查看心跳、运行结果、模型、工具、渠道和下一期限。事件中核对未开始、执行超时、失败和恢复。独立心跳仅证明上报端曾发来信号，未报告的分项保持未知。

## 回执协议 v1

向控制台的 `POST /api/pascal/v1/receipt` 发送 HTTPS JSON。使用 `Authorization: Bearer <任务令牌>`，无查询参数。旧 Agent 接口不变。每次只发送一个对象，最多 4096 字节。以下各行独立，成功和失败为二选一的终态。

```jsonl
{"event":"heartbeat"}
{"event":"start","run":1700000000}
{"event":"success","run":1700000000}
{"event":"failure","run":1700000000,"model":"failed","tool":"ok"}
```

- 心跳不提供 run，不刷新执行期限。终态可选 model、tool、channel，只允许 ok 或 failed。只报告已核验的结果。禁止提交提示词、对话、输出、日志或异常正文。
- HTTP 200 表示收到，重复提交同一开始或当前相同终态不延长期限。400 表示字段或内容错误，401 表示凭据不可用，409 表示时间、顺序或已有终态冲突。503 时可重送原回执，禁止因此重复执行业务任务。
- 到达期限即超期，后台约每 5 秒核对，接收回执时也会核对。故障期间再开始仍保留事件，仅当新一轮按时成功才恢复。每项监控保留最新分项证据，状态写入采样和汇总。同秒原始状态保留最后一次变化，事件独立保存。
- 任务事件复用空间通知和降噪。超过等待上限立即打开故障，不使用连续 HTTP 失败次数。归档停用事件，不发送误导性的恢复。

## 接入现有任务

调用方可将以下函数放在现有 Python Worker 中。由密钥管理器注入 PASCAL_JOB_TOKEN，PASCAL_HOST 只填自己的控制台主机名。示例不跟随重定向，不传递业务内容。监控不可达时应独立处理补报，避免影响业务返回值。

```python
import http.client
import json
import os
import time

def report(event, run=None, **evidence):
    body = {"event": event}
    if run is not None:
        body["run"] = run
    for name in ("model", "tool", "channel"):
        if evidence.get(name) in ("ok", "failed"):
            body[name] = evidence[name]
    conn = http.client.HTTPSConnection(os.environ["PASCAL_HOST"], timeout=5)
    try:
        conn.request("POST", "/api/pascal/v1/receipt", json.dumps(body), {
            "Authorization": "Bearer " + os.environ["PASCAL_JOB_TOKEN"],
            "Content-Type": "application/json",
        })
        return conn.getresponse().status
    except (OSError, http.client.HTTPException):
        return None
    finally:
        conn.close()

def monitored(work):
    run = int(time.time())
    report("start", run)
    try:
        result = work()
    except Exception:
        report("failure", run)
        raise
    report("success", run)
    return result
```

- Hermes Agent 可在脚本任务内包裹实际工作，或由调度器按最终执行标志上报。脚本完成不能证明模型可用。
- OpenClaw 在实际任务入口与完成回调上报。仅被网关接受或排队不算成功。
- n8n 在触发后保留开始秒，使用 HTTP Request 的凭据功能发送允许字段，成功和错误分支取同一开始秒。不要把整个输入对象传给监控。流程被强杀时等待超时。

## 2026-12-26 试运行记录

- 服务端构建 `67104f71fae3232c`。SIGN 使用禁网副本演练 v14 → v15，保留升级前 SQLite 快照、原版本配置和配套密钥。仅更新 Pascal 容器，公网就绪，JS 与 CSS 哈希一致，无凭据回执返回 401。未在正式空间创建任务或重置账号。
- SERVERHOST-TEST 使用同一二进制、临时 TLS、回环端口、独立容器和内存数据库目录。控制台从激活、创建项目、预览确认、领取令牌一路到项目概览与拓扑。测试来源在本地隔离容器执行，测试驱动依据实际终态向隔离服务上报，未把平台令牌交给外部程序。
- Worker 首次按时成功，15 秒未再开始后产生事件。下一轮重复开始，收到独立心跳仍超时。重复失败与延迟成功没有重复开单或关闭故障，新一轮成功后关闭。停止测试 Worker 后再次漏跑属于预期。首次跨机运行发现时钟差导致 409，修正后重跑。
- Hermes Agent 官方源码 `b0e6904a`，实际调用调度器的无模型脚本任务，校验脚本返回。OpenClaw 2026.12.20 通过隔离网关触发 Cron，核对任务实际生成的临时文件。n8n 3.7.6 导入后运行工作流，并分别测试主动报错、等待 21 秒超过 18 秒执行期限、迟到成功返回 409、重试成功。同一监控只产生一个事件并恢复。没有验证真实推理、常驻 Hermes 网关或外部消息渠道。
- SQLite、临时 PostgreSQL 16 验证只读角色、跨空间拒绝、未知输出字段拒绝、任务凭据不回显、归档失效和双向备份恢复。离线原型及控制台检查 1440、1280、390 三种宽度。部署后从空库复测，心跳字段按展开的 Worker 定位，避免匹配其他折叠任务，复核拓扑与双主题通过。
- 结束时共 5 项任务，3 个事件中 2 个已恢复，剩下的是停止上报的短周期 Worker。测试容器、专属镜像和临时目录已清理。测试机可用空间 31704 → 31705 MiB，未清共享缓存。测试机 21 个及 SIGN 10 个其他运行容器的标识、启动时间、状态及重启数保持一致。
