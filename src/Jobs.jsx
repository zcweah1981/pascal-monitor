import { containerChecks, diagnosis, endpointName } from './console/containerHealth.js'
import { scopeLabel } from './console/business.js'
import React, { useState } from 'react'

const sources = { health_udp:'UDP 端口绑定', health_http:'HTTP 健康探针', health_tcp:'TCP 连通探针', worker: 'Worker / Cron', hermes: 'Hermes Agent', openclaw: 'OpenClaw', n8n: 'n8n', postgres: 'PostgreSQL 查询', redis: 'Redis 缓存', queue: 'Redis 队列', worker_stats: 'Worker 执行统计', pg_worker: 'Worker 终态 · PostgreSQL', pg_queue: '任务队列 · PostgreSQL', pg_sync: '同步状态 · PostgreSQL' }
const metrics = { health_udp:'端口绑定', health_http:'响应耗时（毫秒）', health_tcp:'连接耗时（毫秒）', postgres: '查询耗时（毫秒）', redis: 'PING 耗时（毫秒）', queue: '队列深度（条）', worker_stats: '待处理任务（项）', pg_worker: '15 分钟失败数（项）', pg_queue: '到期队列深度（条）', pg_sync: '同步延迟（秒）' }
const phases = { ok: '正常', warn: '达到阈值', bad: '异常', unknown: '暂无执行结果', waiting: '等待首次开始', running: '执行中', success: '成功', failure: '失败', missed: '未按时开始', timeout: '执行超时' }
const time = at => at ? new Date(at * 1000).toLocaleString() : '未收到'
const flag = value => ({ ok: '成功', failed: '失败' }[value] || '未上报')

export function JobEvidence({ job }) {
  if (!job) return <small>此时没有任务分项记录</small>
  const v = job.Sample
  if (v) return <>
    <small>采样时间 {time(job.Run)}</small>
    {v.Bound != null && <small>UDP 端口{v.Bound ? "已绑定" : "未绑定"}，未验证数据收发。</small>}
    {v.Failure && <small>本次采集未取得有效读数</small>}
    {v.MS != null && v.Clients == null && <span>{v.Status ? 'HTTP ' + v.Status : 'TCP 已连接'} · {v.MS} ms</span>}
    {!!job.Received && <small>历史补传 · {time(job.Received)} 收到</small>}
    {v.MS != null && v.Clients != null && <span>{v.Used != null ? 'PING' : 'SELECT 1'} · {v.MS} ms · {v.Clients} 个连接</span>}
    {v.Used != null && <small>已用 {(v.Used / 1048576).toFixed(2)} MiB · {v.Maximum ? '上限 ' + (v.Maximum / 1048576).toFixed(2) + ' MiB' : '未设置上限'} · 累计命中 {v.Hits} · 未命中 {v.Misses} · 淘汰 {v.Evicted}</small>}
    {v.Succeeded != null && <small>近 15 分钟成功 {v.Succeeded} 项 · 失败 {v.Failed} 项</small>}
    {v.WorkerMS != null && <small>15 分钟平均处理耗时 {v.WorkerMS} ms</small>}
    {v.LastOK != null && <small>最近成功 {v.LastOK ? time(v.LastOK) : '暂无记录'} · 最近失败 {v.LastBad ? time(v.LastBad) : '暂无记录'}</small>}
    {v.Age != null && <small>上次同步 {time(job.Run - v.Age)} · 最近尝试{v.Failed ? '出错' : '正常'}</small>}
    {v.Depth != null && <span>当前待处理 {v.Depth} 项</span>}
  </>
  return <>
    {(['hermes','openclaw','n8n'].includes(job.Source) || job.Model || job.Tool || job.Channel) && <>
      <b>{job.Channel === 'failed' ? '任务消息发送失败' : job.Channel === 'ok'
        ? '任务报告渠道成功，最终收件待核对' : '最终收件未知 · 缺少消息回执'}</b>
      <small>{job.Model === 'failed' ? '先检查模型服务是否可用。心跳正常只表示执行端在线。'
        : job.Channel === 'failed' ? '请核对发送渠道的授权和接收地址。模型执行成功也可能发送失败。'
        : '请按下方任务开始时间，在接收端核对最终消息。'} Pascal 的告警投递单独记录。</small>
    </>}
    <small>最近成功 {job.LastSuccess ? time(job.LastSuccess) : '暂无记录'}</small>
    <small>{job.Run ? time(job.Run) + ' 开始的任务 · ' : ''}模型 {flag(job.Model)} · 工具 {flag(job.Tool)} · 渠道 {flag(job.Channel)}</small>
  </>
}

export function ReceiptHealth({job}) {
  if (!job?.Buffer && !job?.Backfilled && !job?.Skipped) return null
  return <>
    {job.Buffer && <small className={job.Buffer.Unavailable || job.Buffer.Dropped ? 'warn' : ''}>
      {job.Buffer.Unavailable ? '本地缓冲不可用' : '本地缓冲已启用'} · 上报前积压 {job.Buffer.Pending} 项 · 本地过期或超限 {job.Buffer.Dropped} 项
    </small>}
    <small>累计补传 {job.Backfilled || 0} 项 · 跳过 {job.Skipped || 0} 项{job.LastBackfill ? ' · 最近补传 ' + time(job.LastBackfill) : ''}</small>
  </>
}

function Cadence({ job, resource, data, catalog, request, reload }) {
  const [busy, lock] = useState(false)
  const [message, show] = useState('')
  async function save(e) {
    e.preventDefault()
    const expected = Number(new FormData(e.currentTarget).get('minutes')) * 60
    if (expected && expected < Math.max(900,job.Interval)) return show('成功间隔至少 15 分钟，且不能短于采样期限。')
    lock(true)
    try {
      await request('job-cadence', {space:data.Space, target:resource, generation:catalog.generation, expected})
      show('已保存，下次采样时生效。')
      reload()
    } catch (err) {
      show(err.status === 409 ? '配置已变化，请刷新后重试。' : '保存失败，请检查权限与间隔。')
    } finally { lock(false) }
  }
  return <>
    <small>{job.Expected ? '预期每 ' + job.Expected / 60 + ' 分钟至少成功一次' : '按需任务 · 空闲不告警'} · {job.Fault}</small>
    {data?.Role && data.Role !== 'viewer' && <form onSubmit={save}>
      <label>最长成功间隔（分钟）<input key={job.Expected || 0} name="minutes" type="number" required min={0} max={129600} defaultValue={(job.Expected || 0) / 60} /></label>
      <small>填 0 表示按需。周期任务请计入调度余量。采样中断和任务失败仍单独判断。</small>
      <button className="border" disabled={busy}>保存间隔</button>
      <small role="status">{message}</small>
    </form>}
  </>
}

export function JobStatus({ catalog, project, data, request, reload }) {
  const jobs = catalog.resources.filter(r => r.job && r.projects.includes(project.title))
  if (!jobs.length) return null
  return <section className="hosted">
    <h3>任务回执 · {jobs.length}</h3>
    {jobs.map(({ key, name, job: j }) => <details key={key}>
      <summary><b>{name}</b> · {sources[j.Source]} · {phases[j.Phase]}
        {j.Fault && j.Phase === 'running' && ' · 上次故障待恢复'}</summary>
      <div className="hostedBody">
        {metrics[j.Source] ? <>
          <span>采样期限 {j.Due ? time(j.Due) : '已逾期'} · {metrics[j.Source]} ≥ {j.Timeout}</span>
          {j.Source === 'pg_worker' && <Cadence job={j} resource={key} {...{data, catalog, request, reload}} />}
          <ReceiptHealth job={j} />
          {j.Sample && <JobEvidence job={j} />}
          <small>上次正常 {time(j.LastSuccess)} · 在资源详情归档可停用凭据</small>
        </> : <>
        <span>本次开始 {time(j.Run)} · 状态更新 {time(j.Updated)}</span>
        <span>最近心跳 {time(j.Beat)} · 心跳不代表任务已完成</span>
        <span>{j.Due ? (j.Phase === 'running' ? '完成期限 ' : '下次开始期限 ') + time(j.Due) : '等待下一次执行'}</span>
        <JobEvidence job={j} />
        <small>开始间隔上限 {j.Interval} 秒 · 执行超时 {j.Timeout} 秒 · 在资源详情归档可停用凭据</small>
        </>}
      </div>
    </details>)}
  </section>
}

function ProbeSetup({ plan, demo }) {
  const udp = plan.operation === 'health_udp'
  const http = plan.operation === 'health_http'
  const [address, setAddress] = useState('')
  const [path, setPath] = useState('/ready')
  const [plain, setPlain] = useState(false)
  const endpoint = address.match(/^(?:[a-zA-Z0-9._-]+|\[[0-9a-fA-F:]+\]):(\d+)$/)
  const valid = (!udp || /^localhost:\d+$/.test(address)) && endpoint && +endpoint[1] > 0 && +endpoint[1] <= 65535 &&
    (!http || path === '/misc/ping' || /^\/([a-zA-Z0-9_-]+\/)*(health|healthz|ready|readyz|live|livez|readiness|liveness)\/?$/.test(path))
  const config = {
    Origin: demo ? 'https://monitor.example' : location.origin,
    Seconds: Math.min(60, Math.floor(plan.revision / 3)),
    Targets: [{ Source: plan.operation, Token: '在本机替换为上方令牌', Address: address,
      ...(http && { Path: path, Plaintext: plain }) }],
  }
  return <details>
    <summary>生成本机探针配置</summary>
    <p>目标仅在当前页面填写，不提交给控制台。模板不含真实令牌。</p>
    <label>{udp ? "本地端口（localhost:端口）" : "服务地址和端口"}<input value={address} autoComplete="off" onChange={e => setAddress(e.target.value.trim())} placeholder={udp ? 'localhost:443' : 'service:443'} /></label>
    {http && <>
      <label>健康路径<input value={path} onChange={e => setPath(e.target.value)} /></label>
      <label><input type="checkbox" checked={plain} onChange={e => setPlain(e.target.checked)} />内网使用 HTTP（默认 HTTPS）</label>
    </>}
    {valid ? <>
      <textarea aria-label="本机探针配置" readOnly rows={12} value={JSON.stringify(config, null, 2)} />
      <small>在目标网络将模板保存为权限 0600 的 observer.json，填入上方令牌。已有配置只追加 Targets 中的一项，确保原采样间隔短于超时。先运行 pascal-observer observer.json check 核对连通，再设置 PASCAL_SPOOL 指向专属 0700 目录，运行 pascal-observer observer.json。到项目概览核对首次上报。</small>
    </> : <small>请填写{udp ? "localhost" : "主机名或 IP"} 加端口{http && '，路径须以 /health、/ready、/live 或对应健康检查名称结尾'}，不含凭据或参数。</small>}
  </details>
}

function ProbeSelection({node, options, catalog, data, request, reload}) {
  const [draft, edit] = useState(null)
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const plan = node.ports || []
  if (!draft) return <button className="border" onClick={()=>edit(plan)}>{plan.length ? '调整 Agent 检查' : '选择检查'}</button>
  const choices = [...options, ...plan.filter(e=>!options.some(o=>endpointName(o)===endpointName(e)))]
  async function save() {
    lock(true)
    try {
      await request('container-probes',{space:data.Space,target:node.key,generation:catalog.generation,digest:node.latest?.Instance || '',ports:draft})
      edit(null)
      reload()
    } catch { warn('未保存。请刷新后核对最新端口、设备状态和权限。') }
    finally { lock(false) }
  }
  return <fieldset disabled={busy} className="hostedBody">
    <strong>选择由 Agent 检查的端口</strong>
    <small>每种协议选一个。HTTP 仅检查内网健康路径是否返回 2xx，不跟随跳转。UDP 只确认本机绑定。</small>
    {choices.map(e=>{
      const name=endpointName(e)
      const checked=draft.some(v=>endpointName(v)===name)
      const found=options.some(o=>endpointName(o)===name)
      return <label key={name}><input type="checkbox" checked={checked} disabled={!found&&!checked}
        onChange={()=>{const next=draft.filter(v=>v.Kind!==e.Kind);edit(checked?next:[...next,e])}} /> {name}{!found && ' · 当前未发现'}</label>
    })}
    <small>{draft.length ? '确认后随容器采样，按容器策略告警。' : '取消所有 Agent 端口检查，保留容器存活检测和独立探针。'}</small>
    {error && <span role="alert">{error}</span>}
    <div className="row"><button onClick={()=>{edit(null);warn('')}}>取消</button>
      <button className="primary" disabled={JSON.stringify(plan)===JSON.stringify(draft)} onClick={save}>{draft.length ? '确认监控' : '确认停用端口检查'}</button></div>
  </fieldset>
}

function ProbeTransfer({row,node,catalog,data,request,reload}) {
  const job=row.node.job, t=job.Transfer
  const options=(node.latest?.Options||[]).filter(e=>e.Kind===row.kind)
  const [choice,select]=useState('')
  const [busy,lock]=useState(false)
  const [error,warn]=useState('')
  const endpoint=t?.Endpoint || options.find(o=>endpointName(o)===choice) || (options.length===1?options[0]:null)
  const interval=node.checks.find(c=>['container','database'].includes(c.kind))?.seconds
  const cadence=interval && 60%interval===0 && job.Interval>=120 ? 60 : interval
  const ready=t?.Matches>=2 && job.Run>=t.Started && job.Phase==='ok' && !job.Buffer?.Pending
  async function change(operation){
    lock(true)
    warn('')
    try{
      await request('container-probes',{operation,jobId:row.node.key,space:data.Space,target:node.key,generation:catalog.generation,
        digest:node.latest?.Instance || '',ports:endpoint?[endpoint]:[],cursor:cadence || 0})
      reload()
    }catch{warn('未切换。请刷新核对端口、设备心跳和最近两次结果。回退前需恢复独立观察器并收到正常读数。')}
    finally{lock(false)}
  }
  if(!t && !options.length) return <small>未发现匹配端口，继续用独立探针。</small>
  return <details>
    <summary>{t?.Active?'常驻 Agent · '+endpointName(endpoint):t?'并行核对 · 连续匹配 '+t.Matches+' 次':'改用常驻 Agent'}</summary>
    <fieldset className="hostedBody" disabled={busy}>
      {!t && options.length>1 && <select aria-label="核对端口" value={choice} onChange={e=>select(e.target.value)}>
        <option value="">请选择原探针对应的端口</option>
        {options.map(e=><option key={endpointName(e)}>{endpointName(e)}</option>)}
      </select>}
      {!t?.Active && <small>请核对原探针目标与 {endpoint ? endpointName(endpoint) : '所选端口'} 一致。连续两次正常匹配后才能切换。核对期间仍由独立观察器告警。</small>}
      <small>沿用原检查的历史和告警策略。{t?.Active?'回退前请先启动原观察器，等待一次正常上报。':'接管后每 '+(cadence || '一个采样周期')+(cadence?' 秒':'')+' 记录一次。'}</small>
      {error && <span role="alert">{error}</span>}
      <div className="row">
        {!t && <button disabled={!endpoint || job.Phase!=='ok'} onClick={()=>change('compare')}>开始核对</button>}
        {t && !t.Active && <button disabled={!ready} onClick={()=>change('takeover')}>确认接管</button>}
        {t && <button onClick={()=>change('observer')}>{t.Active?'切回独立观察器':'取消核对'}</button>}
      </div>
    </fieldset>
  </details>
}

export function ContainerProbes({ node, catalog, data, request, reload, go }) {
  const rows = containerChecks(node,catalog)
  const advice = diagnosis(node,rows)
  const options=(node.latest?.Options || []).filter(e=>!rows.some(r=>r.node && r.kind===e.Kind))
  const available=['health_tcp','health_http','health_udp'].filter(k=>!rows.some(r=>'health_'+r.kind===k))
  const canEdit=data.Role!=='viewer' && node.checks.some(k=>['container','database'].includes(k.kind))
  return <>
    <div className="impactList">
      <strong>容器健康{rows.length ? ' · '+ rows.filter(v=>v.state==='ok').length+' / '+rows.length+' 项通过' : ''}</strong>
      {rows.map(r=>r.node ?
        <div key={r.node.key}><button className="row" onClick={()=>go('resources',r.node.key)}>
          <b>{sources[r.node.job.Source]}</b><span className={'signal-'+r.state}>{r.text} →</span>
        </button>
          {canEdit ? <ProbeTransfer row={r} {...{node,catalog,data,request,reload}} /> : <small>{r.resident?'常驻 Agent':'独立观察器'}</small>}
        </div> :
        <div className="row" key={r.kind}><b>{endpointName(r.endpoint)}</b><span className={'signal-'+r.state}>{r.text}</span></div>)}
      {rows.some(r=>r.node) && <small>点击探针查看历史。相同协议无需重复开启。</small>}
      {rows.some(r=>r.kind==='udp') && <small>UDP 绑定不能证明外网可达。</small>}
      {advice.map(t=><small key={t} className="warn">{t}</small>)}
      {options.length>0 ? <small>Agent 发现 · {options.map(endpointName).join('、')}。声明端口不代表可用。</small>
       : !rows.length && <small>{node.checks.length ? '暂无可确认的端口。请核对 Agent 版本、Docker 采集范围与端口声明。' : '开启容器监控后，Agent 会识别端口。'}</small>}
      {canEdit && (!!options.length || !!node.ports?.length) &&
        <ProbeSelection key={JSON.stringify([node.key,node.ports,node.latest?.Instance,options,catalog.generation])} {...{node,options,catalog,data,request,reload}} />}
    </div>
    {canEdit && <JobEntry key={node.key} {...{catalog, data, request, reload, node, available}} />}
  </>
}

export function JobEntry({ catalog, data, request, reload, current, demo, node, available, title, onSaved }) {
  const [selected, choose] = useState(available?.[0] || 'worker')
  const [choice, assign] = useState(null)
  const project = choice ?? (title ? '@standalone' : current?.id ?? '')
  const [unit, setUnit] = useState(60)
  const [draft, remember] = useState({})
  const [plan, set] = useState(null)
  const source = plan?.operation || (available && !available.includes(selected) ? available[0] : selected)
  const udp = source === 'health_udp'
  const measure = metrics[source]
  const [code, show] = useState('')
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    warn('')
    if (!plan) {
      const f = new FormData(e.currentTarget)
      remember(Object.fromEntries(f))
      const minutes = Number(f.get('minutes'))
      if (!node && !project && !f.get('newProject').trim()) return warn('请填写项目名称。')
      if (minutes && minutes * 60 < Math.max(900, Number(f.get('interval')))) return warn('成功间隔至少 15 分钟，且不能短于采样期限。')
      set({ space: data.Space, generation: catalog.generation, ...(node ? {target:node.key} : project === '@standalone' ? {standalone:true} : project ? {name:project} : {newProject:f.get('newProject').trim()}), title: f.get('task').trim(),
        expected: minutes * 60, operation: f.get('source'), revision: Number(f.get('interval')) * (measure ? 1 : unit), cursor: Number(f.get('timeout')) })
      return
    }
    lock(true)
    try {
      show(demo ? '演示模式，不生成真实凭据' : (await request('job-create', plan)).Code)
    } catch (err) {
      warn(err.status === 409 ? '项目名称已存在或目录有变，请选择已有项目或修改名称再预览。' : '创建失败，请检查任务名称和权限。')
      set(null)
      reload?.()
    } finally { lock(false) }
  }
  // Auto-refresh may already include the new probe while its token is being saved.
  if (!plan && available?.length === 0) return null
  return <details className="hosted" open={title ? true : undefined}>
    {title ? <summary>{title}</summary> : node ? <summary><b>添加容器健康探针</b> · 手动配置独立观察器</summary> : <summary><b>任务与 AI 助手</b> · 健康探针、定时任务、数据库与队列、Hermes Agent、OpenClaw、n8n</summary>}
    {code ?
      <div className="hostedBody">
        <b>{plan.title} · {node ? '请保存探针令牌，仅显示一次' : '请保存任务令牌，仅显示一次'}</b>
        <code>{code}</code>
        <span>POST {demo ? '控制台地址' : location.origin}/api/pascal/v1/receipt</span>
        <small>请求头使用 Authorization: Bearer 任务令牌。令牌放入密钥管理器，勿写入网址。</small>
        {udp ? <span>观察器须与目标容器共用网络命名空间。Address 填 localhost:端口，容器重建后请重新绑定观察器。</span> : plan.operation.startsWith('health_') ? <span>在目标所在网络配置 pascal-observer。Source 填 {plan.operation}，Address 填服务名和端口{plan.operation === 'health_http' ? '，Path 填 /health 或 /ready，默认使用 HTTPS' : ''}。仅记录连通性、耗时和状态码。</span> : measure ? <span>在数据服务所在网络配置 pascal-observer。来源 {plan.operation}，采样间隔应短于 {plan.revision} 秒。只向控制台发送数值和固定错误类别。</span> : <>
        <span>任务启动时发送 {JSON.stringify({event:'start',run:1700000000})}，将示例数字替换为开始时的 Unix 秒。</span>
        <span>结束时用同一个 run 发送 success 或 failure。可附 model、tool、channel，值限 ok 或 failed。心跳单独发送 {JSON.stringify({event:'heartbeat'})}。</span></>}
        {plan.operation.startsWith('health_') && <ProbeSetup plan={plan} demo={demo} />}
        <button className="primary" onClick={() => { show(''); set(null); remember({}); assign(null); reload?.(); onSaved?.() }}>已保存令牌</button>
      </div> :
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          {!plan ? <>
            <label>{node ? '探针名称' : title ? ({'主机与端口':'探针名称','数据库与缓存':'检查名称','AI 助手':'工作流名称'})[title] || '任务名称' : '任务名称'}<input key={node ? source : ''} name="task" defaultValue={node ? node.name.slice(0,30) + (udp ? ' UDP' : source === 'health_http' ? ' HTTP' : ' TCP') : draft.task || ''} required maxLength={48} /></label>
            <label key={source + unit}>{measure ? '采样超时（秒）' : title==='定时任务与 Worker' ? '预期上报周期（含宽限时间）' : '最迟多久应开始'}
              <input type="number" name="interval" required min={measure ? (source.startsWith('health_') ? 30 : 10) : Math.ceil(10/unit)}
                max={2592000/(measure ? 1 : unit)} defaultValue={draft.source === source && (measure || draft.unit === String(unit)) ? draft.interval : measure ? 180 : Math.ceil(3900/unit)} />
            </label>
            {!measure && <label>时间单位<select name="unit" value={unit} onChange={e => setUnit(Number(e.target.value))}>
              <option value="1">秒</option><option value="60">分钟</option><option value="3600">小时</option><option value="86400">天</option>
            </select></label>}
            <label>来源<select name="source" value={source} onChange={e => choose(e.target.value)}>
              {['定时任务与 AI 助手','健康探针','数据库与队列'].map((label,i) => {
                const options = Object.entries(sources).filter(([k]) => (available ? available.includes(k) : k !== 'health_udp') &&
                  (k.startsWith('health_') ? 1 : metrics[k] ? 2 : 0) === i)
                return options.length ? <optgroup key={label} label={label}>{options.map(([k,v]) => <option key={k} value={k}>{title==='AI 助手' && k==='worker' ? '通用回执 · Worker / Cron' : v}</option>)}</optgroup> : null
              })}
            </select></label>
            {node ? <small>{node.host} · {node.name} · {node.projects.join('、') || '独立资源'}。沿用当前归属。需在容器所在网络运行观察器，只填写已确认的端口和健康路径。</small> : <><label>所属项目<select name="project" value={project} onChange={e => assign(e.target.value)}>{title && <option value="@standalone">独立监控 · 稍后可关联项目</option>}{catalog.projects.map(p => <option key={p.id} value={p.id}>{scopeLabel(p)}</option>)}<option value="">新建项目</option></select></label>
              {!project && <label>新项目名称<input name="newProject" required pattern=".*\S.*" maxLength={48} defaultValue={draft.newProject} /><small>确认接入时与任务一起创建。</small></label>}</>}
            {source === 'pg_worker' && <label>最长成功间隔（分钟，0 表示按需）<input name="minutes" type="number" required min={0} max={129600} defaultValue={draft.minutes || 0} /></label>}
            {udp ? <input type="hidden" name="timeout" value="1"/> : <label key={'limit-' + source}>{measure || '执行超时（秒）'}<input type="number" name="timeout" required min={measure ? 1 : 5} max={604800} defaultValue={draft.source === source ? draft.timeout : measure ? ({health_http: 500, health_tcp: 500, redis: 500, postgres: 500, pg_worker: 1, pg_sync: 900}[source] ?? 100) : 300} /></label>}
            {udp ? <small>只检查同一网络命名空间的 UDP 端口是否已绑定，不发送数据。目标重建后请重新绑定观察器。</small> : source.startsWith('health_') ? <small>目标仅在观察器主机配置。{source === 'health_http' ? 'GET 健康路径，仅 2xx 通过，不跟随跳转。' : '仅验证能否建立 TCP 连接。'}无需连接业务数据库。</small> : measure ? <small>通过独立只读采集器上报，达到阈值后按环境策略判断告警。{source.startsWith('worker') ? 'Worker 统计最近 15 分钟。' : '收到首次上报后显示检查结果。'}</small> : <small>通用回执，需在任务中配置上报。首次从创建计时，之后从上次结束计时，请预留调度余量。每个任务仅支持串行执行。</small>}
            {error && <span role="alert">{error}</span>}
            <button className={title?'primary':'border'}>{node ? '预览探针' : title ? '预览监控范围' : '预览任务'}</button>
          </> : <>
            <b>{node ? node.host + ' · ' + node.name : plan.standalone ? '独立监控' : plan.newProject ? '新建项目 · ' + plan.newProject : catalog.projects.find(p => p.id === plan.name)?.title} · {plan.title} · {sources[plan.operation]}</b>
            {plan.operation === 'pg_worker' && <small>{plan.expected ? '最长成功间隔 ' + plan.expected / 60 + ' 分钟' : '按需任务 · 空闲不告警'}</small>}
            {udp ? <span>检查 UDP 端口绑定。确认后 {plan.revision} 秒未上报将告警，无法据此判断公网可达性。</span> : measure ? <span>确认后 {plan.revision} 秒未上报将告警。{measure}达到 {plan.cursor} 时按策略检查。</span> : <span>确认后 {plan.revision / unit} {({1:'秒',60:'分钟',3600:'小时',86400:'天'})[unit]}内应开始，执行达到 {plan.cursor} 秒未结束将告警。只接收状态，不提交对话和输出。</span>}
            <div className="row"><button type="button" className="border" onClick={() => set(null)}>返回</button><button className="primary">{node ? '确认接入探针' : title ? '确认监控' : '确认接入任务'}</button></div>
          </>}
        </fieldset>
      </form>}
  </details>
}
