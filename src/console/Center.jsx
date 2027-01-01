import { compareChecks } from './vantage.js'
import { IssueAdvice, ProjectEffects } from './TopologyHealth.jsx'
import { origin, incidentScope, rankCauses } from './discovery.js'
import React, { useState, useEffect } from 'react'

export const groups = [
  [
    '采集与探测',
    [
      ['Interval', '主机与容器 · 秒'],
      ['Website', '网站 · 秒', 60, 3600],
      ['DNS', 'DNS · 秒', 300, 86400],
    ],
  ],
  [
    '触发阈值',
    [
      ['CPU', 'CPU · %', 1, 100],
      ['Memory', '内存 · %', 1, 100],
      ['Disk', '根分区 · %', 1, 100],
      ['Latency', '响应时间 · ms（0 关闭）', 0, 60000],
      ['TLS', '证书提前提醒 · 天', 1, 180],
      ['Domain', '域名提前提醒 · 天', 1, 365],
    ],
  ],
  [
    '告警降噪',
    [
      ['Failures', '连续失败 · 次', 1, 10],
      ['Pressure', '连续超限或缺失 · 次', 1, 10],
      ['Recoveries', '连续正常后恢复 · 次', 1, 10],
      ['Cooldown', '同类超限通知冷却 · 分钟（0 关闭）', 0, 60],
      ['Margin', '资源恢复回差 · 百分点', 0, 20],
      ['Repeat', '未确认提醒 · 分钟（0 关闭）', 0, 1440],
    ],
  ],
  [
    '历史数据',
    [
      ['RawDays', '原始和分钟数据 · 天', 1, 30],
      ['HourDays', '小时汇总 · 天', 1, 365],
      ['DayDays', '每日汇总 · 天', 1, 1095],
      ['EventDays', '事件与投递记录 · 天', 7, 730],
      ['MaxRows', '每种采样精度的条数上限', 10000, 10000000],
    ],
  ],
]
export const local = (t) =>
  t ? new Date(t * 1000 - new Date(t * 1000).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
const tiers = { raw: '原始读数', minute: '分钟汇总', hour: '小时汇总', day: '每日汇总', probe: '外部探针' }
function coverage(seconds) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  const span = [days && `${days} 天`, hours && `${hours} 小时`, minutes && `${minutes} 分钟`].filter(Boolean).join(' ')
  return span ? '约 ' + span : '不足 1 分钟'
}

function Health({ h, refresh }) {
  const at = (value) => value ? new Date(value * 1000).toLocaleString('zh-CN', {hour12:false}) : '等待首次检查'
  const issue = h.Overdue || h.ProbeOverdue || h.Late || h.BackupFailed || h.DiskLow ||
    (h.Checked && h.At - h.Checked > 90) || (h.Backup && h.At - h.Backup > 90000)
  const days = Array.from({length:7}, (_,i) => new Date((h.At-(6-i)*86400)*1000).toISOString().slice(0,10))
  const today = days[6]
  const published = h.BackupDays || []
  const gaps = days.slice(0,6).filter(day=>!published.includes(day))
  const mib = (bytes) => (bytes / 1048576).toFixed(1)
  return (
    <section>
      <div className="between">
        <h2>控制台健康</h2>
        <button type="button" className="border" onClick={refresh}>刷新健康状态</button>
      </div>
      <p className={issue ? 'red' : ''}>
        {issue ? '需要排查' : h.Checked && h.Backup && h.DiskKnown ? '当前巡检正常' : '部分状态待核对'} · {at(h.At)}
      </p>
      <div className="split policyGrid">
        <div>
          <h3>服务与备份</h3>
          <p>数据库可读 · 状态目录可用空间{!h.DiskKnown ? '未检测' : h.DiskLow ? '不足 1 GiB' : ' ≥ 1 GiB'}</p>
          <p>最近巡检 · {at(h.Checked)}</p>
          <p>每日备份 · {h.Backup ? '最近生成 '+at(h.Backup) : '暂无完成记录'}</p>
          <p>近 7 天（UTC）· 已生成 {published.length} 份 · {published.includes(today)?'今日已生成':h.BackupFailed?'今日备份异常':'今日待完成'}</p>
          {!!gaps.length && <small className="warn">未见完整备份文件 · {gaps.join('、')}。仅核对文件和清单，不代表恢复验证。</small>}
          {h.BackupFailed && <p className="red">{h.BackupIssue || '备份未完成'}。系统将在一小时后重试。</p>}
        </div>
        <div>
          <h3>当前工作空间</h3>
          <p>{h.Checks} 项检查 · {h.Overdue} 项采样超时</p>
          {h.ProbeChecks > 0 && <p>外部探针另有 {h.ProbeChecks} 项检查 · {h.ProbeOverdue} 项采样超时</p>}
          <p>投递中或排队 {h.Pending} · 超期 {h.Late}</p>
          <p className={h.Uncertain?'warn':''}>待核对 {h.Uncertain} · 近 24 小时投递失败 {h.Failed}</p>
          {!!(h.Failed || h.Uncertain) && <small>请到通知中心核对收件记录。历史投递结果与当前巡检分开判断。</small>}
          <p>预计每日 {h.DailyRows.toLocaleString('zh-CN')} 条原始样本</p>
          <p>
            预计在线采样约 {mib(h.Estimate)} MiB
            {h.SnapshotEstimate != null && <> · 七份备份约 {mib(7 * h.SnapshotEstimate)} MiB</>}
          </p>
          {h.Estimate < h.Uncapped && (
            <>
              <p className="red">
                条数上限会缩短保留期。{h.Limited?.map(({ Tier, Seconds }) => tiers[Tier] + coverage(Seconds)).join('，')}
              </p>
              <p>
                完整保留约需 {mib(h.Uncapped)} MiB 在线空间
                {h.RequiredRows > 0 && <>，每档上限至少 {h.RequiredRows.toLocaleString('zh-CN')} 条</>}。
                {h.RequiredRows > 10000000 && '已超出可配置上限，请按资源调整频率或缩短保留期。'}
              </p>
            </>
          )}
        </div>
      </div>
      <small>按已保存的策略持续采集至各档保留上限，估算本工作空间的样本、汇总及索引占用。实际行数见下方历史数据。备份还需为其他数据和临时文件留出空间。超期投递包括维护或静默期间暂缓的消息。</small>
    </section>
  )
}

export function Policy({ request, data, Modal }) {
  const [saved, set] = useState(null),
    [p, edit] = useState(null),
    [msg, say] = useState(''),
    [busy, wait] = useState(false),
    [confirm, ask] = useState(false)
  const space = data.Space
  const load = (o) => {
    set(o)
    edit(o.Policy)
  }
  useEffect(() => {
    request('policy', { space })
      .then(load)
      .catch((e) => say(e.message))
  }, [space])
  if (!p) return <p>{msg || '正在读取策略…'}</p>
  const update = (name, value) => {
    edit({ ...p, [name]: value })
    say('')
  }
  const save = async (approved) => {
    if (p.DayDays < p.HourDays) return say('每日汇总保留天数不能少于小时汇总。')
    if (p.HourDays < p.RawDays) return say('小时汇总的保留天数不能少于原始数据。')
    if ((p.Start || p.End) && (!p.Start || p.Start >= p.End || p.End - p.Start > 31 * 86400))
      return say('请设置完整的维护窗口，结束时间应晚于开始时间，最长 31 天。')
    if (!approved && groups[3][1].some(([k]) => p[k] < saved.Policy[k])) {
      ask(true)
      return
    }
    ask(false)
    wait(true)
    try {
      load(await request('save-policy', { space, policy: p, name: approved ? 'confirm-retention' : '' }))
      say('策略已保存。Agent 下次上报时接收新间隔。')
    } catch (e) {
      say(e.status === 400 ? '请检查策略的范围和时间。' : e.message)
    } finally {
      wait(false)
    }
  }
  const u = saved.Usage
  return (
    <form
      className="policyPage"
      onSubmit={(e) => {
        e.preventDefault()
        save(false)
      }}
    >
      <section className="briefing">
        <div>
          <small>当前工作空间 · 已纳入监控的资源</small>
          <h2>默认监控策略</h2>
          <p>连续失败 {saved.Policy.Failures} 次或资源连续超限 {saved.Policy.Pressure} 次触发告警，连续正常 {saved.Policy.Recoveries} 次恢复。通知发送至通知中心已启用的渠道。项目或资源单独设置时按其策略执行。</p>
          <details><summary>离线、恢复回差与通知冷却说明</summary><p>心跳独立运行，90 秒未收到心跳触发离线。CPU、内存、根分区可设置恢复回差。例如阈值 90%、回差 5 时，降至 85% 或以下才累计恢复次数。0 沿用原判断。冷却从上次已投递的同类超限恢复时算起，期间仍记录事件，结束后补报未确认的持续故障。</p></details>
        </div>
        <div className="row">
          <button
            type="button"
            onClick={() => {
              edit(saved.Policy)
              say('')
            }}
          >
            撤销修改
          </button>
          <button className="primary" disabled={busy}>
            保存策略
          </button>
        </div>
      </section>
      {msg && <p role="status">{msg}</p>}
      <div className="split policyGrid">
        {groups.map(([title, items], i) => (
          <section key={title}>
            <details open={i<2} onInvalidCapture={e=>{e.currentTarget.open=true}}>
            <summary>{title}</summary>
            <div className="fields policyFields">
              {items.map(([k, label, min, max]) => (
                <label key={k}>
                  {label}
                  {k === 'Interval' ? (
                    <select name={k} value={p[k]} onChange={(e) => update(k, +e.target.value)}>
                      {[15, 30, 60, 120, 300].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="number"
                      required
                      name={k}
                      min={min}
                      max={max}
                      value={p[k]}
                      onChange={(e) => update(k, e.target.value === '' ? '' : +e.target.value)}
                    />
                  )}
                </label>
              ))}
            </div>
            {i === 0 && (
              <>
                <p>域名注册与独立证书每天检查一次。注册局暂时没有结果时，1 小时后重试。</p>
                <small>主机与容器 15–300 秒 · 网站 60–3600 秒 · DNS 300–86400 秒</small>
              </>
            )}
            {i === 1 && <small>CPU 按单核计算。网站检查包含 HTTPS 证书有效期，域名提醒独立使用注册局数据。</small>}
            {i === 2 && (
              <>
                <label className="row">
                  <input type="checkbox" checked={p.Merge} onChange={(e) => update('Merge', e.target.checked)} />
                  合并依赖链上同时发生的故障通知
                </label>
                <label className="row">
                  <input type="checkbox" checked={!!p.DomainMilestones} onChange={(e) => update('DomainMilestones', e.target.checked)} />
                  域名到期分档提醒
                </label>
                <small>首次告警后，域名按剩余 7 天、3 天、1 天和到期时提醒，替代固定间隔重复。已确认或注册日期未知时不提醒。静默期间跨过多档，结束后只提醒一次。</small>
                <label className="row">
                  <input type="checkbox" checked={!!p.TLSMilestones} onChange={(e) => update('TLSMilestones', e.target.checked)} />
                  证书到期分档提醒
                </label>
                <small>修改阈值或开关后重新检查独立证书。进入提前提醒期即通知，剩余 7 天、3 天、1 天和到期时再提醒。已确认或读数失效时不提醒。已关联独立证书的网站单独判断访问状态。</small>
                <div className="between">
                  <h3>维护窗口</h3>
                  <button
                    type="button"
                    onClick={() => {
                      edit({ ...p, Start: 0, End: 0 })
                      say('')
                    }}
                  >
                    清除窗口
                  </button>
                </div>
                <div className="fields policyFields">
                  {[
                    ['Start', '开始时间'],
                    ['End', '结束时间'],
                  ].map(([k, label]) => (
                    <label key={k}>
                      {label}
                      <input
                        type="datetime-local"
                        name={k}
                        value={local(p[k])}
                        onChange={(e) => update(k, e.target.value ? Date.parse(e.target.value) / 1000 : 0)}
                      />
                    </label>
                  ))}
                </div>
                <small>按本地时区设置。维护期继续记录事件，暂停对外通知。窗口结束后补报仍未确认的活动故障。</small>
              </>
            )}
            {i === 3 && (
              <>
                <small>
                  下方为库内实际条数，含尚未过期的停采记录。达到期限或条数上限后，从最早记录开始清理。历史拓扑与事件使用同一保留天数，当前版本和活动事件保留。
                </small>
                <div className="trendValues">
                  {!u ? <span>正在统计历史记录，稍后刷新查看。</span> : [
                    ['Raw', '站内原始样本'],
                    ...(u.Probes == null ? [] : [['Probes', '外部探针样本']]),
                    ['Minutes', '分钟汇总'],
                    ['Hours', '小时汇总'],
                    ['Days', '每日汇总'],
                    ['Events', '事件'],
                  ].map(([k, label]) => (
                    <b key={k}>
                      {label} · {u[k].toLocaleString()}
                    </b>
                  ))}
                </div>
              </>
            )}
          </details></section>
        ))}
      </div>
      {saved.Reliability && <Health h={saved.Reliability} refresh={async () => {
        try {
          const next = await request('policy', { space })
          set((prev) => ({ ...prev, Reliability: next.Reliability, Usage: next.Usage }))
        } catch (e) { say(e.message) }
      }} />}
      {confirm && (
        <Modal close={() => ask(false)}>
          <h2>缩短历史保留范围？</h2>
          <p>超出新期限或容量的历史记录将在清理时永久删除。</p>
          <div className="row">
            <button type="button" onClick={() => ask(false)}>
              取消
            </button>
            <button type="button" className="primary" onClick={() => save(true)}>
              确认缩短并保存
            </button>
          </div>
        </Modal>
      )}
    </form>
  )
}
const config = {
  webhook: [['Webhook', 'HTTPS 接收地址']],
  email: [
    ['SMTP', 'SMTP 主机和端口', 'smtp.example.com:465'],
    ['User', '登录账号'],
    ['Password', '授权码或密码'],
    ['From', '发件邮箱'],
    ['To', '收件邮箱'],
  ],
  telegram: [
    ['TelegramToken', '机器人令牌'],
    ['TelegramChat', '会话 ID'],
  ],
  wecom: [['WeCom', '企业微信群机器人 Webhook']],
  feishu: [['Feishu', '飞书自定义机器人 Webhook']],
}
export function Destination({ channel, title, close, Modal, act, custom }) {
  const [error, say] = useState(''),
    [busy, wait] = useState(false)
  const submit = async (op, destination) => {
    wait(true)
    try {
      await act(op, channel, '', destination)
      close()
    } catch (e) {
      say(e.status === 400 ? '请检查地址、令牌或邮箱格式。' : e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <Modal close={close}>
      <form
        className="fields"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          submit('save-destination', Object.fromEntries(new FormData(e.currentTarget)))
        }}
      >
        <h2>配置{title}</h2>
        <small>保存后将替换当前配置并停用订阅，建议先试发再启用。凭据只写入，不回显。</small>
        {config[channel].map(([k, label, hint]) => (
          <label key={k}>
            {label}
            <input
              name={k}
              type={['Password', 'TelegramToken', 'Webhook', 'WeCom', 'Feishu'].includes(k) ? 'password' : 'text'}
              autoComplete="new-password"
              required
              maxLength={1024}
              placeholder={hint}
            />
          </label>
        ))}
        <small>
          {channel === 'email' ? '465 使用隐式 TLS，587 强制使用 STARTTLS。' : '仅支持公网 HTTPS。机器人请使用无需签名校验的地址。'}
        </small>
        {error && <span role="alert">{error}</span>}
        <div className="row">
          {custom && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm('移除当前渠道配置并取消待发通知？')) submit('remove-destination')
              }}
            >
              移除配置
            </button>
          )}
          <button className="primary" disabled={busy}>
            保存渠道
          </button>
        </div>
      </form>
    </Modal>
  )
}
export function Candidates({ event, catalog, choose }) {
  const rows = rankCauses(event, catalog).slice(0, 5)
  return (
    <div className="trendPanel">
      <b>建议排查顺序</b>
      {rows.length ? (
        rows.map(({ node, reasons }, i) => (
          <div key={node.key}>
            <button type="button" onClick={() => choose(node.key)}>
              {i + 1}. {node.host && node.host!==node.name ? node.host+' / ':''}{node.name}
            </button>
            <small>{reasons.join(' · ')}</small>
          </div>
        ))
      ) : (
        <small>缺少异常证据，暂不排序。</small>
      )}
      <small>按异常程度、发生先后和依赖证据排序。尚不能确定故障原因。</small>
    </div>
  )
}

const stamp = t => t ? new Date(t * 1000).toLocaleString('zh-CN', {hour12:false}) : '时间未知'

function ExplainIncident({ event, target, projects, entries, go }) {
  const [question, ask] = useState('')
  const latest = target?.latest
  const next = event.Ended ? '打开项目历史回放，核对故障期间的读数和当时的依赖。'
    : event.Rule === 'offline' ? '先核对设备心跳和网络，再独立检查公网入口。'
    : event.Rule === 'authorization' ? '先核对来源授权。读取受限时无法判断服务是否中断。'
    : target?.kind === 'job' ? '先核对本轮执行时间、失败步骤与消息回执。心跳不能证明任务完成。'
    : target?.kind === 'certificate' ? '核对握手结果、证书域名和到期时间。'
    : target?.kind === 'domain' ? '分别核对 DNS 解析和注册到期时间。'
    : target?.kind === 'site' ? '先核对异常路径的响应码和内容断言，再对照其他测点。'
    : '对照同一时段的资源读数和入口可用性。仅凭同时异常无法确定根因。'
  return <div>
    <div className="row">
      {['影响谁','判断依据','先查什么'].map(q =>
        <button key={q} className="border" aria-pressed={question === q} onClick={() => ask(question === q ? '' : q)}>{q}</button>)}
    </div>
    {question && <div className="taskSummary" role="status">
      <small>根据当前空间的监控记录整理 · 未调用 AI</small>
      {question === '影响谁' && <>
        <b>{projects.size ? '按当前关系可能涉及 ' + [...projects].join('、') : '没有足够的项目归属证据'}</b>
        {(entries.length > 0 || !target?.job) && <span>{entries.length ? '需独立核对的公网入口 · ' + entries.map(n => n.name).join('、') : '缺少关联入口证据，不能判定公网中断。'}</span>}
      </>}
      {question === '判断依据' && <>
        <b>{stamp(event.Opened)} · {event.Message}</b>
        <span>{latest?.At && latest.State !== 'unknown' ? '最近读数 · ' + stamp(latest.At) + ' · ' + (latest.Text || '无摘要') : '缺少可核实的近期读数。'}</span>
        <small>最新状态与事件发生时可能不同。请按故障时间核对，不能据此确定根因。</small>
      </>}
      {question === '先查什么' && <span>{next}</span>}
      {target && <button onClick={() => go('resources',target.key)}>查看检查记录 · {target.name}</button>}
    </div>}
  </div>
}

export function Impact({ event, catalog, go, embedded, located }) {
  const nodes = new Map(catalog.resources.map((n) => [n.key, n]))
  const { incoming, target, context, impacted, projects, entries, compare } = incidentScope(event, catalog, nodes)
  const signals = [...context, event.Key].map(k => nodes.get(k)).filter(Boolean)
  const active = (catalog.events || []).filter((e) => !e.Ended && e.Cluster === event.Cluster)
  const internal = ['host','container', 'systemd','database'].includes(target?.kind)
  const publicSites = internal ? entries : []
  const job = target?.job
  const task = job && ['worker','openclaw','hermes','n8n'].includes(job.Source)
  const failures = task && !event.Ended && job.Phase === 'failure' ? [
    job.Model === 'failed' && '模型调用失败，请检查模型服务与授权',
    job.Tool === 'failed' && '工具执行失败，请检查工具连接和权限',
    job.Channel === 'failed' && '消息发送失败，请核对接收地址和渠道授权',
  ].filter(Boolean) : []
  return (
    <section className="event impactPanel">
      <div className="between">
        {!embedded && <h2>故障影响分析</h2>}
        {!located && !!target?.projects.length && <button className="border" onClick={() => go('projects', event.Key)}>
          定位拓扑
        </button>}
      </div>
      {task && <div className="taskSummary">
        <b>{target.name} · {event.Message}</b>
        <span>{new Date(event.Opened * 1000).toLocaleString('zh-CN')} · {Array.from(projects).join('、') || '未确认项目归属'}</span>
        {failures.length ? <span>最近一次失败回执 · {failures.join('。')}</span> :
          <span>{event.Ended ? '事件已恢复，请回看当时的任务记录。' :
            event.Message === '未按时开始' ? '核对任务调度和开始回执。' :
            event.Message === '执行超时' ? '核对执行耗时和结束回执。' : '失败阶段未知，请核对该次执行的分步回执。'}</span>}
        <small>任务消息与 Pascal 告警分别送达。心跳不能证明任务已完成。</small>
        <button onClick={() => go('resources',target.key)}>查看任务记录</button>
      </div>}
      <p>
        {event.Rule === 'offline' ? '采集中断涉及' : '可能影响'} {projects.size} 个项目或环境
        {active.length > 1 ? ' · 已合并 ' + active.length + ' 条关联告警' : ''}
      </p>
      <small>
        {event.Rule === 'authorization'
          ? '平台同步已暂停，网站和数据库检查独立运行。请到接入管理更新授权，再核对最新部署。'
          : event.Rule === 'offline'
          ? '设备离线仅表示内部读数中断，公网结果独立判断。请先核对这台主机的 Agent 和网络，其他主机按各自的读数判断。'
          : event.Rule.startsWith('probe:')
            ? '此事件来自独立网络，请先对照控制台和其他探针结果。单点异常不能证明服务宕机。'
            : '基于当前已确认的依赖关系推算，不能据此断定根因。'}
      </small>
      {target && compareChecks(target) && <button className="border" onClick={() => go('resources',target.key)}>
        当前多点对照 · {compareChecks(target)} · 查看各地读数
      </button>}
      <ProjectEffects node={target} {...{event,catalog,go}} />
      <ExplainIncident key={event.ID} {...{event, target, projects, entries, go}} />
      {!task && event.Rule !== 'offline' && <IssueAdvice node={target} {...{event,catalog,go}} />}
      {job && !task && <div>
        <b>{event.Message}</b>
        <p>{event.Message === '超过采样期限'
          ? '观察器未及时上报。先检查观察器、网络和本地缓冲，再对照关联服务。'
          : event.Message === '观察器本地缓冲不可用'
            ? '检查观察器的存储空间、挂载和目录权限。'
            : '请对照关联组件的独立健康检查，确认实际影响。'}</p>
        <div className="row">
          <button className="border" onClick={() => go('resources',target.key)}>检查采样与趋势</button>
          {catalog.edges.filter(e => e.from === target.key).map(e => nodes.get(e.to)).filter(Boolean).map(n =>
            <button key={n.key} className="border" onClick={() => go('resources',n.key)}>{n.name} · {n.latest?.Text || '暂无读数'}</button>
          )}
        </div>
      </div>}
      {(target?.kind === 'platform' || compare.length > 0) && <div className="taskSummary">
        <b>当前平台与公网对照</b>
        {[target, ...compare].map(n => <button key={n.key} onClick={() => go('resources', n.key)}>
          {origin(n)} · {n.name} · {n.latest?.Text || (n.checks.length ? '等待首检' : '仅登记')}
          {n.latest?.At ? ' · ' + stamp(n.latest.At) : ''}
        </button>)}
        <small>{target.kind === 'platform' && !compare.some(n => n.kind === 'site')
          ? '没有已关联的公网入口，无法判断用户能否访问。'
          : '部署与公网响应分别检测。先核对环境和检查时间，平台同步失败不代表网站中断。'}</small>
      </div>}
      {internal && <div className="row">
        <b>当前主机 · {target.host}</b>
        {target.latest?.Instance && <small>实例 {target.latest.Instance.slice(0,12)}</small>}
        {target.latest?.RestartDelta > 0 && <span className="warn">本次采样间隔重启 {target.latest.RestartDelta} 次</span>}
        {publicSites.length ? publicSites.map(n => (
          <button className="border" key={n.key} onClick={() => go('resources',n.key)}>
            {n.name} · {n.latest?.Text || '公网状态未知'}
          </button>
        )) : <small>暂无关联公网读数，不能据此判断站点中断。</small>}
      </div>}
      {['site', 'domain', 'certificate'].includes(target?.kind) && (
        <div className="row">
          <b>当前检测</b>
          {signals.map(n => (
            <button className="border" key={n.key} onClick={() => go('resources', n.key)}>
              {n.kind === 'domain' ? 'DNS' : n.kind === 'certificate' ? 'TLS' : 'HTTP'} · {(n.dns || n.latest)?.Text || '待验证'}
            </button>
          ))}
          {signals.find(n => n.registration)?.registration.Text}
        </div>
      )}
      {event.Ended ? (
        <small>事件已结束，请在项目回放中查看当时的根因候选。</small>
      ) : (
        <details><summary>判断依据与排查顺序</summary><Candidates event={event} catalog={catalog} choose={(k) => go('resources', k)} /></details>
      )}
      <small>
        关联资源中，目前异常或超限 {impacted.filter((n) => ['bad', 'warn'].includes(n.latest?.State)).length}{' '}
        项，缺少有效读数 {impacted.filter((n) => !n.latest || n.latest.State === 'unknown').length} 项。
      </small>
      <div className="row">
        <b>关联资源 · {impacted.length}</b>
        {impacted.map((n) => (
          <button key={n.key} onClick={() => go('resources', n.key)}>
            {incoming.has(n.key)
              ? [...incoming.get(n.key)]
                  .reverse()
                  .map((k) => nodes.has(k) ? origin(nodes.get(k)) + ' / ' + nodes.get(k).name : '未知资源')
                  .join(' → ')
              : target?.name}{' '}
            · {n.name} {n.latest?.Text || '无读数'}
          </button>
        ))}
      </div>
    </section>
  )
}
