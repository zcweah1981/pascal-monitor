import { Topology } from './Discovery.jsx'
import { routes } from './discovery.js'
import { projectCount, scopeActivity, normalBeforeClose, observing, projectNodes, projectReadings, summary, siteReading, referenceGrade } from './projectHealth.js'
export { summary } from './projectHealth.js'
import { jobFields, jobValue, observationPoint } from './jobMetrics'
import { Destination, Impact } from './Center.jsx'
import React, { useEffect, useState } from 'react'
import { ArrowRight, CaretRight, CheckCircle, WarningCircle, ChartBar, Lightning, Cloud, Planet, Globe, Cube, ChatCircle, Cpu, Database, Newspaper, Storefront } from '@phosphor-icons/react'
import { scopeLabel } from './business.js'
import { compareChecks, localCheck, probeOverview } from './vantage.js'

const phase = { open: '待处理', ack: '已确认', resolved: '已恢复', disabled: '已停用' }
const channels = { relay: '异地接收端', wecom: '企业微信', feishu: '飞书', email: '邮件', webhook: 'Webhook', telegram: 'Telegram' }
const countHint = '触发和恢复分别按发生时间统计，部分告警可能在 24 小时前就已触发。'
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
function Spark({ points: rows, metric, small, limit, resource }) {
  const points = plotPoints(rows, metric)
  const good = points.filter((p) => value(p, metric) != null)
  if (!good.length) return null
  const xs = points.map((p) => p.At),
    ys = good.map((p) => value(p, metric))
  const band = resource && !resource.job && referenceGrade(resource,metric,0)
  const span = xs.at(-1) - xs[0] || 1,
    top = Math.max(...ys, 1, limit || 0, band ? Math.max(band.a,band.b)*1.15 : 0)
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
  const chart = (
    <svg
      className={small ? 'spark' : 'trendPlot'}
      viewBox="0 0 300 72"
      role="img"
      aria-label={fields[metric][0] + '趋势'}
      preserveAspectRatio="none"
    >
      {band && [0,Math.min(band.a,band.b),Math.max(band.a,band.b),top].map((v,i,marks)=>i>0 &&
        <rect key={i} x="4" width="292" y={66-v*60/top} height={(v-marks[i-1])*60/top}
          fill={['var(--good)','var(--warn)','var(--bad)'][band.days?3-i:i-1]} opacity=".12"/>)}
      {!small && [6, 36, 66].map((y) => <path key={y} stroke="var(--line)" d={'M4 ' + y + 'H296'} />)}
      {limit>0 && <path stroke="var(--warn)" strokeDasharray="4 3" d={'M4 '+(66-limit*60/top)+'H296'}><title>当前阈值 {limit}</title></path>}
      {coords.map(
        (a) =>
          a && (
            <g key={a.p.At + (a.p.peak ? '-peak' : '')}>
              {!a.p.peak && a.previous && !a.previous.p.peak && a.p.Instance === a.previous.p.Instance && a.p.ServiceOnly === a.previous.p.ServiceOnly &&
                a.p.At - a.previous.p.At <=
                  Math.max(90, span / 60, a.p.Job?.Run ? a.p.Seconds : 0, metric === 'MS' || metric === 'Days' ? 600 : 0) && (
                  <React.Fragment>
                  {small && <path d={`M${a.previous.x} 70 V${a.previous.y} L${a.x} ${a.y} V70Z`} fill="currentColor" opacity=".12"/>}
                  <line
                    x1={a.previous.x}
                    y1={a.previous.y}
                    x2={a.x}
                    y2={a.y}
                    stroke="currentColor"
                    strokeWidth="1.8"
                    vectorEffect="non-scaling-stroke"
                  /></React.Fragment>
                )}
              <circle
                cx={a.x}
                cy={a.y}
                r={small ? 2 : a.p.State==='bad' ? 1.7 : coords.length>90 ? .6 : 1.2}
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
  if (small || metric==='State') return chart
  return <>
    <small className="plotTicks"><span>0 — {fixed(top)} {fields[metric][1]}</span>{band && <span>参考分界 · {band.a} / {band.b} {fields[metric][1]}</span>}</small>
    {band ? <div className="scaledPlot">
      <small className="axisBand"><span>{fixed(top)}</span><span>{fixed(top/2)}</span><span>0</span></small>
      {chart}
    </div> : chart}
  </>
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

function metricHelp(key,node) {
  return ({MS:node.kind==='site'?'从发出请求到收到响应的时间，越短越快。':'检查耗时，越短越快。',Days:'证书剩余有效期，越少越需关注。',Disk:'根分区已用空间占比。',CPU:node.kind==='container'?'按单核计算，100% 约为一个核心，多核可超过 100%。':'处理器使用比例。',Memory:'内存使用比例。'})[key] || ''
}

export function Reference({node,metric,last,compact,mini,expanded=true,watching}) {
  const result = referenceGrade(node,metric,last)
  if (!result) return null
  const {key,x,a,b,days,grade} = result
  const max = days ? a*1.5 : key==='MS' ? b*1.5 : 100
  const pos = Math.max(1, Math.min(99,100*x/max))
  const bounds = days ? [b,a] : [a,b]
  const unit=fields[key][1]
  const help = metricHelp(key,node)+'分段标尺仅供参考，黄色为需关注，红色为严重。实际告警按生效策略判断。'
  const labels = ['正常 '+(days?'＞':'＜')+a, '轻微 '+(days?b+' < 值 ≤ '+a:a+' ≤ 值 < '+b), '严重 '+(days?'≤':'≥')+b]
  const order = days ? [2,1,0] : [0,1,2]
  const colors = ['good','warn','red']
  return <span className={'focusScale'+(mini?' mini':'')} title={help}>
    <span className="scaleValue">
      <b className={colors[grade]}>{fixed(x)} {unit}{!mini && !watching && ' · '+['正常','轻微','严重'][grade]}</b>
      {(mini || !expanded) && <small>{labels[0]} {unit}</small>}
    </span>
    <span className="scaleTrack" style={{gridTemplateColumns:bounds[0]+'fr '+(bounds[1]-bounds[0])+'fr '+(max-bounds[1])+'fr'}}>
      {order.map(i=><i key={i} className={colors[i]}/>)}<em style={{left:pos+'%'}}/>
    </span>
    {!mini && expanded && <span className="scaleValue">{order.map(i=><small key={i} className={colors[i]}>{labels[i]} {unit}</small>)}</span>}
    {!compact && !mini && <span>{fields[key][0]} <span className="helpPoint" tabIndex={0} role="note" aria-label={help}>ⓘ<small className="readingHelp">{help}</small></span></span>}
  </span>
}

const jobMetric = {queue:'Depth',pg_queue:'Depth',worker_stats:'Depth',pg_worker:'Failed',pg_sync:'Age',postgres:'MS',redis:'MS',health_http:'MS',health_tcp:'MS'}
function primaryMetric(n) {
  if (!n.latest || n.latest.State==='unknown') return ''
  if (n.job && jobMetric[n.job.Source]) return jobMetric[n.job.Source]
  if (n.kind==='certificate') return 'Days'
  if (n.kind==='site') return 'MS'
  return ['Depth','CPU','Memory','MS','Clients','Age','Bytes'].find(k=>value(n.latest,k)!=null) || ''
}

function policyNote(metric, limit, reading, policy) {
  if (limit == null) return '策略未知'
  if (metric==='MS' && limit===0) return '未开启响应时间告警，可用性仍单独检查'
  if (metric==='Days') return '低于 '+limit+' 天提醒'
  return '连续 '+policy.Pressure+' 次达到 '+limit+' '+fields[metric][1]+' 触发。'+(reading>=limit?'本次达到阈值':'本次未达阈值')
}

export function MetricCells({node,alert,open,policy}) {
  const watching=observing(alert,node)
  const alertText=watching?'恢复观察中':'有活动告警'
  const key=primaryMetric(node)
  const jobKey=jobMetric[node.job?.Source]
  const reading=!key ? null : jobKey ? node.job.Sample?.[key] : value(node.latest,key)
  const band=!jobKey && reading!=null && referenceGrade(node,key,reading)
  const state=node.firstPending?'等待首检':summary([node])
  const threshold = band && policy?.[({MS:'Latency',Days:'TLS'})[key] || key]
  const rule = band && policyNote(key,threshold,reading,policy)
  if (!key) return <>
    <span><b>{node.kind==='domain'?'域名检查':'状态检查'}</b><small>{node.name}</small></span>
    <span>{node.latest?.Text!==state && node.latest?.Text}{open && <small>{when(node.latest?.At)}</small>}</span>
    <small>{open && '当前无可用的数值指标'}</small>
    <span className={alert?'red':tone(state)}>{state}<small>{alert?alertText+' ':''}{open?'▴':'▾'}</small></span>
  </>
  if (band) return <>
    <span><b>{fields[key][0]}</b> <span className="helpPoint" tabIndex={0} onClick={e=>{e.stopPropagation();e.currentTarget.focus()}}>ⓘ<small className="readingHelp">{metricHelp(key,node)}{rule}。色带只表示参考范围。</small></span><small>{node.name}</small>
      {(alert || node.latest.State!=='ok' || state==='外部异常') && <small className={watching?'warn':'red'}>{alert?alertText:state}</small>}
    </span>
    <Reference node={node} metric={key} last={reading} compact expanded={open} watching={watching}/>
    <span aria-hidden="true">{open?'⌃':'⌄'}</span>
    {open && <small className="metricRule">{when(node.latest.At)} · 策略 · {rule} · {watching?'读数已回落，等待连续检查确认恢复':alert?'有活动告警':band.grade?'超出参考范围，当前未见活动告警':'未见活动告警'}</small>}
  </>
  return <>
    <span><b>{fields[key][0]}</b><small>{node.name}</small></span>
    <span>{reading==null ? '暂无读数' : fixed(reading)+' '+fields[key][1]}{open && <small>{when(jobKey && reading!=null ? node.job.Run : node.latest?.At)}</small>}</span>
    {state==='按需等待' ? <small>等待下次任务执行，当前不判定故障</small> : jobKey && node.job.Timeout>0 ? <span>未设通用参考值 · 告警策略 ≥ {node.job.Timeout} {fields[jobKey][1]}<small>{jobKey==='Depth'?'尚待处理的任务量，持续增长时核对处理进度。':({Failed:'失败次数达到阈值时需检查任务执行情况。',Age:'距离上次成功的时间，过长可能表示任务停止。',MS:'健康检查耗时，越短越快。'}[jobKey] || '按接入时设置的阈值判断')}</small></span> : <small>未设通用参考值</small>}
    <span className={alert?'red':tone(state)}>{state}
      <small>{alert?alertText:open?'未见活动告警':''} {open?'▴':'▾'}</small>
    </span>
  </>
}

function MetricRange({ metric, policy, point, node }) {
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
    <Reference node={node} metric={metric} last={last}/>
    {limit===0 && metric==='MS' ? <span>{policyNote(metric,limit,last,policy)}</span> : limit > 0 ? <span className={outside ? 'warn' : ''}>当前策略 · {expiry ? '低于' : '达到'} {limit} {unit}  · {outside ? '本次达到策略条件' : '本次未达到策略条件'}{!expiry && !!policy.Pressure && ' · 连续 '+policy.Pressure+' 次超限触发告警'}</span>
      : <small>{explanation}</small>}
  </div>
}

export function Trend({ startMetric='', resource, space, request, expanded = false, cursor = 0, recent, shared, policy, inReport }) {
  const [localResolution, precision] = useState(''),
    [localPeriod, localRange] = useState(['certificate','domain'].includes(resource.kind) ? 24 : 1),
    [metric, choose] = useState(startMetric),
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
  const preferred = jobMetric[resource.job?.Source] || primaryMetric(resource) || 'MS'
  const selected = available.includes(metric) ? metric : available.includes(preferred) ? preferred : available[0]
  const limit = !cursor && resource.job && jobMetric[resource.job.Source]===selected ? resource.job.Timeout : null
  const series = plotPoints(rows || [], selected).filter(p => value(p, selected) != null)
  const high = selected==='State' ? null : selected==='Days' ? series.at(-1) : series.reduce((a,b)=>!a || value(b,selected)>value(a,selected) ? b : a,null)
  const faults = rows?.map(p => p.Signals?.Fault).filter(Boolean) || []
  const lastSamples=resolution ? [] : (rows || []).slice(-3)
  const slowRun=resource.kind==='site' && selected==='MS' && lastSamples.length===3 && lastSamples.every(p=>p.State==='ok' && p.MS>=siteSpeed[0])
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
      {!cursor && <details><summary>采样精度 · {({minute:'分钟',hour:'小时',day:'每日'})[resolution] || '原始'}</summary><select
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
      </select></details>}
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
        <small>{cursor ? '该时段暂无原始读数，可能已过保留期。' : '近 '+(period<24?period+' 小时':period/24+' 天')+' 内暂无采样记录'}</small>
      ) : (
        <>
          <select aria-label="趋势指标" value={selected} onChange={(e) => choose(e.target.value)}>
            {available.map((k) => (
              <option key={k} value={k}>
                {fields[k][0]} {fields[k][1]}
              </option>
            ))}
          </select>
          {slowRun && <b className="warn">最近 3 个有效数据点均偏慢</b>}
          {high && <small>{selected==='Days'?'时段末次剩余':'实测峰值'} {fixed(value(high,selected))} {fields[selected][1]} · {when(high.At)}{high.Instance && ' · 实例 ' + high.Instance.slice(0,12)}</small>}
          {!resource.job && !(inReport && selected===primaryMetric(resource)) && <MetricRange node={resource} metric={selected} policy={policy} point={series.at(-1)} />}
          {limit>0 && <small>虚线为当前检查阈值 · ≥ {limit} {fields[selected][1]}</small>}
          <Spark points={rows} metric={selected} resource={resource} limit={limit} />
          <small>橙点为峰值或需关注的采样，红点为异常采样，不代表已发出通知。</small>
          {!!cursor && resource.kind === 'site' && <SiteChanges rows={rows} />}
          {rows.some(p => p.Job?.Received) && <small>包含离线补传读数，按采样时间显示。历史补传不会触发或解除当前告警。</small>}
          {series.length>1 && <small className="plotTicks"><span>{when(series[0].At)}</span><span>{when(series.at(-1).At)}</span></small>}
          {rows.some(p => p.Signals?.Partial) && <small>部分旧汇总未记录峰值，无法还原完整范围。</small>}
          {fault && <small className="warn">{cursor ? '距告警最近的异常' : '最近异常'} · {when(fault.At)} · {fault.Text}{fault.Replayed && ' · 断网补传'}{fault.Instance && ' · 实例 ' + fault.Instance.slice(0,12)}</small>}
          {expanded && available.some(k=>k!==selected && k!=='State') && (
            <details><summary>其他指标与采样信息</summary><div className="split policyGrid">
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
            </div></details>
          )}
          <small>
            {when(rows[0].At)} 至 {when(rows.at(-1).At)} · {series.length} 个有效点{series.length===1 && "，只有一次读数，无法判断趋势"}
          </small>
          {selected==='State' && <small>上方正常，下方异常。采样中断处留空。</small>}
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

const tone = (text) =>
  text === '正常' ? 'good' : text === '异常' || text === '外部异常' ? 'red' : ['有风险','访问偏慢','超出参考范围'].includes(text) ? 'warn' : 'unknown'

import { useTable } from '../prototype/Table.jsx'
import { incidentScope } from './impact.js'
import { coverageMap } from './topologyHealth.js'
import { CapacityNotice } from './Capacity.jsx'
import { briefing, coverageLabel, siteSpeed } from './briefing.js'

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

// Only include the failure run adjacent to this alert, never another outage in the same hour.
function incidentSamples(rows,event) {
  const before = rows.filter(p=>p.At<=event.Opened && (!p.Received || p.Received<=event.Opened))
  const failures = before.slice(before.findLastIndex(p=>p.State!=='bad')+1)
  if (!failures.length) return []
  const nearby = rows.filter(p=>p.At>event.Opened && (!event.Ended || p.At<=event.Ended))
  const recovered = nearby.find(p=>p.State==='ok')
  return [failures[0],...(recovered?[recovered]:[])].map(p=>({
    At:p.At,Message:'采样 · '+(p.State==='ok'?'访问成功':'首次检查失败')+(p.Received?' · 入库 '+when(p.Received):'')+' · '+(p.Text || (p.Code?'HTTP '+p.Code:'网站检查')),
    repeats:p.State==='bad'?failures.slice(1):[] }))
}

function IncidentComparison({event,resource,space,request}) {
  const [comparison,set]=useState()
  const points=comparison?.points
  const [metric,select]=useState('')
  const ended=event.Phase==='resolved' ? event.Ended : 0
  useEffect(()=>{
    let active=true
    const load=cursor=>request('history',{space,target:event.Key,revision:1,cursor})
      .then(r=>(r.History || []).map(observationPoint))
    Promise.all([load(event.Opened),ended && load(ended)]).then(([start,end])=>{
      if (!active) return
      const during=start.findLast(p=>p.At<=event.Opened)
      const before=start.findLast(p=>p.At<(during?.At ?? event.Opened) && p.State==='ok')
      const after=ended ? end.find(p=>p.At>=ended && p.State==='ok') : null
      const deviations=ended ? end.filter(p=>p.At>=ended && (!after || p.At<after.At) && ['warn','bad'].includes(p.State)) : []
      set({points:[before,during,after],deviations,normal:ended ? normalBeforeClose(end,event) : []})
    }).catch(()=>{if(active)set(null)})
    return ()=>{active=false}
  },[space,event.Key,event.Opened,ended,request,ended && resource.latest?.At>=ended && (points?.[2]?.At || resource.latest.At)])
  if(!points) return <p>{comparison===null?'读取历史采样失败':'正在读取历史采样…'}</p>
  const waiting=ended && !points[2] && (resource.latest?.At ?? 0)<ended && Date.now()/1000-ended<(resource.latest?.Seconds||60)*2
  const metrics=Object.keys(fields).filter(k=>points.some(p=>p && value(p,k)!=null))
  if(!metrics.length) return <p>对应时段没有原始采样。</p>
  return <>
    {!!waiting && <small role="status">告警已解除，正在等待恢复后的首次采样。</small>}
    <table className="incidentCompare"><thead><tr><th>检查项</th><th>触发前</th><th>触发时</th><th>解除后首次检查通过{waiting?' · 等待首次采样':ended && !points[2]?' · 暂无通过记录':!ended?' · 尚未恢复':''}</th></tr></thead>
    <tbody>{metrics.map(k=><tr key={k}><td><button aria-expanded={metric===k} onClick={()=>select(metric===k?'':k)}>{fields[k][0]}</button></td>
    {points.map((p,i)=><td key={i}>{p && value(p,k)!=null ? <>{k==='State'?p.Text || (p.State==='ok'?'正常':'异常'):fixed(value(p,k))+' '+fields[k][1]}<small>{when(p.At)}</small></>:i===2 && waiting?'待采样':'—'}</td>)}</tr>)}</tbody></table>
    {ended>0 && event.Rule==='check' && <small>告警解除 · {when(ended)} · {comparison.normal.length
      ? '解除前可见 '+comparison.normal.length+' 次连续检查通过：'+comparison.normal.slice(-3).map(p=>when(p.At)+' '+p.Text).join('、')
      : '此时间窗内没有解除前通过检查的采样，无法核实解除依据'}</small>}
    {!!comparison.deviations.length && <small className="warn">解除后、{points[2]?'首次检查通过前':'当前查询时段内'}有 {comparison.deviations.length} 次异常采样，最近一次 {when(comparison.deviations.at(-1).At)} · {comparison.deviations.at(-1).Text || '读数异常'}。单次超限不一定触发新告警。</small>}
    <small>检查通过仅表示当次检查达标，指标仍可能超出参考范围。触发时取当时或此前最近一次读数。缺少记录显示 —。点击检查项看曲线。</small>
    {metric && <Trend key={metric} startMetric={metric} {...{resource,space,request}} cursor={event.Opened}/>}
  </>
}

function IncidentMap({event,resource,space,catalog,request}) {
  const owners=catalog.projects.filter(p=>projectNodes(catalog.resources,p).some(n=>n.key===event.Key))
  const [owner,choose]=useState('')
  const [key,pick]=useState(event.Key)
  const [time,seek]=useState(event.Opened)
  const [snapshot,set]=useState()
  const [playing,play]=useState(false)
  const frames=[['异常前',event.Opened-60],['触发',event.Opened]]
  if(event.Ended>event.Opened+1) frames.push(['持续中',Math.floor((event.Opened+event.Ended)/2)])
  if(event.Ended) frames.push([phase[event.Phase],event.Ended])
  const next=frames.find(([,at])=>at>time)?.[1]
  function move(at) {
    if(time!==at)set(undefined)
    seek(at)
    pick(event.Key)
  }
  useEffect(()=>{
    if(!playing || snapshot===undefined) return
    if(!next){play(false);return}
    const id=setTimeout(()=>move(next),1600)
    return ()=>clearTimeout(id)
  },[playing,next,snapshot])
  const target=owner || owners[0]?.id
  useEffect(()=>{
    if (!target) return
    let live=true
    set(undefined)
    request('workbench',{space,target,revision:24,cursor:time}).then(({Board})=>{
      if (!live) return
      const graph=Board.Topology
      set(graph ? {edges:graph.Edges || [],candidates:(graph.Nodes || []).map(n=>({...n,instance:'',latest:Board.Frame?.[n.key]}))} : null)
    }).catch(()=>{if(live)set(false)})
    return ()=>{live=false}
  },[target,time,space,event.ID])
  if (!target) return <p>没有可核实的项目归属，无法回放。</p>
  const model=snapshot && routes(snapshot,'')
  const node=model?.nodes?.find(n=>n.key===key)
  return <>
    <div className="row">
      {owners.length>1 && <select aria-label="回放项目" value={target} onChange={e=>{set(undefined);choose(e.target.value);pick(event.Key)}}>
        {owners.map(p=><option value={p.id} key={p.id}>{scopeLabel(p)}</option>)}
      </select>}
      <button onClick={()=>{if(!playing)move(frames[0][1]);play(!playing)}}>{playing?'暂停':'播放过程'}</button>
      {frames.map(([label,at])=><button key={label} aria-pressed={time===at} onClick={()=>{play(false);move(at)}}>{label} · {when(at)}</button>)}
    </div>
    {node ? <Topology siteMap scan={{graph:snapshot}} {...{model,node}} set={pick} query=""><small>{node.latest?.At?'历史采样 · '+when(node.latest.At):'此时刻没有可用读数'}</small></Topology>
      : <p>{snapshot===undefined?'正在读取历史拓扑…':snapshot===false?'历史拓扑读取失败':'该时刻没有此资源的历史拓扑'}</p>}
  </>
}

export function IncidentBody({event, resource, space, request, catalog, go, edit, reload, children, located}) {
  const [tab, switchTab] = useState('时间树')
  event = catalog.events?.find(e=>e.ID===event.ID) || event
  const seconds = Math.max(0, Math.floor((event.Ended || Date.now()/1000)-event.Opened))
  const [readings, setReadings] = useState(null)
  const includeCheck = !!resource && event.Rule==='check'
  const includeSite = includeCheck && resource.kind==='site'
  const samples = includeSite && readings ? incidentSamples(readings,event) : null
  const trigger = readings?.find(p=>p.Received===event.Opened && ['warn','bad'].includes(p.State))
  useEffect(()=>{
    if (!includeCheck) return
    setReadings(null)
    let live = true
    request('history',{space,target:event.Key,revision:1,cursor:event.Opened})
      .then(r=>{ if (live) setReadings(r.History || []) })
      .catch(()=>{ if (live) setReadings([]) })
    return ()=>{ live=false }
  },[includeCheck,space,event.Key,event.Opened,event.Ended])
  const [report,setReport] = useState(null)
  const log = report ? (report.Log || []) : report
  const cooldown = report?.CooldownAt
  useEffect(()=>{
    if (!edit) return
    setReport(null)
    let current=true
    request('notifications',{space,operation:'incident',target:event.ID})
      .then(r=>{ if(current) setReport(r.Notify) })
      .catch(()=>{ if(current) setReport(false) })
    return ()=>{current=false}
  },[space,event.ID,event.Phase,edit])
  const notices = (log || []).filter(r=>r.Created>=event.Opened).reverse()
  const currentBand = event.Ended>0 && resource?.latest?.State==='ok' ? referenceGrade(resource) : null
  const uncertainNotice = '无法确定接收端是否收到。请按时间和消息编号核对接收端记录，避免重复发送。'
  const kind = r => ({恢复:'恢复通知',提醒:'提醒',告警:'告警通知'})[r.Body?.split(' · ',1)[0]] || '通知'
  const noticeText = r => kind(r)+' · '+(channels[r.Channel] || r.Channel)+' · '+(r.Receipt?'接收端已回执':delivery[r.Status])
  const receiptLine = r => <li key={r.ID}>{when(r.Created)} · 同组通知 · {noticeText(r)}</li>
  return <>
    <p><b>{resource?.name || '历史资源'}</b> · {event.Message}{event.Phase==='resolved'?'，该告警条件已解除。':''}</p>
    {!!cooldown && <p>{when(cooldown)} · 上次同类超限已通知并恢复，本次触发时处于冷却期，暂缓重复通知，检查继续。{event.Phase==='resolved' && !log.length && '本次已恢复，未产生新的投递记录。'}</p>}
    {currentBand?.grade>0 &&
      <p className="warn">当前{fields[currentBand.key][0]}为 {fixed(currentBand.x)} {fields[currentBand.key][1]}，超出参考范围，告警按实际策略判断。</p>}
    {trigger && <small>异常采样 {when(trigger.At)} · 入库 {when(trigger.Received)}<br/></small>}
    <small>告警触发 {when(event.Opened)} · {event.Ended ? phase[event.Phase]+' '+when(event.Ended) : observing(event,resource)?'读数已回落，等待连续检查确认恢复':'仍在持续'} · 告警持续 {seconds>=60 ? Math.floor(seconds/60)+' 分 ' : ''}{seconds%60} 秒</small>
    <br/><small>当前关联 · {resource?.projects?.join('、') || '未取得项目关联'}。事发时的关联请查看拓扑回放。</small>
    <div className="row incidentTabs">{['时间树','拓扑回放','性能变化'].map(t=>
      <button key={t} aria-pressed={tab===t} onClick={()=>switchTab(t)}>{t}</button>)}</div>
    {tab==='拓扑回放' ? <IncidentMap {...{event,resource,space,catalog,request}}/> :
      tab==='性能变化' ? resource ? <IncidentComparison key={event.ID} {...{event,resource,space,request}}/> : <p>资源已不可用。</p> : <>
    {resource?.kind==='site' && <p>当前 · {summary([resource])==='访问偏慢' && '可访问，'}{siteReading(resource)}{resource.latest?.State==='ok' && resource.latest.MS!=null && ' · '+resource.latest.MS+' ms'}。{event.Phase==='resolved' && '恢复仅表示本次告警条件已解除。'}</p>}
    {includeSite && !samples?.length && <small>{samples ? '该时段缺少对应失败采样，仅显示可核实的事件记录。' : '正在读取事发采样…'}</small>}
    {typeof children==='function' ? children([
      ...(samples || []),
      ...notices.map(r=>({notice:true,receipt:r.Receipt,At:r.Created,Message:'同组通知 · '+noticeText(r)}))
    ]) : children || <ol>{samples?.filter(s=>s.At<=event.Opened).map(s=><li key={s.At}>{when(s.At)} · {s.Message}</li>)}<li>{when(event.Opened)} · 告警触发 · {event.Message}</li>
      {notices.filter(r=>!event.Ended || r.Created<event.Ended).map(receiptLine)}
      {event.Actor && <li>{event.Actor} 已确认</li>}
      {samples?.filter(s=>s.At>event.Opened).map(s=><li key={s.At}>{when(s.At)} · {s.Message}</li>)}
      {!!event.Ended && <li>{when(event.Ended)} · {phase[event.Phase]}</li>}
      {!!event.Ended && notices.filter(r=>r.Created>=event.Ended).map(receiptLine)}</ol>}
    </>}
    <details><summary>影响分析</summary>
      <Impact {...{event,catalog,go,located}} embedded/>
    </details>
    {!event.Ended && <div className="row">
      <small>{event.Phase==='ack' ? '已确认，等待检查恢复。' : '确认表示已看到告警，检查恢复后才会解除。'}</small>
      {edit && reload && <IncidentActions key={event.ID} {...{event,space,request,reload}}/>}
    </div>}
    {edit && <details><summary>本组投递 · {log===null?'读取中':log===false?'无法读取':log.length ? [...new Set(log.map(r=>kind(r)+' · '+(r.Receipt?'接收端已回执':delivery[r.Status])))].join('，') : cooldown?'同类超限冷却，未发送':'无投递记录'}</summary>
      <small>{log === false ? '读取失败，无法判断投递状态。' : cooldown && !log.length ? '冷却期间仍记录异常和恢复。' : log?.length === 0 ? '没有查到本组通知的发送记录，无法确认原因，不代表投递失败。' : '渠道接受不代表最终收件。以下为同组通知。'}</small>
      {log && log.some(r=>r.Status==='uncertain') && <small className="warn">{uncertainNotice}</small>}
      {log && log.map(r=><p key={r.ID}>{r.Status==='uncertain' && '消息编号 '+r.ID+' · '}{when(r.Created)} · {noticeText(r)}</p>)}
    </details>}
    <button className="border" onClick={()=>go('events',event.ID)}>处理与投递记录</button>
  </>
}

function sharedScope(locations) {
  return locations.some(p=>p.stage==='testing') && locations.some(p=>p.stage!=='testing') ? ' · 跨环境共享' : ''
}

function Recoveries({inStage,scopeKeys,data,request,catalog,go,edit,restore,restoreRow}) {
  const [picked,pick]=useState(restore)
  const [rows,setRows]=useState(null)
  const [active,select]=useState(restore)
  useEffect(()=>{
    let current=true
    request('catalog',{space:data.Space}).then(r=>{
      if(current) setRows((r.Catalog.events || []).filter(e=>e.Phase==='resolved' && e.Ended>=Date.now()/1000-86400).sort((a,b)=>b.Ended-a.Ended))
    }).catch(()=>{if(current)setRows(false)})
    return ()=>{current=false}
  },[data.Space,catalog.brief?.Recovered])
  if (!rows?.length) return <p>{rows===null?'正在读取恢复记录…':rows===false?'读取失败':'当前事件列表中没有近期恢复记录'}</p>
  const batches = new Map()
  for (const event of rows) {
    if (scopeKeys && !scopeKeys.has(event.Key)) continue
    const k = JSON.stringify([event.Key,event.Rule,event.Message])
    if (!batches.has(k)) batches.set(k,[])
    batches.get(k).push(event)
  }
  if (!batches.size) return <p>最近载入的事件中没有该范围的恢复明细。</p>
  return <>{[...batches.values()].map(batch=>{
    const event=batch.find(e=>e.ID===picked) || batch[0]
    const resource=catalog.resources.find(n=>n.key===event.Key)
    const locations=catalog.projects.filter(p=>projectNodes(catalog.resources,p).includes(resource)).sort((a,b)=>Number(inStage(b))-Number(inStage(a)))
    return <details key={batch[0].ID} name="recoveries" ref={restore===event.ID?restoreRow:null} open={active===event.ID} className="incidentSteps" onToggle={e=>{if(e.currentTarget.open)select(event.ID);else select(old=>old===event.ID?'':old)}}>
      <summary className="focusIncident"><CheckCircle weight="fill" className="good"/><span><b>{event.Message}</b><small>{resource?.name}{sharedScope(locations)} · {when(event.Opened)} — 恢复 {when(event.Ended)}{batch.length>1 && ' · 过去 24 小时同类恢复 '+batch.length+' 次'}</small></span><b className="good">已恢复</b></summary>
      {active===event.ID && batch.length>1 && <label>同类恢复记录<select value={event.ID} onChange={e=>{pick(e.target.value);select(e.target.value)}}>
        {batch.map(e=><option key={e.ID} value={e.ID}>{when(e.Opened)} — {when(e.Ended)}</option>)}
      </select></label>}
      {active===event.ID && <>
        {locations.map(p=><div className="row" key={p.id}>
          {!inStage(p) && '其他环境 · '}{scopeLabel(p)}
          <button onClick={()=>go('projects','@impact/'+p.id+'/'+event.Key,{episode:event.ID})}>定位拓扑</button>
          <button onClick={()=>go('projects','@metric/'+p.id+'/'+event.Key,{episode:event.ID})}>查看性能</button>
        </div>)}
        <IncidentBody key={event.ID} {...{event,resource,request,catalog,go,edit}} located={!!locations.length} space={data.Space}/>
      </>}
    </details>
  })}</>
}

export function Monitor({ workbench, pendingCounts, initial, catalog, data, query, request, page, go, Table, reload }) {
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

  const restore = page==='daily' && workbench?.space===data.Space ? workbench.returnEpisode : ''
  const liveEvent = restore && events.find(e=>e.ID===restore && !e.Ended)
  const [showRecent,recent] = useState(!!restore && !liveEvent)
  const [stage, setStage] = useState(workbench?.space===data.Space ? workbench.dailyStage ?? null : null)
  function switchStage(value) {
    workbench.dailyStage=value
    setStage(value)
  }
  const hasTests = projects.some(p=>p.stage==='testing')
  const testing = hasTests ? stage : null
  const inStage = p => testing===null || (p.stage==='testing')===testing
  const scopeKeys = page==='daily' && testing!==null
    ? new Set(projects.filter(inStage).flatMap(p=>projectNodes(resources,p).map(n=>n.key))) : null
  const daily = page === 'daily' ? briefing(scopeKeys ? {...catalog,events:events.filter(e=>scopeKeys.has(e.Key))} : catalog,time) : null
  const activity = scopeActivity(catalog.brief,scopeKeys)
  const [active,selectIncident] = useState(liveEvent?.ID || '')
  const restoreRow = React.useCallback(el=>{
    if (el && workbench.returnEpisode) {
      workbench.returnEpisode=''
      el.scrollIntoView({block:'center'})
    }
  },[workbench])
  const pendingRows = daily?.pending || []
  const originIndex = liveEvent ? pendingRows.findIndex(row=>row.event.ID===restore) : 0
  const groupsPage = useTable(pendingRows, [], null, JSON.stringify([data.Space,testing]), 10, Math.max(0,originIndex))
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
    .map(p=>{
      const nodes=projectNodes(resources,p)
      return {p,nodes,...projectReadings(nodes)}
    })
    .filter(({ p, nodes }) => search([p.title, ...nodes.map((n) => n.name)], query))
  const { pending, opened, recovered, ongoing, expiry, monitored, covered, unknown } = daily
  const coverage = edit && catalog.brief?.Notifications
  const lead = pending[0]?.event
  const sharedLabel = key => sharedScope(projects.filter(p=>projectNodes(resources,p).includes(index.get(key))))
  const recoveryCount = activity?.Recovered ?? recovered
  function rank({p,nodes}) {
    if (pending.some(g=>g.projects.has(p.title))) return 0
    const status=summary(nodes)
    if (['异常','外部异常','有风险','状态未知'].includes(status)) return 1
    return status==='正常' ? 3 : 2
  }
  const shown = groups.filter(({p})=>inStage(p)).sort((a,b)=>rank(a)-rank(b) || (b.slowest?.latest.MS || 0)-(a.slowest?.latest.MS || 0))
  const titles = new Set(shown.map(({p})=>p.title))
  const scoped = [...new Set(shown.flatMap(g=>g.nodes))]
  const sites = scoped.filter(n=>n.kind==='site')
  const alerts = pending.filter(g=>[...g.projects].some(t=>titles.has(t)))
  const slow = shown.filter(g=>g.status==='访问偏慢')
  const attention = shown.filter(g=>['异常','外部异常','有风险','超出参考范围'].includes(g.internal))
  const next = alerts.length ? shown.find(g=>g.nodes.some(n=>n.key===alerts[0].event.Key)) : shown.find(g=>g.target)
  const priority = alerts.length ? index.get(alerts[0].event.Key) : next?.target
  const openProject = (p,target,episode)=>go('projects',target ? '@impact/'+p.id+'/'+target.key : p.id,{episode})
  const map = coverageMap(catalog)
  const review = sites.filter(n=>!n.checks.length && map.get(n.key)?.group!=='可复用检查')
  const checked = sites.filter(n=>n.checks.length)
  const entryState = summary(checked)
  const degraded = entryState==='访问偏慢' && priority?.kind==='site' && !alerts.length && summary([priority])==='访问偏慢'
  const headline = degraded ? (catalog.brief?.Active>events.length?'当前已载入范围未见活动告警':'当前范围无活动告警')+'，'+projectCount(slow)+'访问偏慢'
    : !sites.length ? (hasTests || query ? '当前范围没有网站入口' : '') : !checked.length ? '网站可用性待核对'
    : entryState==='正常' ? '已检查的网站均可访问'
    : entryState==='访问偏慢' ? '已检查的网站均可访问，部分响应偏慢'
    : '网站检查 · '+entryState
  const site = projects.length === 1 && resources.find(n => n.kind === 'site' && n.evidence === 'public-url')
  const singleSite = site && resources.every(n => n.projects.includes(projects[0].title) &&
    (n === site || (['certificate','domain'].includes(n.kind) && n.name === site.name.split('/')[0])))
  const setup = coverage && monitored > 0 && !coverage.Enabled && (!lead || singleSite)
  const count = monitored - unknown
  const gaps = resources.filter(n=>map.get(n.key)?.group==='监控盲区')
  const blind = gaps.length
  const hasAgent = data.Devices?.some(d=>d.State!=='revoked')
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
      {edit && pendingCounts && !!(pendingCounts.agent || pendingCounts.cloud) &&
        <button className="between discoverLink" onClick={()=>go('discovery',pendingCounts.agent?'@results':'@sources')}>
          <span>{pendingCounts.projects ? pendingCounts.projects+' 个项目有 '+(pendingCounts.agent+pendingCounts.cloud-pendingCounts.unassigned)+' 项待确认' : ''}
            {!!pendingCounts.unassigned && (pendingCounts.projects?'，另有 ':'')+pendingCounts.decisions+' 组待核对归属（'+pendingCounts.unassigned+' 项待确认资源）'}</span><ArrowRight/></button>}
      {edit && hasAgent && !pendingCounts && <button className="between discoverLink" onClick={()=>go('discovery','@results')}>查看新发现 <ArrowRight/></button>}
      {hasTests && <div className="scanTabs" aria-label="简报环境">
        <button aria-pressed={testing===null} onClick={()=>switchStage(null)}>全部环境</button>
        <button aria-pressed={testing===false} onClick={()=>switchStage(false)}>生产及未分环境</button>
        <button aria-pressed={testing===true} onClick={()=>switchStage(true)}>测试</button>
      </div>}
      {!pending.length && <section className="briefing">
        <HealthBadge state={summary(scoped)} iconOnly/>
        <div><h2>{!resources.length ? '接入网址或服务器' : !monitored ? '还未启用监控' : !count ? first===monitored?'正在进行首次检查':'暂无有效读数' :
          summary(scoped)==='正常' ? '所有项目运行正常' : headline || '有项目需关注'}</h2>
        <p>最近 24 小时 · {testing===null?'':testing?'测试 · ':'生产及未分环境 · '}{scopeCount(titles)}{degraded && ' · 响应偏慢为性能提示'}{!degraded && (catalog.brief?.Active>events.length?' · 当前仅显示部分记录':' · 当前无活动告警')}{!!attention.length && ' · '+projectCount(attention)+'内部指标需关注'}</p>
        </div>
      </section>}
      {!!review.length && <details className="briefStats">
        <summary>{review.length} 条网站来源待核对</summary>
        {review.map(n=><button className="item between" key={n.key} onClick={()=>go('resources',n.key)}>
          <b>{n.name}{n.host && ' · '+n.host}</b>
          <span>{n.projects.join('、')} · {map.get(n.key)?.hint?.peer?'已有检查缺少有效结果':'尚未确认覆盖范围'} · 查看详情 →</span>
        </button>)}
      </details>}
      {!!pending.length && <section className="briefIssues">
        <b>{scopeKeys?'当前范围':'全空间'} {scopeKeys?pending.length:catalog.brief?.Groups ?? pending.length} 组活动告警</b>
        {catalog.brief?.Active > events.length && <small>以下按最近 1000 条活动事件排序</small>}
        {groupsPage.items.map(({event:e,projects:affected,count})=>{
          const resource=index.get(e.Key)
          const owners=projects.filter(p=>affected.has(p.title))
          const related=owners.filter(inStage)
          const others=owners.filter(p=>!inStage(p))
          const locations=[...related,...others].filter(p=>projectNodes(resources,p).includes(resource))
          const entries=incidentScope(e,catalog,index).entries
          const elapsed=Math.max(0,Math.floor(Date.now()/1000)-e.Opened)
          return <details key={e.ID} className="incidentSteps" name="brief-events" open={active===e.ID} ref={restore===e.ID?restoreRow:null}
            onToggle={ev=>{if(ev.currentTarget.open)selectIncident(e.ID);else selectIncident(old=>old===e.ID?'':old)}}>
            <summary className="issueLine">
              <WarningCircle weight="fill" className={observing(e,resource)?'warn':'red'}/><b className={e.Actor || observing(e,resource)?'warn':'red'}>{resource && resource.name+' · '}{e.Message}{count>1 && ' × '+count}
                <small>{when(e.Opened)} · <span>持续 {Math.floor(elapsed/60)} 分 {elapsed%60} 秒</span></small></b>
              <span>{related.length && related.length<=2 ? related.map(p=>scopeLabel(p)).join('、') : related.length ? scopeCount(new Set(related.map(p=>p.title))) : resource?.name || '归属待核对'}</span>
              <small>{related.length ? related.map(p=>{
                const sites=entries.filter(site=>site.projects.includes(p.title))
                const state=summary(sites)
                return <small key={p.id}>{scopeLabel(p)} · {sites.length?'当前入口'+state:'未证实入口关联'}</small>
              }) : entries.length?'当前入口'+summary(entries):'暂无入口影响证据'}
                {!others.length && sharedScope(related) && <small>跨环境共享 · 入口状态单独检查，不能据此认定网站故障。</small>}
                {!!others.length && <small>其他环境共享 · {others.map(scopeLabel).join('、')}。共享资源告警不代表网站故障。</small>}</small>
              <span className={observing(e,resource)?'warn':'red'}>{observing(e,resource)?'恢复观察中':e.Actor?'已确认':'异常中'} {active===e.ID?'⌃':'⌄'}</span>
            </summary>
            {active===e.ID && <>
              <b>{resource?.name} · {phase[e.Phase]}</b>
              {locations.map(p=><div className="row" key={p.id}>
                {!inStage(p) && '其他环境 · '}{scopeLabel(p)}
                <button onClick={()=>go('projects','@impact/'+p.id+'/'+e.Key,{episode:e.ID})}>定位拓扑</button>
                <button onClick={()=>go('projects','@metric/'+p.id+'/'+e.Key,{episode:e.ID})}>查看性能</button>
              </div>)}
              <IncidentBody located={!!locations.length} event={e} resource={resource} space={data.Space} {...{request,catalog,go,edit,reload}}/>
            </>}
          </details>
        })}
        {groupsPage.pager}
      </section>}
      <div className="row briefTools">
        {!!recoveryCount && <button aria-expanded={showRecent} onClick={()=>recent(!showRecent)}>近期恢复 · {activity?.RecoveryGroups ?? recoveryCount} 组，共 {recoveryCount} 次 {showRecent?'⌃':'⌄'}</button>}
      </div>
      {activity?.Recurring?.slice(0,1).map(r=><small key={r.Key}>近 24 小时反复告警 <button className="helpPoint countHelp" aria-label="触发和恢复次数说明" onClick={e=>e.currentTarget.focus()}>ⓘ<span className="readingHelp">{countHint}</span></button> · {index.get(r.Key)?.name || '资源'}{sharedLabel(r.Key)} · {r.Message} · 触发 {r.Count} 次 · 恢复 {r.Recovered} 次</small>)}
      {showRecent && !!recoveryCount && <section><Recoveries inStage={inStage} scopeKeys={scopeKeys} {...{data,request,catalog,go,edit,restore,restoreRow}}/></section>}
      <div className="between projectLabel">
        <div className="row"><h2>项目状态</h2><small>最近 24 小时{!query && shown.length>5 && ' · 共 '+scopeCount(titles)+'，优先显示告警、风险和响应较慢的前 5 个'}</small></div>
        <button onClick={()=>go('projects')}>全部项目 ({projects.filter(p=>!p.parent).length}) <ArrowRight/></button>
      </div>
      <ProjectRows rows={query ? shown : shown.slice(0,5)} catalog={catalog} choose={openProject}/>
      <details className="briefStats" open={!!(singleSite || setup || blind || coverage?.Failed || coverage?.Uncertain || coverage?.Unavailable)}><summary>监控覆盖与通知</summary>

      <div className="row"><button onClick={()=>go('events')}>全部事件</button>
      {edit && <><button onClick={()=>go('discovery')}>安装 Agent</button><button onClick={()=>go('discovery','@sources')}>连接外部平台</button><button onClick={()=>go('discovery','@website')}>直接监控网址</button></>}</div>
      {singleSite && <div className="taskSummary" role="group" aria-label="网址监控结果">
        <div className="between row">
          <b>{site.name}</b>
          <button onClick={() => go('projects',projects[0].id)}>查看项目拓扑 <ArrowRight /></button>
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

      <b>{monitored} / {resources.length} 项已设检查 · {resources.length-monitored} 项未单设检查{blind > 0 && ' · ' + blind + ' 项盲区'}</b>
      <small>{coverageText}</small>
      {resources.filter(n=>map.get(n.key)?.group==='可复用检查').map(n=>{
        const peer=map.get(n.key).hint.peer
        return <button className="item between" key={n.key} onClick={()=>go('resources',peer.key)}>
          <span>{n.name}{n.host && ' · '+n.host} · 已有 {peer.checks[0].kind.toUpperCase()} 检查{peer.assertion?'（含响应验证）':''}</span>
          <span>公网 · {summary([peer])} · 查看读数 →</span>
        </button>
      })}
      {!!reuse && <small>公网结果不代表每台源站的内部健康。</small>}
      {projects.length > 0 && <small>
        全工作空间 · 近 24 小时新增 {opened} 条 · 恢复 {recovered} 条 · 持续超 24 小时 {ongoing} 条 · 到期提醒 {expiry} 条
        {!catalog.brief && events.length >= 1000 && ' · 仅统计当前列表的 1000 条事件'}
      </small>}
      {!!activity?.Recurring?.length && <details>
        <summary>近 24 小时反复告警 · 同一资源同一原因至少 3 次，最多列出前三项</summary>
        <small>{countHint}</small>
        {activity.Recurring.map(r => <div key={JSON.stringify([r.Key, r.Message])}>
          <button onClick={() => go('resources', r.Key)}>{index.get(r.Key)?.name}{sharedLabel(r.Key)} · {r.Message} · 触发 {r.Count} 次 · 恢复 {r.Recovered} 次 <ArrowRight /></button>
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
    </div>
  )
}

export function HealthBadge({state,iconOnly,label}) {
  const ok=state==='正常'
  const Icon=ok?CheckCircle:WarningCircle
  return <strong className={'healthBadge '+(ok?'good':['异常','外部异常'].includes(state)?'red':'warn')} title={state}>
    <Icon weight="fill"/>{!iconOnly && (label || (['访问偏慢','超出参考范围','有风险'].includes(state)?'需关注':state))}
  </strong>
}

export function ProjectRows({rows,catalog,choose}) {
  if (!rows.length) return <p>没有匹配的项目</p>
  return <div className="focusRows">{rows.map(({p,nodes,slowest,target})=>{
    const incident=catalog.events?.find(e=>['ack','open'].includes(e.Phase) && nodes.some(n=>n.key===e.Key))
    const node=incident ? nodes.find(n=>n.key===incident.Key) : target
    const issue=node && (incident || ['超出参考范围','有风险','异常','外部异常'].includes(summary([node])))
    const state=incident?'有风险':summary(nodes)
    const reason=incident ? observing(incident,node)?'恢复观察中':'活动告警' : state==='超出参考范围'?'超参考范围':state==='有风险'?'指标风险':state
    const samples=slowest && catalog.brief?.Trends?.[slowest.key]
    const labels=[...new Set(nodes.map(n=>n.provider || ({site:'网站',host:'服务器',container:'容器',database:'数据库'})[n.kind]).filter(Boolean))]
    const icons=[ChartBar,Storefront,Planet,ChatCircle,Lightning,Cloud,Globe,Cube,Database,Cpu,Newspaper]
    const Icon=icons[Math.max(0,catalog.projects.findIndex(item=>item.id===p.id))%icons.length]
    return <button className="briefLine" key={p.id} onClick={()=>choose(p,issue ? node : undefined,incident?.ID)}>
      <span className="tile"><Icon weight="duotone"/></span>
      <span><b>{scopeLabel(p)}</b><small>{issue ? node.name+' · '+(incident?.Message || node.latest?.Text || fields[primaryMetric(node)]?.[0] || summary([node])) : labels.slice(0,3).join(' · ') || nodes.length+' 项资源'}</small></span>
      <span className="rowSpark">{samples?.length>1 && <Spark points={samples} metric="MS" small/>}</span>
      <span className="rowReading" title={slowest?.name}>{slowest ? <Reference node={slowest} mini/> : '—'}</span>
      <HealthBadge state={state} label={reason}/><CaretRight/>
    </button>
  })}</div>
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
      {view?.Reconciled && <p>最近一次恢复通知对账 · {view.Reconciled}</p>}
      {!!view?.CooldownAt && <p>{when(view.CooldownAt)} · 同类超限进入通知冷却，监控继续。</p>}
      {view && !view.CooldownAt && !view.Log?.length && <small>{initial ? '本组暂无投递记录。请核对启用渠道、生效策略、静默和维护时间。' : '还没有投递记录。可先试发一条消息。'}</small>}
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
