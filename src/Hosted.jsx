import React, { useState } from 'react'
import { Cloud, ShieldCheck, ArrowRight } from '@phosphor-icons/react'
import './hosted.css'

const cf = 'https://dash.cloudflare.com/profile/api-tokens'
const platforms = {
  vercel: ['Vercel', 'Team ID（个人账号可留空）', '在 Settings → Tokens 限定团队和有效期。需要读取项目、部署和项目域名。', 'https://vercel.com/account/tokens'],
  railway: ['Railway', 'Project ID（可选）', '使用 Viewer 身份的账号或工作空间 API Token。读取服务、环境、部署和域名。请勿填写单环境 Project Token。', 'https://railway.com/account/tokens'],
  pages: ['Cloudflare Pages', 'Account ID', '创建自定义令牌，限定账号，选择 Cloudflare Pages · Read。', cf],
  workers: ['Cloudflare Workers', 'Account ID', '限定账号，选择 Workers Scripts · Read，读取当前流量部署与自定义域名。', cf],
  dns: ['Cloudflare DNS', 'Zone ID', '限定站点，选择 Zone · Read 和 DNS · Read。只关联 A、AAAA 和 CNAME 主机名。', cf],
}
const issues = {
  denied: '授权失效或权限不足，请核对令牌范围',
  limited: '请求受限，请稍后再试',
  missing: '项目或环境已不可用',
  unavailable: '平台读取失败，请核对授权和网络',
  stale: '平台读数已过期',
}
const date = value => value ? new Date(value).toLocaleString() : '未知'
const state = { READY: '部署就绪', SUCCESS: '部署成功', ACTIVE: '正在分流', ERROR: '部署失败', FAILED: '部署失败', FAILURE: '部署失败', BUILDING: '构建中', DEPLOYING: '部署中', QUEUED: '排队中', UNKNOWN: '暂无部署证据', DNS: 'DNS 记录' }
function Evidence({ snap, project, resources, go, attach, issue }) {
  const status = snap.State.toUpperCase()
  const sites = resources.filter(n => n.kind === 'site' && n.projects.includes(project?.title))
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

export function Hosted({ catalog, data, request, reload, go, attach, project, demo = false }) {
  const [step, show] = useState(0)
  const [provider, pick] = useState('vercel')
  const [scope, setScope] = useState('')
  const [token, setToken] = useState('')
  const [projectID, select] = useState('')
  const [choices, list] = useState([])
  const [selected, choose] = useState(null)
  const [preview, view] = useState(null)
  const [revision, remember] = useState(null)
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const [removing, confirm] = useState('')
  const [name, label, guide, link] = platforms[provider]
  const current = catalog.projects.find(p => p.id === projectID) || catalog.projects[0]
  const editable = data.Role !== 'viewer'
  const apps = (catalog.hosted || []).filter(a => !project || a.Project === project.id)
  function reset(next) {
    setToken(''); setScope(''); list([]); choose(null); view(null); warn(''); show(next)
  }
  async function act(op, app) {
    lock(true); warn('')
    try {
      const args = app ? { name: app.Project, target: app.ID } : {
        access: { Provider: provider, Scope: scope.trim(), Token: token.trim() },
        name: current?.id, target: selected?.ID, operation: selected?.Env, generation: op === 'hosted-bind' ? revision : catalog.generation,
      }
      const { Hosted: result } = await request(op, { space: data.Space, ...args })
      if (result?.Issue) return warn(issues[result.Issue])
      if (op === 'hosted-list') {
        if (!result.Choices?.length) return warn('授权范围内没有可选应用，请检查账号或项目。')
        list(result.Choices); choose(result.Choices[0]); show(2)
      } else if (op === 'hosted-preview') {
        remember(catalog.generation); view(result.Snapshot); show(3)
      } else {
        reset(0); confirm(''); reload()
      }
    } catch (e) {
      warn(e.status === 409 ? '关联重复、目录已变化或达到上限，请刷新后核对。' : e.status === 400 ? '请检查令牌和标识格式。' : '操作失败，请检查连接和工作空间权限。')
    } finally { lock(false) }
  }
  if (project && !apps.length) return null
  return <section className="hosted">
    {!project && <div className="between">
      <div><b><Cloud /> 托管应用</b><small>Vercel、Railway、Cloudflare</small></div>
      {!step && editable && <button className="border" onClick={() => reset(1)}>连接平台</button>}
    </div>}
    {!!step && <fieldset disabled={busy}>
      <div className="between">
        <b>{step} / 3 · {['','只读授权','选择项目与环境','确认关联'][step]}</b>
        <button onClick={() => reset(0)}>取消</button>
      </div>
      {step === 1 && <>
        <label>托管平台<select value={provider} onChange={e => {pick(e.target.value); reset(1)}}>
          {Object.entries(platforms).map(([k,v]) => <option value={k} key={k}>{v[0]}</option>)}
        </select></label>
        <small><ShieldCheck /> API 令牌 · Pascal 仅读取数据。OAuth 一键授权暂未开放。</small>
        <p>{guide} <a href={link} target="_blank" rel="noreferrer">前往平台创建令牌 ↗</a></p>
        {demo ? <>
          <label>{label}<input disabled placeholder="示例授权范围" /></label>
          <label>API Token<input disabled type="password" placeholder="••••••••••••••••" /></label>
          <small>交互演示 · 已准备示例授权，不输入密钥，不连接平台。</small>
        </> : <>
          <label>{label}<input autoComplete="off" maxLength={128} value={scope} onChange={e => setScope(e.target.value)} /></label>
          <label>API Token<input type="password" autoComplete="new-password" maxLength={2048} value={token} onChange={e => setToken(e.target.value)} /></label>
          <small>请使用最小权限令牌。普通令牌可能包含写权限。仅确认后加密保存，项目和域名对空间成员可见。</small>
        </>}
        <div className="row"><button className="primary" disabled={!demo && (!token.trim() || (!scope.trim() && !['vercel','railway'].includes(provider)))} onClick={() => act('hosted-list')}>{busy ? '验证中…' : '验证授权'}</button></div>
      </>}
      {step === 2 && <>
        <label>平台项目 / 服务<select value={selected.ID} onChange={e => choose(choices.find(x => x.ID === e.target.value))}>
          {[...new Map(choices.map(c => [c.ID,c])).values()].map(c => <option key={c.ID} value={c.ID}>{c.Name}</option>)}
        </select></label>
        <label>环境<select value={selected.Env} onChange={e => choose(choices.find(x => x.ID === selected.ID && x.Env === e.target.value))}>
          {choices.filter(c => c.ID === selected.ID).map(c => <option key={c.Env} value={c.Env}>{c.Label}</option>)}
        </select></label>
        <label>关联到 Pascal 项目<select value={current?.id || ''} onChange={e => select(e.target.value)}>
          {catalog.projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select></label>
        {!current && <small>请先在接入中心创建项目。</small>}
        <div className="row"><button onClick={() => reset(1)}>上一步</button><button className="primary" disabled={!current} onClick={() => act('hosted-preview')}>预览关联</button></div>
      </>}
      {step === 3 && <>
        <small>{name} → {current?.title}</small>
        {revision !== catalog.generation && <span className="warn">项目目录已更新，请返回上一步重新预览。</span>}
        <Evidence snap={preview} project={current} resources={catalog.resources} go={go} />
        <small>每 5 分钟读取部署信息。确认不会新增公网检查，网址可单独接入。</small>
        <div className="row"><button onClick={() => show(2)}>上一步</button><button className="primary" disabled={!current || revision !== catalog.generation} onClick={() => act('hosted-bind')}>确认关联</button></div>
      </>}
    </fieldset>}
    {error && <p className="red" role="alert">{error}</p>}
    {apps.map(app => {
      const owner = catalog.projects.find(p => p.id === app.Project)
      return <details key={app.ID}>
        <summary>{platforms[app.Provider][0]} · {app.Snapshot.Name} · {app.Snapshot.Label} · {app.Issue ? '证据过期' : state[app.Snapshot.State.toUpperCase()] || app.Snapshot.State}</summary>
        <div className="hostedBody">
          <small>{owner?.title} · 最近成功同步 {date(app.Checked*1000)}</small>
          {app.Issue && <span className="warn">{issues[app.Issue]}，仅保留上次证据。公网检查独立运行。</span>}
          <Evidence snap={app.Snapshot} project={owner} resources={catalog.resources} go={go} attach={attach} issue={app.Issue}/>
          {!project && editable && app.ID && (removing === app.ID ? <>
            <small>停止同步并删除此关联的令牌。公网检查保留，平台原令牌需在供应商处撤销。</small>
            <div className="row"><button disabled={busy} onClick={() => confirm('')}>取消</button><button disabled={busy} className="border" onClick={() => act('hosted-revoke',app)}>确认断开</button></div>
          </> : <div className="row"><button disabled={busy || !!step} onClick={() => confirm(app.ID)}>断开授权</button></div>)}
        </div>
      </details>
    })}
  </section>
}
