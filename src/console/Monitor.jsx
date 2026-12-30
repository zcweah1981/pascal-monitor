import { jobFields, jobValue, observationPoint } from './jobMetrics'
import { Destination, Impact } from './Center.jsx'
import React, { useEffect, useState } from 'react'
import { ArrowRight } from '@phosphor-icons/react'
import { scopeLabel } from './business.js'
import { compareChecks, localCheck, probeOverview } from './vantage.js'

const phase = { open: '待处理', ack: '已确认', resolved: '已恢复', disabled: '已停用' }
const channels = { relay: '异地接收端', wecom: '企业微信', feishu: '飞书', email: '邮件', webhook: 'Webhook', telegram: 'Telegram' }
const delivery = {
  pending: '等待投递',
  sending: '投递中',
  sent: '渠道已接受',
  failed: '投递失败',
  uncertain: '待核对',
  cancelled: '已取消',
}
export const when = (t) => (t ? new Date(t * 1000).toLocaleString('zh-CN', { hour12: false }) : '—')
const search = (values, q) => values.join(' ').toLowerCase().includes(q.trim().toLowerCase())
const fields = {
  ...jobFields,
  CPU: ['CPU', '%'],
  Memory: ['内存', '%'],
  Disk: ['根分区', '%'],
  Bytes: ['内存占用', 'MiB', 1048576],
  RXRate: ['接收速率', 'KiB/s', 1024],
  TXRate: ['发送速率', 'KiB/s', 1024],
  RestartDelta: ['间隔内重启', '次'],
  RX: ['累计接收', 'MiB', 1048576],
  TX: ['累计发送', 'MiB', 1048576],
  Restarts: ['重启次数', '次'],
  MS: ['响应时间', 'ms'],
  Days: ['证书剩余', '天'],
  State: ['检查结果', ''],
}
const score = (p) => (p.State === 'ok' ? 1 : p.State === 'unknown' ? null : 0)
const value = (p, k) => k in jobFields ? jobValue(p, k) : (k === 'State' ? score(p) : p[k] == null ? null : p[k] / (fields[k][2] || 1))
const fixed = (n) => Number(n.toFixed(2))
function plotPoints(rows, metric) {
  return rows.flatMap(p => {
    const peak = p.Signals?.Peaks?.[metric]
    const fault = p.Signals?.Fault
    if (metric === 'State' && fault) return fault.At === p.At ? [fault] : [fault, p]
    if (!peak || (peak.At === p.At && peak.Value === (metric in jobFields ? jobValue(p, metric) : p[metric]))) return [p]
    return [{ ...peak, [metric]: peak.Value, State: fault?.At === peak.At ? fault.State : '', peak: true }, p]
  })
}
function Spark({ points: rows, metric, small }) {
  const points = plotPoints(rows, metric)
  const good = points.filter((p) => value(p, metric) != null)
  if (!good.length) return null
  const xs = points.map((p) => p.At),
    ys = good.map((p) => value(p, metric))
  const span = xs.at(-1) - xs[0] || 1,
    top = Math.max(...ys, 1)
  let previous = null
  const coords = points.map((p) => {
    const v = value(p, metric),
      x = 4 + ((p.At - xs[0]) * 292) / span
    if (v == null) {
      previous = null
      return null
    }
    const y = 66 - (v * 60) / top
    const pos = { x, y, p, v, previous }
    previous = pos
    return pos
  })
  return (
    <svg
      className={small ? 'spark' : 'trendPlot'}
      viewBox="0 0 300 72"
      role="img"
      aria-label={fields[metric][0] + '趋势'}
      preserveAspectRatio="none"
    >
      {!small && [6, 36, 66].map((y) => <path key={y} stroke="var(--line)" d={'M4 ' + y + 'H296'} />)}
      {coords.map(
        (a) =>
          a && (
            <g key={a.p.At + (a.p.peak ? '-peak' : '')}>
              {!a.p.peak && a.previous && !a.previous.p.peak && a.p.Instance === a.previous.p.Instance && a.p.ServiceOnly === a.previous.p.ServiceOnly &&
                a.p.At - a.previous.p.At <=
                  Math.max(90, span / 60, a.p.Job?.Run ? a.p.Seconds : 0, metric === 'MS' || metric === 'Days' ? 600 : 0) && (
                  <line
                    x1={a.previous.x}
                    y1={a.previous.y}
                    x2={a.x}
                    y2={a.y}
                    stroke="currentColor"
                    strokeWidth="1.8"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              <circle
                cx={a.x}
                cy={a.y}
                r={small ? 2 : 1.7}
                fill={a.p.State === 'bad' ? 'var(--bad)' : a.p.peak || a.p.State === 'warn' ? 'var(--warn)' : 'currentColor'}
              >
                <title>
                  {a.p.Job?.Received && '历史补传 · '}{a.p.peak && '采样峰值 · '}{when(a.p.At)} · {metric === 'State' ? a.p.Text : fixed(a.v) + fields[metric][1]}
                  {a.p.Instance && ' · ' + a.p.Instance.slice(0, 12)}
                  {a.p.ServiceOnly && ' · 逻辑服务汇总'}
                </title>
              </circle>
            </g>
          ),
      )}
    </svg>
  )
}
function SiteChanges({ rows }) {
  const changes = []
  for (const p of rows) {
    const reason = p.Text?.replace(/ · \d+ ms$/, '') || '缺少检查说明'
    const last = changes.at(-1)
    if (last && last.reason === reason && last.state === p.State) last.count++
    else changes.push({ at: p.At, state: p.State, reason, count: 1 })
  }
  return <section aria-label="网站检查变化">
    <b>网站检查变化</b>
    <small>按采样时间合并相邻的相同结果。HTTP 200 也要满足内容要求，告警和恢复以策略判定为准。</small>
    {changes.map(c => <p key={c.at} className={c.state === 'bad' ? 'warn' : ''}>
      {when(c.at)} · {c.reason}{c.count > 1 && ' × ' + c.count}
    </p>)}
  </section>
}

// 仅供阅读趋势，告警始终以服务端策略为准。
const bands = {CPU:[75,90], Memory:[80,90], Disk:[80,95], MS:[500,1000], Days:[30,7]}
export function referenceGrade(node,metric,last) {
  const key = metric || (node.kind === 'site' ? 'MS' : node.kind === 'certificate' ? 'Days' : node.kind === 'host' ? 'CPU' : '')
  const x = last ?? node?.latest?.[key]
  if (!bands[key] || !Number.isFinite(x) || (!metric && node.latest.State === 'unknown')) return null
  const [a,b] = bands[key], days = key === 'Days'
  const grade = days ? x <= b ? 2 : x <= a ? 1 : 0 : x >= b ? 2 : x >= a ? 1 : 0
  return {key,x,a,b,days,grade}
}
export function Reference({node,metric,last}) {
  const result = referenceGrade(node,metric,last)
  if (!result) return null
  const {key,x,a,b,days,grade} = result
  const pos = grade === 0 ? 50*(days?a/x:x/a) : grade === 1 ? 50+25*(x-a)/(b-a) : 75+25*(days?1-x/b:1-b/x)
  const unit=fields[key][1]
  const help = ({MS:'一次网站检查的耗时，越低越快。',Days:'证书剩余有效期，越少越需关注。',Disk:'根分区已用空间占比。',CPU:'处理器使用比例。',Memory:'内存使用比例。'}[key])+'分段标尺仅供参考，黄色为需关注，红色为严重。实际告警按生效策略判断。'
  return <span className="reference" tabIndex={0} aria-label={help} onClick={e=>{e.stopPropagation();e.currentTarget.focus()}}>
    <small className="readingHelp">{help}</small>
    <span>{fields[key][0]} {fixed(x)} {unit} · 参考{['正常','需关注','严重'][grade]}</span>
    <i style={{'--position':Math.min(99,Math.max(1,pos))+'%'}}/>
    <span>正常{days?'＞':'＜'}{a} · 严重{days?'≤':'≥'}{b} {unit}</span>
  </span>
}

function MetricRange({ metric, policy, point }) {
  const explanation = {
    CPU: '处理器的使用比例，持续偏高可能拖慢请求。',
    Memory: '内存使用比例，持续偏高时请检查进程和容器。',
    Disk: '系统根分区已用空间占比。',
    MS: '一次检查的响应时间，越低越快。',
    Days: 'TLS 证书剩余有效期，与域名注册到期不同。',
  }[metric]
  if (!explanation || !point) return null
  const limit = policy?.[({ MS: 'Latency', Days: 'TLS' })[metric] || metric]
  const unit = fields[metric][1]
  const last = value(point, metric)
  const expiry = metric === 'Days'
  const outside = expiry ? last < limit : last >= limit
  return <div className="metricRange" title={explanation}>
    <Reference metric={metric} last={last}/>
    {limit > 0 ? <span className={outside ? 'warn' : ''}>当前策略 · {expiry ? '低于' : '达到'} {limit} {unit}  · {outside ? '本次达到策略条件' : '本次未达到策略条件'}{!expiry && !!policy.Pressure && ' · 连续 '+policy.Pressure+' 次超限触发告警'}</span>
      : <small>{explanation}</small>}
  </div>
}

export function Trend({ resource, space, request, expanded = false, cursor = 0, recent, shared, policy }) {
  const [localResolution, precision] = useState(''),
    [localPeriod, localRange] = useState(['certificate','domain'].includes(resource.kind) ? 24 : 1),
    [metric, choose] = useState(''),
    [rows, set] = useState(null),
    [failed, warn] = useState(false)
  const resolution = shared?.resolution ?? localResolution
  const period = shared ? shared.period : localPeriod
  const range = shared ? shared.changePeriod : localRange
  const snapshot = !cursor && !resolution && period === 1 ? recent : undefined
  useEffect(() => {
    if (snapshot !== undefined) {
      set(snapshot?.map(observationPoint) ?? null)
      warn(false)
      return
    }
    let alive = true
    const load = () =>
      request('history', { space, target: resource.key, revision: period, operation: resolution, cursor })
        .then((r) => {
          if (alive) {
            const history = r.History || []
            set(resolution ? history : history.map(observationPoint))
            warn(false)
          }
        })
        .catch(() => {
          if (alive) warn(true)
        })
    set(null)
    load()
    const timer = setInterval(load, 15000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [period, resolution, resource.key, space, cursor, snapshot])
  const latest = !cursor && resource.latest
  const available = Object.keys(fields).filter((k) => k === 'State' || rows?.some((p) => value(p, k) != null || p.Signals?.Peaks?.[k]))
  const preferred = resource.kind === 'certificate' ? 'Days' : resource.kind === 'host' ? 'CPU' : 'MS'
  const selected = available.includes(metric) ? metric : available.includes(preferred) ? preferred : available[0]
  const series = plotPoints(rows || [], selected).filter(p => value(p, selected) != null)
  const peaks = rows?.map(p => p.Signals?.Peaks?.[selected]).filter(Boolean) || []
  const high = peaks.reduce((a,b) => !a || b.Value > a.Value ? b : a, null)
  const faults = rows?.map(p => p.Signals?.Fault).filter(Boolean) || []
  const fault = cursor ? faults.sort((a,b) => Math.abs(a.At - cursor) - Math.abs(b.At - cursor))[0] : faults.at(-1)
  return (
    <section className="trendPanel">
      {!cursor && resource.kind === 'domain' && !resource.lifecycle && (
        <div>
          <b>域名注册到期</b>
          <small className={'signal-' + resource.registration?.State}>
            {resource.registration?.Text || '等待查询'} · {resource.registration?.Domain || resource.name}
          </small>
          {!!resource.registration?.Expires && resource.registration.State !== 'unknown' && <small>到期 {when(resource.registration.Expires)}</small>}
          {!!resource.registration?.Checked && <small>RDAP 查询于 {when(resource.registration.Checked)}</small>}
        </div>
      )}
      <div className="between">
        <b>{cursor ? '告警前后各 30 分钟' : '历史趋势'}</b>
        {!cursor &&
        <select aria-label="时间范围" value={period} onChange={(e) => range(+e.target.value)}>
          {resolution !== 'day' && <option value={1}>近 1 小时</option>}
          <option value={24}>近 24 小时</option>
          <option value={168}>近 7 天</option>
          {(resolution === 'hour' || resolution === 'day') && (
            <>
              <option value={720}>近 30 天</option>
              <option value={2160}>近 90 天</option>
              <option value={8760}>近一年</option>
              {resolution === 'day' && (
                <>
                  <option value={17520}>近两年</option>
                  <option value={26280}>近三年</option>
                </>
              )}
            </>
          )}
        </select>}
      </div>
      {!cursor && <select
        aria-label="数据精度" disabled={!!shared && !shared.precision}
        value={resolution}
        onChange={(e) => {
          ;(shared?.precision || precision)(e.target.value)
          if (e.target.value === 'day' && period < 720) range(720)
          else if (period > 168 && e.target.value !== 'day') range(168)
        }}
      >
        <option value="">原始采样</option>
        <option value="minute">分钟汇总</option>
        <option value="hour">小时汇总</option>
        <option value="day">每日汇总</option>
      </select>}
      {resolution && (
        <small>
          汇总显示区间均值和实测峰值，累计值取末次读数。{resource.kind === 'job' && '任务指标取末次窗口及已记录的峰值，不累加重叠窗口。'}
          {resolution === 'day' ? '按 UTC 自然日统计，保留期内每天一个点。' : '每段保留异常证据。'}
        </small>
      )}
      {failed ? (
        <small role="alert">读取趋势失败</small>
      ) : !rows ? (
        <small>读取中…</small>
      ) : !rows.length ? (
        <small>{cursor ? '该时段暂无原始读数，可能已过保留期。' : '暂无已确认的采样记录'}</small>
      ) : (
        <>
          <select aria-label="趋势指标" value={selected} onChange={(e) => choose(e.target.value)}>
            {available.map((k) => (
              <option key={k} value={k}>
                {fields[k][0]} {fields[k][1]}
              </option>
            ))}
          </select>
          <MetricRange metric={selected} policy={policy} point={series.at(-1)} />
          <Spark points={rows} metric={selected} />
          {!!cursor && resource.kind === 'site' && <SiteChanges rows={rows} />}
          {rows.some(p => p.Job?.Received) && <small>包含离线补传读数，按采样时间显示。历史补传不会触发或解除当前告警。</small>}
          {high && <small>实测峰值 {fixed(high.Value / (fields[selected][2] || 1))} {fields[selected][1]} · {when(high.At)}{high.Instance && ' · 实例 ' + high.Instance.slice(0,12)}</small>}
          {rows.some(p => p.Signals?.Partial) && <small>部分旧汇总未记录峰值，无法还原完整范围。</small>}
          {fault && <small className="warn">{cursor ? '距告警最近的异常' : '最近异常'} · {when(fault.At)} · {fault.Text}{fault.Replayed && ' · 断网补传'}{fault.Instance && ' · 实例 ' + fault.Instance.slice(0,12)}</small>}
          {expanded && (
            <div className="split policyGrid">
              {available
                .filter((k) => k !== selected && k !== 'State')
                .map((k) => {
                  const nums = plotPoints(rows, k).map((p) => value(p, k)).filter((x) => x != null)
                  return (
                    <section key={k}>
                      <h3>{fields[k][0]}</h3>
                      <Spark points={rows} metric={k} />
                      <small>
                        图中范围 {fixed(Math.min(...nums))} – {fixed(Math.max(...nums))} {fields[k][1]}
                      </small>
                    </section>
                  )
                })}
            </div>
          )}
          <small>
            {when(rows[0].At)} 至 {when(rows.at(-1).At)} · {series.length} 个有效点{series.length===1 && "，只有一次读数，无法判断趋势"}
          </small>
          {selected === 'State' ? (
            <small>上方正常，下方异常。采样中断处留空。</small>
          ) : (
            !high && series.length > 0 && (
              <small>
                图中最高值 {fixed(Math.max(...series.map((p) => value(p, selected))))} {fields[selected][1]}
              </small>
            )
          )}
          {!!latest?.At && (
            <div className="trendValues">
              {available
                .filter((k) => k !== 'State' && value(latest, k) != null)
                .map((k) => (
                  <small key={k}>
                    {fields[k][0]} {fixed(value(latest, k))} {fields[k][1]}
                  </small>
                ))}
            </div>
          )}
          {!!latest?.At && (
            <small>
              最近采样 {when(latest.At)} · {latest.Text}
            </small>
          )}
        </>
      )}
    </section>
  )
}

export function summary(nodes) {
  const active = nodes.filter((n) => n.checks.length)
  if (!active.length) return '仅登记'
  if (active.some((n) => n.latest?.State === 'bad')) return '异常'
  if (active.some((n) => n.vantages?.some((v) => v.State === 'online' && v.Latest?.State === 'bad'))) return '外部异常'
  if (active.some((n) => n.latest?.State === 'warn')) return '有风险'
  if (active.some((n) => n.latest?.State === 'unknown' && coverageLabel(n) !== '按需等待')) return '状态未知'
  if (active.every(n => coverageLabel(n) === '按需等待')) return '按需等待'
  if (!active.every(n=>n.latest)) return '待验证'
  if (active.some(n=>n.kind==='site' && referenceGrade(n)?.grade)) return '访问偏慢'
  if (active.some(n=>referenceGrade(n)?.grade)) return '超出参考范围'
  return '正常'
}
const tone = (text) =>
  text === '正常' ? 'good' : text === '异常' || text === '外部异常' ? 'red' : ['有风险','访问偏慢','超出参考范围'].includes(text) ? 'warn' : 'unknown'

import { useTable } from '../prototype/Table.jsx'
import { incidentScope } from './impact.js'
import { coverageMap } from './topologyHealth.js'
import { CapacityNotice } from './Capacity.jsx'
import { briefing, coverageLabel } from './briefing.js'

export function Filter({ label, value, options, change }) {
  return (
    <select aria-label={'筛选' + label} value={value} onChange={(e) => change(e.target.value)}>
      <option value="">全部{label}</option>
      {Object.entries(options).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
  )
}

function GapNotice({ data, gaps, go, request, brief, reload }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const items = gaps.filter(n => brief?.Unread?.includes(n.key))
  if (!items.length) return null
  async function read() {
    setBusy(true)
    try {
      await request('gap-read', {space: data.Space, revision: brief.GapRevision})
      reload()
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <div className="impactList" role="status">
    <b className="warn">新增监控盲区 · {items.length} 项</b>
    <small>连续两次核对未取得有效读数。已读会同步到你的其他设备，盲区列表仍会保留。</small>
    {items.slice(0,3).map(n=><button key={n.key} onClick={()=>go('resources',n.key)}>
      {n.name} · {coverageLabel(n)}{coverageLabel(n) === '状态未知' && n.latest?.Text ? ' · ' + n.latest.Text : ''} <ArrowRight />
    </button>)}
    {failed && <small role="alert">同步失败，请重试。</small>}
    <button className="border" disabled={busy} onClick={read}>全部标为已读</button>
  </div>
}

function IncidentActions({event,request,reload,space}) {
  const time = Date.now()/1000
  const [error, warn] = useState(''),
    [busy, wait] = useState(false)
  async function ack(op = 'ack', revision = 0) {
    wait(true)
    try {
      await request(op, { space, target: event.ID, revision })
      reload()
      warn('')
    } catch (e) {
      warn(e.message)
    } finally {
      wait(false)
    }
  }
  return <>
    {error && <span role="alert">{error}</span>}
    {!event.Ended && (
      <button
        className="border"
        disabled={busy}
        onClick={() => ack('mute', event.Muted > time ? 0 : 60)}
      >
        {event.Muted > time ? '取消静默' : '静默 1 小时'}
      </button>
    )}
    {event.Phase === 'open' && (
      <button className="primary" disabled={busy} onClick={() => ack()}>
        确认告警
      </button>
    )}
  </>
}

export function IncidentBody({event, resource, space, request, catalog, go, edit, reload, children}) {
  const [expanded, expand] = useState(false)
  event = catalog.events?.find(e=>e.ID===event.ID) || event
  const seconds = Math.max(0, Math.floor((event.Ended || Date.now()/1000)-event.Opened))
  const [log,setLog] = useState(null)
  useEffect(()=>{
    if (!edit) return
    let current=true
    request('notifications',{space,operation:'incident',target:event.ID})
      .then(r=>{ if(current) setLog(r.Notify.Log || []) })
      .catch(()=>{ if(current) setLog(false) })
    return ()=>{current=false}
  },[space,event.ID,event.Phase,edit])
  return <>
    <p>触发 {when(event.Opened)} · {event.Ended ? phase[event.Phase]+' '+when(event.Ended) : '仍在持续'} · 持续 {seconds>=60 ? Math.floor(seconds/60)+' 分 ' : ''}{seconds%60} 秒</p>
    {!event.Ended && <div className="row">
      <small>{event.Phase==='ack' ? '已确认，等待检查恢复。' : '确认表示已看到告警，检查恢复后才会解除。'}</small>
      {edit && reload && <IncidentActions key={event.ID} {...{event,space,request,reload}}/>}
    </div>}
    {children || <ol><li>{when(event.Opened)} · {event.Message}</li>
      {event.Actor && <li>{event.Actor} 已确认</li>}
      {!!event.Ended && <li>{when(event.Ended)} · {phase[event.Phase]}</li>}</ol>}
    {edit && <details><summary>本组投递 · {log===null?'读取中':log===false?'无法读取':log.length? (log[0].Receipt?'接收端已回执':delivery[log[0].Status]):'暂无记录'}</summary>
      <small>渠道接受不代表最终收件。以下为同组通知。</small>
      {log && log.map(r=><p key={r.ID}>{when(r.Created)} · {channels[r.Channel]} · {r.Receipt?'接收端已回执':delivery[r.Status]}</p>)}
    </details>}
    {resource && <details onToggle={e=>expand(e.currentTarget.open)}><summary>事发时的性能变化</summary>
      {expanded && <Trend resource={resource} space={space} request={request} cursor={event.Opened}/>}
    </details>}
    <details open={!event.Ended}><summary>当前依赖与可能影响</summary>
      <small>事发时的依赖以项目事件时间树中的历史回放为准。</small>
      <Impact {...{event,catalog,go}}/>
    </details>
    <button className="border" onClick={()=>go('events',event.ID)}>处理与投递记录</button>
  </>
}

function Recoveries({data,request,catalog,go,edit}) {
  const [rows,setRows]=useState(null)
  const [active,select]=useState('')
  useEffect(()=>{
    let current=true
    request('catalog',{space:data.Space}).then(r=>{
      if(current) setRows((r.Catalog.events || []).filter(e=>e.Phase==='resolved' && e.Ended>=Date.now()/1000-86400).sort((a,b)=>b.Ended-a.Ended))
    }).catch(()=>{if(current)setRows(false)})
    return ()=>{current=false}
  },[data.Space])
  if (!rows?.length) return <p>{rows===null?'正在读取恢复记录…':rows===false?'读取失败':'当前事件列表中没有近期恢复记录'}</p>
  return rows.slice(0,5).map(event=>{
    const resource=catalog.resources.find(n=>n.key===event.Key)
    return <details key={event.ID} name="recoveries" className="incidentSteps" onToggle={e=>{if(e.currentTarget.open)select(event.ID);else select(old=>old===event.ID?'':old)}}>
      <summary>{resource?.name} · {event.Message} · 恢复 {when(event.Ended)}</summary>
      {active===event.ID && <IncidentBody {...{event,resource,request,catalog,go,edit}} space={data.Space}/>}
    </details>
  })
}

export function Monitor({ initial, catalog, data, query, request, page, go, Table, reload }) {
  const { projects, resources } = catalog,
    events = catalog.events || []
  const index = new Map(resources.map((n) => [n.key, n]))
  const [focused, inspect] = useState('')
  const chosen = initial
  const time = Date.now() / 1000
  const scopes = new Map()
  const affected = e => {
    const key = JSON.stringify([e.Key,e.Rule])
    if (!scopes.has(key)) scopes.set(key,incidentScope(e,catalog,index).projects)
    return scopes.get(key)
  }
  const values = (e) => [
    e.Message,
    phase[e.Phase],
    index.get(e.Key)?.name || e.Key,
    [...affected(e)].join('、') || '—',
    when(e.Opened),
    e.Ended ? when(e.Ended) : Math.max(0, Math.floor((time - e.Opened) / 60)) + ' 分钟',
  ]
  const [status, setStatus] = useState('')
  const [project, setProject] = useState('')
  const projectLabels = Object.fromEntries(projects.map(p => [p.id, scopeLabel(p)]))
  const projectNames = Object.fromEntries(projects.map((p) => [p.id, p.title]))
  const list = page !== 'events' ? [] : events.filter((e) =>
    (!status || e.Phase === status) &&
    (!project || affected(e).has(projectNames[project])) &&
    (!query || search(values(e), query)),
  )
  const event = chosen ? list.find((e) => e.ID === chosen) : list[0]
  const item = index.get(event?.Key)
  const edit = data.Role !== 'viewer'
  const daily = page === 'daily' ? briefing(catalog, time) : null
  const [showRecent,recent] = useState(false)
  const leadBox = React.useRef(null)
  const [active,selectIncident] = useState('')
  const groupsPage = useTable(daily?.pending?.slice(1) || [], [], null, data.Space)
  if (page === 'events')
    return (
      <div className="scanPage">
        {chosen && !event && <p role="status">当前列表中找不到指定事件，请检查筛选条件或选择其他事件。</p>}
        {event && (
          <section className="briefing">
            <div>
              <small>
                {phase[event.Phase]} · 触发 {when(event.Opened)}{event.Ended ? ' · 结束 '+when(event.Ended) : ''}
              </small>
              <h2>
                {item?.name} · {event.Message}
              </h2>
              <p>
                {[...affected(event)].join('、') || '未关联项目'} · {item?.host} {event.Actor && ' · 已由 ' + event.Actor + ' 确认'}
              </p>
              {event.Muted > time && !event.Ended && <small>同组通知静默至 {when(event.Muted)}</small>}
            </div>
            <div className="row">
              {edit && <button className="border" onClick={() => go('notifications', event.ID)}>本组投递记录</button>}
              {edit && <IncidentActions key={event.ID} {...{event,request,reload}} space={data.Space}/>}
              <button className="border" onClick={() => go('resources', event.Key)}>
                查看资源
              </button>
            </div>
          </section>
        )}
        {event && item && <details key={event.ID} onToggle={e => inspect(e.currentTarget.open ? event.ID : '')}>
          <summary>查看告警时段趋势 · {item.name}</summary>
          {focused === event.ID && <Trend key={event.ID} resource={item} space={data.Space} request={request} cursor={event.Opened} />}
        </details>}
        {event && <Impact event={event} catalog={catalog} go={go} />}
        <Table
          items={list}
          filterKey={JSON.stringify([status, project, query])}
          filters={<>
            <Filter label="状态" value={status} options={phase} change={setStatus} />
            <Filter label="所属项目" value={project} change={setProject}
              options={project && !projectNames[project] ? { ...projectLabels, [project]: '项目已不可用' } : projectLabels} />
          </>}
          columns={['事件', '状态', '资源', '可能涉及项目', '首次发生', '结束或持续时间']}
          values={values}
          select={(e) => go('events', e.ID)}
        />
      </div>
    )
  const groups = projects
    .map((p) => ({ p, nodes: resources.filter((n) => n.projects.includes(p.title)) }))
    .filter(({ p, nodes }) => search([p.title, ...nodes.map((n) => n.name)], query))
  const { pending, opened, recovered, ongoing, expiry, monitored, covered, unknown } = daily
  const coverage = edit && catalog.brief?.Notifications
  const lead = pending[0]?.event
  const target = index.get(lead?.Key)
  const entries = lead ? incidentScope(lead,catalog,index).entries : []
  const entryStatus = entries.length ? '当前关联入口 · '+summary(entries) : '缺少关联入口证据，无法判断公网影响'
  const site = projects.length === 1 && resources.find(n => n.kind === 'site' && n.evidence === 'public-url')
  const singleSite = site && resources.every(n => n.projects.includes(projects[0].title) &&
    (n === site || (['certificate','domain'].includes(n.kind) && n.name === site.name.split('/')[0])))
  const setup = coverage && monitored > 0 && !coverage.Enabled && (!lead || singleSite)
  const count = monitored - unknown
  const map = coverageMap(catalog)
  const gaps = resources.filter(n=>map.get(n.key)?.group==='监控盲区')
  const blind = gaps.length
  const first = resources.filter(n => n.firstPending).length
  function scopeCount(names) {
    const affected = projects.filter(p => names.has(p.title))
    const businesses = new Set(affected.map(p => p.parent || p.id))
    return affected.some(p => p.stage)
      ? businesses.size + ' 个项目 · ' + names.size + ' 个环境'
      : names.size + ' 个项目'
  }
  const reuse = resources.filter(n=>map.get(n.key)?.group==='可复用检查').length
  const coverageText = [count+' 项有近期读数', reuse && reuse+' 项可复用检查', daily.waiting && daily.waiting+' 项按需等待',
    first && first+' 项等待首检', unknown > daily.waiting+first && (unknown-daily.waiting-first)+' 项缺少有效读数'].filter(Boolean).join('，')
  const external = probeOverview(catalog.probes)
  return (
    <div className="dailyMonitor">
      <section className="briefing">
        <div>
          <small>
            {lead ? '今天先处理' : '今日概况'} · {projects.filter(p => !p.parent).length} 个项目 · {resources.length} 个资源
          </small>
          <h2>
            {lead
              ? (target?.name || lead.Key) + ' · ' + lead.Message
              : !projects.length
                ? resources.length ? '独立资源 · '+summary(resources) : '接入网址或服务器'
                : !monitored ? '还未启用监控'
                  : count ? '当前没有活动告警' : first === monitored ? '正在进行首次检查' : '暂无有效读数'}
          </h2>
          <p>
            {lead
              ? (pending[0].projects.size ? '可能影响 ' + [...pending[0].projects].slice(0, 2).join('、') +
                  (pending[0].projects.size > 2 ? ' 等，涉及 ' + scopeCount(pending[0].projects) : '') : '暂未确认受影响项目') +
                  ' · '+entryStatus+' · 首次发生 ' + when(lead.Opened)
              : !projects.length
                ? resources.length ? coverageText : '输入公网网址，或安装 Agent 发现服务。'
                : coverageText}
          </p>
        </div>
        <button
          className="primary"
          onClick={() => (lead ? (leadBox.current.open = !leadBox.current.open) : singleSite ? go('projects',projects[0].id) : go(projects.length ? 'projects' : resources.length ? 'resources' : 'discovery'))}
        >
          {lead ? (active===lead.ID?'收起影响路径':'查看影响路径') : singleSite ? '查看项目拓扑' : projects.length ? '全部项目' : resources.length ? '查看资源' : '接入中心'} <ArrowRight />
        </button>
      </section>
      <div className="row">
        {edit && !!resources.length && <details><summary>＋ 添加监控</summary><div className="row">
          <button onClick={()=>go('discovery')}>安装 Agent</button>
          <button onClick={()=>go('discovery','@sources')}>连接外部平台</button>
          <button onClick={()=>go('discovery','@website')}>直接监控网址</button>
        </div></details>}
        <button onClick={()=>go('events')}>全部事件 · 待处理 {catalog.brief?.Groups ?? pending.length} 组</button>
        {!!recovered && <button aria-expanded={showRecent} onClick={()=>recent(!showRecent)}>近 24 小时恢复 {recovered} 条 {showRecent?'▴':'▾'}</button>}
      </div>
      {showRecent && !!recovered && <section><small>全空间 · 仅展示最近 5 条</small><Recoveries {...{data,request,catalog,go,edit}}/></section>}
      {lead && <details key={lead.ID} ref={leadBox} className="incidentSteps" name="brief-events" onToggle={e=>{if(e.currentTarget.open)selectIncident(lead.ID);else selectIncident(old=>old===lead.ID?'':old)}}>
        <summary>本次告警 · 时间树与影响</summary>
        {active===lead.ID && <IncidentBody event={lead} resource={target} space={data.Space} {...{request,catalog,go,edit,reload}}/>}
      </details>}
      {pending.length>1 && <details><summary>其他待处理 · {pending.length-1} 组</summary>
          {catalog.brief?.Active > events.length && <small>以下按最近 1000 条活动事件排序</small>}
          {groupsPage.items.map(({ event: e, projects: affected, count }) => (
            <details key={e.ID} className="incidentSteps" name="brief-events" onToggle={ev=>{if(ev.currentTarget.open)selectIncident(e.ID);else selectIncident(old=>old===e.ID?'':old)}}><summary className="item between">
              <span>
                <b>{e.Message}</b>
                <small>
                  {index.get(e.Key)?.name} · {when(e.Opened)} · {scopeCount(affected)}{count > 1 && ' · 合并 ' + count + ' 条'}
                </small>
              </span>
              <span className={e.Actor ? 'warn' : 'red'}>{phase[e.Phase]}</span>
            </summary>
              {active===e.ID && <IncidentBody event={e} resource={index.get(e.Key)} space={data.Space} {...{request,catalog,go,edit,reload}}/>}
            </details>
          ))}
          {groupsPage.pager}
      </details>}
      {singleSite && <div className="taskSummary" role="group" aria-label="网址监控结果">
        <div className="between row">
          <b>{site.name}</b>
          {lead && <button onClick={() => go('projects',projects[0].id)}>查看项目拓扑 <ArrowRight /></button>}
        </div>
        {[site,...resources.filter(n => n !== site)].map(n => {
          const reading = localCheck(n)
          const status = summary([{...n,latest:reading}])
          const text = reading?.Text
          const comparison = compareChecks(n)
          return <button key={n.key} className="between item" onClick={() => go('resources',n.key)}>
            <span>{n.kind === 'domain' ? 'DNS 解析' : n.kind === 'certificate' ? 'SSL 证书' : '网站响应'}
              {n.checks.length > 0 && text && <small>{n.kind === 'site' && /^\d{3} ·/.test(text) ? 'HTTP ' : ''}{text}
                {reading.At > 0 && ' · ' + when(reading.At)}</small>}
              {comparison && <small>多点对照 · {comparison}</small>}
            </span>
            <span className={'tag ' + tone(status)}>{status}</span>
          </button>
        })}
        {resources.filter(n => n.kind === 'domain').map(n =>
          <button key={'expiry-'+n.key} className="between item" onClick={() => go('resources',n.key)}>
            <span>域名注册到期</span>
            <span className={n.registration?.State === 'bad' || n.registration?.Conflict ? 'warn' : ''}>
              {n.registration?.Text || '尚无注册日期'}{n.registration?.Conflict && ' · 日期冲突，请核对'}
            </span>
          </button>)}
        {edit && <button onClick={() => go('policy')}>设置域名与证书提醒 <ArrowRight /></button>}
      </div>}
      {daily.tlsFailures > 1 && <div className="taskSummary">
        <b className="warn">近 5 分钟有 {daily.tlsFailures} 个不同域名的入口未通过 TLS 校验</b>
        <span>先从其他网络核对访问结果，再检查监控端的时钟、网络和根证书。多个入口可能共用检测环境。</span>
        <button onClick={() => go('resources','@group/site')}>对照网站与接口</button>
      </div>}
      <CapacityNotice {...{catalog,go}} />
      <GapNotice key={JSON.stringify([data.Space,data.User])} brief={catalog.brief} {...{data,gaps,go,request,reload}}/>
      {setup && (
        <div className="between item">
          <span>{singleSite ? '未启用通知渠道。监控会继续，发生故障或恢复时不会向你发送消息。' : count ? '已有检测结果。试发通知并核对收件后启用渠道。' : '正在等待有效读数。可先配置通知，或到资源详情核对检测状态。'}</span>
          <button className="border" onClick={() => go('notifications')}>设置并试发通知</button>
        </div>
      )}
      <details className="briefStats" open={!!(coverage?.Failed || coverage?.Uncertain || coverage?.Unavailable)}>
      <summary>监控覆盖与通知 · {monitored} / {resources.length} 项已设检查{blind > 0 && ' · ' + blind + ' 项盲区'}</summary>
      {projects.length > 0 && <small>
        近 24 小时新增 {opened} 条 · 恢复 {recovered} 条 · 持续超 24 小时 {ongoing} 条 · 到期提醒 {expiry} 条
        {!catalog.brief && events.length >= 1000 && ' · 仅统计当前列表的 1000 条事件'}
      </small>}
      {!!catalog.brief?.Recurring?.length && <details>
        <summary>近 24 小时反复告警 · 同一资源同一原因至少 3 次，最多列出前三项</summary>
        {catalog.brief.Recurring.map(r => <div key={JSON.stringify([r.Key, r.Message])}>
          <button onClick={() => go('resources', r.Key)}>{index.get(r.Key)?.name} · {r.Message} · {r.Count} 次 <ArrowRight /></button>
        </div>)}
      </details>}
      {resources.length > 0 && <div className="between row">
        <button onClick={() => go(projects.length ? 'projects' : 'resources')}>已设监控 · {!!projects.length && <>{covered}/{projects.length} {projects.some(p => p.stage) ? '个环境' : '个项目'} · </>}{monitored}/{resources.length} 项资源 <ArrowRight /></button>
        {blind > 0 && <button className="warn" onClick={() => go('resources','@coverage/gaps')}>查看监控盲区 · {blind} 项 <ArrowRight /></button>}
        {coverage && (!singleSite || !setup || coverage.Unavailable || coverage.Failed || coverage.Uncertain) ? <button onClick={() => go('notifications')}>
          {coverage.Enabled ? '已启用 ' + coverage.Enabled + ' 个通知渠道' : '未启用可用渠道 · 配置通知'}
          {coverage.Unavailable > 0 && ' · 配置异常 ' + coverage.Unavailable + ' 个'}
          {(coverage.Failed > 0 || coverage.Uncertain > 0) &&
            ' · 近 24 小时失败 ' + coverage.Failed + ' 条，待核对 ' + coverage.Uncertain + ' 条'}
          <ArrowRight />
        </button> : null}
      </div>}
      {external && (
        <button className="item between" onClick={() => go('probes')}>
          <span><b>外部探针</b><small>{external}</small></span>
          <span className="row">多点对照 <ArrowRight /></span>
        </button>
      )}
      </details>
        <section>
          <h2>项目状态</h2>{query && <small>仅筛选项目列表，以上提醒来自整个工作空间。</small>}
          {groups.filter(({p})=>!p.parent || !groups.some(g=>g.p.id===p.parent)).map(({ p, nodes }) => {
            const tests=groups.filter(g=>g.p.parent===p.id)
            const status = summary(nodes)
            const waiting = nodes.filter(n=>coverageLabel(n)==='按需等待').length
            const alert = pending.some(g=>g.projects.has(p.title))
            return (
              <div className="briefProject" key={p.id}><button className="item between" onClick={() => go('projects', p.id)}>
                <span>
                  <b>{scopeLabel(p)}</b>
                  <small>
                    {nodes.length} 个资源 · {nodes.filter((n) => n.checks.length).length} 项监控 · {nodes.filter((n) => coverageLabel(n) === "有检测结果").length} 项有读数{waiting>0 && ' · '+waiting+' 项按需等待'}
                    {alert ? ' · 有活动告警' : ['访问偏慢','超出参考范围'].includes(status) && (catalog.brief?.Active>events.length ? ' · 请核对告警记录':' · 未触发告警')}
                  </small>
                </span>
                <ProjectTrend nodes={nodes} trends={catalog.brief?.Trends} />
                <span className={'tag ' + tone(status)}>{status}</span>
              </button>
              {tests.map(t=><button key={t.p.id} className="row" onClick={()=>go('projects',t.p.id)}>↳ {scopeLabel(t.p)} · {summary(t.nodes)}</button>)}</div>
            )
          })}
          {!groups.length && <small>暂无匹配的项目</small>}
        </section>
    </div>
  )
}

function ProjectTrend({ nodes, trends }) {
  const n = nodes.filter(n=>n.kind==='site' && n.latest?.State!=='unknown' && n.latest?.MS!=null).sort((a,b)=>b.latest.MS-a.latest.MS)[0] || nodes.find(n=>n.kind==='host' && n.latest?.CPU!=null) || nodes.find(n=>n.latest?.MS!=null || n.latest?.CPU!=null)
  const samples = trends?.[n?.key] || []
  if (!n || n.latest.State==='unknown') return null
  if (!samples.length) return <Reference node={n}/>
  const m = n.latest.MS != null ? 'MS' : 'CPU'
  return (
    <><span className="projectSpark" title={n.name + ' · ' + fields[m][0]}>
      <Spark points={samples} metric={m} small />
      <small>
        {n.name} · {fields[m][0]}
      </small>
    </span><Reference node={n}/></>
  )
}

export function Notifications({ data, request, Table, query, Modal, initial, go }) {
  const [method, setMethod] = useState('')
  const [status, setStatus] = useState('')
  const [channel, open] = useState(''),
    [message, info] = useState('')
  const [view, set] = useState(null),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const load = () =>
    request('notifications', { space: data.Space, ...(initial ? { operation: 'incident', target: initial } : {}) })
      .then((r) => { warn(''); set(r.Notify) })
      .catch((e) => warn(e.message))
  useEffect(() => {
    load()
  }, [data])
  useEffect(() => {
    if (!view?.Log?.some((r) => ['pending', 'sending'].includes(r.Status))) return
    const timer = setTimeout(load, 5000)
    return () => clearTimeout(timer)
  }, [view, data.Space])
  async function act(op, k, name, destination) {
    wait(true)
    warn('')
    try {
      await request(op, { space: data.Space, target: k, name, destination })
      info(op === 'test-channel' ? '已加入试发队列，请查看投递记录。' : '渠道设置已更新')
      await load()
    } catch (e) {
      if (op.endsWith('destination')) throw e
      warn(e.message)
    } finally {
      wait(false)
    }
  }
  const values = (r) => [
    r.Body,
    r.Receipt ? '接收端已回执' : delivery[r.Status],
    channels[r.Channel],
    when(r.Created),
    r.Attempts,
    r.Status === 'pending' && r.Attempts ? when(r.Due) : '—',
    when(r.Accepted),
    r.ID,
  ]
  return (
    <div className="scanPage">
      {!initial && view && (
        <div className="taskSummary">
          <b>{view.Enabled?.length ? '已启用 ' + view.Enabled.length + ' 个通知渠道' : '当前只记录站内事件'}</b>
          <span>{view.Enabled?.length ? '检查最近一次投递，确认告警和恢复通知能送到。' : '先配置一个渠道，试发并核对收件，再点启用。只试发不会开启提醒。'}</span>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {channel && (
        <Destination
          channel={channel}
          title={channels[channel]}
          Modal={Modal}
          close={() => open('')}
          act={act}
          custom={view.Custom?.includes(channel)}
        />
      )}
      {error && <span role="alert">{error}</span>}
      {!initial && view &&
        [true,false].map(enabled=>{
          const entries=Object.entries(channels).filter(([k])=>!!view.Enabled?.includes(k)===enabled && (k!=='relay'||enabled||view.Available?.includes(k)))
          const rows=entries.map(([k, title]) => {
          const ready = view.Available?.includes(k),
            on = view.Enabled?.includes(k)
          if (k === 'relay' && !ready && !on) return null
          const last = view.Log?.find(r => r.Channel === k)
          return (
            <div key={k} className="between item channelRow">
              <strong>
                {title}
                <small>{ready ? (on ? '已启用' : '未启用') : '未配置'}</small>
                {last && <small>最近投递 · {when(last.Created)} · {last.Receipt ? '接收端已回执' : delivery[last.Status]}</small>}
              </strong>
              <div className="row">
                {k !== 'relay' && <button className="border" onClick={() => open(k)}>
                  配置{title}
                </button>}
                {ready ? (
                  <button className="border" disabled={busy} onClick={() => act('test-channel', k, '')}>
                    试发
                  </button>
                ) : null}
                {(ready || on) && (
                  <button className="primary" disabled={busy} onClick={() => act('channel', k, on ? 'off' : 'on')}>
                    {on ? '停用' : '启用'}
                  </button>
                )}
              </div>
            </div>
          )
        })
        return enabled ? <React.Fragment key="on">{rows}</React.Fragment> : entries.length>0 && <details key="off" open={!view.Enabled?.length}><summary>未启用渠道 · {entries.length}</summary>{rows}</details>
      })}
      {!initial && view && <details>
        <summary>更多提醒 · 主机容量与监控盲区</summary>
      {view && <div className="row">
        <b>主机容量预警</b>
        <small>磁盘空间紧张、预计 7 天内耗尽或用量持续升高时，每台主机合并提醒。两次核对后通知，风险加重或恢复时再提醒。{view.Enabled?.length ? '沿用已启用的渠道和维护窗口。' : '请先启用通知渠道。'}</small>
        <button className="border" disabled={busy} onClick={() => act('capacity-notify', view.CapacityNotify ? 'off' : 'on')}>
          {view.CapacityNotify ? '关闭容量通知' : '开启容量通知'}
        </button>
      </div>}
      {view && <div className="row">
        <b>新增监控盲区</b>
        <small>每分钟核对，连续两次缺少读数时合并提醒。{view.Enabled?.length ? '发送至已启用的渠道。' : '尚未启用渠道，当前仅在简报提醒。'}</small>
        <button className="border" disabled={busy} onClick={() => act('gap-notify', view.GapNotify ? 'off' : 'on')}>
          {view.GapNotify ? '关闭盲区通知' : '开启盲区通知'}
        </button>
      </div>}
      </details>}
      <div className="between">
        <h2>{initial ? '本组投递记录' : '投递记录'}</h2>
        {initial && <>
          <button onClick={() => go('events', initial)}>返回事件</button>
          <button onClick={() => go('notifications')}>全部投递记录</button>
        </>}
        <button className="border" disabled={busy} onClick={load}>刷新投递记录</button>
      </div>
      {view && !view.Log?.length && <small>{initial ? '本组暂无投递记录。请核对启用渠道、生效策略、静默和维护时间。' : '还没有投递记录。可先试发一条消息。'}</small>}
      {view?.Log?.some((r) => r.Status === 'failed') && (
        <p className="warn">有消息投递失败。核对接收地址和权限后重新试发。投递失败仅表示通知异常。</p>
      )}
      {view?.Log?.some((r) => r.Status === 'uncertain') && (
        <p role="status">部分消息的送达结果待核对。请先按消息编号和时间检查接收端，系统已停止自动重发。</p>
      )}
      <small>
        显示最近 100 条。明确失败最多尝试 3 次，重试间隔为 30 秒、60 秒。渠道接受不代表用户已读。Webhook 返回与消息编号一致的 X-Pascal-Receipt 时，显示接收端回执。
      </small>
      <Table
        items={(view?.Log || []).filter((r) =>
          (!method || r.Channel === method) &&
          (!status || (r.Receipt ? 'receipt' : r.Status) === status) &&
          search(values(r), query),
        )}
        filterKey={JSON.stringify([status, method, query])}
        filters={<>
          <Filter label="状态" value={status} options={{ ...delivery, receipt: '接收端已回执' }} change={setStatus} />
          <Filter label="渠道" value={method} options={channels} change={setMethod} />
        </>}
        columns={['通知', '状态', '渠道', '创建时间', '尝试次数', '预计重试', '接受时间', '消息编号']}
        values={values}
      />
    </div>
  )
}
