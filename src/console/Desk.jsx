import React, { useState, useEffect } from 'react'
import { TreeStructure } from '@phosphor-icons/react'
import { expiry } from '../Hosted.jsx'
import { Requests } from './Requests.jsx'
import { checkAdvice } from './checkAdvice.js'
import { bindingProofs, scopeLabel } from './business.js'
import { groupName, pendingReview, deskRows, deploymentGroups, signature, stamp, recommendedDraft, previewCoverage, reviseDraft } from './desk.js'
import { describe as resourceStatus, kinds, routes } from './discovery.js'
import { Table, Topology } from './Discovery.jsx'

const unique = (a) => [...new Set(a.filter(Boolean))]
const parse = (s) => unique(s.split(/[,，、]/).map((x) => x.trim()))
function redirectOwner(items,projects) {
  const hint=items[0].hint
  return hint && items.every(n=>n.aliasGroup && n.aliasGroup===items[0].aliasGroup && n.hint===hint)
    && projects.find(p=>p.title===hint)
}
function OwnerChoice({items,projects,busy,choose,assigned,chosen}) {
  const [mode,setMode]=useState('')
  const suggested=redirectOwner(items,projects)
  function apply(title) {
    choose(items,!!title,title)
    setMode('')
  }
  return <div className="quickOwner">
    {suggested && !chosen.length && <button className="border" disabled={busy} onClick={()=>apply(suggested.title)}>采用建议 · {scopeLabel(suggested)}</button>}
    <label>{assigned?'修改归属':'选择归属'}
      <select value={assigned?.title || ''} disabled={busy} onChange={e=>apply(e.target.value)}>
        <option value="">选择已有项目和环境</option>
        {projects.map(p=><option key={p.id} value={p.title}>{scopeLabel(p)}</option>)}
      </select>
    </label>
    {['独立命名',...(projects.length>1?['多项目共享']:[])].map(label=>
      <button className="border" key={label} aria-expanded={mode===label} disabled={busy}
        onClick={()=>setMode(mode===label?'':label)}>{label}</button>)}
    <button disabled={busy} onClick={()=>apply('')}>暂不处理</button>
    {mode && <form key={mode} className="row" onSubmit={e=>{
      e.preventDefault()
      const form=e.currentTarget
      const values=new FormData(form).getAll('project').map(v=>v.trim())
      const shared=mode==='多项目共享'
      const input=form.querySelector('input')
      input.setCustomValidity(shared ? values.length<2?'请至少选择两个项目':''
        : !values[0] || /[,，、]/.test(values[0]) || projects.some(p=>p.title===values[0])?'请输入一个新的项目名称':'')
      if(form.reportValidity()) apply(values.join('、'))
    }} onChange={e=>e.currentTarget.querySelector('input').setCustomValidity('')}>
      {mode==='独立命名' ? <input name="project" required maxLength={48} aria-label="新项目名称" placeholder="新项目名称"/> :
        projects.map(p=><label key={p.id}><input type="checkbox" name="project" value={p.title}/>{scopeLabel(p)}</label>)}
      <button disabled={busy} className="border">应用到本组</button>
    </form>}
    <small>{mode==='多项目共享'?'至少选择两个项目，共用一份检查，列表中首个选中项目为主归属。点击「应用到本组」生效。':mode?'点击「应用到本组」才会改变选择。':assigned?'已应用到本组，可直接预览。':'选择后可预览。暂不处理会保留待办，不影响已有监控。'}</small>
  </div>
}

function CompareDeployments({ name, sets, assign, busy }) {
  const [separate, split] = useState(false)
  return <div className="taskSummary">
    <b>{name} · 这些同名部署属于同一个项目吗？</b>
    <small>没有共同入口。仅组合已绑定的网站，不会建立调用关系。可跳过或在拓扑里排除例外。</small>
    {sets.map(([app,...sites]) => <div className="row" key={app.key}>
      <strong>{app.source}</strong>
      <small>{sites.map(n => n.name).join('、') || '未发现唯一公开入口'}</small>
    </div>)}
    <form className="fields" onSubmit={e => {
      e.preventDefault()
      const names = new FormData(e.currentTarget).getAll('title').map(t=>String(t).trim())
      if (new Set(names).size !== names.length || names.some(t=>!t || /[,，、]/.test(t))) {
        e.currentTarget.querySelector('input').setCustomValidity('请分别填写不同的项目名称，名称不能带逗号或顿号。')
        e.currentTarget.reportValidity()
        return
      }
      assign(sets.map((items,i)=>[items,[names[separate ? i : 0]]]))
    }} onInput={e=>e.currentTarget.querySelector('input').setCustomValidity('')}>
      {(separate ? sets : [sets[0]]).map(([app])=><label key={String(separate)+app.key}>
        {separate ? app.source : '项目名称'}
        <input name="title" maxLength={48} required defaultValue={separate ? name+' '+app.source.split(' · ')[0] : name}/>
      </label>)}
      <div className="row">
        <button disabled={busy} className="border">{separate ? '使用以上项目' : '同一项目'}</button>
        <button disabled={busy} type="button" onClick={()=>split(!separate)}>{separate ? '返回合并' : '分别管理'}</button>
      </div>
    </form>
  </div>
}

function Trial({ existing, catalog, titles, sources, pending, options, rows, draft, busy, revise, confirm, back, request, space }) {
  const [notification, report] = useState('正在核对通知渠道')
  useEffect(()=>{
    let live = true
    request('notifications',{space}).then(({Notify})=>{
      if (live) report(Notify.Enabled?.length ? '通知已启用，送达请在通知中心试发核对' : '未启用外部通知，请在通知中心配置')
    }).catch(()=>{ if (live) report('通知状态未知，请在通知中心核对') })
    return ()=>{live=false}
  },[space])
  const [shown, show] = useState(titles[0])
  const title = titles.includes(shown) ? shown : titles[0]
  const [key, pick] = useState('')
  const [editing, edit] = useState(null)
  const graph = { edges: catalog.edges, candidates: catalog.resources }
  const model = routes(graph, title)
  const original = key => draft.Picks.filter(p => catalog.previewKeys?.[p.Key] === key)
  const node = model.nodes.find(n => n.key === key) ||
    model.nodes.find(n => n.kind === 'site' && original(n.key).length) ||
    model.nodes.find(n => original(n.key).length) || model.nodes[0]
  // A public URL is one pick. Its DNS and certificate are generated by the server.
  const bundled = node?.evidence === 'public-url' && ['domain','certificate'].includes(node.kind)
    ? draft.Picks.find(p => p.Key === 'https://' + node.name && p.Projects.includes(title)) : null
  const current = bundled ? [bundled] : node ? original(node.key) : []
  const item = current.length === 1 ? rows.find(r => r.key === current[0].Key) : null
  const related = item?.host && ['site','domain','certificate'].includes(item.kind)
    ? rows.filter(r => r.host === item.host && r.name === item.name && r.key !== item.key &&
        ['site','domain','certificate'].includes(r.kind) && draft.Picks.some(p =>
          p.Key === r.key && p.Projects.length === current[0].Projects.length &&
          p.Projects.every(t => current[0].Projects.includes(t)))) : []
  const links = draft.Links || []
  const describe = id => rows.find(r => r.key === id)?.name || catalog.resources.find(n => n.key === id)?.name
  const total = catalog.resources.filter(n => n.projects.some(t => titles.includes(t)))
  const planned = total.filter(n => n.checks.length).length
  const previous = new Map(existing.resources.map(n => [n.key, n.checks]))
  const added = total.flatMap(n => n.checks.filter(c => !previous.get(n.key)?.some(old => old.kind === c.kind)))
  const pickedKeys = new Set(draft.Picks.map(p => p.Key))
  const groups = new Map()
  for (const n of pending) {
    if (n.stale || draft.Picks.some(p => p.Key === n.key)) continue
    const group = n.aliasGroup || n.key
    if (!groups.has(group)) groups.set(group,[])
    groups.get(group).push(n)
  }
  const [choice, choose] = useState('')
  const uncertain = groups.get(choice) || groups.values().next().value
  const linkKey = n => original(n.key)[0]?.Key || n.key
  const owners = editing ? parse(editing.value) : []
  function update(items, projects) {
    edit(null)
    pick('')
    if (projects.length) show(projects[0])
    revise(items, projects)
  }
  const project = catalog.projects.find(p => p.title === title)
  const coverage = previewCoverage(model.nodes)
  const proofs = bindingProofs(model.nodes, catalog.hosted, project.id)
  const dns = model.nodes.filter(n => n.kind === 'domain' &&
    sources.some(s => !s.stale && s.Snapshot.Env === 'dns' && s.domains.includes(n.name)))
  return (
    <>
      <div className="row">
        <b>拓扑预览</b>
        <select aria-label="预览项目" disabled={!!editing || busy} value={title} onChange={(e) => { show(e.target.value); pick('') }}>
          {titles.map((t) => (
            <option key={t} value={t}>{scopeLabel(catalog.projects.find(p => p.title === t))}</option>
          ))}
        </select>
        <span>
          {model.nodes.length} 项资源 · {model.nodes.filter((n) => n.projects.length > 1).length} 项共享
        </span>
      </div>
      <div className="taskSummary">
        <b>监控覆盖 · {coverage.checked} / {model.nodes.length} 项有检查计划</b>
        <span>{coverage.summary || '仅登记'} · 含项目已有检查，共享资源不重复采集</span>
        {!!coverage.reused && <small>另有 {coverage.reused} 项登记节点可参考同项目已有公网检查。源站健康需单独核对。</small>}
        {coverage.hint && <small>{coverage.hint}</small>}
        {coverage.missing.size > 0 && <details>
          <summary>还有 {coverage.missing.size} 个入口需要补充检查</summary>
          {model.nodes.filter(n => coverage.missing.has(n.key)).map(n =>
            <button key={n.key} onClick={() => pick(n.key)}>{n.name} · {coverage.missing.get(n.key)}</button>)}
        </details>}
        {(proofs.length > 0 || dns.length > 0) && <details>
          <summary>跨平台关联依据 · {proofs.length + dns.length}</summary>
          <small>绑定和解析用于核对归属，不代表业务调用，不传播故障。点击资源查看检查计划。</small>
          {proofs.map(({left,right,type}) =>
            <div className="row" key={JSON.stringify([left.key,right.key])}>
              <b>{type}</b>
              {[left,right].map(n => <button key={n.key} onClick={() => pick(n.key)}>{n.name}</button>)}
            </div>)}
          {dns.map(n => <div className="row" key={n.key}>
            <b>DNS 同名记录</b><button onClick={() => pick(n.key)}>{n.name}</button>
          </div>)}
        </details>}
      </div>
      <datalist id="preview-projects">{options.map(t => <option key={t} value={t} />)}</datalist>
      {!!uncertain && !editing && <details>
        <summary>还有 {groups.size} 组归属待核对 · 可跳过</summary>
        <div className="row">
          <select aria-label="选择待核对资源" value={uncertain[0].aliasGroup || uncertain[0].key} onChange={e => choose(e.target.value)}>
            {[...groups].map(([id,items]) => <option key={id} value={id}>
              {items[0].name} · {items.map(n => kinds[n.kind]).join('、')} · {items[0].source}
            </option>)}
          </select>
          <button className="border" disabled={busy} onClick={() => edit({items:uncertain,value:uncertain[0].hint || ''})}>指定归属</button>
        </div>
        <small>{uncertain[0].reason}</small>
      </details>}
      {editing && <form className="fields" onSubmit={e => {
        e.preventDefault()
        if (!busy && owners.length) update(editing.items,owners)
      }}>
        <b>{editing.items[0].name} · {editing.items.map(n => kinds[n.kind]).join('、')}</b>
        <label>所属项目<input autoFocus aria-label="图上项目归属" list="preview-projects" value={editing.value}
          onChange={e => edit({...editing,value:e.target.value})} /></label>
        {!!editing.related?.length && <label className="endpoint">
          <input type="checkbox" checked={editing.items.length > 1} onChange={e =>
            edit({...editing,items:e.target.checked ? [editing.items[0],...editing.related] : [editing.items[0]]})} />
          同时调整同入口的{editing.related.map(n => kinds[n.kind]).join('、')}
        </label>}
        <small>选择已有项目或输入新项目名称。{editing.items[0].host || editing.items[0].service ? '多个项目用顿号分隔，共用一份检查。首项为主归属。' : '此来源只可指定一个项目。'}
          更新拓扑后会记住你选择的已有项目，新项目在确认后生效。失效的草稿依赖和环境配对将取消。</small>
        <div className="row">
          <button type="button" onClick={() => edit(null)}>取消修改</button>
          <button className="primary" disabled={busy || !owners.length || (!editing.items[0].host && !editing.items[0].service && owners.length > 1)}>更新拓扑</button>
        </div>
      </form>}
      {!editing && <Requests key={JSON.stringify([title,catalog.previewID])} catalog={catalog} nodes={model.nodes} project={project}
        focus={pick} busy={busy} eligible={(left,right) => original(left.key).length || original(right.key).length}
        review={(left,right) => revise(null,null,{Project:title,From:linkKey(left),To:linkKey(right)})} />}
      {model.nodes.length > 0 && (
        <Topology
          scan={{ graph, trial: true, states: {} }}
          model={model}
          query=""
          node={node}
          proofs={proofs}
          set={pick}
        >
          {coverage.missing.has(node.key) && <small className="warn">{coverage.missing.get(node.key)}</small>}
          {item && <small>{item.source} · {item.problem ? '已按本次选择归类' : item.proof || item.reason}。本次归入 {node.projects.join('、')}。归属本身不传播故障。</small>}
          {item?.service && !editing && <label>选择调用方（可跳过）
            <select disabled={busy} value="" onChange={e=>revise(null,null,{Project:title,From:e.target.value,To:item.key})}>
              <option value="">尚未核实的调用请留空</option>
              {model.nodes.filter(n=>n!==node && ['site','platform','container','systemd','job'].includes(n.kind)
                && !links.some(l=>l.From===linkKey(n) && l.To===item.key)).map(n=>
                <option key={n.key} value={linkKey(n)}>{kinds[n.kind]} · {n.name}</option>)}
            </select>
          </label>}
          {item?.key.startsWith('https://') && <small>网址、域名和证书由同一入口生成。本次调整将对整组生效。</small>}
          {item && !editing && <div className="row">
            <button disabled={busy} className="border" onClick={() => edit({items:[item,...related],related,value:current[0].Projects.join('、')})}>纠正归属</button>
            {draft.Picks.length > 1 && <button disabled={busy} onClick={() => update([item],[])}>本次不监控</button>}
          </div>}
          {!current.length && <small>此节点不能单独调整。已有资源保留原监控，可在项目中管理共享。</small>}
        </Topology>
      )}
      <div className="row">
        {links.map(l => <div className="row" key={JSON.stringify(l)}>
          <span>{l.Project} · {describe(l.From)} → {describe(l.To)} · 确认后下游异常将提示核对上游</span>
          <button disabled={busy || !!editing} onClick={() => revise(null,null,l,true)}>撤回本次关联</button>
        </div>)}
        <small>以上项目去重后共 {total.length} 个节点，{planned} 个有检查计划，{total.length-planned} 个仅登记。包含已在管资源。本次新增 {added.length} 项检查。</small>
        <small>{added.length>0 && '新增检查周期 · '+unique(added.map(c=>c.seconds)).sort((a,b)=>a-b).map(s=>s%60 ? s+' 秒' : s/60+' 分钟').join('、')+'。'}{notification}</small>
      </div>
      <div className="row">
        <button className="border" disabled={busy} onClick={back}>返回纠正</button>
        <button className="primary" disabled={busy || !!editing} onClick={confirm}>{planned ? '确认并开始监控' : '仅保存资源'}</button>
        <small>全部 {titles.length} 个项目范围，{draft.Picks.length} 项选择，待确认中未选 {rows.filter(r => pendingReview(r) && !pickedKeys.has(r.key)).length} 项。未选资源维持原状。{planned ? '保留已有检查，仅启用新增检查。' : '仅保存归属，不开启检查。'}
          {Object.entries(draft.Parents || {}).map(([test,prod]) => <span key={test}> {test} 将作为 {prod} 的测试环境，告警独立判断。</span>)}
        </small>
      </div>
    </>
  )
}

function CandidateMap({items, scans, selected}) {
  const [key,pick]=useState('')
  const candidates=items.map(n=>({...n,evidence:n.evidence || '',projects:selected.get(n.key)?.Projects || n.titles || []}))
  const keys=new Set(items.map(n=>n.key))
  const edges=scans.flatMap(({scan})=>scan.graph.edges || []).filter(e=>keys.has(e.from) && keys.has(e.to))
  const graph={candidates,edges}
  const node=candidates.find(n=>n.key===key) || candidates.find(n=>n.kind==='site') || candidates[0]
  return <>
    <small>来源 · {unique(items.map(n=>n.source)).join('、')}</small>
    {items.length>1 && <><b>候选拓扑</b><small>仅显示本组发现的资源与已有连线，勾选后预览实际监控范围。</small>
      <Topology scan={{graph,trial:true,states:{}}} model={routes(graph)} node={node} query="" set={pick}/>
    </>}
  </>
}

export function Desk({ platformScope, sourceHost, desk, update, sources, scans, data, request, catalog, reload, go, rescan, collected, page, finish }) {
  const heading = React.useRef(null)
  useEffect(() => {
    if (collected) heading.current?.scrollIntoView({block: 'center'})
  }, [collected])
  const [all, showAll] = useState(false)
  useEffect(() => {
    showAll(false)
    set(current=>current?.preset ? null : current)
    setIncludeTest(false)
    focus('待处理')
    search('')
    preview(null)
    expand('')
    if (platformScope?.account) heading.current?.scrollIntoView({block:'center'})
  }, [sourceHost,platformScope?.category,platformScope?.term,platformScope?.account])
  const [local, set] = useState(null)
  const [editing, baseVersion] = useState(null)
  const [trial, preview] = useState(null)
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const [notice, tell] = useState('')
  const [filter, search] = useState('')
  const [expanded,expand]=useState('')
  const [link, edit] = useState({})
  const [forget, ask] = useState('')
  const [scope, focus] = useState('待处理')
  const [baseline, mark] = useState(null)
  const inventory = deskRows(catalog, scans, sources, desk)
  const scoped = sourceHost && sourceHost !== '@results'
  const visible = n => !scoped || all || (sourceHost === '@sources' ? !n.host && (!platformScope ||
    (n.kind==='platform' ? platformScope.sources.some(s=>'cloud:'+s.ID===n.key) : platformScope.domains.has(n.name))) : n.host === sourceHost)
  const rows = inventory.filter(visible)
  const signatures = JSON.stringify(inventory.map(signature))
  useEffect(() => {
    let live = true
    Promise.all(JSON.parse(signatures).map(stamp))
      .then((values) => {
        if (live) mark({ signatures, values })
      })
      .catch(() => {
        if (live) mark(null)
      })
    return () => {
      live = false
    }
  }, [signatures])
  const hashes = baseline?.signatures === signatures ? baseline.values : null
  const known = new Set(desk.Seen)
  const soak = rows.filter(n=>n.bucket==='长测资源')
  const pending = rows.filter(pendingReview)
  const reusable = rows.filter(n => n.bucket === '可复用检查')
  const dnsOnly = rows.filter(n => n.bucket === '仅解析记录')
  const optional = pending.filter(n=>n.coveredBy)
  const uncertain = pending.filter(n => n.bucket === '待核对')
  const [includeTest, setIncludeTest] = useState(false)
  const hasTest = rows.some(n=>n.test && ['项目建议','共享资源'].includes(n.bucket))
  const recommend = withTests => recommendedDraft(rows, catalog, data.Role === 'owner', withTests)
  const suggested = recommend(includeTest)
  const tooMany = suggested.Picks.length > 512 || suggested.Picks.filter(p => p.Key.startsWith('https://')).length > 32 ||
    unique(suggested.Picks.map(p => p.Host)).length > 32
  const useRecommended = sourceHost && (!all || sourceHost==='@sources') && !trial && !local &&
    !desk.Draft.Picks?.length && !tooMany && !!suggested.Picks.length
  const draft = useRecommended ? suggested : local?.draft || desk.Draft
  const picks = draft.Picks || [],
    parents = draft.Parents || {},
    links = draft.Links || []
  const selected = new Map(picks.map((p) => [p.Key, p]))
  // Only offer a scope switch when the saved picks and relationships are still unedited.
  function matchesDraft(plan) {
    const edges = list => (list || []).map(l=>JSON.stringify([l.Project,l.From,l.To])).sort()
    return (plan.Picks?.length || 0) === picks.length && (plan.Picks || []).every(p => {
      const saved = selected.get(p.Key)
      return saved && saved.Revision === p.Revision && saved.Host === p.Host &&
        JSON.stringify(saved.Projects) === JSON.stringify(p.Projects)
    }) && Object.keys(plan.Parents || {}).length === Object.keys(parents).length &&
      Object.entries(parents).every(([child,parent])=>plan.Parents[child]===parent) &&
      JSON.stringify(edges(plan.Links)) === JSON.stringify(edges(links))
  }
  const dirty = local && !matchesDraft(local.base)
  const cleared = !!local && !picks.length
  const showRecommendation = !cleared && (!picks.length || useRecommended && sourceHost==='@sources')
  const canSwitch = !showRecommendation && hasTest && picks.length && (matchesDraft(suggested) || matchesDraft(recommend(!includeTest)))
  const projectNames = unique(suggested.Picks.flatMap(p => p.Projects))
  const shared = suggested.Picks.filter(p => p.Projects.length > 1).length
  const changes = hashes && desk.Reviewed ? inventory.filter((n, i) => !known.has(hashes[i]) && visible(n) && !['临时容器','长测资源'].includes(n.bucket)) : []
  const deferred = rows.filter(n => n.memory === 'defer')
  const failedRuns = rows.filter((n) => n.run?.state === 'failed')
  const categories = new Map([
    ['待处理', pending],
    ['已暂缓', deferred],
    ['新增或变更', changes],
    ...(failedRuns.length ? [['任务失败', failedRuns]] : []),
    ['已选', rows.filter((n) => selected.has(n.key))],
    ['全部', rows],
  ])
  for (const n of rows) {
    if (!categories.has(n.bucket)) categories.set(n.bucket, [])
    categories.get(n.bucket).push(n)
  }
  const byKey = new Map(inventory.map((n) => [n.key, n]))
  const outside = inventory.some(n => selected.has(n.key) && !visible(n))

  const titles = unique(picks.flatMap((p) => p.Projects))
  const options = unique([...catalog.projects.map((p) => p.title), ...titles, ...rows.flatMap((r) => r.titles)])
  const lost = picks.filter((p) => {
    const n = byKey.get(p.Key)
    return !n || n.stale || (n.revision && n.revision !== p.Revision)
  })
  const groups = new Map()
  const decisions = new Set(uncertain.map(groupName)).size
  for (const n of categories.get(scope) || []) {
    const group = groupName(n)
    if (
      filter &&
      ![group, n.name, n.source, kinds[n.kind]].join(' ').toLowerCase().includes(filter.trim().toLowerCase())
    )
      continue
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(n)
  }
  function change(delta) {
    if (!local) baseVersion(desk.Version)
    set({draft:{ ...draft, ...delta },base:local?.base || draft})
    warn('')
    tell('')
    preview(null)
    finish(null)
  }
  function choose(nodes, checked, owner) {
    const next = new Map(selected)
    for (const n of nodes) {
      if (!checked) next.delete(n.key)
      else if (!n.stale && (owner || !next.has(n.key)))
        next.set(n.key, { Key: n.key, Host: n.host || '', Revision: n.revision || 0, Projects: owner ? parse(owner) : n.titles })
    }
    const values = [...next.values()]
    const keep = new Set(values.flatMap((p) => p.Projects))
    change({
      Picks: values,
      Parents: Object.fromEntries(Object.entries(parents).filter(([t,p]) => keep.has(t) && (keep.has(p) || catalog.projects.some(x => x.title === p)))),
      Links: links.filter(
        (l) =>
          (!owner || !nodes.some(n=>n.key===l.From || n.key===l.To) || parse(owner).includes(l.Project)) &&
          keep.has(l.Project) && [l.From, l.To].every((k) => next.has(k) || catalog.resources.some((n) => n.key === k)),
      ),
    })
  }
  function assign(nodes, value) {
    const keys = new Set(nodes.map((n) => n.key))
    const values = picks.map((p) => (keys.has(p.Key) ? { ...p, Projects: parse(value), Text: value } : p))
    const keep = new Set(values.flatMap((p) => p.Projects))
    change({
      Picks: values,
      Parents: Object.fromEntries(Object.entries(parents).filter(([t,p]) => keep.has(t) && (keep.has(p) || catalog.projects.some(x => x.title === p)))),
      Links: links.filter((l) => ![l.From, l.To].some((k) => keys.has(k) && !parse(value).includes(l.Project))),
    })
  }
  async function run(action, { source, operation, node, proposal, remember } = {}) {
    if (busy) return
    lock(true)
    warn('')
    tell('')
    ask('')
    finish(null)
    try {
      const writes = ['save', 'preview'].includes(action)
      const r = await request('desk-' + action, {
        space: data.Space,
        version: local && action !== 'load' ? editing : desk.Version,
        source,
        operation,
        resources: action === 'seen' ? hashes : remember,
        draft: node
          ? {
              Picks: [
                {
                  Key: node.key,
                  Host: node.host || '',
                  Revision: node.revision || 0,
                  Projects: operation === 'assign' ? selected.get(node.key).Projects : [],
                },
              ],
            }
          : writes
            ? proposal || { ...draft, Picks: picks.map(({ Text, ...p }) => p) }
            : undefined,
        generation: catalog.generation,
        previewId: action === 'confirm' ? desk.PreviewID : undefined,
      })
      update(r.Desk)
      baseVersion(r.Desk.Version)
      if (action === 'save' && cleared) set({draft:r.Desk.Draft,base:r.Desk.Draft})
      else if (writes || action === 'confirm' || action === 'load') set(null)
      preview(action === 'preview' ? { ...r.Catalog, previewID: r.Desk.PreviewID } : null)
      if (action === 'confirm') {
        const projects = r.Catalog.projects.filter((p) => titles.includes(p.title))
        const items = r.Catalog.resources.filter(n => n.projects.some(t => titles.includes(t)))
        const checked = items.filter(n => n.checks.length).length
        const shared = items.filter(n => n.projects.length > 1).length
        finish({ projects, text: `本次涉及的项目共 ${items.length} 项资源，已设检查 ${checked} 项，仅登记 ${items.length-checked} 项。其中 ${shared} 项共享，按资源计一次。${checked ? '首次读数返回前显示待验证。' : '仅登记不会触发检查。'}` })
        if (!catalog.resources.length && (page === 'daily' || titles.length === 1))
          go('projects', titles.length === 1 ? r.Catalog.projects.find(p => p.title === titles[0]).id : '')
        else reload()
      } else if (action === 'review') {
        tell(operation === 'reset' ? '已清除这项偏好。' : '已记住本人的选择，未改变监控。')
        if (!categories.has(scope) || categories.get(scope).length === 1) focus('全部')
      } else if (action === 'seen') tell('已记下本次清单。下次可只看新增或变更。')
      else if (action === 'follow')
        tell(operation === 'start' ? '已开启后台更新，发现新资源仍需确认。' : '已停止后台更新。')
      else if (action === 'save') tell('已保存归类和依赖，可以继续连接其他来源。')
      else if (action === 'forget') tell('已移除发现来源及草稿授权，正式监控不变。')
      else if (action === 'refresh')
        tell(r.Hosted?.Issue ? '更新失败，请检查授权。历史结果已停止推荐。' : '已更新发现结果，请重新核对。')
    } catch (e) {
      warn(
        e.status === 409
          ? '来源、归属或目录发生变化，也可能存在重复绑定或环境冲突。请核对最新结果后重新预览。'
          : e.status === 400
            ? '请检查项目名称、来源和依赖方向。'
            : e.message,
      )
      preview(null)
    } finally {
      lock(false)
    }
  }
  const project = titles.includes(link.Project) ? link.Project : titles[0]
  const nodes = [
    ...rows.filter((n) => selected.get(n.key)?.Projects.includes(project)),
    ...catalog.resources.filter((n) => n.projects.includes(project)),
  ].filter((n) => ['site', 'container', 'database', 'platform', 'job', 'systemd'].includes(n.kind))
  const label = (n) => [n.host || n.provider || n.source, kinds[n.kind], n.name].filter(Boolean).join(' · ')
  const describe = (k) => {
    const n = byKey.get(k) || catalog.resources.find((n) => n.key === k)
    return n ? label(n) : '来源已变更'
  }
  const invalid =
    outside ||
    lost.length ||
    !picks.length ||
    picks.some((p) => !p.Projects.length || (!p.Host && !byKey.get(p.Key)?.service && p.Projects.length > 1)) ||
    picks.filter((p) => p.Key.startsWith('https://')).length > 32
  const validTrial =
    !lost.length && trial && desk.PreviewID && trial.previewID === desk.PreviewID && desk.Generation === catalog.generation && desk.Expires > Date.now() / 1000
  const perHost = scoped && sourceHost !== '@sources' && !all && !validTrial
  function tier(items) {
    if (!perHost || scope!=='待处理') return 0
    if (items.every(n=>!n.stale && !n.problem && n.titles.length && !n.changed)) return 0
    return redirectOwner(items,catalog.projects) ? 1 : 2
  }
  const shownKeys=new Set([...groups.values()].flat().map(n=>n.key))
  const hiddenPicks=picks.filter(p=>!shownKeys.has(p.Key)).length
  const emptyHost=perHost && scope==='待处理' && !pending.length && !picks.length && !filter
  const previewScope=perHost?'本机':!scoped || all?'全部来源':platformScope?'所筛平台':'外部平台'
  const restricted=!!platformScope
  const narrowed=scope!=='待处理' || !!filter
  const hiddenSelection=narrowed && (!!hiddenPicks || !picks.length && suggested.Picks.some(p=>!shownKeys.has(p.Key)))
  const remaining = pending.filter(n=>!selected.has(n.key)).length
  const monitored = perHost ? catalog.resources.filter(n => n.host === sourceHost && n.checks?.length && !n.lifecycle) : []
  const hostTabs = perHost && <div className="scanTabs" aria-label="发现状态">
    {[['待处理', '待确认', pending], ['已纳入监控', '已纳入监控', monitored], ['已暂缓', '已暂缓', deferred]].map(([id, title, items]) =>
      <button key={id} aria-pressed={scope === id} onClick={() => { focus(id); search('') }}>{title} · {items.length} 项</button>)}
  </div>
  if (platformScope && !platformScope.account && !all && !platformScope.sources.length && !platformScope.domains.size) return null
  if (perHost && scope === '已纳入监控') return <section className="desk">
    {hostTabs}
    <input type="search" aria-label="搜索已监控资源" placeholder="搜索资源或项目" value={filter} onChange={e => search(e.target.value)} />
    <Table columns={['资源名称','类型','项目归属','检查状态']}
      items={monitored.filter(n => [n.name,...n.projects].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))}
      values={n => [n.name, kinds[n.kind] || '其他', n.projects.join('、') || '共享资源', resourceStatus(n)]}
      select={n => go('resources',n.key)} />
  </section>
  return (
    <section className="desk">
      {sourceHost === '@sources' && !!(platformScope && !all ? platformScope.sources : sources).length && !validTrial && (
          <section className="taskSummary">
            <h2>来源与增量更新</h2>
            {notice && <p role="status">{notice}</p>}
            {error && <p role="alert" className="red">{error} <button onClick={() => run('load')}>重新读取</button></p>}
            {(platformScope && !all ? platformScope.sources : sources).map((s) => (
              <div className="between" key={s.ID}>
                <span>
                  {s.Snapshot.Alias || '连接'} #{(s.Snapshot.Connection || s.ID).slice(-8)} · {s.label} · {s.domains.length} 个域名 · {new Date(s.Checked * 1000).toLocaleString()}{' '}
                  {s.Issue ? '读取失败' : s.stale ? '需要更新' : ''}
                  {s.Snapshot.TokenExpires>0 && <small className={expiry(s)?'warn':''}>{expiry(s) || '授权到期'} · {new Date(s.Snapshot.TokenExpires*1000).toLocaleDateString()}</small>}
                </span>
                <div className="row">
                  <button disabled={busy} onClick={() => run('follow', {source: s.ID, operation: s.Follow ? 'stop' : 'start'})}>
                    {s.Follow ? '停止自动更新' : '每 5 分钟更新'}
                  </button>
                  <button disabled={busy} onClick={() => run('refresh', {source: s.ID})}>
                    更新发现
                  </button>
                  {forget === s.ID ? (
                    <>
                      <button onClick={() => ask('')}>取消</button>
                      <button disabled={busy} onClick={() => run('forget', {source: s.ID})}>
                        确认移除草稿授权
                      </button>
                    </>
                  ) : (
                    <button onClick={() => ask(s.ID)}>移除来源</button>
                  )}
                </div>
              </div>
            ))}
            <small>仅本人可见。云平台与 DNS 结果保留，超过 10 分钟需更新。移除草稿授权不会停止已确认的监控。</small>
          </section>
      )}
      <div className="between">
        {perHost ? hostTabs : <h2 ref={heading}>
          <TreeStructure /> {platformScope?.account && platformScope.account.label+' · '}{(!scoped || all) && '全部来源 · '}{pending.length ? `待确认 · ${pending.length} 项` : '发现结果'}
        </h2>}
        {platformScope?.account && !validTrial && <button onClick={platformScope.clear}>返回平台列表</button>}
        {scoped && !restricted && !validTrial && !emptyHost && <button className="border" onClick={() => {
          if (useRecommended && sourceHost!=='@sources') {
            baseVersion(desk.Version)
            set({draft:suggested,base:suggested,preset:true})
          } else if (local?.preset) set(null)
          showAll(!all); focus('待处理'); search('')
        }}>
          {all ? '仅看当前来源' : '合并核对所有来源'}
        </button>}
      </div>
      {!validTrial && outside &&
        <p role="status">{restricted?'草稿包含筛选外的资源。清空平台搜索并选择全部，再核对草稿。':'草稿包含其他来源的资源。请合并核对所有来源后再预览。'}</p>}
      {collected && !notice && !validTrial && <small role="status">{collected}</small>}
      {!validTrial && narrowed && !!hiddenPicks && <div className="row" role="status">
        <b>{scope==='待核对'?'待核对':'当前筛选'} · {groups.size} 组（{shownKeys.size} 项资源）</b>
        <small>另有 {hiddenPicks} 项已保留选择，返回全部结果后预览。</small>
        {dirty && <button disabled={busy} onClick={() => run('save')}>保存草稿</button>}
        <button onClick={()=>{focus('待处理');search('')}}>返回待确认</button>
      </div>}
      {!emptyHost && !validTrial && !hiddenSelection && (perHost || !showRecommendation || local) && <div className={perHost?'row decisionBar':'row'}>
        {perHost && <div><b>{useRecommended?'按推荐预选 '+suggested.Picks.length:'已选 '+picks.length} 项{picks.length>0 && ' · '+titles.length+' 个项目范围'}</b>
          <small>{(scope!=='待处理'||filter) && '当前筛选 '+[...groups.values()].flat().length+' 项 · '}{useRecommended ? projectNames.slice(0,2).join('、') : titles.slice(0,2).join('、')}
            {(useRecommended || picks.length>0) && ' · '}本机剩余 {remaining} 项待判断</small>
        </div>}
        <button hidden={!dirty} disabled={busy || !dirty} onClick={() => run('save')}>
          保存草稿
        </button>
        {cleared && !narrowed && !tooMany && suggested.Picks.length > 0 &&
          <button className="border" disabled={busy} onClick={()=>change(suggested)}>恢复推荐选择</button>}
        {(perHost || !showRecommendation) && <button className="primary" disabled={busy || !picks.length || outside || (!useRecommended && !!invalid)} onClick={() => run('preview',useRecommended?{proposal:suggested}:{})}>
          {cleared ? '请选择资源后预览' : '预览'+previewScope+'已选 '+picks.length+' 项'}
        </button>}
        <small>
          {outside ? restricted?'请先清空筛选。':'请合并核对所有来源后再预览。' : invalid && picks.length
            ? '请为每项选择归属'+(picks.some(p=>p.Key.startsWith('https://'))?'，独立网址每批最多 32 个。':'。')
            : !picks.length && !useRecommended ? '尚未选择，未选资源保留待确认。' : dirty
              ? '直接预览即可，稍后继续可保存草稿。'
              : '确认前不会开启监控。'}
        </small>
      </div>}
      {!emptyHost && !validTrial && !(narrowed && hiddenPicks) && !!(!perHost || picks.length || suggested.Picks.length || rows.some(n=>n.service) || deploymentGroups(uncertain).length || reusable.length || dnsOnly.length) && (
        <div className={perHost?'hostHints':'taskSummary'}>
          {!perHost && <div className="between">
            <b>{pending.length
              ? cleared ? '已选 0 项' : picks.length ? `${useRecommended?'按推荐预选':'已选'} ${picks.length} 项 ${useRecommended?'可确认归属':'· '+titles.length+' 个项目范围'}` : suggested.Picks.length ? `${projectNames.length} 个项目范围 · 推荐 ${suggested.Picks.length} 项，已选 0 项` : optional.length && optional.length===pending.length ? '平台地址可选，按需勾选后预览' : '发现了候选资源，请先确认项目归属'
              : rows.length ? '没有新的归属需要核对' : '连接后，在这里查看自动归类结果'}</b>
            {useRecommended && <small>预览不会开启监控。</small>}
            {showRecommendation && !hiddenSelection && suggested.Picks.length > 0 && !tooMany &&
              <button className="primary" disabled={busy} onClick={() => run('preview', {proposal: suggested})}>预览{previewScope}推荐 {suggested.Picks.length} 项</button>}
          </div>}
          {hasTest && showRecommendation && <label className="endpoint">
            <input type="checkbox" checked={includeTest} disabled={busy} onChange={e=>setIncludeTest(e.target.checked)}/>
            同时预览测试环境，测试地址仍需核对公开用途
          </label>}
          {deploymentGroups(uncertain).filter(([,sets])=>!sets.flat().some(n=>selected.has(n.key))).map(([name,sets])=>
            <CompareDeployments key={name} name={name} sets={sets} busy={busy} assign={groups=>{
              change(groups.reduce((d,[items,owners])=>reviseDraft(d,items,owners,catalog),{...draft,Picks:picks}))
            }} />)}
          {uncertain.filter(n=>n.service && !n.stale && !n.changed).map(n=>{
            const owners=selected.get(n.key)?.Projects || []
            return <details key={n.key}>
              <summary>哪些项目使用 {n.name}？{owners.length>0 && ' · 已选 '+owners.length+' 个项目'}</summary>
              <small>{n.source} · 不确定可暂不选。共用一份检查，首项为主归属。选择项目后仍需核对调用方。</small>
              <div className="row">
                {unique([...titles,...catalog.projects.map(p=>p.title)]).map(t=><label key={t} className="endpoint">
                  <input type="checkbox" checked={owners.includes(t)} disabled={busy} onChange={e=>
                    change(reviseDraft({...draft,Picks:picks},[n],e.target.checked ? [...owners,t] : owners.filter(x=>x!==t),catalog))} />{t}
                </label>)}
                {!titles.length && !catalog.projects.length && <small>先选择部署归属，或在下方指定项目。</small>}
              </div>
            </details>
          })}
          {!!picks.length && (!perHost || canSwitch) && <div className="row">
            {!perHost && <small>{remaining ? '另有 '+remaining+' 项未选，可暂时跳过。':'当前待确认项已全部选中。'}</small>}
            {!!canSwitch && <button disabled={busy} onClick={()=>{
              const withTests = matchesDraft(recommend(false))
              setIncludeTest(withTests)
              change(recommend(withTests))
            }}>{matchesDraft(recommend(false)) ? '同时纳入测试环境预览' : '只预览生产环境'}</button>}
          </div>}
          {!perHost && showRecommendation && projectNames.length > 0 && <small>{projectNames.slice(0, 5).join('、')}{projectNames.length > 5 ? ' 等' : ''}
            {shared > 0 && ` · ${shared} 项共享资源`}
            {Object.keys(suggested.Parents).length > 0 && ` · ${Object.keys(suggested.Parents).length} 组生产与测试环境`}
          </small>}
          <div className="row">
            {scope==='待核对' && <b>待核对 · {groups.size} 组（{[...groups.values()].flat().length} 项资源）</b>}
            {narrowed && !hiddenPicks && <button onClick={()=>{focus('待处理'); search('')}}>返回待确认</button>}
            {!narrowed && uncertain.length > 0 && (!perHost || uncertain.length!==pending.length) && <button className="border" disabled={busy} onClick={() => {
              focus('待核对')
              search('')
            }}>只看待核对 · {decisions} 组</button>}
            {!!reusable.length && <button disabled={busy} onClick={() => {
              focus('可复用检查')
              search('')
            }}>可复用检查 · {reusable.length}</button>}
            {!!dnsOnly.length && <button disabled={busy} onClick={() => {
              focus('仅解析记录')
              search('')
            }}>仅解析记录 · {dnsOnly.length}</button>}
            {(!perHost || tooMany) && <small>{tooMany ? '候选较多，请分批选择。' : uncertain.length
              ? '未确认的归属单独保留，不影响其他项目接入。' : '可以返回调整。'}</small>}
          </div>
          {dirty && <small>草稿未保存</small>}
        </div>
      )}
      {local && editing !== desk.Version && (
        <p className="warn">
          其他页面或来源已有更新。请先核对，再 <button onClick={() => run('load')}>放弃本地修改并重读草稿</button>
        </p>
      )}
      {notice && <div role="status">{notice}</div>}
          {validTrial ? (
            <>
              <Trial existing={catalog} catalog={trial} {...{ titles, sources, options, rows, draft, request }} space={data.Space} pending={uncertain}
                busy={busy || !!lost.length} back={() => preview(null)} confirm={() => run('confirm')}
                revise={(items,owners,edge,remove) => run('preview', {
                  remember: items && owners.length && owners.length <= 32 && owners.every(t=>catalog.projects.some(p=>p.title===t))
                    ? items.map(n=>n.key) : undefined, proposal: edge
                  ? {...draft, Links:remove ? links.filter(l => l !== edge) : [...links,edge]}
                  : reviseDraft(draft,items,owners,catalog) })} />
            </>
          ) : (
            <>
              {trial && <p className="warn">预览已失效，请重新预览。</p>}
              <div className={'reviewFlow'+(perHost?' hostReview':'')}>
                <div className="row">
                  {perHost && scope==='待处理' && !filter && !!pending.length && <b>{titles.length>0 && <>{titles.length} 个项目 · {useRecommended?'推荐':'已选'} {picks.length} 项资源</>}{!!decisions && <>{titles.length>0 && ' · '}需核对归属 {decisions} 组（{uncertain.length} 项）</>}{!titles.length && !decisions && pending.length+' 项待确认'}</b>}
                  <details><summary>筛选与发现记录 · {scope}</summary>{failedRuns.length>0 && <span className="warn"> · 快照中 {failedRuns.length} 项任务失败（非实时）</span>}
                  <div className="row">
                    {desk.Reviewed>0 && !!changes.length && <button onClick={()=>focus('新增或变更')}>查看 {changes.length} 项新增或变更</button>}
                    {!!failedRuns.length && <button onClick={()=>{focus('任务失败');search('')}}>查看失败任务</button>}
                  </div>
                  <select aria-label="筛选候选"  value={scope} onChange={(e) => focus(e.target.value)}>
                    {Array.from(new Set([...categories.keys(), scope])).map((k) => (
                      <option key={k} value={k}>
                        {k} · {categories.get(k)?.length || 0}
                      </option>
                    ))}
                  </select>
                  <details><summary>记录本次发现</summary>
                  <small>
                    {desk.Reviewed
                      ? '上次核对 ' + new Date(desk.Reviewed * 1000).toLocaleString()
                      : '首次核对可记下清单，下次只看变化。'}
                  </small>
                  <button disabled={busy || !hashes || !inventory.length || inventory.length > 2048} onClick={() => run('seen')}>
                    记下所有来源 {inventory.length} 项
                  </button></details></details>
                </div>
                {!emptyHost && <small>
                  {scope === '仅解析记录' ? '解析记录可能指向内部服务。仅勾选允许公开检查的网址，再选择所属项目。'
                    : scope === '任务失败' || scope === '单次任务'
                    ? '这里显示发现时的执行结果。勾选任务并确认项目后，才会持续检查失败和恢复。漏跑判断需另外配置预期周期。'
                    : scope === '待处理' && pending.length && uncertain.length === pending.length
                    ? '展开核对归属。未选择的资源保留在这里，不会开启监控。'
                    : '展开项目核对资源，勾选后可一起预览拓扑。'}
                </small>}
                {(!perHost || groups.size>5 || filter) && <input
                  type="search"
                  placeholder="筛选项目、主机、域名或类型"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />}
                <datalist id="desk-projects">
                  {options.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </datalist>
                <div className="reviewList">
                  {!groups.size && <p>{emptyHost?'本次没有发现需要确认的新资源。':'暂无匹配的新增资源。可检查来源状态，或继续接入。'}</p>}
                  {[...groups]
                    .sort(
                      ([a, left], [b, right]) =>
                        tier(left)-tier(right) || Number(!!left[0].batch) - Number(!!right[0].batch) ||
                        Number(a.startsWith('待确认归属')) - Number(b.startsWith('待确认归属')) || a.localeCompare(b),
                    )
                    .map(([name, items],i,ordered) => {
                      const heading = perHost && scope==='待处理' && (!i || tier(items)!==tier(ordered[i-1][1]))
                      const chosen = items.filter((n) => selected.has(n.key))
                      const host = perHost && items.every(n=>n.host===sourceHost) ? sourceHost : ''
                      const title = host && name.endsWith(' · '+host) ? name.slice(0,-host.length-3) : name
                      const hint = items.find(n=>n.kind==='site' || n.kind==='domain')?.name || (!host && (items[0].host || items[0].source))
                      const problem = items.every(n=>n.coveredBy && n.coveredBy===items[0].coveredBy)
                        ? '同项目已监控 '+items[0].coveredBy+'。平台地址可选，主站检查不代表这些地址可访问。'
                        : items.every(n=>n.problem===items[0].problem) && items[0].problem
                      const quick = name.startsWith('待确认归属') && items.every(n=>n.bucket==='待核对') &&
                        items.every(n=>!n.stale && !n.changed && !n.run && n.host && !n.memory &&
                          n.name===items[0].name && n.host===items[0].host && ['domain','site','systemd'].includes(n.kind))
                      const owner = chosen.length && selected.get(chosen[0].key).Projects.join('、')
                      const assigned = owner && chosen.length===items.length && chosen.every(n=>selected.get(n.key).Projects.join('、')===owner) && catalog.projects.find(p=>p.title===owner)
                      const eligible = items.filter(
                        (n) => !n.stale && (n.run || !['单次任务', '暂不推荐', '临时容器', '长测资源'].includes(n.bucket)),
                      )
                      return (
                        <React.Fragment key={scope + name}>
                        {heading && <h4>{['已有归属','有跳转依据，建议确认','需要你判断'][tier(items)]}</h4>}
                        <details name="candidate-project" onToggle={e=>{
                          if (e.target!==e.currentTarget) return
                          const id=scope+name
                          if (e.currentTarget.open) expand(id)
                          else expand(old=>old===id?'':old)
                        }} className={perHost?'candidateCard':''}>
                          <summary>
                            {!name.startsWith('待确认归属') && !!eligible.length && <input type="checkbox" aria-label={'选择 ' + name} disabled={busy}
                              checked={eligible.length > 0 && eligible.every(n => selected.has(n.key))}
                              onClick={e => e.stopPropagation()} onChange={e => choose(eligible,e.target.checked)} />}
                            {perHost ? <>
                              <span><b>{name.startsWith('待确认归属') && items.every(n=>n.name===items[0].name) ? items[0].name : title}</b>
                                <small>{hint && hint!==title && !name.startsWith('待确认归属') ? hint : unique(items.map(n=>kinds[n.kind] || '其他')).join('、')} · {items.length} 项</small>
                              </span>
                              <span className={chosen.length?'good':problem?'warn':''}>{assigned && assigned.title===title ? '已选 · '+chosen.length+' 项' : assigned?'已选 '+scopeLabel(assigned)+' · '+chosen.length+' 项':chosen.length?'已选 '+chosen.length+' 项':scope==='已暂缓'?'已暂缓':problem?'需确认归属':items[0].titles.length===1?'已匹配 '+items[0].titles[0]:title}</span>
                            </> : <>
                              <b>{title}</b>
                              {!name.startsWith('待确认归属') && hint && !title.endsWith(' · '+hint) && ' · '+hint}
                              {' · '}{items.length} 项资源{chosen.length > 0 && ' · 已选 ' + chosen.length}
                              {items.every(n=>n.test) && ' · 测试线索'}
                              {problem && <small>{problem}</small>}
                            </>}
                          </summary>
                          {items.some(n=>n.coveredBy) && !items.every(n=>n.coveredBy) && <small>可选平台地址 · {items.filter(n=>n.coveredBy).map(n=>n.name+'（同项目已监控 '+n.coveredBy+'）').join('、')}</small>}
                          {expanded===scope+name && scope==='待处理' && !items[0].batch && <CandidateMap {...{items,scans,selected}}/>}
                          {perHost && problem && <small>{problem}</small>}
                          <div className="row">
                            {quick && <small>发现于 {items[0].host} · {unique(items.map(n=>kinds[n.kind] || n.kind)).join('、')}。
                              {items[0].kind!=='systemd' && (items[0].hint?'建议核对 '+items[0].hint+'，请确认该入口实际指向的服务。':'请核对入口实际指向的服务。')}
                              不确定可暂不处理，不影响已有监控。</small>}
                            {quick && <OwnerChoice {...{items,chosen,assigned,choose,busy}} projects={catalog.projects}/>}
                            {quick && items[0].kind==='systemd' && <small>{items[0].hint ? '这个服务是否属于 '+items[0].hint+'？同机或同名无法证明归属。' : '哪个项目在使用此服务？不确定可暂不处理。'}</small>}
                            {!perHost && chosen.length > 0 && items.length>1 && (
                              <form
                                className="row"
                                onSubmit={(e) => {
                                  e.preventDefault()
                                  assign(chosen, e.target.elements.title.value)
                                }}
                              >
                                <input
                                  list="desk-projects"
                                  name="title"
                                  maxLength={48}
                                  required
                                  placeholder="已选项统一归入…"
                                />
                                <button className="border">应用归属</button>
                              </form>
                            )}
                          </div>
                          {items.map((n) => {
                            const source = host ? n.source.split(' / ').filter(part=>part!=='VPS · '+host).join(' / ') : n.source
                            const reason = n.reason!==problem && n.reason
                            return <div key={n.key} className="between">
                              <label className="endpoint">
                                <input
                                  type="checkbox"
                                  disabled={
                                    busy ||
                                    (!selected.has(n.key) && !n.run && ['单次任务', '暂不推荐'].includes(n.bucket)) ||
                                    n.stale
                                  }
                                  checked={selected.has(n.key)}
                                  onChange={(e) => choose([n], e.target.checked)}
                                />
                                <span>
                                  {kinds[n.kind]} · {n.name}
                                  {(source || reason || n.stale) && <small>
                                    {source}
                                    {reason && <span className={n.run?.state === 'failed' ? 'signal-bad' : ''}>
                                      {source && ' · '}{reason}
                                    </span>}
                                    {n.stale && (source || reason ? ' · ' : '')}{n.stale && '请先更新发现'}
                                  </small>}
                                  {selected.has(n.key) && checkAdvice(n) && <small>检查建议 · {checkAdvice(n)}</small>}
                                </span>
                              </label>
                              {selected.has(n.key) && !(perHost && quick && assigned) && (
                                <input
                                  list="desk-projects"
                                  aria-label={n.name + ' 项目归属'}
                                  value={selected.get(n.key).Text ?? selected.get(n.key).Projects.join('、')}
                                  placeholder={n.host ? '多个项目用顿号分隔' : '输入或选择项目'}
                                  onChange={(e) => assign([n], e.target.value)}
                                />
                              )}
                              <div className="row">
                                {desk.Decisions?.[n.key] && !(n.run && n.memory === 'task') ? (
                                  <button disabled={busy} onClick={() => run('review', {source:n.key, operation:'reset'})}>
                                    {n.memory==='defer'?'恢复到待确认':'清除偏好'}
                                  </button>
                                ) : null}
                                {!selected.has(n.key) && !n.stale && !n.memory && (
                                  <>
                                    {n.kind === 'systemd' && !n.run && (
                                      <button disabled={busy} onClick={() => run('review', {source:n.key, operation:'task', node:n})}>
                                        标为单次任务
                                      </button>
                                    )}
                                    <button disabled={busy} onClick={() => run('review', {source:n.key, operation:'defer', node:n})}>
                                      移入已暂缓
                                    </button>
                                  </>
                                )}
                                {selected.get(n.key)?.Projects.length > 0 &&
                                  selected
                                    .get(n.key)
                                    .Projects.every((t) => catalog.projects.some((p) => p.title === t)) && (
                                    <button
                                      disabled={busy || n.stale}
                                      onClick={() => run('review', {source:n.key, operation:'assign', node:n})}
                                    >
                                      记住归属
                                    </button>
                                  )}
                              </div>
                            </div>
                          })}
                        </details>
                        </React.Fragment>
                      )
                    })}
                </div>
                {scope === '待处理' && soak.length > 0 && <details className="soakGroup">
                  <summary>长测资源 · {soak.length} 项 · 不计入待确认</summary>
                  <p>按同一主机上的完整测试批次识别。这里只折叠显示，不影响正在运行的检查。</p>
                  {unique(soak.map(n=>n.batch)).map(batch=><details key={batch}>
                    <summary>{batch} · {soak.filter(n=>n.batch===batch).length} 项</summary>
                    {soak.filter(n=>n.batch===batch).map(n=><div key={n.key}>{!perHost && n.host+' · '}{n.name}</div>)}
                  </details>)}
                  <button className="border" onClick={()=>{focus('长测资源');search('')}}>逐项核对长测资源</button>
                </details>}
                {lost.length > 0 && (
                  <div className="warn">
                    {lost.length} 项来源已变化或过期，请更新来源或{' '}
                    <button
                      onClick={() =>
                        choose(
                          lost.map((p) => ({ key: p.Key })),
                          false,
                        )
                      }
                    >
                      取消失效选择
                    </button>
                  </div>
                )}
                {titles.length > 0 && (
                  <details>
                    <summary>生产与测试环境 · {titles.length} 个项目范围</summary>
                    <small>测试使用独立项目范围。选定对应的生产项目后，两边分别监控。已配对环境在项目页管理。</small>
                    {titles.map((t) => {
                      const current = catalog.projects.find((p) => p.title === t)
                      return (
                        <div className="between" key={t}>
                          <b>
                            {t}
                            {picks.some((p) => p.Projects.includes(t) && byKey.get(p.Key)?.test) && !current?.stage
                              ? ' · 测试线索，请核对'
                              : ''}
                          </b>
                          {current?.stage ? (
                            <span>{current.stage === 'testing' ? '测试环境' : '生产环境'}</span>
                          ) : data.Role === 'owner' ? (
                            <select
                              aria-label={t + ' 对应生产项目'}
                              value={Object.hasOwn(parents, t) ? parents[t] : ''}
                              onChange={(e) => {
                                const next = { ...parents }
                                if (e.target.value) next[t] = e.target.value
                                else delete next[t]
                                change({ Parents: next })
                              }}
                            >
                              <option value="">独立项目 / 生产</option>
                              {unique([...titles, ...catalog.projects.filter((p) => !p.stage).map((p) => p.title)])
                                .filter(
                                  (x) =>
                                    x !== t &&
                                    !Object.hasOwn(parents, x) &&
                                    !catalog.projects.find((p) => p.title === x)?.stage,
                                )
                                .map((x) => (
                                  <option key={x} value={x}>
                                    作为 {x} 的测试环境
                                  </option>
                                ))}
                            </select>
                          ) : (
                            <small>仅所有者可配对环境</small>
                          )}
                        </div>
                      )
                    })}
                  </details>
                )}
                {titles.length > 0 && (
                  <details>
                    <summary>跨平台依赖 · {links.length} 条手动关系</summary>
                    <small>仅添加已核实的调用，至少一端为新增资源。同一入口的解析记录不会自动转为依赖。</small>
                    <label>
                      项目
                      <select value={project} onChange={(e) => edit({ Project: e.target.value })}>
                        {titles.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                    {['From', 'To'].map((k) => (
                      <label key={k}>
                        {k === 'From' ? '调用方' : '依赖目标'}
                        <select
                          value={link[k] || ''}
                          onChange={(e) => edit({ ...link, Project: project, [k]: e.target.value })}
                        >
                          <option value="">请选择资源</option>
                          {nodes.map((n) => (
                            <option key={n.key} value={n.key}>
                              {label(n)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                    <button
                      className="border"
                      disabled={
                        !link.From ||
                        !link.To ||
                        link.From === link.To ||
                        (!selected.has(link.From) && !selected.has(link.To)) ||
                        !['From', 'To'].every((k) => nodes.some((n) => n.key === link[k]))
                      }
                      onClick={() => {
                        change({ Links: [...links, { ...link, Project: project }] })
                        edit({})
                      }}
                    >
                      添加依赖
                    </button>
                    {links.map((l, i) => (
                      <div className="between" key={i}>
                        <span>
                          {l.Project} · {describe(l.From)} → {describe(l.To)}
                        </span>
                        <button onClick={() => change({ Links: links.filter((x) => x !== l) })}>移除依赖</button>
                      </div>
                    ))}
                  </details>
                )}

              </div>
            </>
          )}
          {busy && <small role="status">正在核对…</small>}
          {error && (
            <p className="red" role="alert">
              {error} <button onClick={() => run('load')}>放弃本地修改并重读草稿</button>
            </p>
          )}
    </section>
  )
}
