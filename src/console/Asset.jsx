import { JobEvidence, ReceiptHealth } from '../Jobs'
import { registrarLabel } from './projectHealth.js'
import React, { useEffect, useRef, useState } from 'react'
import { resourceCategory, resourceGroups } from './resourceGroups.js'
import { origin, describe, evidence, impactPaths, kinds } from './discovery.js'
import { Table, icons } from './Discovery.jsx'
import { IncidentBody, Reference, Trend, when } from './Monitor.jsx'
import { compareChecks, localCheck } from './vantage.js'

const percent = (n) => (n == null ? '暂无读数' : Number(n.toFixed(2)) + '%')
const memory = (n) => (n == null ? '暂无读数' : Number((n / 1048576).toFixed(2)) + ' MiB')
const unit = (n, suffix) => (n == null ? '暂无读数' : n + suffix)
const phases = { open: '待处理', ack: '已确认', resolved: '已恢复', disabled: '已停用' }

function readings(n, device) {
  const scope={health_udp:'本地 UDP 绑定不代表远端可达',health_http:'仅指定 HTTP 路径',health_tcp:'仅 TCP 连接，不代表应用或数据库查询正常',postgres:'只读查询响应'}[n.job?.Source]
  const cert=n.latest?.Certificate
  const tlsPending=n.kind==='certificate' && n.latest?.State==='ok' && !cert
  const options=n.public?.options
  const dns=n.dns
  const providers=n.dnsHosts?.map(p=>p==='dns'?'Cloudflare':'DigitalOcean') || []
  const v = n.latest || {}
  switch (n.kind) {
    case 'systemd':
      if (v.Task || n.evidence === 'systemd-task') return [
        ['最近结果', v.Text || '等待首次采样'],
        ['最近触发', v.Task?.trigger ? when(v.Task.trigger) : '未取得定时器记录'],
        ['最近完成', v.TaskEnded ? when(v.TaskEnded) : '尚无完成时间'],
        ['计划触发', v.Task?.next ? when(v.Task.next) : '未取得固定计划'],
        ['判断范围', '按每次执行的结果判断。同一次失败只计一次，未取得计划时不按间隔推测漏跑。'],
      ]
      return [
        ['服务单元', n.name],
        ['激活状态', v.Text || '待验证'],
        ['最后心跳', when(device?.Heartbeat)],
        ['判断范围', '只读检查服务状态。按需启动的服务空闲时可能未激活。'],
      ]
    case 'platform':
      return [
        ['来源', n.provider],
        ['平台结果', v.Text || '待验证'],
        ['部署实例', v.Instance || '未提供'],
      ]
    case 'job':
      if (['health_http', 'health_tcp', 'health_udp', 'postgres', 'redis', 'queue', 'worker_stats', 'pg_worker', 'pg_queue', 'pg_sync'].includes(n.job?.Source)) return [
        ['检查结果', v.Text || '待验证'],
        ...(scope ? [['判断依据',scope]] : []),
        ...(n.job.Transfer ? [['采集来源', n.job.Transfer.Active ? '常驻 Agent · 沿用原探针历史和告警策略' : '独立观察器 · Agent 并行核对中']] : []),
        ...(n.job.Buffer ? [['采样连续性', <ReceiptHealth job={n.job} />]] : []),
        ['最近正常', n.job.LastSuccess ? when(n.job.LastSuccess) : '暂无记录'],
        ['下次采样期限', n.job.Due ? when(n.job.Due) : '已逾期'],
        ['采样明细', n.job.Sample ? <JobEvidence job={n.job} /> : '暂无有效采样'],
      ]
      return [
        ['执行结果', v.Text || '待验证'],
        ['执行证据', <JobEvidence job={n.job} />],
        ['最近心跳', n.job?.Beat ? when(n.job.Beat) : '未收到'],
        ['开始时间', n.job?.Run ? when(n.job.Run) : '未收到'],
        ['下一期限', n.job?.Due ? when(n.job.Due) : '—'],
      ]
    case 'host':
      return [
        ['CPU', percent(v.CPU)],
        ['内存', percent(v.Memory)],
        ['根分区', percent(v.Disk)],
        ...(v.MemoryTotal ? [['内存总量',memory(v.MemoryTotal)]] : []),
        ...(n.capacity?.Root?.totalBytes ? [['根分区容量',memory(n.capacity.Root.totalBytes)]] : []),
        ...(device?.Group ? [['主机分组',device.Group]] : []),
        ...(device?.Tags?.length ? [['标签',device.Tags.join('、')]] : []),
        ['累计接收', memory(v.RX)],
        ['累计发送', memory(v.TX)],
        ['最后心跳', when(device?.Heartbeat)],
      ]
    case 'database':
    case 'container':
      return [
        ['最近采样实例', v.Instance?.slice(0, 12) || '暂无读数'],
        ['容器健康', ({running:'运行中 · 未取得健康检查结果', healthy:'健康检查通过', unhealthy:'健康检查失败', starting:'启动中', missing:'未发现', stopped:'已停止', exited:'已退出', unknown:'读取受限'})[v.DockerState] || '暂无读数'],
        ['重启次数', unit(v.Restarts, ' 次')],
        ['间隔内重启', unit(v.RestartDelta, ' 次')],
        ['CPU', percent(v.CPU)],
        ['内存占用', memory(v.Bytes)],
        ['内存使用率', percent(v.Memory)],
      ]
    case 'site':
      return [
        ['检查来源', '控制台 · 公网 '+(options?.method || 'GET')],
        ['检查地址', n.protocol ? n.protocol + '://' + n.name + (n.name.includes('/') ? '' : '/') : '未启用'],
        ['检测结果', v.Text || '待验证'],
        ['HTTP 状态码', v.Code || '暂无响应'],
        ['响应时间', unit(v.MS, ' ms')],
        ...(n.protocol === 'https' ? [['证书剩余', unit(v.Days, ' 天')], ['证书到期（UTC）', v.TLSExpires ? new Date(v.TLSExpires * 1000).toISOString().slice(0,16).replace('T',' ') : '未知']] : []),
      ]
    case 'certificate':
      return [
        ['验证域名', n.name.split(':')[0]],
        ['TLS 端口',options?.port || 443],
        ...(v.Seconds ? [['检查频率',v.Seconds===86400?'每天':'每 '+v.Seconds+' 秒']] : []),
        ['当前剩余', unit(v.Days, ' 天')],
        ...(tlsPending ? [['证书详情','域名匹配、签发机构、覆盖域名与协议待下次检查补充'+(v.At && v.Seconds && v.At+v.Seconds>Date.now()/1000?' · 预计 '+when(v.At+v.Seconds):'')]] : [
        ['域名匹配',cert?'匹配':v.State==='bad'?v.Text || '验证失败':'暂无验证信息'],
        ['签发机构',cert?.Issuer || (cert?'证书未提供':'暂无验证信息')],
        ['覆盖域名',cert?.Names?.length ? cert.Names.join('、')+(cert.More?' 等，另有 '+cert.More+' 个':'') : '暂无验证信息'],
        ['协议',cert?.Protocol || '暂无验证信息'],
        ]),
        ...(cert?.From ? [['生效时间',when(cert.From)]] : []),
        ...(v.ChangedAt ? [['检测到证书变化',when(v.ChangedAt)]] : []),
        ['证书到期（UTC）', v.TLSExpires ? new Date(v.TLSExpires * 1000).toISOString().slice(0, 16).replace('T', ' ') : '未知'],
        [options?.port?'握手耗时':'握手与请求耗时', unit(v.MS, ' ms')],
      ]
    case 'domain':
      return [
        ['注册商',registrarLabel(n)],
        ...(n.public?.registered ? [['注册日期',when(n.public.registered)]] : []),
        ['DNS 授权来源', providers.length ? providers.join('、')+' · 同名记录' : '未核实'],
        ['检查方式',options?.record ? '指定 '+options.record : '自动 · A / AAAA'],
        ['记录类型',dns?.Answers?.length ? options?.record || [...new Set(dns.Answers.map(x=>x.includes(':')?'AAAA':'A'))].sort().join('、') : '尚无记录详情'],
        ['解析目标',dns?.Answers?.length ? dns.Answers.join('、')+(dns.Extra?' 等，另有 '+dns.Extra+' 个':'') : dns?.State==='ok'?'解析正常，等待下一次采样补充地址':dns?.Text || '等待首次解析'],
        ...(options?.expected ? [['预期包含',options.expected]] : []),
        ...(dns?.ChangedAt ? [['检测到解析变化',when(dns.ChangedAt)]] : []),
        ['DNS 检查', n.dns?.Text || '待验证'],
        ['注册域名', n.registration?.Domain || (n.registration ? '无法识别注册域' : '等待查询')],
        ['注册状态', n.registration?.Text || '等待查询'],
        ['注册到期', n.registration?.Source === 'provider' ? '由供应商管理' : n.registration?.State === 'unknown' ? '未知' : when(n.registration?.Expires)],
        ['到期依据', {manual:'手填日期', rdap:'注册局 RDAP', provider:'托管子域名'}[n.registration?.Source] || '等待有效日期'],
        ['注册局查询（RDAP）', n.registration?.Source === 'provider' ? '无需查询' : when(n.registration?.Checked)],
        ...(n.registration?.ManualExpires ? [
          ['手填日期（UTC）', new Date(n.registration.ManualExpires * 1000).toISOString().slice(0,10)],
          ['注册局到期日期（UTC）', n.registration.AutomaticExpires ? new Date(n.registration.AutomaticExpires * 1000).toISOString().slice(0,10) : '未知'],
        ] : []),
      ]
    default:
      return []
  }
}

function WebsiteQuality({ report }) {
  const count = report.OK + report.Warn + report.Failed + report.Unknown
  return (
    <section>
      <h3>网站质量日检 · 近 24 小时</h3>
      {count ? <>
        <small>控制台实际采样 {count} 次 · {when(report.First)} 至 {when(report.Last)}</small>
        <div className="deviceStats">
          <div><small>正常 / 超限</small><b>{report.OK} / {report.Warn}</b></div>
          <div><small>异常 / 未知</small><b>{report.Failed} / {report.Unknown}</b></div>
          <div><small>最慢响应 · {report.Timed} 次计时</small><b>{unit(report.PeakMS, ' ms')}</b></div>
        </div>
        {!!report.LastFailure && <p className="red">最近异常 · {when(report.LastFailure)} · {report.LastFailureText}</p>}
      </> : <p>暂无当前规则下的检测结果。</p>}
      <small>仅统计当前检查规则下保留的原始读数。未采样时段不计入正常次数。</small>
    </section>
  )
}

function Related({ n, catalog, go }) {
  const index = new Map(catalog.resources.map((r) => [r.key, r]))
  const [filter, search] = useState('')
  const rows = [false, true].flatMap((reverse) =>
    [...impactPaths(catalog.edges, n.key, reverse)].map(([key, path]) => ({
      node: index.get(key),
      type: reverse ? '依赖此资源' : '此资源依赖',
      path: (reverse ? [...path].reverse() : path)
        .map((k) => index.get(k))
        .map((r) => origin(r) + ' / ' + r.name)
        .join(' → '),
    })),
  )
  const values = ({ node, type, path }) => [node.name, type, node.projects.join('、'), path, describe(node)]
  return (
    <details>
      <summary>上下游与影响路径 · {rows.length}</summary>
      {rows.length ? (
        <>
          <input
            aria-label="搜索关联资源"
            placeholder="搜索主机或资源"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
          <Table
            key={filter}
            items={rows.filter((r) =>
              values(r).join(' ').toLowerCase().includes(filter.trim().toLowerCase()),
            )}
            columns={['关联资源', '依赖方向', '所属项目', '已确认路径', '监控状态']}
            values={values}
            select={(r) => go('resources', r.node.key)}
          />
        </>
      ) : (
        <p>暂无已确认的服务调用关系。</p>
      )}
    </details>
  )
}

export function AssetSummary({node, data, go}) {
  const device=data.Devices?.find(d=>d.Host===node.host)
  const rows=readings(node,device).filter(([,v])=>typeof v==='string' || typeof v==='number')
  return <div>
    <div className="assetFacts">

      {rows.filter(([k])=>!k.includes("UTC") && !k.includes("RDAP")).map(([k,v])=><span key={k}><small>{k}</small>{v}</span>)}
      <span><small>最近采样</small>{when(node.latest?.At)}</span>
      <Reference node={node}/>
    </div>
    <div className="row"><button className="border" onClick={()=>go('resources',node.key)}>进入资源详情</button></div>
  </div>
}

function History({ events, go, data, request, catalog, resource, reload }) {
  const [id,select]=useState('')
  const event=events.find(e=>e.ID===id)
  const [query, search] = useState('')
  const values = (e) => [e.Message, phases[e.Phase], when(e.Opened), when(e.Ended), e.Actor || '—']
  return (
    <section className="resourceEvents">
      <h3>事件记录</h3>
      {!events.length && <p>暂无相关事件</p>}
      <small>活动告警及近 30 天结束的事件，最多 100 条，受工作空间保留期限制。</small>
      {events.length > 0 && (
        <>
          {events.length>5 && <input
            aria-label="搜索资源事件"
            placeholder="搜索事件或确认人"
            value={query}
            onChange={(e) => search(e.target.value)}
          />}
          <Table
            key={query}
            items={events.filter((e) =>
              values(e).join(' ').toLowerCase().includes(query.trim().toLowerCase()),
            )}
            columns={['事件', '处理状态', '触发时间', '结束时间', '确认人']}
            values={values}
            inline expanded={event} select={e=>select(e===event?'':e.ID)}
            detail={event && <IncidentBody key={event.ID} {...{event,resource,request,catalog,go,reload}} edit={data.Role!=='viewer'} space={data.Space}/>}
          />
        </>
      )}
    </section>
  )
}

function ProbeReadings({ node, request, space }) {
  const [name, pick] = useState('')
  const [history, set] = useState(null)
  const active = node.vantages.filter((v) => v.State !== 'pending')
  const host = active.find((v) => v.Host === name)?.Host || active[0]?.Host
  useEffect(() => {
    if (!host) return
    let current = true
    request('probe-history', { space, target: node.key, host })
      .then((r) => {
        if (current) set({ host, rows: (r.History || []).reverse() })
      })
      .catch(() => {
        if (current) set({ host, failed: true })
      })
    return () => {
      current = false
    }
  }, [host, node, request, space])
  return (
    <section className="taskSummary">
      <h3>多点对照 · {compareChecks(node)}</h3>
      <span>
        控制台 · {localCheck(node)?.Text || '待验证'} · {when(localCheck(node)?.At)}
      </span>
      {node.vantages.map((v) => (
        <span key={v.Host} className={'signal-' + v.Latest?.State}>
          {v.Title} · {v.Host} · {v.Latest?.Text || '待验证'} · {when(v.Latest?.At)}
        </span>
      ))}
      {host && (
        <details>
          <summary>外部探针历史 · 近 24 小时</summary>
          <select aria-label="历史探针" value={host} onChange={(e) => pick(e.target.value)}>
            {active.map((v) => (
              <option key={v.Host} value={v.Host}>
                {v.Title} · {v.Host}
              </option>
            ))}
          </select>
          {history?.host !== host ? (
            <p>读取中…</p>
          ) : history.failed ? (
            <p role="alert">读取外部历史失败</p>
          ) : (
            <Table
              key={host}
              items={history.rows}
              columns={['采样时间', '检查状态', '结果', 'HTTP 状态码', '响应时间', '证书剩余']}
              values={(v) => [
                when(v.At),
                { ok: '正常', bad: '异常', warn: '超限', unknown: '未知' }[v.State],
                v.Text,
                v.Code || '—',
                unit(v.MS, ' ms'),
                unit(v.Days, ' 天'),
              ]}
            />
          )}
        </details>
      )}
    </section>
  )
}

export function WebsiteRule({ node, data, generation, request, reload }) {
  const head=node.public?.options?.method==='HEAD'
  const current = node.assertion
  const [status, setStatus] = useState(current?.Status || '')
  const entry = [301,302,307,308].includes(current?.Status) && current.Contains.startsWith('path:')
  const [content, setContent] = useState(entry ? current.Contains.slice(5) : current?.Contains || '')
  const [only, setOnly] = useState(entry)
  const redirect = [301, 302, 307, 308].includes(Number(status))
  const pathOnly = redirect && (Number(status) === 302 || only)
  const expected = pathOnly ? 'path:' + content : content
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const readOnly = data.Role === 'viewer'
  async function save(e) {
    e.preventDefault()
    lock(true)
    warn('')
    try {
      await request('assertion', {
        space: data.Space, target: node.key, generation,
        assertion: { Status: Number(status), Contains: expected },
      })
      reload()
    } catch (err) {
      warn(err.status === 409 ? '资源已变更，请刷新后核对。' : err.status === 400 ? '请检查状态码和匹配内容，跳转目标仅支持 HTTPS 地址或同站绝对路径，不含端口、参数和片段。' : err.message)
    } finally {
      lock(false)
    }
  }
  return (
    <details>
      <summary>网站断言 · {current?.Status || '默认状态码'}{current?.Contains && (entry ? ' · 仅核对入口' : [301, 307, 308].includes(current.Status) ? ' · 核对目标' : ' · 匹配内容')}</summary>
      {node.latest?.Text?.includes('跳转') && <p>当前读数不能说明最终页面是否可用。只关心最终页面时，请在资源中查找目标网址，已有检查可直接复用。要检查这个入口，请核对状态码和目标。</p>}
      <form className="taskSummary" onSubmit={save}>
        <label>期望状态码
          <input type="number" min="200" max="599" placeholder="默认 2xx 或 304" value={status}
            disabled={readOnly || busy} onChange={e => setStatus(e.target.value)} />
        </label>
        {head ? <small>HEAD 仅核对状态码，不读取正文或跟随跳转。</small> : <>
        {redirect && <label><input type="checkbox" disabled={readOnly || busy || Number(status) === 302}
          checked={pathOnly} onChange={e=>setOnly(e.target.checked)} /> 仅核对同站跳转，不跟随</label>}
        <label>{pathOnly ? '预期同站路径' : redirect ? '预期 HTTPS 目标' : '响应包含'}
          <input maxLength={pathOnly ? 123 : 128} required={redirect} placeholder={pathOnly ? '/login' : redirect ? 'https://example.com/' : '可选，例如 healthy'} value={content}
            disabled={readOnly || busy} onChange={e => setContent(e.target.value)} />
        </label>
        <small>{pathOnly ? '只检查 HTTPS 入口状态、证书和返回的相对路径，忽略查询参数，不访问登录页。' : redirect ? '逐跳校验公网目标和最终 2xx。同站可填 /login，若还有一次 307，填写 https://example.com/ 307 /login。' : '检查前 64 KiB，区分大小写。指定 301、302、307 或 308 可验证跳转。'}匹配文本对空间成员可见，请勿填写密钥。外部探针独立检查可用性。</small></>}
        {!readOnly && <>
          <small>保存后对所有关联项目生效，重新累计连续次数。清空两项可恢复默认。</small>
          <button className="primary" disabled={busy || (Number(status) === (current?.Status || 0) && expected === (current?.Contains || ''))}>保存断言</button>
        </>}
        {error && <span role="alert">{error}</span>}
      </form>
    </details>
  )
}

export function Asset({ node: n, data, catalog, go, request, reload, close, locate, schedule, children }) {
  const [linking, link] = useState(false)
  const [problem, report] = useState('')
  const category=resourceCategory(n)
  const group=resourceGroups[category]
  async function attach(e) {
    e.preventDefault()
    const name = new FormData(e.currentTarget).get('project')
    link(true)
    report('')
    try {
      await request('share',{space:data.Space,name,target:n.key,generation:catalog.generation})
      reload()
    } catch (err) { report(err.message) }
    finally { link(false) }
  }
  const [info, set] = useState(n.detail?.Asset || null)
  const [recent, setRecent] = useState(n.detail?.History || null)
  const [history, expand] = useState(false)
  const [failed, warn] = useState(false)
  const ref = useRef()
  useEffect(() => {
    ref.current.scrollIntoView({ block: 'start' })
  }, [])
  useEffect(() => {
    let current = true
    const base = n.detail ? Promise.resolve(n.detail)
      : request('resource', { space: data.Space, target: n.key, operation: 'detail' })
    base.then(async ({Asset, History}) => {
        if (!current) return
        setRecent(History || [])
        if (history) {
          const r = await request('resource', { space: data.Space, target: n.key, operation: 'instances' })
          if (!current) return
          set(r.Asset)
        } else set(Asset)
        warn(false)
      })
      .catch(() => {
        if (current) warn(true)
      })
    return () => {
      current = false
    }
  }, [data.Space, n, request, history])
  const device = data.Devices?.find((d) => d.Host === n.host)
  const service = info?.Revision === n.revision && info.Service
  const monitored = n.checks.length > 0
  const policy = info?.Policy
  const Icon = icons[n.kind]
  return (
    <section className="event assetDetail" aria-label="资源详情" ref={ref}>
      <div className="between">
        <h2>{Icon && <span className="tile"><Icon/></span>} {n.name}</h2>
        {['site','certificate','host'].includes(n.kind) && <Reference node={n} mini/>}
        <span className={'signal-' + (n.latest?.State || 'unknown')}>{n.kind==='host' && n.latest?.CPU!=null && n.latest.State==='ok'?'CPU '+percent(n.latest.CPU):describe(n)}</span>
      </div>
      {!n.lifecycle && (n.kind==='job'||n.evidence==='public-url') && !n.projects.length && data.Role!=='viewer' && !!catalog.projects.length &&
        <form className="row" onSubmit={attach}>
          <select name="project" aria-label="关联项目" required defaultValue=""><option value="">选择项目和环境</option>
            {catalog.projects.map(p=><option value={p.id} key={p.id}>{p.title}</option>)}
          </select><button disabled={linking} className="border">关联项目</button>
          {problem && <span role="alert">{problem}</span>}
        </form>}
      {failed && (
        <p className="red" role="alert">
          资源证据读取失败，请刷新重试。
        </p>
      )}
      {!failed && !info && <small>读取资源详情…</small>}
      <section className="resourceBlock"><h3>{group?.[0] || kinds[n.kind]}信息</h3>
        <p>{category==='proxy'?'代理负责把网站请求转发到后端。容器运行中不代表转发正常。':n.job?.Source==='redis'?'PONG 表示缓存响应了连接检查，不能证明每次读写都成功。':n.job?.Source==='postgres'?'SELECT 1 用来确认数据库能执行简单查询，不读取业务数据。':group?.[3]}</p>
        <div className="assetFacts">

          {readings(n,device).filter(([,v])=>typeof v==='string'||typeof v==='number').map(([k,v])=><span key={k}><small>{k}</small>{v}</span>)}
          <span><small>使用项目</small>{n.projects.join('、') || (n.lifecycle?'已解除归属':n.kind==='host'?'独立主机':'尚未关联项目')}</span>
          <span><small>来源</small>{n.job ? "任务回执 · " : ""}{origin(n)} {n.kind!=='host' && [device?.Group,...(device?.Tags || [])].filter(Boolean).join(' · ')}</span>
        </div>
      </section>
      <details><summary>发现依据</summary>
        <b>
          {n.host ? <>发现依据 · 第 {n.revision} 版 {info?.Revision === n.revision && ' · ' + when(info.Received)}</> : n.provider ? '平台授权' : n.job ? '任务上报' : '网址接入'}
        </b>
        <span>{evidence(n)}</span>
        {service && (
          <>
            {service.project && (
              <span>
                Compose 项目 {service.project} · 服务 {service.service} · 槽位 {service.slot}
              </span>
            )}
            <span>
              发现时实例 {service.instance.slice(0, 12)} · 网络 {service.networks?.join('、') || '未提供'}
            </span>
          </>
        )}
        {['database', 'container'].includes(n.kind) && <small>新版 Linux Agent 按扣除非活跃文件缓存后的内存用量告警，缓存数据缺失时使用总量。容器存活、端口和健康路径分别判断。检查通过不代表业务请求成功。</small>}
      </details>
      {n.instance && n.latest?.Instance && n.latest.Instance !== n.instance && (
        <div className="between">
          <span className="warn">采样实例与已确认的发现记录不同。请核对复扫结果，历史仍按同一服务保留。</span>
          <button className="border" onClick={() => go('discovery', n.host)}>查看发现</button>
        </div>
      )}
      {n.instance && (
        <details onToggle={(e) => expand(e.currentTarget.open)}>
          <summary>实例历史{history && info?.Instances?.length > 0 && ' · ' + info.Instances.length + ' 个采样阶段'}</summary>
          {history && info?.Revision === n.revision && info.Instances?.length > 0 ? (
            <>
              <small>
                根据保留的原始采样区分实例，时间表示首次和最后一次观测。{info.MoreInstances && '仅展示最近 100 个阶段。'}
              </small>
              <Table
                columns={['容器实例', '阶段', '首次采样', '末次采样', '采样数']}
                items={info.Instances}
                values={(v) => [
                  v.Instance.slice(0, 12), v === info.Instances[0] ? '最近' : '历史',
                  when(v.First), when(v.Last), v.Count,
                ]}
              />
            </>
          ) : (
            <small>
              {failed ? '读取失败，请刷新重试。' : info?.Revision === n.revision && info?.Instances
                ? '尚无可识别实例的采样。' : '正在读取实例历史…'}
            </small>
          )}
        </details>
      )}
      {monitored ? (
        <>
          <section className="resourceBlock">
          <h3>健康检查</h3>
          <small>{n.kind === 'job' ? '任务回执' : ['host', 'database', 'container', 'systemd'].includes(n.kind) ? 'Agent 采样' : '控制台探测'} · {schedule} · 最近采样 {when(n.latest?.At)}</small>
          {recent && !recent.length && <p>{n.latest?.At
            ? '近 1 小时无新记录 · 最近一次检查：'+(n.latest.Text || ({ok:'正常',warn:'需关注',bad:'异常'})[n.latest.State] || '状态未知')
            : '近 1 小时没有检查记录'}</p>}
          {recent?.slice().sort((a,b)=>b.At-a.At).slice(0,3).map(point=>
            <div key={point.At} className="between item"><span>{when(point.At)}</span>
              <b className={'signal-'+point.State}>{point.Text || ({ok:'正常',bad:'异常',warn:'需关注'})[point.State] || '未知'}</b></div>)}
          </section>
          {info && <History {...{go,data,request,catalog,reload}} resource={n} events={info.Events || []} />}
          {n.kind === 'site' && !failed && info?.Quality && <WebsiteQuality report={info.Quality} />}
          {n.kind === 'domain' && (
            <small className={n.registration?.Conflict ? 'warn' : ''}>
              {n.registration?.Conflict && '日期不一致，已按较早日期提醒。请核对注册商记录。'}
              在项目的「分级策略」中选择此域名可设置手填到期日。
            </small>
          )}
          {!!n.vantages?.length && <ProbeReadings node={n} request={request} space={data.Space} />}
          {policy && (
            <small>
              生效策略 · 连续失败 {policy.Failures} 次 · 连续超限 {policy.Pressure} 次 · 连续恢复{' '}
              {policy.Recoveries} 次
            </small>
          )}
          <Trend resource={n} request={request} space={data.Space} policy={policy} recent={failed ? undefined : recent} />
        </>
      ) : (
        n.lifecycle ? (
          <>
            <p>
              {describe(n)} · {when(n.lifecycle.At)}{n.lifecycle.Actor && ' · ' + n.lifecycle.Actor}
              {n.lifecycle.Status === 'archived' && (n.lifecycle.Monitored ? ' · 归档前已监控' : ' · 归档前仅登记')}。
              已停用检查，历史按保留策略展示。
            </p>
            <Trend resource={n} request={request} space={data.Space} policy={policy} recent={failed ? undefined : recent} />
          </>
        ) : <p>此资源仅登记，未启用监控。</p>
      )}
      {children}
      {!n.lifecycle && <Related n={n} catalog={catalog} go={go} />}
      {!monitored && info && <History {...{go,data,request,catalog,reload}} resource={n} events={info.Events || []} />}
      <div className="row">
        <button className="border" onClick={close}>收起详情</button>
        {locate && !n.lifecycle && !!n.projects.length && <button onClick={locate}>定位拓扑</button>}
      </div>
    </section>
  )
}
