import { scopeLabel } from './console/business.js'
import React, { useState } from 'react'
import { Cloud, ShieldCheck, ArrowRight } from '@phosphor-icons/react'
import './hosted.css'

const cf = 'https://dash.cloudflare.com/profile/api-tokens'
const platforms = {
  supabase_public: ['Supabase · 公开 API', '项目网址', '填写 https://项目标识.supabase.co 和 sb_publishable_ 开头的公开密钥。默认仅检查 Auth。填写允许匿名读取的公开表名可同时检查 REST，不下载表数据。', 'https://supabase.com/dashboard'],
  supabase: ['Supabase · 管理 API', 'Project Ref（可选）', '使用仅能读取项目和服务健康的管理令牌。数据库直连需另行选择 PostgreSQL。', 'https://supabase.com/dashboard/account/tokens'],
  database: ['数据库直连', '', '由运维在服务端 databases.json 为当前空间配置只读账号。预览会执行 SELECT 1 或 PING，不读取业务数据。'],
  vercel: ['Vercel', 'Team ID（个人账号可留空）', '在 Settings → Tokens 限定团队和有效期。需要读取项目、部署和项目域名。', 'https://vercel.com/account/tokens'],
  railway_project: ['Railway · 单环境', 'Project ID', '填写指定环境的 Project Token。只读取该环境的部署和域名。令牌本身可能有写权限，建议单独创建并在使用后撤销。', 'https://railway.com/dashboard'],
  railway: ['Railway', 'Project ID（可选）', '使用 Viewer 身份的账号或工作空间 API Token。读取服务、环境、部署和域名。请勿填写单环境 Project Token。', 'https://railway.com/account/tokens'],
  pages: ['Cloudflare Pages', 'Account ID', '创建自定义令牌，限定账号，选择 Cloudflare Pages · Read。', cf],
  workers: ['Cloudflare Workers', 'Account ID', '限定账号，选择 Workers Scripts · Read，读取当前流量部署与自定义域名。', cf],
  digitalocean: ['DigitalOcean DNS', '区域域名', '填写托管区域的根域名，使用仅有 domain:read 权限的令牌。读取前 200 条记录。', 'https://cloud.digitalocean.com/account/api/tokens'],
  dns: ['Cloudflare DNS', 'Zone ID', '限定站点，选择 Zone · Read 和 DNS · Read。读取前 100 条记录，仅使用 A、AAAA 和 CNAME 主机名。', cf],
}
export function matchesPlatform(a, catalog, query) {
  const s=a.Snapshot
  return !query.trim() || [platforms[a.Provider]?.[0],s.Connection || a.ID,s.Alias,s.Name,s.Label,s.ScopeLabel,
    ...(s.Domains || []),catalog.projects.find(p=>p.id===a.Project)?.title].join(' ').toLowerCase().includes(query.trim().toLowerCase())
}

export function providerGroup(provider) {
  if (['dns','digitalocean'].includes(provider)) return 'DNS'
  if (['supabase','supabase_public','database'].includes(provider)) return '数据服务'
  return '云部署'
}

export function expiry(app) {
  const end = app.Snapshot.TokenExpires
  if (!end || app.Issue === 'denied') return ''
  const left = end * 1000 - Date.now()
  if (left <= 0) return '已到授权期限，请核对'
  return left <= 7 * 86400000 ? '授权将在 '+Math.ceil(left / 86400000)+' 天内到期' : ''
}
const issues = {
  denied: '授权失效或权限不足，请核对令牌范围',
  limited: '请求受限，请稍后再试',
  missing: '项目或环境已不可用',
  timeout: '连接平台超时，尚未确认权限。请重试，若仍超时请检查 Pascal 服务器的外网连接，无需先换令牌',
  unavailable: '暂时读不到平台数据，请稍后重试。这不代表网站停服或授权被撤销',
  stale: '平台读数已过期',
}
const date = value => value ? new Date(value).toLocaleString() : '未知'
const state = { AUTH_ONLY:'Auth 正常 · REST 未配置', RESTRICTED:'REST 访问受限', HEALTHY:'检查通过', DEGRADED:'检查异常', ACTIVE_HEALTHY:'正常', UNHEALTHY:'异常', COMING_UP:'启动中', OK:'正常', DENIED:'授权被拒', READY: '部署就绪', SUCCESS: '部署成功', ACTIVE: '正在分流', ERROR: '部署失败', FAILED: '部署失败', FAILURE: '部署失败', BUILDING: '构建中', DEPLOYING: '部署中', QUEUED: '排队中', UNKNOWN: '暂无部署证据', DNS: 'DNS 记录' }
function Evidence({ snap, project, resources, go, attach, issue }) {
  const status = snap.State.toUpperCase()
  const sites = resources.filter(n => n.kind === 'site' && n.projects.includes(project?.title))
  if (snap.Health) {
    const h = snap.Health
    const cloud = snap.Env === 'services'
    const external = snap.Env === 'public'
    const restConfigured = snap.Project?.includes('/') || !!h.RestCode
    const http = code => code ? 'HTTP ' + code : '无响应'
    const signal = key => key === 'FAILED' ? '检查失败' : state[key] || '未知'
    const accountIssue = { LOCKED: '数据库账号已锁定', TEMP_LOCKED: '数据库账号暂时锁定', PASSWORD_EXPIRED: '数据库密码已过期' }[h.Connection]
    const ms = n => n == null ? '' : ' · ' + n + ' ms'
    const problem = status === 'RESTRICTED' ? '' : external ? [h.AuthCode !== 200 && 'Auth 探测',restConfigured && h.RestCode !== 200 && 'REST 探测'].filter(Boolean).join('、') : cloud ? [h.API === 'UNHEALTHY' && 'REST API', h.Database === 'UNHEALTHY' && '数据库服务'].filter(Boolean).join('、')
      : accountIssue ? accountIssue : h.Connection === 'DENIED' ? '数据库授权' : h.Connection === 'FAILED' ? '数据库连接' : ['FAILED','DENIED'].includes(h.Query) ? '只读查询' : ''
    return <>
      <div className="between"><b>{snap.Name} · {snap.Label}</b><span className={problem && !issue ? 'red' : ''}>{issue && '上次记录 · '}{state[status] || '未知'}</span></div>
      {external ? <>
        <span>Auth · {http(h.AuthCode)}　REST · {restConfigured ? http(h.RestCode) : '未配置'}</span>
        <small>仅表示该路径的响应。访问受限不能证明业务 API 或数据库故障。数据库连接、查询和容量未知。</small>
      </> : cloud ? <>
        <span>REST API · {signal(h.API)}　数据库服务 · {signal(h.Database)}</span>
        <small>来源为 Supabase 管理 API。未验证应用凭据或 SQL 查询。</small>
      </> : <>
        <span>连接 · {accountIssue || signal(h.Connection)}{ms(h.ConnectMS)}　{snap.Env === 'redis' ? 'PING' : 'SELECT 1'} · {signal(h.Query)}{ms(h.QueryMS)}</span>
        <small>{snap.Env === 'postgres' ? '库内连接' : '实例连接'} · {h.Clients ?? '未知'}　{snap.Env === 'redis' ? '内存' : '库大小'} · {h.Bytes == null ? '未知' : (h.Bytes / 1048576).toFixed(2) + ' MiB'}</small>
      </>}
      <small>备份 · 未验证</small>
      {problem && !issue && <span className="warn">{problem}{!accountIssue && '异常'}，可能影响「{project?.title}」依赖此服务的功能。请核对下方独立检查。</span>}
      {problem && !issue && (sites.length ? sites.map(n => <button key={n.key} className="between item" disabled={!go} onClick={() => go('resources',n.key)}><span>{n.name}</span><span>{n.latest?.Text || '待验证'}</span></button>) : <small>该项目暂无独立网站检查。</small>)}
    </>
  }
  return <>
    <div className="row">
      <b>{snap.Name} · {snap.Label}</b>
      <span className={!issue && ['FAILED','ERROR','FAILURE'].includes(status) ? 'red' : ''}>
        {issue && '上次记录 · '}{state[status] || status}
      </span>
    </div>
    {snap.Deployment && <small>部署 {snap.Deployment} · {date(snap.Created)}</small>}
    <small>已绑定域名与公网检测 · {snap.Domains?.length || 0}</small>
    {!snap.Domains?.length && <span>暂无可关联的公开域名</span>}
    {snap.Domains?.map(domain => {
      const matches = sites.filter(n => n.name.split('/')[0] === domain)
      return matches.length ? matches.map(n => (
        <button key={n.key} className="between item" disabled={!go} onClick={() => go('resources',n.key)}>
          <span>{n.name}</span><span>{n.latest?.Text || (n.protocol ? '待验证' : '仅登记')} {go && <ArrowRight />}</span>
        </button>
      )) : <div className="between" key={domain}>
        <span>{domain}</span>
        {attach && !issue ? <button className="border" onClick={() => attach(project.id,domain)}>接入网址</button> : <small>未关联</small>}
      </div>
    })}
  </>
}

function RenewAccess({ app, space, generation, request, reload }) {
  const [busy, lock] = useState(false)
  const [message, tell] = useState('')
  async function renew(e) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const token = form.elements.token.value.trim()
    form.reset()
    if (!token) return tell('请输入新的令牌。')
    lock(true)
    tell('')
    try {
      const { Hosted } = await request('hosted-renew', {
        space, generation, name: app.Project, target: app.ID,
        access: { Provider: app.Provider, Token: token },
      })
      if (Hosted.Issue) return tell(issues[Hosted.Issue] + '，原授权未替换。')
      tell('授权已更新，原资源和历史记录已保留。')
      reload()
    } catch (err) {
      tell(err.status === 409 ? '关联已变化，请刷新后核对。' : '请刷新核对授权状态和工作空间权限。')
    } finally { lock(false) }
  }
  return <details onToggle={e => {
    if (!e.currentTarget.open) {
      e.currentTarget.querySelector('form').reset()
      tell('')
    }
  }}>
    <summary>更新授权</summary>
    <form className="fields" onSubmit={renew}>
      <small>仅替换当前关联的凭据。平台、账号范围和环境保持不变，验证通过后恢复同步。</small>
      <label>{app.Provider === 'supabase_public' ? '新 Publishable Key' : '新 API Token'}
        <input name="token" type="password" autoComplete="new-password" required maxLength={2048} disabled={busy} />
      </label>
      <button className="border" disabled={busy}>{busy ? '验证中…' : '验证并更新授权'}</button>
      {message && <small role="status">{message}</small>}
    </form>
  </details>
}

export function Hosted({ catalog, data, request, reload, go, attach, project, demo = false, connect }) {
  const [step, show] = useState(connect?.provider ? 1 : 0)
  const [provider, pick] = useState(connect?.provider || 'vercel')
  const [table, setTable] = useState('')
  const [scope, setScope] = useState('')
  const [token, setToken] = useState('')
  const [projectID, select] = useState('')
  const [choices, list] = useState([])
  const [extra, include] = useState([])
  const [selected, choose] = useState(null)
  const [preview, view] = useState(null)
  const [revision, remember] = useState(null)
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const [removing, confirm] = useState('')
  const [name, label, guide, link] = platforms[provider]
  const current = catalog.projects.find(p => p.id === projectID) || catalog.projects[0]
  const editable = data.Role !== 'viewer'
  const [team,setTeam]=useState(false)
  const [alias,note]=useState('')
  const [localGroup,setLocalGroup]=useState('全部')
  const group=connect?.group || localGroup, filterGroup=connect?.filterGroup || setLocalGroup
  const [localMatch,setMatch]=useState('')
  const match=connect?.match ?? localMatch,search=connect?.search || setMatch
  const apps = (catalog.hosted || []).filter(a => !project || a.Project === project.id)
  const connections=new Map()
  for (const a of apps) {
    const kind=providerGroup(a.Provider)
    if (!project && group!=='全部' && group!==kind) continue
    const id=a.Snapshot.Connection || a.ID
    if (!project && !matchesPlatform(a,catalog,match)) continue
    if (!connections.has(id)) connections.set(id,[])
    connections.get(id).push(a)
  }
  function reset(next) {
    note('')
    setTeam(false); setToken(''); setScope(''); setTable(''); list([]); include([]); choose(null); view(null); warn(''); show(next)
  }
  async function act(op, app) {
    lock(true); warn('')
    try {
      const args = app ? { name: app.Project, target: app.ID } : {
        access: { Provider: provider === 'railway_project' ? 'railway' : provider, Scope: provider === 'railway_project' ? 'project:' + scope.trim() : provider === 'supabase_public' ? scope.trim().replace(/^https:\/\/([a-z]{20})\.supabase\.co\/?$/, '$1') + (table.trim() ? '/' + table.trim() : '') : scope.trim(), Token: token.trim() },
        name: connect ? undefined : current?.id, target: (connect ? extra[0] : selected)?.ID, operation: (connect ? extra[0] : selected)?.Env, generation: op === 'hosted-bind' ? revision : catalog.generation,
      }
      if (op === 'collect') {
        const failed = await connect.collect({ access: args.access, group:alias.trim() }, '', extra)
        if (failed.length) {
          warn('已保存 ' + (extra.length - failed.length) + ' 个来源。以下范围未能加入，请核对授权后重试。')
          list(failed)
          include(failed)
        }
        return
      }
      const { Hosted: result } = await request(op, { space: data.Space, ...args })
      if (result?.Issue) return warn(issues[result.Issue] || '未能核实授权范围，请检查账号和权限后重试。')
      if (op === 'hosted-list') {
        if (!result.Choices?.length) return warn(provider === 'database' ? '当前空间暂无已授权数据库，请检查服务端配置与文件权限。' : ['dns','digitalocean'].includes(provider) ? '没有可读取的区域，请核对区域标识和 DNS 读取权限。' : '授权范围内没有可选应用，请检查账号或项目。')
        list(result.Choices)
        if (connect) {
          const [only] = result.Choices
          include(result.Choices.length === 1 && !/preview|test|staging|预览|测试/i.test(only.Env + ' ' + only.Label) ? result.Choices : [])
        }
        else choose(result.Choices[0])
        show(2)
      } else if (op === 'hosted-preview') {
        remember(catalog.generation); view(connect ? { hosted: result, binding: { access: args.access, group:alias.trim(), target:args.target, operation:args.operation } } : result.Snapshot); show(3)
      } else {
        reset(0); confirm(''); reload()
      }
    } catch (e) {
      if (op === 'collect') return warn(e.message)
      warn(e.status === 409 ? '关联重复、目录已变化或达到上限，请刷新后核对。' : e.status === 400 ? '请检查令牌和标识格式。' : '操作失败，请检查连接和工作空间权限。')
    } finally { lock(false) }
  }
  if (connect?.provider && step === 3) return connect.review({ ...preview, label:name, evidence:preview.hosted.Snapshot.Health && <Evidence snap={preview.hosted.Snapshot} resources={[]} />, back:()=>{ view(null);show(2) } })
  if (project && !apps.length) return null
  return <section className="hosted">
    {!project && !connect && <div className="between">
      <div><b><Cloud /> 托管应用与数据库</b><small>Vercel、Railway、Cloudflare、Supabase 与数据库</small></div>
      {!step && editable && !connect && <button className="border" onClick={() => connect ? connect.open() : reset(1)}>连接平台</button>}
    </div>}
    {!!step && <fieldset disabled={busy}>
      <div className="between">
        <b>{step} / {connect ? 2 : 3} · {['','只读授权',['dns','digitalocean'].includes(provider) ? '核对区域' : '选择项目与环境','确认关联'][step]}</b>
        <button onClick={() => connect ? connect.close() : reset(0)}>取消</button>
      </div>
      {step === 1 && <>
        <label>来源平台<select value={provider} onChange={e => {pick(e.target.value); reset(1)}}>
          {['云部署','DNS','数据服务'].filter(g=>!connect?.group || group==='全部' || g===group).map(g=>
            <optgroup key={g} label={g}>{Object.entries(platforms).filter(([k])=>providerGroup(k)===g).map(([k,v])=><option value={k} key={k}>{v[0]}</option>)}</optgroup>)}
        </select></label>
        {connect && <label>账号备注（可选，空间成员可见）<input maxLength={48} placeholder="例如：工作室，勿填写密钥" value={alias} onChange={e=>note(e.target.value)}/></label>}
        {provider === 'database' ? <p><ShieldCheck /> {guide}</p> : <>
        <small><ShieldCheck /> API 令牌 · Pascal 仅读取数据。OAuth 一键授权暂未开放。</small>
        <p>{guide} <a href={link} target="_blank" rel="noreferrer">前往平台创建令牌 ↗</a></p>
        {demo ? <>
          <label>{label}<input disabled placeholder="示例授权范围" /></label>
          <label>API Token<input disabled type="password" placeholder="••••••••••••••••" /></label>
          <small>交互演示 · 已准备示例授权，不输入密钥，不连接平台。</small>
        </> : <>
          {provider==='vercel' && <div className="row">{['个人','团队'].map((title,i)=>
            <button type="button" key={title} aria-pressed={team===!!i} onClick={()=>{if(team!==!!i){setTeam(!!i);setScope('')}}}>{title}</button>)}</div>}
          {(provider!=='vercel'||team) && <label>{provider==='vercel'?'Team ID':label}<input autoComplete="off" maxLength={128} value={scope} onChange={e => setScope(e.target.value)} /></label>}
          {provider === 'supabase_public' && <label>公开表名（可选）<input autoComplete="off" maxLength={63} placeholder="public 架构下的表名" value={table} onChange={e => setTable(e.target.value)} /></label>}
          <label>{provider === 'supabase_public' ? 'Publishable Key' : 'API Token'}<input type="password" autoComplete="new-password" maxLength={2048} value={token} onChange={e => setToken(e.target.value)} /></label>
          <small>请使用最小权限令牌。普通令牌可能包含写权限。验证不会开启监控。{connect ? '保存到工作台或确认持续同步时，令牌会加密保存在服务端。' : '确认关联后加密保存令牌。'}项目和域名对空间成员可见。</small>
        </>}</>}
        <div className="row"><button className="primary" disabled={!demo && provider !== 'database' && (!token.trim() || (provider==='vercel' && team && !scope.trim()) || (provider === 'supabase_public' && (!/^https:\/\/[a-z]{20}\.supabase\.co\/?$/.test(scope.trim()) || (table.trim() && !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(table.trim())))) || (!scope.trim() && !['vercel','railway','supabase'].includes(provider)))} onClick={() => act('hosted-list')}>{busy ? '验证中…' : provider === 'supabase_public' ? '选择项目' : '验证授权'}</button></div>
      </>}
      {step === 2 && connect && <>
        <b>{name} · 选择要发现的范围</b>
        <small>仅保存勾选的项目和环境。令牌将加密保存在服务端，移除来源可删除草稿授权。确认监控前不会检查这些网址。</small>
        <div className="reviewList">
          {choices.map(c => (
            <label className="endpoint" key={JSON.stringify([c.Project,c.ID,c.Env])}>
              <input type="checkbox" checked={extra.includes(c)} onChange={e =>
                include(e.target.checked ? [...extra,c] : extra.filter(x => x !== c))} />
              {c.Name} · {c.Label}
            </label>
          ))}
        </div>
        <div className="row">
          <button onClick={() => reset(1)}>上一步</button>
          {extra.length === 1 && <button onClick={() => act('hosted-preview')}>先看详情</button>}
          <button className="primary" disabled={!extra.length} onClick={() => act('collect')}>
            {busy ? '正在发现…' : extra.length > 1 ? '保存所选并发现 · ' + extra.length : '保存只读来源'}
          </button>
        </div>
      </>}
      {step === 2 && !connect && <>
        <label>平台项目 / 服务<select value={selected.ID} onChange={e => { include([]); choose(choices.find(x => x.ID === e.target.value)) }}>
          {[...new Map(choices.map(c => [c.ID,c])).values()].map(c => <option key={c.ID} value={c.ID}>{c.Name}</option>)}
        </select></label>
        {provider === 'vercel' && <small>查看线上网站请选择生产。预览部署单独检查，下一步可核对绑定域名和项目归属。</small>}
        <label>环境<select value={selected.Env} onChange={e => { include([]); choose(choices.find(x => x.ID === selected.ID && x.Env === e.target.value)) }}>
          {choices.filter(c => c.ID === selected.ID).map(c => <option key={c.Env} value={c.Env}>{c.Label}</option>)}
        </select></label>
        <label>关联到 Pascal 项目<select value={current?.id || ''} onChange={e => select(e.target.value)}>
          {catalog.projects.map(p => <option key={p.id} value={p.id}>{scopeLabel(p)}</option>)}
        </select></label>
        {!current && <small>请先在接入中心创建项目。</small>}
        <div className="row"><button onClick={() => reset(1)}>上一步</button>
          <button className="primary" disabled={!current} onClick={() => act('hosted-preview')}>预览关联</button></div>
      </>}
      {step === 3 && <>
        <small>{name} → {current?.title}</small>
        {revision !== catalog.generation && <span className="warn">项目目录已更新，请返回上一步重新预览。</span>}
        <Evidence snap={preview} project={current} resources={catalog.resources} go={go} />
        <small>{preview.Health ? '每 5 分钟检查数据服务。' : '每 5 分钟读取部署信息。'}确认不会新增公网检查，网址可单独接入。</small>
        <div className="row"><button onClick={() => show(2)}>上一步</button><button className="primary" disabled={!current || revision !== catalog.generation} onClick={() => act('hosted-bind')}>确认关联</button></div>
      </>}
    </fieldset>}
    {error && <p className="red" role="alert">{error}</p>}
    {!project && !connect?.provider && !!apps.length && <>
      <div className="between platformSearch"><div className="scanTabs">{['全部','云部署','DNS','数据服务'].map(g=><button key={g} aria-pressed={group===g} onClick={()=>filterGroup(g)}>{g}</button>)}</div>
      <input type="search" aria-label="查找已授权服务" placeholder="搜索平台、账号或域名" value={match} onChange={e=>search(e.target.value)}/></div>
      {!connections.size && <small>{match.trim() ? '没有匹配的授权' : group==='DNS' ? '尚未连接 DNS 账号。点击「＋ 新增」授权读取域名和解析记录。' : '尚未连接'+(group==='全部'?'外部平台':group)+'，点击「＋ 新增」开始授权。'}</small>}
    </>}
    {!connect?.provider && [...connections].map(([id,items])=>{
      const first=items[0]
      const rows=items.map(app=>{
      const owner = catalog.projects.find(p => p.id === app.Project)
      const pendingDomains=connect?.pendingDomains?.(app)
      const snap=app.Snapshot
      const service=platforms[app.Provider][0]
      const scope=app.Provider==='vercel' && snap.ScopeLabel?.includes('team_')?'团队':snap.ScopeLabel
      const name=snap.Alias || snap.Name || owner?.title || service
      const identity=app.Provider!=='database' && !project
      const projectLabel=owner && scopeLabel(owner)
      return <details key={app.ID} onToggle={e => {
        if (e.target===e.currentTarget && !e.currentTarget.open) e.currentTarget.querySelectorAll('details[open]').forEach(el=>el.removeAttribute('open'))
      }}>
        <summary className="sourceLine"><Cloud/><span><b>{name}</b>
          <small>{[service,scope,snap.Label].filter(Boolean).join(' · ')}</small>
          {identity && !snap.Alias && <small>未设备注 · 连接 #{id.slice(-8)}</small>}
          {!!pendingDomains && <small className="warn">{pendingDomains} 个域名待确认　<button type="button" onClick={e=>{e.preventDefault();connect.discover(id, [service,snap.Alias || projectLabel || name,scope].filter(Boolean).join(' · '))}}>查看发现结果 →</button></small>}</span><span>{projectLabel || snap.Domains?.[0]}</span>
          <strong className={app.Issue||expiry(app)?'warn':'good'}>{app.Issue ? app.Issue==='denied'?'授权需核对':'同步需核对' : expiry(app)|| (app.Checked?'最近同步成功':'等待同步')}
            <small>{app.Provider==='supabase'?'仅平台健康，未验证 SQL 查询':app.Provider==='supabase_public'?'仅公开接口检查':app.Provider==='database'?'只读查询':providerGroup(app.Provider)==='DNS'?'区域与记录同步':'部署状态与网站访问分开检查'}</small></strong></summary>
        <small>{app.Provider==='database'?'直连检查':app.Issue==='denied'?'授权需核对':app.Issue?'授权状态待核实':app.Checked?'最近同步时授权可用':'授权待验证'} · {service} · 最近成功同步 {app.Checked ? date(app.Checked*1000) : '暂无记录'}</small>
        {items.length>1 && <small>此连接包含 {items.length} 项服务 · {items.map(a=>a.Snapshot.Name).join('、')}</small>}
        {identity && <small>{snap.Alias?'连接备注 · '+snap.Alias:'未设置连接备注'} · 未取得登录账号，请核对下方连接标识。</small>}
        <small>已接入范围 · {[projectLabel,snap.Name,scope,snap.Label].filter(Boolean).join(' · ')}</small>
        {app.Provider!=='database' && <small>授权期限 · {app.Snapshot.TokenExpires ? date(app.Snapshot.TokenExpires*1000) : '平台未提供可核实的到期时间'}</small>}
        <div className="hostedBody">
          <details><summary>连接标识</summary><small>连接 #{id.slice(-8)}{snap.ScopeLabel && ' · '+snap.ScopeLabel}</small></details>
          {app.Issue && <span className="warn">{issues[app.Issue]}。仅保留上次证据，公网检查独立运行。
            {app.Issue === 'limited' && app.Attempted > 0 && <small>最近尝试 {date(app.Attempted*1000)} · 最早重试 {date((app.Attempted+900)*1000)}</small>}</span>}
          {!project && editable && app.Provider!=='database' && <small>
            {[snap.Alias,service,scope].filter(Boolean).join(' · ')}。更新或断开仅影响此项平台同步 · {projectLabel || '项目待核对'} / {snap.Name || name}。独立网站检查保留。
          </small>}
          {!project && !demo && editable && !step && !removing && app.Provider !== 'database' &&
            <RenewAccess key={data.Space} {...{ app, request, reload }} space={data.Space} generation={catalog.generation} />}
          {!project && editable && app.ID && (removing === app.ID ? <>
            <small>{app.Provider === 'database' ? '停止该项目的直连检查。服务端账号配置保留。' : '停止同步并删除此关联的令牌。公网检查保留，平台原令牌需在供应商处撤销。'}</small>
            <div className="row"><button disabled={busy} onClick={() => confirm('')}>取消</button><button disabled={busy} className="border" onClick={() => act('hosted-revoke',app)}>确认断开</button></div>
          </> : <div className="row"><button disabled={busy || !!step} onClick={() => confirm(app.ID)}>断开授权</button></div>)}
          <details><summary>查看关联详情 · {state[app.Snapshot.State.toUpperCase()] || app.Snapshot.State}</summary>
          <Evidence snap={app.Snapshot} project={owner} resources={catalog.resources} go={go} attach={attach} issue={app.Issue}/></details>
        </div>
      </details>
      })
      return items.length===1 ? rows : <details key={id}>
        <summary>{platforms[first.Provider][0]} · {first.Snapshot.Alias || first.Snapshot.Name} · {items.length} 项服务 · {items.filter(a=>a.Issue||expiry(a)).length} 项需核对</summary>{rows}
      </details>
    })}
  </section>
}
