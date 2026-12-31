import React, { useState, useEffect } from 'react'
import { TreeStructure, Planet, Code, Globe, LockKey, Plugs, Database, Clock, Robot, CheckCircle, TerminalWindow } from '@phosphor-icons/react'
import { JobEntry } from '../Jobs'
import { Hosted, providerGroup, matchesPlatform } from '../Hosted'
import { infrastructureName } from './discovery.js'
import { additions } from './findings.js'
import { Review } from './Review.jsx'

import { Desk } from './Desk.jsx'
import { savedSources, deskRows, pendingReview, pendingCounts } from './desk.js'

export function Entry({ setPending, page, initial, sourceNotice, scans, rescan, catalog, data, request, go, add, reload, schedule, stacks, children, Modal }) {
  const [mode, show] = useState(initial==='@website' ? '网站' : '')
  const [busy, lock] = useState(false)
  const [input, edit] = useState('')
  const [url, change] = useState('')
  const [owner, choose] = useState('')
  const [result, finish] = useState('')
  const [error, warn] = useState('')
  const active = (data.Devices || []).filter((d) => d.State !== 'revoked')
  const [confirmed, complete] = useState(null)
  const receipt = React.useRef(null)
  useEffect(() => { if (confirmed) receipt.current?.scrollIntoView({ block: 'nearest' }) }, [confirmed])
  const [desk, update] = useState(null)
  const [saved, setSaved] = useState('')
  const [failure, fail] = useState(false)
  const [rule,setRule]=useState({})
  const checkKind = ({ '域名与 DNS': 'domain', 'SSL 证书': 'certificate' })[mode]
  const cloud = initial === '@sources'
  const manualPage = initial === '@manual' || initial === '@website'
  const home = page === 'daily'
  const [choice, selectHost] = useState(initial === '@pending' ? null : initial.startsWith('@agent/') ? initial.slice(7) : initial === '@results' ? '@results' : '')
  const hostBar = React.useRef(null)
  const jobs = {
    '主机与端口': ['health_tcp', 'health_http'],
    '数据库与缓存': ['postgres', 'redis', 'queue', 'pg_queue'],
    '定时任务与 Worker': ['worker', 'worker_stats', 'pg_worker', 'pg_sync'],
    'AI 助手': ['hermes', 'openclaw', 'n8n', 'worker'],
  }
  useEffect(() => {
    let live = true
    request('desk-load', { space: data.Space })
      .then((r) => {
        if (live) {
          fail(false)
          update(prev => prev && prev.Version > r.Desk.Version ? prev : r.Desk)
        }
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [data, request])
  const [group,filterGroup]=useState('全部')
  const category=cloud?group:'全部'
  const [match,search]=useState('')
  const term=cloud?match.trim():''
  const [account,selectAccount]=useState(null)
  const connection=cloud && account?.id
  const limited=category!=='全部' || !!term || !!connection
  const matchesGroup=a=>(category==='全部' || providerGroup(a.Provider)===category) && matchesPlatform(a,catalog,term)
  const sources = savedSources(desk)
  const scopedApps=(catalog.hosted || []).filter(matchesGroup)
  const scopedSources=connection ? [] : sources.filter(matchesGroup)
  const hostPending = new Map()
  if (desk && !home && !manualPage && !cloud)
    for (const n of deskRows(catalog,scans,sources,desk))
      if (n.host && pendingReview(n)) hostPending.set(n.host,(hostPending.get(n.host)||0)+1)
  useEffect(()=>{
    if(!desk || !setPending || home || manualPage) return
    const candidates=deskRows(catalog,scans,sources,desk)
    setPending(pendingCounts(data.Space,candidates))
  },[desk,scans,catalog,data.Space,home,manualPage,setPending])
  const tab = choice ?? active.find(d=>hostPending.has(d.Host))?.Host ?? ''
  const device = active.find(d => d.Host === tab)
  useEffect(()=>{
    if (choice === null && desk && scans.length && tab) selectHost(tab)
    const bar = hostBar.current
    const current = bar?.querySelector('[aria-pressed=true]')
    if (!current) return
    const center = () => { bar.scrollLeft = current.offsetLeft - (bar.clientWidth-current.offsetWidth)/2 }
    center()
    const observer = new ResizeObserver(center)
    observer.observe(bar)
    return () => observer.disconnect()
  },[tab,choice,desk,scans.length])
  const hasSources = sources.length > 0 || active.length > 0
  const pending = sources.filter((s) => !s.stale)
  const fresh = additions({...catalog,hosted:scopedApps}, pending.filter(matchesGroup))
  const results = connection ? additions({...catalog,hosted:(catalog.hosted || []).filter(a=>(a.Snapshot.Connection || a.ID)===connection)}) : fresh
  async function collect(binding, digest, targets) {
    if (!desk) throw Error('请先刷新工作台。')
    let current = desk
    const failed = []
    for (const target of targets || [{ID: binding.target, Env: binding.operation}]) {
      const args = { ...binding, space: data.Space, target: target.ID, operation: target.Env }
      try {
        const proof = digest || (await request('hosted-preview', args)).Hosted.Digest
        if (!proof) throw Error()
        const r = await request('desk-add', { ...args, digest: proof, version: current.Version })
        if (r.Hosted.Issue) throw Error()
        current = r.Desk
        update(prev => prev.Version > r.Desk.Version ? prev : r.Desk)
      } catch {
        if (!targets) throw Error('来源未保存，请刷新核对范围与授权。')
        failed.push(target)
      }
    }
    const count = (targets?.length || 1) - failed.length
    if (count) {
      complete(null)
      setSaved('已保存 ' + count + ' 个来源，尚未开启监控。')
    }
    if (!failed.length) open('')
    return failed
  }
  const [independent, standalone] = useState('')
  const [assertionTarget, setAssertionTarget] = useState('')
  const created = !independent && catalog.projects.find((p) => p.title === result)
  function open(next) {
    setRule({})
    if (next) setSaved('')
    show(next)
    change('')
    choose('')
    edit('')
    standalone('')
    setAssertionTarget('')
    finish('')
    warn('')
  }
  function done(name,key,siteKey) {
    open('')
    standalone(key || '')
    if (mode==='API 接口' && siteKey) setAssertionTarget(siteKey)
    finish(name)
    reload()
  }
  const review = (props) => (
    <Review {...{ catalog, data, request, schedule, stacks, done, pending, collect }} {...props} />
  )
  const connect = {
    review, collect, group:category, match,
    filterGroup: value=>{selectAccount(null);filterGroup(value)},
    search: value=>{selectAccount(null);search(value)},
    discover: id=>selectAccount({id}),
    pendingDomains: app=>app.Issue ? 0 : fresh.filter(r=>app.Snapshot.Domains?.includes(r.domain)).length,
    provider: ['database', 'dns', 'digitalocean', 'vercel', 'railway', 'supabase', 'pages'].includes(mode) ? mode : '',
    open: () => open(category==='DNS'?'dns':category==='数据服务'?'supabase':'vercel'),
    close: () => open(''),
  }
  function attach(id, domain) {
    open('web')
    choose(id)
    change('https://' + domain)
  }
  async function manual(e) {
    e.preventDefault()
    if (busy) return
    lock(true)
    try {
      await request('project-create', { space: data.Space, title: input.trim(), generation: catalog.generation })
      done(input.trim())
    } catch (e) {
      warn(e.message)
      if (e.status === 409) reload()
    } finally {
      lock(false)
    }
  }
  function read(e) {
    e.preventDefault()
    if(mode==='API 接口' && rule.status>=300 && rule.status<400 && rule.status!==304) return warn('跳转检查需要目标路径，请通过网站接入后设置跳转断言。')
    const text = input.trim()
    const raw = text.includes('://') ? text : 'https://' + text
    if (
      !/^https?:\/\/[^\s:@?#%\\]+$/i.test(raw) ||
      raw
        .split('/')
        .slice(3)
        .some((p) => p === '.' || p === '..')
    ) {
      return warn('请填写完整的公网网址，不含端口、凭据、参数或片段。')
    }
    if (checkKind && !/^https:\/\/[^/]+\/?$/i.test(raw)) return warn('请输入域名，不含路径。')
    try {
      const parsed = new URL(raw)
      change(parsed.href)
    } catch {
      warn('请核对网址格式。')
    }
  }
  return (
    <section className="scanPage entry">
      {home && <section className="taskSummary welcomeFocus">
        <h1>欢迎使用 Pascal Monitor</h1>
        <p>安装轻量 Agent，自动发现服务器上的网站、容器和服务。</p>
        <div className="row">
          <button className="primary" onClick={() => go('discovery')}>安装 Agent</button>
          <button className="border" onClick={() => go('discovery','@sources')}>连接外部平台</button>
          <button className="border" onClick={() => go('discovery','@website')}>直接监控网址</button>
          {hasSources && <button onClick={() => go('discovery','@results')}>继续核对发现结果</button>}
        </div>
      </section>}
      {!home && (!mode || manualPage) && <>
          {result && (
            <div className="taskSummary" role="status">
              <b>已确认 · {result}</b>
              <small>
                {independent ? '在资源详情查看首次检查结果。' : created && !catalog.resources.some((n) => n.projects.includes(created.title))
                  ? '空项目尚未开启监控。'
                  : '在项目拓扑中查看首检结果。没有读数的检查会显示待验证。'}
              </small>
              {assertionTarget && <button className="primary" onClick={()=>go('resources',assertionTarget)}>进入资源详情设置网站断言</button>}
              {independent && !assertionTarget && <button className="primary" onClick={()=>go('resources',independent)}>查看资源</button>}
              {created && (
                <div className="row">
                  <button className="primary" onClick={() => go('projects', created.id)}>查看项目拓扑</button>
                  <button className="border" onClick={() => go('notifications')}>设置并试发通知</button>
                </div>
              )}
            </div>
          )}
        {manualPage ? <>
          <p>选择要检查的对象，先预览项目归属和监控范围。</p>
          {[
            ['网站与域名', ['网站','API 接口','域名与 DNS','SSL 证书'],
              ['首页能否打开、响应速度','接口状态码与耗时','解析是否正常、注册到期','HTTPS 有效性与到期']],
            ['服务与任务', Object.keys(jobs),
              ['检查 TCP 端口或 HTTP 路径','只读检查连接与队列','任务有没有按时完成','接收助手的执行结果']]
          ].map(([title,names,tips]) => <section key={title}>
            <h2>{title}</h2>
            <div className="entryOptions">{names.map((name,i) => {
              const Icon=(title==='网站与域名'?[Planet,Code,Globe,LockKey]:[Plugs,Database,Clock,Robot])[i]
              return <button key={name} className="border" aria-label={name} onClick={() => open(name)}><span className="tile"><Icon/></span><b>{name}</b><small>{tips[i]}</small></button>})}
            </div>
          </section>)}
          <details><summary>其他方式</summary><button onClick={() => open('manual')}>手动创建空项目</button></details>
        </> : cloud ? <>
          <div className="addSource">
            <button className="primary" onClick={connect.open}>＋ 新增</button>
          </div>
          {!sources.length && !catalog.hosted?.length && <p>还没有连接云平台或 DNS 账号。</p>}
          {!!catalog.hosted?.length && <Hosted {...{ catalog, data, request, reload, go, attach, connect }} />}
          {!!fresh.length && (
            <details>
              <summary><TreeStructure /> 仅核对平台域名 · {fresh.length}</summary>
              <span>已连接平台中尚未开启 HTTPS 检查的域名。失效授权和归档项不参与推荐。</span>
              <button className="border" onClick={() => open('changes')}>
                查看增量发现
              </button>
            </details>
          )}
        </> : <>
          <div className="scanTabs hostBar" ref={hostBar} aria-label="选择服务器">
            <button aria-pressed={!tab} onClick={() => selectHost('')}>＋ 安装 Agent</button>
            {active.map(d => {
              const status=d.State==='online'?'在线':d.State==='pending'?'待配对':d.State==='paired'?'等待心跳':'离线'
              const count=hostPending.get(d.Host)
              return <button key={d.Host} aria-label={d.Host+' · '+status+(count?' · 待确认 '+count:'')} aria-pressed={d.Host===tab} onClick={()=>selectHost(d.Host)}>
                <span className={d.State==='online'?'good':'warn'}>●</span> {d.Host}
                {d.State!=='online' && ' · '+status}
                {count && <b>{count}</b>}
              </button>
            })}
          </div>
          {!tab && <div className="installGuide">
            <p>在 Linux 服务器上任选一种方式安装，连接后自动发现网站、容器和服务。</p>
            <section className="box">
              <div><h3>手动命令</h3><small>在目标服务器的终端用 sudo 执行，安装后 Agent 以低权限运行。</small></div>
              <div className="between"><span>填写主机标识后生成安装命令。</span>
                <button className="border" onClick={()=>add()}>获取安装命令</button></div>
              <div><h3>智能体安装</h3><small>复制说明，交给已有服务器访问权限的智能体。</small></div>
              <div className="between"><span>安装说明不含配对码，配对时由你在终端输入。</span>
                <button className="border" onClick={()=>add('pair','',true)}>获取安装说明</button></div>
              <div className="row"><span><CheckCircle/> 无需提交 SSH 私钥或 root 密码</span><span><CheckCircle/> 只读发现，不修改业务配置</span></div>
              <div className="between"><div><b><TerminalWindow/> 等待服务器连接</b><small>配对码仅供一次使用。连接后在对应主机标签中确认发现结果。</small></div></div>
            </section>
            <div className="row">没有服务器？<button onClick={()=>go('discovery','@sources')}>接入外部平台</button><button onClick={()=>go('discovery','@manual')}>手动接入</button></div>
          </div>}
          {device && <section className="hostActions">
            <div className="between row"><div><small>{device.State==='online'?'在线':'未连接'} · {device.Received ? '最近发现 '+new Date(device.Received*1000).toLocaleString() : '等待首次发现'}</small></div>
              <button className="border" disabled={device.State !== 'online' || device.Rescan === 'pending'} onClick={() => rescan([device.Host])}>
                {device.Rescan === 'pending' ? '正在发现…' : '重新发现'}
              </button>
            </div>
            <div key={device.Host} className="row"><b>Agent 管理</b>
              {device.State !== 'pending' && <button onClick={() => add('maintenance', device.Host)}>运行与维护</button>}
              <button onClick={() => add('rotate', device.Host)}>重新配对</button>
              {!!device.Expires && <button onClick={() => add('cancel-pair', device.Host)}>取消配对</button>}
              {!!device.Revision && <button onClick={() => go('discovery', device.Host)}>发现快照</button>}
            </div>
          </section>}
          {tab && !device && tab !== '@results' && <p>该设备已不可用，请选择其他服务器。</p>}
        </>}
      </>}
      {!home && !manualPage && <div hidden={!!mode || !(cloud || device || tab === '@results')}>
        {confirmed && <section className="taskSummary" role="status" ref={receipt}>
          <b>{confirmed.text}</b>
          {confirmed.projects.map(p => <button key={p.id} onClick={() => go('projects', p.id)}>
            查看项目拓扑 · {p.title}
          </button>)}
        </section>}
        {desk ? (cloud ? !!sources.length || !!fresh.length || limited : hasSources) && (
          <Desk platformScope={!limited?null:{category,term,account:cloud && account,clear:()=>selectAccount(null),
            sources:scopedSources,domains:new Set(results.map(r=>r.domain))}} sourceHost={cloud ? '@sources' : tab} {...{ desk, update, sources, scans, data, request, catalog, reload, go, rescan, page, finish: complete, collected: confirmed ? "" : saved || sourceNotice }} />
        ) : (
          <p>{failure ? '工作台读取失败，请刷新页面。' : '正在读取发现结果…'}</p>
        )}
      </div>}
      {!home && !manualPage && <details hidden={!!mode || !tab || cloud || !active.some(d => d.Revision && !d.AwaitingScan)}>
        <summary>查看所有主机的原始发现</summary>{children}
      </details>}
      {(jobs[mode] || ['web','网站','API 接口','域名与 DNS','SSL 证书'].includes(mode)) &&
        <Modal side close={() => open('')}>
        {jobs[mode] ?
        <>
        {mode==='数据库与缓存' && <div className="row"><button className="border" onClick={()=>open('database')}>数据库直连</button><small>使用已授权的 PostgreSQL、MySQL 或 Redis。下方为观察器上报方式。</small></div>}
        <JobEntry key={mode} onSaved={()=>open('')} {...{ catalog, data, request, reload }} available={jobs[mode]} current={catalog.projects.length === 1 ? catalog.projects[0] : undefined} title={mode} />
        </> :
        (url ? (
          review({
            url,
            owner,
            domains: [new URL(url).hostname],
            label: checkKind || mode==='API 接口' ? mode : '公开网址', operation: checkKind,
            webCheck: mode==='API 接口' ? {method:rule.method||'GET',status:rule.status||200} : checkKind==='domain' && rule.record ? rule : checkKind==='certificate' ? {port:rule.port||443} : undefined,
            back: () => {
              edit(url)
              change('')
            },
          })
        ) : (
          <form className="reviewFlow" onSubmit={read}>
            <h2>{mode==='web'?'网站':mode}</h2>
            <label>
              {['网站','web'].includes(mode) ? '公开网址' : mode}
              <input
                type="text"
                inputMode="url"
                required
                autoFocus
                value={input}
                placeholder={checkKind ? 'example.com' : 'https://example.com/health'}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            {checkKind==='domain' ? <>
              <label>记录类型<select value={rule.record||''} onChange={e=>setRule({record:e.target.value})}>
                <option value="">自动 · 检查解析</option><option>A</option><option>AAAA</option><option>CNAME</option>
              </select></label>
              {rule.record && <label>预期解析目标（可选）<input value={rule.expected||''} maxLength={253} placeholder={rule.record==='CNAME'?'最终规范域名':'一个公网地址'} onChange={e=>setRule({...rule,expected:e.target.value.trim()})}/></label>}
              <small>同时检查域名注册到期。{rule.record?'指定类型须有结果。填写目标后，结果中需包含该目标。连续偏离至少两次才会告警。':'地址轮换不会触发故障告警。'}</small>
            </> : checkKind==='certificate' ? <>
              <label>端口<input type="number" min="1" max="65535" required value={rule.port??443} onChange={e=>setRule({port:e.target.value===''?'':Number(e.target.value)})}/></label>
              <small>检查该端口的证书是否有效、匹配域名并临近到期。</small>
            </> : mode==='API 接口' ? <>
              <label>请求方式<select value={rule.method||'GET'} onChange={e=>setRule({...rule,method:e.target.value})}><option>GET</option><option>HEAD</option></select></label>
              <label>预期 HTTP 状态码<input type="number" min="200" max="599" required value={rule.status??200} onChange={e=>setRule({...rule,status:e.target.value===''?'':Number(e.target.value)})}/></label>
              <small>仅检查公开接口。HEAD 只检查响应头和状态码，请勿填写令牌。</small>
            </> : <small>检查 DNS 与网页响应，HTTPS 入口同时检查证书。</small>}
            {!checkKind && <small>输入有权监控的公网网址。省略协议时使用 HTTPS。保留具体路径，确认后首次检测。</small>}
            {error && (
              <p role="alert" className="red">
                {error}
              </p>
            )}
            <div className="row">
              <button type="button" onClick={() => open('')}>
                取消
              </button>
              <button className="primary">预览监控范围</button>
            </div>
          </form>
        ))}
        </Modal>}
      {mode === 'manual' && (
        <form className="reviewFlow" onSubmit={manual}>
          <label>
            手动创建空项目
            <input autoFocus required value={input} maxLength={48} onChange={(e) => edit(e.target.value)} />
          </label>
          <small>仅预留项目名称，不会创建资源或开启检查。接入任务也可以在确认时直接建项。</small>
          {error && (
            <p role="alert" className="red">
              {error}
            </p>
          )}
          <div className="row">
            <button type="button" disabled={busy} onClick={() => open('')}>
              取消
            </button>
            <button className="primary" disabled={busy || !input.trim() || infrastructureName(input)}>
              确认创建空项目
            </button>
          </div>
        </form>
      )}
      {mode === 'changes' && review({ domains: fresh.map((r) => r.domain), label: '增量发现', back: () => open('') })}
      {connect.provider && <Modal side close={connect.close}>
        <h2>新增外部平台账号</h2>
        <Hosted key={mode} {...{ catalog, data, request, reload, go, attach, connect }} />
      </Modal>}
    </section>
  )
}
