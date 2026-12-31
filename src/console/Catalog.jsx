import { CapacityDetail } from './Capacity.jsx'
import { capacityRisks } from './capacity.js'
import { planScope } from './checkAdvice.js'
import { CoverageBar, NodeImpact, CoverageAdvice, CoverageSummary, ProjectEffects } from './TopologyHealth.jsx'
import { projectHealth, coverageMap } from './topologyHealth.js'
import { Environments, Deployments } from './Environments.jsx'
import { bindingProofs, classifyBusinesses, scopeLabel } from './business.js'
import { JobStatus, ContainerProbes } from '../Jobs'
import { Hosted } from '../Hosted'
import { Entry } from './Entry.jsx'
import { Lifecycle } from './Lifecycle.jsx'
import { Asset, AssetSummary, WebsiteRule } from './Asset.jsx'
import { Probes } from './Probes.jsx'
import { Workbench } from './Workbench.jsx'
import { groupEvidence, observedRoutes } from './requests.js'
import { deskRows, savedSources, pendingCounts, previewCoverage } from './desk.js'
import { Links } from './Links.jsx'
import { compareChecks } from './vantage.js'
import { Policy } from './Center.jsx'
import React, { useEffect, useState } from 'react'
import { projectNodes, projectReadings } from './projectHealth.js'
import { Discovery, Table, Topology, icons } from './Discovery.jsx'
import { origin, kinds, describe, evidence, routes, inGroup, projectNames, reviewScan, businessCandidates, infrastructureName } from './discovery.js'
import { currentCatalog } from './projectHealth.js'
import { resourceGroups, resourceCategory, groupOf, profileColumns } from './resourceGroups.js'
import { Reference, HealthBadge, ProjectRows, Filter, Monitor, Notifications, summary, when } from './Monitor.jsx'

const modes = { monitor: '纳入监控', record: '仅登记', infrastructure: '独立基础设施', ignore: '跳过', defer: '稍后确认' }
const included = (r) => r.mode === 'monitor' || r.mode === 'record' || r.mode === 'infrastructure'
const independent = r => r.prior && !r.prior.projects.length && !r.projects.length && !r.node.excluded &&
  ['container','database','site','domain','certificate'].includes(r.node.kind)
const canRegister = r => !r.prior && !r.lifecycle && r.node.kind !== 'host' && !r.node.excluded
const matches = (values, q) => values.join(' ').toLowerCase().includes(q.trim().toLowerCase())
const schedule = checks => checks.length ? planScope({checks}) : '—'

function Assign({ row, names, save, close, Modal }) {
  const [selected, set] = useState(row.projects)
  const [title, edit] = useState('')
  const projects = [...new Set([...selected, title.trim()].filter(Boolean))]
  return (
    <Modal close={close}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          save(projects)
        }}
      >
        <h2>纠正项目归属</h2>
        <strong>{row.node.name}</strong>
        <small>{evidence(row.node)} · 可多选，共享资源只登记一次</small>
        <div className="projectOptions">
          {names.map((name) => (
            <label key={name}>
              <input
                type="checkbox"
                checked={selected.includes(name)}
                onChange={(e) => set(e.target.checked ? [...selected, name] : selected.filter((p) => p !== name))}
              />
              {name}
            </label>
          ))}
        </div>
        <label>
          新项目名称
          <input
            maxLength={48}
            value={title}
            onChange={(e) => edit(e.target.value)}
            placeholder="也可创建一个项目"
          />
        </label>
        <button className="primary" disabled={(!projects.length && row.node.kind !== 'host') || projects.some(infrastructureName)}>
          保存归属
        </button>
      </form>
    </Modal>
  )
}

function Initialize({ scan, catalog: initial, request, data, query: search, exit, go, Modal }) {
  const query = scan.focusKey ? '' : search
  const [catalog] = useState(initial)
  const { host } = scan.graph
  const [review] = useState(() => reviewScan(scan, catalog))
  const [picked, pick] = useState('')
  const [groupTitle, setGroupTitle] = useState('')
  function assignGroup(title) {
    update(rows.map(r => {
      if (!included(r) || r.lifecycle) return r
      if (!r.prior) return { ...r, mode: r.mode === 'infrastructure' ? 'record' : r.mode, projects: [title] }
      if (!scan.business) return r
      return { ...r, projects: [...new Set([...r.prior.projects, title])] }
    }))
  }
  const [rows, update] = useState(() => !scan.focusKey ? review.rows : review.rows.map(r =>
    r.key === scan.focusKey ? { ...r, mode: 'monitor' } : { ...r, mode: 'defer' }))
  const [editing, edit] = useState(null)
  const [plan, preview] = useState(null)
  const [error, warn] = useState('')
  const [conflict, stale] = useState(false)
  const [busy, lock] = useState(false)
  const active = rows.filter(included)
  const remember = !review.initial && rows.some((r) => r.mode === 'ignore' && !r.prior && !r.lifecycle && r.change !== '已跳过')
  const device = data.Devices?.find((d) => d.Host === host)
  const changed = conflict || device?.Revision !== scan.revision || device?.AwaitingScan || device?.State === 'revoked'
  const waiting = device?.Rescan === 'pending'
  const canReactivate = (r) => !r.lifecycle || (
    (r.lifecycle.Status !== 'removed' || data.Role === 'owner') && device?.State === 'online' &&
    scan.received > r.lifecycle.At && Math.floor(Date.parse(scan.graph.collectedAt) / 1000) > r.lifecycle.At
  )
  const missing = active.filter((r) => (!r.projects.length && r.node.kind !== 'host' && r.mode !== 'infrastructure' && !independent(r)) || r.projects.some((p) => infrastructureName(p) || Array.from(p).length > 48))
  const names = [
    ...new Set([
      ...catalog.projects.map((p) => p.title),
      ...projectNames(scan.graph),
      ...rows.flatMap((r) => r.projects),
    ]),
  ]
  function change(key, patch) {
    update(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }
  async function submit(op) {
    if (busy) return
    lock(true)
    warn('')
    try {
      const args = { space: data.Space, host, revision: scan.revision }
      if (op === 'preview') {
        const choices = rows.map((r) => ({
          key: r.key, mode: r.mode, projects: r.projects,
          ...(r.lifecycle && included(r) ? { reactivate: true } : {}),
        }))
        preview((await request(op, { ...args, choices, generation: catalog.generation })).Plan)
      } else {
        await request(op, { ...args, previewId: plan.id })
        if (op === 'confirm') go(scan.focusKey ? 'resources' : 'projects')
        else preview(null)
      }
    } catch (e) {
      if (e.status === 409) stale(true)
      warn(
        e.status === 409
          ? '快照、配置或预览已变化。请返回最新发现，重新核对后提交。'
          : e.status === 400
            ? '请核对归属，项目名限 48 字，不能单独使用 * 或 ?。'
            : e.message,
      )
    } finally {
      lock(false)
    }
  }
  const index = new Map(rows.map((r) => [r.key, r.node]))
  const planned = (plan?.rows || []).filter(included)
  const checked = planned.some(r => r.checks.length > 0)
  const graph = plan && { ...scan.graph, edges:plan.edges, candidates:planned.map(r=>({...index.get(r.key),projects:r.projects,checks:r.checks})) }
  const model = graph && routes(graph, '')
  const titles = [...new Set(planned.flatMap((r) => r.projects))]
  const added = titles.filter((t) => !catalog.projects.some((p) => p.title === t))
  const values = (r) => [
    r.node.name,
    kinds[r.node.kind],
    review.initial ? describe(r.node, scan) : r.change + ' · ' + describe(r.node, scan),
    r.projects.join('、') || (r.node.kind === 'host' ? '独立主机' : independent(r) ? '独立资源' : r.mode === 'infrastructure' ? '独立基础设施' : '待指定'),
    modes[r.mode],
  ]
  const details = (r) => [
    index.get(r.key).name,
    kinds[index.get(r.key).kind],
    !included(r)
      ? r.reused
        ? '保持原配置'
        : modes[r.mode]
      : (r.shared ? '复用公网检查' : r.reactivate ? '重新纳管' : r.reused ? '更新' : '新增') + ' · ' + modes[r.mode],
    r.projects?.join('、') || (included(r) ? index.get(r.key).kind === 'host' ? '独立主机' : '独立基础设施' : '—'),
    schedule(r.checks),
  ]
  return (
    <section className="scanPage">
      <div className="between scanGroups">
        <h2>{plan ? '监控范围预览' : '确认归属与监控范围'}{scan.business && ' · ' + scan.business}</h2>
        <div className="row">
          <button disabled={busy} onClick={() => (plan && !changed ? submit('cancel-preview') : exit())}>
            {changed ? '重新核对最新发现' : plan ? '返回修改' : '退出核对'}
          </button>
          <button
            className="primary"
            disabled={busy || changed || waiting || active.some((r) => !canReactivate(r)) || (!active.length && !remember) || !!missing.length}
            onClick={() => submit(plan ? 'confirm' : 'preview')}
          >
            {plan ? checked ? '确认并开始监控' : active.length ? '仅保存资源' : '保存偏好' : '预览监控范围'}
          </button>
        </div>
      </div>
      <p>
        {host} · 第 {scan.revision} 版 · 纳入监控 {rows.filter((r) => r.mode === 'monitor').length} · 仅登记{' '}
        {rows.filter((r) => r.mode === 'record' || r.mode === 'infrastructure').length} · 跳过 {rows.filter((r) => r.mode === 'ignore').length}
        {rows.some((r) => r.mode === 'defer') && ' · 稍后确认 ' + rows.filter((r) => r.mode === 'defer').length}
      </p>
      {rows.some((r) => r.lifecycle) && (
        <p>已归档和已移除的资源默认保留原状态。设备在线且有更新的快照时才能重新选择。已移除项仅所有者可操作。</p>
      )}
      {scan.focusKey && <p>点击资源名称核对项目归属。确认后只更新该资源，其他资源保留原配置。</p>}
      {active.some(independent) && <p>独立资源可直接监控，无需创建项目。网站默认通过 HTTPS 检查响应和证书，容器优先使用 Docker 健康检查，缺少时只判断运行状态、重启和负载。</p>}
      {review.absent.length > 0 && <p className="warn">本轮未采集到的 {review.absent.length} 项已登记资源保持原配置与历史。</p>}
      {changed && !error && <p className="warn">设备或快照已变化，请重新核对最新发现。</p>}
      {waiting && <p className="warn">正在复扫，结果返回后才能提交。</p>}
      {error && (
        <p role="alert" className="red">
          {error}
        </p>
      )}
      {plan ? (
        <>
          <p>
            涉及 {titles.length} 个项目，新增 {added.length} 个 · 复用 {planned.filter((r) => r.reused).length}{' '}
            项资源 · {plan.edges.length} 条依赖 · {planned.flatMap((r) => r.checks).length} 项检查计划
          </p>
          <small>
            {checked ? '新启用的检查等待首次采样，已有检查保留读数和告警。' : '本次不启用检查。'}预览有效至 {new Date(plan.expires * 1000).toLocaleTimeString()}
            ，快照须在 15 分钟内。
          </small>
          {!!model.nodes.length && <>
            <h3>拓扑预览</h3>
            <Topology scan={{...scan,graph,trial:true}} model={model} query="" node={model.nodes.find(n=>n.key===picked) || model.nodes[0]} set={pick} />
          </>}
          <Table
            key={'review' + query}
            items={plan.rows.filter((r) => (!scan.focusKey || r.key === scan.focusKey) && (!scan.business || included(r)) && matches(details(r), query))}
            columns={['资源名称', '类型', '处理方式', '项目归属', '计划频率']}
            values={details}
          />
        </>
      ) : (
        <>
          {!scan.focusKey && <small>
            主机可独立监控。独立基础设施只登记新资源，不创建项目或检查。点击名称修改归属。选择「仅登记」暂停检查，选择「纳入监控」恢复检查，预览确认后生效。跳过会记住未入库项，稍后确认不会写入选择。两者都保留已入库配置。筛选只影响显示。
          </small>}
          {scan.business && (
            <div className="row scanGroups">
              <small>{scan.hint}</small>
              {scan.remembered && <button type="button" className="border" onClick={() => assignGroup(scan.remembered)}>沿用已确认归属 · {scan.remembered}</button>}
              <label>业务项目 <input value={groupTitle} maxLength={48} placeholder="输入业务项目名"
                onChange={e => setGroupTitle(e.target.value)} /></label>
              <button className="border" disabled={busy || !groupTitle.trim() || infrastructureName(groupTitle)}
                onClick={() => assignGroup(groupTitle.trim())}>应用到已选资源</button>
              <button type="button" className="border" disabled={busy || !active.some(canRegister)}
                onClick={() => update(rows.map(r => included(r) && canRegister(r)
                  ? { ...r, projects: [], mode: 'infrastructure' } : { ...r, mode: 'defer' }))}>仅登记为基础设施</button>
            </div>
          )}
          {!scan.focusKey && !!catalog.projects.length && (
            <div className="row scanGroups">
              <label>将已选新资源归入
                <select value="" disabled={busy || !active.some(r => !r.prior && !r.lifecycle)}
                  onChange={e => {
                    const title = e.target.value
                    if (title) assignGroup(title)
                  }}>
                  <option value="">选择已有项目</option>
                  {catalog.projects.map(p => <option key={p.id} value={p.title}>{scopeLabel(p)}</option>)}
                </select>
              </label>
              <small>{scan.business ? '已选共享节点保留原有归属，并关联到所选项目。' : '应用于全部已选的新资源，包括筛选隐藏项。已登记资源保持原归属。'}</small>
            </div>
          )}
          {!!missing.length && <p className="warn">{missing.length} 项需要指定有效项目，请点击资源名称修改。</p>}
          <Table
            key={'choose' + query}
            items={rows.filter((r) => (!scan.focusKey || r.key === scan.focusKey) && (!scan.business || r.node.kind === 'host' || r.node.projects.includes(scan.business)) && matches(values(r), query))}
            columns={['资源名称', '类型', review.initial ? '采集时状态' : '复扫变化与状态', '项目归属', '处理方式']}
            values={values}
            select={edit}
            renderLast={(r) => (
              <select
                aria-label={'处理方式 ' + r.node.name}
                value={r.mode}
                disabled={!canReactivate(r)}
                onChange={(e) => change(r.key, e.target.value === 'infrastructure'
                  ? { mode: 'infrastructure', projects: [] } : { mode: e.target.value })}
              >
                {Object.entries(modes).filter(([k]) => (k !== 'infrastructure' || canRegister(r)) && (k !== 'monitor' || r.node.evidence !== 'systemd-oneshot')).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            )}
          />
          {editing && (
            <Assign
              Modal={Modal}
              row={editing}
              names={names}
              close={() => edit(null)}
              save={(projects) => {
                change(editing.key, { projects, ...(editing.mode === 'infrastructure' && {mode: 'record'}) })
                edit(null)
              }}
            />
          )}
        </>
      )}
    </section>
  )
}

function DiscoveredProjects({ catalog, data, request, start, query, go, rescan, report, countOnly }) {
  const [result, setResult] = useState(null)
  const [category, setCategory] = useState('')
  const [env, setEnv] = useState('')
  const sources = JSON.stringify((data.Devices || [])
    .filter(d => d.Revision && d.State !== 'revoked' && !d.AwaitingScan)
    .map(d => [d.Host, d.Revision, d.State, d.Received]))
  useEffect(() => {
    let active = true
    async function load() {
      const items = [], failed = [], scans = []
      const devices = JSON.parse(sources)
      while (active && devices.length) {
        await Promise.all(devices.splice(0, 4).map(async ([host, revision, state]) => {
          try {
            const { Scan } = await request('discovery', { space: data.Space, host, revision })
            const groups = businessCandidates(Scan.graph, catalog)
            if (state === 'online' && Date.now()/1000-Scan.received <= 900 && Date.now()-Date.parse(Scan.graph.collectedAt) <= 900000)
              scans.push({scan:Scan,items:groups})
            for (const p of groups)
              items.push({ ...p, scan: Scan, online: state === 'online' })
          } catch { failed.push(host) }
        }))
      }
      items.sort((a,b) => Number(!a.sites.length) - Number(!b.sites.length) || a.title.localeCompare(b.title) || a.host.localeCompare(b.host))
      if (active) {
        if (countOnly) {
          if (failed.length) {countOnly(null);return}
          try {
            const {Desk}=await request('desk-load',{space:data.Space})
            if (!active) return
            const rows=deskRows(catalog,scans,savedSources(Desk),Desk)
            countOnly(pendingCounts(data.Space,rows))
          } catch { if(active) countOnly(null) }
          return
        }
        setResult({ sources, items: classifyBusinesses(items, catalog), failed })
        report?.(scans.sort((a,b)=>a.scan.graph.host.localeCompare(b.scan.graph.host)))
      }
    }
    load()
    return () => { active = false }
  }, [data.Space, sources, countOnly ? catalog.generation : catalog, request, report, countOnly])
  if (countOnly) return null
  if (sources === '[]') return null
  if (result?.sources !== sources) return <small>正在汇总设备发现…</small>
  const { items, failed } = result
  const pending = p => data.Devices.some(d => d.Host === p.host && d.Rescan === 'pending')
  const action = p => {
    if (!p.online || data.Role === 'viewer') return '查看发现'
    if (pending(p)) return '复扫中'
    if (Date.now() / 1000 - p.scan.received > 900 || Date.now() - Date.parse(p.scan.graph.collectedAt) > 900000) return '更新发现'
    return '核对归属'
  }
  const reason = p => [
    ...p.platforms, p.remembered ? '同机服务已归入 ' + p.owner : p.owner && '可能属于 ' + p.owner, p.peer && '同名业务线索 ' + p.peer,
    p.duplicates > 1 && '同一入口见于 ' + p.duplicates + ' 台主机',
    p.sites.length ? p.sites.join('、') : 'Compose · ' + p.services.join('、'),
  ].filter(Boolean).join(' · ')
  const row = p => [p.title, p.category, p.environment, p.host, reason(p), p.online ? action(p) : '离线快照']
  const options = key => Object.fromEntries(items.map(p => [p[key], p[key]]))
  const visible = items.filter(p => (!category || p.category === category) && (!env || p.environment === env) && matches(row(p), query))
  function open(p) {
    const next = action(p)
    if (next === '更新发现') return rescan([p.host])
    if (next === '查看发现') return go('discovery', p.host)
    if (next === '核对归属') start({ ...p.scan, business: p.title, needsOwner: p.needsOwner, remembered: p.remembered, hint: [p.category, p.environment, reason(p)].join(' · ') })
  }
  return <>
    {!!failed.length && <p role="alert" className="warn">未能读取 {failed.join('、')} 的发现记录，请刷新重试。</p>}
    {!!items.length && <>
      <h3>待确认的业务线索 · {items.length}</h3>
      <small>归类和环境为建议。跨主机同名服务分别核对，基础设施按实际使用方关联，确认前不创建监控。</small>
      <Table key={query} items={visible} values={row} filterKey={JSON.stringify([category, env])}
        filters={<>
          <Filter label="建议分类" value={category} options={options('category')} change={setCategory} />
          <Filter label="环境" value={env} options={options('environment')} change={setEnv} />
        </>}
        columns={['发现名称', '建议分类', '环境', '主机', '归属线索', '操作']} select={open}
        renderLast={p => <button disabled={pending(p)} onClick={() => open(p)}>{action(p)}</button>} />
    </>}
  </>
}

function AssetGroups({nodes,go}) {
  const grouped=new Map()
  for (const n of nodes) {
    const name=n.projects.length>1?'共享资源':n.projects[0] || '独立资源'
    if (!grouped.has(name)) grouped.set(name,[])
    grouped.get(name).push(n)
  }
  return [...grouped].sort(([a],[b])=>Number(['独立资源','共享资源'].includes(a))-Number(['独立资源','共享资源'].includes(b)) || a.localeCompare(b,'en')).map(([name,items])=>
    <section key={name}><h3>{name}</h3><ProjectAssets nodes={items} go={go}/></section>)
}

function ProjectAssets({nodes,selected,select,data,go,openView}) {
  const order=['domain','certificate','site','host','platform','container','systemd','database','job']
  const entry=n=>['domain','certificate','site'].includes(n.kind) ? n.name.replace(/^https?:\/\//,'').split('/')[0].toLowerCase() : ''
  return <div className={openView?'focusRows':'resourceRows'}>{[...nodes].sort((a,b)=>
    (entry(a) && entry(b) ? entry(a).localeCompare(entry(b)) : Number(!!entry(b))-Number(!!entry(a))) ||
    order.indexOf(a.kind)-order.indexOf(b.kind)).map(n=>{
    const Glyph=icons[n.kind]
    const state=summary([n])
    return <React.Fragment key={n.key}>
      <button className="assetLine" aria-expanded={openView ? n===selected : undefined} onClick={()=>openView ? select(n===selected?'':n.key) : go('resources',n.key)}>
        {Glyph && <Glyph/>}<b>{n.name}</b><small>{kinds[n.kind]}{n.projects.length>1?' · 共享':''}</small>
        <span>{['site','certificate','host','container'].includes(n.kind) && n.latest?.State==='ok' && state!=='外部异常' && Number.isFinite(n.latest[n.kind==='site'?'MS':n.kind==='certificate'?'Days':'CPU'])
          ? <Reference node={n} mini/> : <HealthBadge state={state}/>}</span>
        {!openView?'›':n===selected?'⌃':'⌄'}
      </button>
      {n===selected && <div className="assetOpen inlineAsset"><AssetSummary node={n} {...{data,go}}/></div>}
    </React.Fragment>
  })}{!nodes.length && <p>没有匹配的资源</p>}</div>
}

function Library({ reviewing, search, workbench, rescan, startReview, catalog, data, query, page, request, go, reload, reloadDevices, initial, Modal }) {
  const { resources, projects, edges, generation, inactive = [] } = catalog
  const link = page === 'projects' && /^@(?:impact|metric)\/([^/]+)\/(.+)$/.exec(initial)
  const linkedProject = link && projects.find(p => p.id === link[1])
  const focus = link
    ? linkedProject && projectNodes(resources,linkedProject).find(r=>r.key===link[2])
    : resources.find((r) => r.key === initial) || inactive.find((r) => r.key === initial)
  const category = page === 'resources' && initial.startsWith('@group/') ? initial.slice(7) : ''
  const profile = Object.hasOwn(resourceGroups, category) ? resourceGroups[category] : null
  const categoryRows = rows => profile ? rows.filter(n => resourceCategory(n) === category) : rows
  const [showProbes, toggleProbes] = useState(false)
  const [stage, showStage] = useState(focus?.lifecycle?.Status || 'active')
  const dormant = new Set(data.Devices?.filter((d) => d.Dormant).map((d) => d.Host))
  const groups = {
    active: categoryRows(resources),
    dormant: categoryRows(resources.filter((n) => dormant.has(n.host))),
    archived: categoryRows(inactive.filter((n) => n.lifecycle.Status === 'archived')),
    removed: categoryRows(inactive.filter((n) => n.lifecycle.Status === 'removed')),
  }
  const archived = stage === 'archived' || stage === 'removed'
  const start =
    page === 'projects' ? linkedProject || projects.find((p) => p.id === initial || focus?.projects.includes(p.title)) : null
  const id = start?.id || ''
  const [host, filter] = useState(page === 'resources' ? focus?.host || initial : '')
  const saved = id && workbench.project===id && workbench.space===data.Space ? workbench : null
  const siteFocus = React.useRef(saved?.site)
  const [key, select] = useState(() => (saved && projectNodes(resources,start).find(n=>n.key===saved.focus)?.key) || focus?.key || '')
  const [view, switchView] = useState(page === 'projects' ? saved?.view || (focus && initial.startsWith('@metric/') ? '性能' : !focus && id && workbench.view!=='回放' && workbench.view || '拓扑图') : '明细表')
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [coverage, setCoverage] = useState(initial === '@coverage/gaps' ? '监控盲区' : '')
  const coverageByKey = React.useMemo(() => coverageMap(catalog), [catalog])
  const [owner, setOwner] = useState('')
  function resetFilters() {
    setKind('')
    setStatus('')
    setOwner('')
    setCoverage('')
  }
  const graph = view === '拓扑图'
  function openView(next, n) {
    resetFilters()
    if (!n && next==='事件记录') select('')
    if (n) {
      if (n.kind==='site') siteFocus.current=n.key
      select(n.key)
    }
    filter('')
    switchView(next)
  }
  const [op, action] = useState('')
  const [title, edit] = useState('')
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const [merge, setMerge] = useState(null)
  const [reviewError, setReviewError] = useState('')
  const focusReview = data.Role === 'viewer' ? null : async (n) => {
    if (busy) return
    const d = data.Devices.find(d => d.Host === n.host)
    setReviewError('')
    if (!d || d.State !== 'online' || d.AwaitingScan) return setReviewError('设备暂无可用快照，请在接入管理中重新发现。')
    lock(true)
    try {
      const {Scan} = await request('discovery', {space:data.Space, host:d.Host, revision:d.Revision})
      const row = reviewScan(Scan,catalog).rows.find(r => r.key === n.key)
      if (!row?.prior || row.prior.checks.length || row.node.excluded || row.lifecycle || row.change === '证据不完整' ||
        row.node.evidence === 'systemd-oneshot' || row.node.evidence !== n.evidence || Date.now()/1000-Scan.received>900)
        return setReviewError('快照过期、证据不足或资源已变化。请在接入管理中重新发现并核对。')
      startReview({...Scan,focusKey:n.key})
    } catch { setReviewError('未能取得最新发现，请刷新重试。') }
    finally { lock(false) }
  }
  const project = projects.find((p) => p.id === id)
  const list = project ? projectNodes(resources,project) : groups[stage]
  const hosts = [...new Set(list.map((n) => n.host).filter(Boolean))]
  const unbound = hosts.length > 0 && list.some((n) => !n.host)
  const deviceFilter = hosts.length > 1 || unbound
  const current = hosts.includes(host) || (unbound && host === '?') ? host : ''
  const scan = { graph: { candidates: list.filter((n) => !current || (n.host || '?') === current), edges } }
  const model = routes(scan.graph, '')
  const proofs = graph && project ? bindingProofs(model.nodes, catalog.hosted, project.id)
    .filter(p => matches([p.left.name, p.right.name, p.type, p.left.provider, p.right.provider], query)) : []
  const missing = project && graph ? previewCoverage(list).missing : null
  const observed = project && graph ? observedRoutes(model.nodes,catalog,project) : []
  const evidence = groupEvidence([...observed,...proofs])
  const unconfirmed = project && graph ? model.nodes.filter(n =>
    (n.kind === 'database' || ['supabase','supabase_public'].includes(n.provider)) &&
    !edges.some(e => e.to === n.key && e.evidence.startsWith('manual:') &&
      list.some(source => source.key === e.from))) : []
  const health = project && graph ? projectHealth(model.nodes, catalog.events) : null
  const node = model.nodes.find((n) => n.key === key) || (health && projectReadings(model.nodes).target) || health?.issues[0] || model.nodes.find(n=>n.checks?.length && summary([n])==='外部异常') || model.nodes.find((n) => n.kind === 'site') || model.nodes[0]
  function choose(p,node,episode) {
    go('projects',node ? '@impact/'+p.id+'/'+node.key : p?.id || '',{episode})
  }
  async function save() {
    lock(true)
    try {
      if (op === 'project-rename' && infrastructureName(title)) return warn('请使用业务项目名称')
      const body = { space: data.Space, generation, name: id, title: title.trim() }
      if (op === 'project-merge' && !merge) {
        const result = await request('merge-preview', body)
        setMerge(result.Merge)
        warn('')
        return
      }
      await request(op, { ...body, digest: merge?.Digest })
      choose()
      reload()
    } catch (e) {
      setMerge(null)
      warn(op === 'project-merge' && e.status === 409 ? '请刷新目录并核对环境与来源策略。有关联环境或独立策略的来源不能直接合并。' : e.message)
    } finally {
      lock(false)
    }
  }
  if (!resources.length && !inactive.length && page !== 'projects')
    return (
      <div className="empty">
        <h3>还没有已保存的资源</h3>
        {category === 'host' && <button className="border" onClick={() => go('devices')}>设备管理</button>}
        <button className="primary" onClick={() => go('discovery')}>
          查看资源发现
        </button>
      </div>
    )
  if (page === 'projects' && !project) {
    const rows=projects.filter(p=>!p.parent).map(p=>{
      const nodes=projectNodes(resources,p)
      return {p,nodes,...projectReadings(nodes)}
    }).filter(({p,nodes})=>matches([p.title,...nodes.flatMap(n=>[n.name,n.provider,n.host]),...projects.filter(t=>t.parent===p.id).map(t=>t.title)],query))
    return (
      <section className="scanPage">
        <input type="search" aria-label="搜索项目" placeholder="按项目名或来源查找" value={query} onChange={e=>search(e.target.value)}/>
        <ProjectRows rows={rows} catalog={catalog} choose={choose}/>
        {projects.length>0 && <details><summary>筛选与排序</summary><Table key={query} items={rows.map(r=>r.p)}
          columns={['项目名称','网站入口','监控状态']} pageSize={20} select={choose}
          values={p=>{const items=projectNodes(resources,p);return [p.title,items.find(n=>n.kind==='site')?.name || '无网站入口',summary(items)]}}/></details>}
        <details open={reviewing || !projects.length}><summary>发现项目与资源</summary>
        <DiscoveredProjects {...{catalog, data, query, request, go, rescan}} start={startReview} /></details>
      </section>
    )
  }
  const values = (n) => {
    const [first, second] = profile && !archived ? profileColumns(n, when) : [kinds[n.kind], origin(n)]
    return archived ? [
    n.name, kinds[n.kind], n.projects.join('、') || '—', n.host,
    describe(n), n.lifecycle.Actor || '—', new Date(n.lifecycle.At * 1000).toLocaleString('zh-CN', { hour12: false }),
  ] : [
    n.name,
    first,
    n.projects.join('、') || (n.kind === 'host' ? '独立主机' : n.checks.length ? '尚未关联项目' : '独立基础设施'),
    second,
    n.checks.length ? (profile && ['site','host','certificate'].includes(category) && n.latest?.State==='ok' ? summary([n]) : describe(n)) : coverageByKey.get(n.key)?.group==='可复用检查' ? '复用公网检查 · 源站另行核对' : '仅登记 · ' + coverageByKey.get(n.key).hint.title,
    [schedule(n.checks), coverageByKey.get(n.key)?.depth?.label].filter(Boolean).join(' · '),
    n.latest?.At ? new Date(n.latest.At * 1000).toLocaleString('zh-CN', { hour12: false }) : '—',
  ]
  }
  const coverageLabels = (n) => {
    if (archived) return []
    const { label, group, hint, depth } = coverageByKey.get(n.key)
    return new Set([label,group,hint?.title,depth?.label].filter(Boolean))
  }
  const grouped = new Set()
  if (!archived && view === '明细表' && !kind && !status && !query && !coverage && !owner) {
    const keys = new Map(model.nodes.map(n=>[n.key,n]))
    for (const e of edges) {
      const probe=keys.get(e.to)
      if (keys.has(e.from) && e.evidence.startsWith('health_') && probe?.job?.Source===e.evidence &&
          probe.latest?.State==='ok' && probe.key!==key && !catalog.events?.some(i=>i.Key===probe.key&&!i.Ended)) grouped.add(probe.key)
    }
  }
  const visible = view !== '明细表' ? [] : model.nodes.filter((n) =>
    (showProbes || !grouped.has(n.key)) &&
    (!kind || n.kind === kind) &&
    inGroup(n, owner) &&
    (!status || summary([n]) === status) &&
    (!coverage || coverageLabels(n).has(coverage)) &&
    matches(values(n), query),
  )
  if (!archived && category==='certificate') {
    const days=n=>n.latest?.State==='unknown' ? Infinity : n.latest?.Days ?? Infinity
    visible.sort((a,b)=>days(a)-days(b))
  }
  const totals = {}
  if (!archived && view === '明细表') {
    for (const n of model.nodes) {
      for (const label of coverageLabels(n)) totals[label] = (totals[label] || 0) + 1
    }
  }
  const selected = visible.find((n) => n.key === key)
  const activeEvent = selected && catalog.events?.find(e=>e.Key===selected.key && !e.Ended)
  const statuses = ['正常', '访问偏慢', '超出参考范围', '异常', '外部异常', '有风险', '状态未知', '待验证', '按需等待', '仅登记']
  const asset = selected && (
    <Asset key={selected.key} node={selected} {...{ data, catalog, go, request, reload }} close={() => initial===selected.key ? go('resources','@group/'+resourceCategory(selected)) : select('')}
      locate={project ? () => openView('拓扑图', selected) : null} schedule={schedule(selected.checks)}>
      {project && <button className="border" onClick={() => go('resources', selected.key)}>进入资源详情</button>}
      {!selected.lifecycle && <CapacityDetail node={selected} {...{catalog,go}} />}
      {!selected.lifecycle && selected.host && ['container','database'].includes(selected.kind) &&
        <ContainerProbes node={selected} {...{ catalog, data, request, reload, go }} />}
      {!selected.lifecycle && <CoverageAdvice catalog={catalog} event={activeEvent} node={selected} info={coverageByKey.get(selected.key)} go={go} review={focusReview} />}
      {!selected.lifecycle && <ProjectEffects node={selected} catalog={catalog} go={go} event={activeEvent}
        collapsed={!activeEvent && !capacityRisks(selected).length && !['warn','bad'].includes(selected.latest?.State) && !coverageByKey.get(selected.key)?.depth?.attention} />}
      {selected.provider && !selected.lifecycle ? <small>请在所属项目的托管服务中断开授权。</small> : <Lifecycle node={selected} {...{ data, generation, Modal, request, go, reloadDevices }}
        changed={(next) => {
          resetFilters()
          if (!project) showStage(next)
          select('')
          reload()
          reloadDevices()
        }} />}
      {!selected.lifecycle && selected.protocol && (
        <WebsiteRule key={generation} node={selected} {...{ data, generation, request, reload }} />
      )}
      {!selected.lifecycle && selected.protocol && (
        <div className="row">
          检查协议 · {selected.protocol.toUpperCase()}
          {selected.host && data.Role !== 'viewer' && (
            <button
              className="border"
              disabled={busy}
              onClick={async () => {
                lock(true)
                warn('')
                try {
                  await request('protocol', {
                    space: data.Space,
                    target: selected.key,
                    name: selected.protocol === 'https' ? 'http' : 'https',
                  })
                  reload()
                } catch (e) {
                  warn(e.message)
                } finally {
                  lock(false)
                }
              }}
            >
              切换到 {selected.protocol === 'https' ? 'HTTP' : 'HTTPS'}
            </button>
          )}
          {error && <small role="alert">{error}</small>}
        </div>
      )}
    </Asset>
  )
  if (!project && selected && page==='resources') return asset
  return (
    <section className="scanPage">
      {page==='resources' && <input type="search" aria-label="搜索资源或项目" placeholder="搜索资源或项目" value={query} onChange={e=>search(e.target.value)}/>}
      {reviewError && <p role="alert">{reviewError}</p>}
      {page === 'resources' && (
        <>
          {profile && <div className="between">
            <p>{profile[3]}</p>
            {category === 'host' && <button className="border" onClick={() => go('devices')}>设备管理</button>}
          </div>}
          <details className="assetScope" open={stage!=='active'}><summary>资源范围 · {({active:'在管',dormant:'待核对',archived:'已归档',removed:'已移除'})[stage]} {groups[stage].length}</summary>
          <div className="scanTabs" role="group" aria-label="资源生命周期">
            {Object.entries({ active: '在管', dormant: '待核对', archived: '已归档', removed: '已移除' }).map(([k, label]) => (
              <button key={k} aria-pressed={k === stage} onClick={() => { showStage(k); select(''); filter(''); resetFilters() }}>
                {label} · {groups[k].length}
              </button>
            ))}
          </div>
          </details>
          {stage === 'dormant' && <p>这些资源的设备已撤销或至少 24 小时未上报心跳。请核对设备状态，独立探测仍按自身结果判断。</p>}
          {archived && <p>检查已停用。打开资源可查看保留的历史与重新纳管条件。</p>}
        </>
      )}
      {project && <button className="backProjects" aria-label={workbench.fromDaily?"今日简报":"全部项目"} onClick={()=>workbench.fromDaily?go("daily"):choose()}>←　{workbench.fromDaily?"今日简报":"项目"}</button>}
      {project && (
        <div className="between scanGroups focusTitle">
          <div className="row">

            <select className="projectHeading" aria-label="切换项目" value={project.parent || project.id} onChange={e => go('projects', e.target.value)}>
              {projects.filter(p => !p.parent).map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <Environments picker {...{ project, catalog, choose }} />

          </div>
          <HealthBadge state={catalog.events?.some(e=>['open','ack'].includes(e.Phase) && list.some(n=>n.key===e.Key))?'有风险':summary(list)}/>
        </div>)}
      {project && data.Role !== 'viewer' && (
            <details className="projectManage"><summary>项目管理</summary><div className="row">
              <Environments {...{ project, catalog, data, choose, request, reload, Modal }} />
              {data.Role === 'owner' && !project.stage && list.length > 0 && list.every(n => n.kind === 'host') &&
                <button disabled={busy} onClick={() => { action('project-release-hosts'); edit(project.title); warn('') }}>转为独立主机</button>}
              {['project-rename', 'project-merge'].map((k, i) => (
                <button
                  key={k}
                  disabled={busy || (i === 1 && (projects.length === 1 || !!project.stage))}
                  onClick={() => {
                    setMerge(null)
                    action(k)
                    edit('')
                    warn('')
                  }}
                >
                  {i ? '合并项目' : '重命名'}
                </button>
              ))}
            </div></details>
      )}
      {op && data.Role !== 'viewer' && (
        <div className="row scanGroups">
          {op === 'project-release-hosts' ? (
            <small>解散当前纯主机分组，保留主机、检查和历史。存在项目策略时不会执行。</small>
          ) : op === 'project-rename' ? (
            <input
              aria-label="新项目名"
              placeholder="新项目名"
              value={title}
              maxLength={48}
              onChange={(e) => edit(e.target.value)}
            />
          ) : (
            <>
              <select aria-label="合并目标" disabled={busy} value={title} onChange={(e) => { edit(e.target.value); setMerge(null); warn('') }}>
                <option value="">选择目标项目</option>
                {projects
                  .filter((p) => p.id !== id)
                  .map((p) => (
                    <option key={p.id} value={p.title}>{scopeLabel(p)}</option>
                  ))}
              </select>
              {merge ? (
                <div>
                  <strong>{project.title} → {title} · {merge.Hosts.length} 台主机</strong>
                  <p>{merge.Hosts.join('、') || '无主机'} · 共 {merge.Resources} 项资源 · 两边共有 {merge.Shared} 项 · {merge.Archived} 项非在管</p>
                  <small>{merge.Checks} 项检查 · {merge.Dependencies} 条依赖。来源归入目标，沿用目标的项目策略，保留资源级策略与历史。</small>
                </div>
              ) : <small>先预览去重结果。来源有独立策略或环境关联时不可直接合并。</small>}
            </>
          )}
          <button disabled={busy} onClick={() => { action(''); setMerge(null) }}>取消</button>
          <button className="primary" disabled={busy || !title.trim()} onClick={save}>
            {op === 'project-release-hosts' ? '确认转为独立主机' : op === 'project-rename' ? '确认改名' : merge ? '确认合并' : '预览合并'}
          </button>
          {error && (
            <span className="red" role="alert">
              {error}
            </span>
          )}
        </div>
      )}
      {project && (
        <Workbench
          key={id}
          workbench={workbench} siteFocus={siteFocus} focus={key || null}
          {...{ project, list, catalog, data, query, view, openView, request, go, reload }}
        />
      )}
      {project && view==='明细表' && !!list.length && <details className="projectManage"><summary>部署、任务与平台授权</summary>
      <Deployments list={list} query={query} show={n => openView('明细表', n)} />
      {project && view === '明细表' && <JobStatus {...{ catalog, project, data, request, reload }} />}
      <Hosted {...{ catalog, data, project, go }} /></details>}
      {(graph || view === '明细表') && (
        <>
          {graph && node && (
            <Topology
              inspected={!!key}
              scan={scan}
              model={model}
              query={query}
              node={node}
              set={select}
              events={catalog.events} siteFocus={siteFocus} siteMap={!!project} coverage={coverageByKey}
              proofs={proofs}
              detail={() => { select(node.key); openView('明细表', node) }}
            >
              {project && !node.checks.length && coverageByKey.get(node.key)?.hint?.peer && <button onClick={()=>go('resources',coverageByKey.get(node.key).hint.peer.key)}>已有同项目公网检查 · 核对来源与读数 →</button>}
              {health && ['warn','bad'].includes(node.latest?.State) && <div className="nodeContext">
                <b>{health.active.has(node.key)?'有活动告警':'读数异常，未见该资源的活动告警'}</b>
                <small>{['site','job'].map(kind=>{
                  const targets=list.filter(n=>n.kind===kind && n.checks.length)
                  return targets.length && (kind==='site'?'项目入口':'任务与数据检查')+' · '+summary(targets)
                }).filter(Boolean).join('　')}　同时出现的异常不能证明因果关系。</small>
              </div>}
              {health && <details><summary>检查覆盖与影响</summary><NodeImpact info={coverageByKey.get(node.key)} review={focusReview} node={node} catalog={catalog} event={health.active.get(node.key)} go={go}
                detail={() => { select(node.key); openView('明细表') }}
                locate={k => {
                  if (list.some(n => n.key === k)) { filter(''); select(k) }
                  else go('resources', k)
                }} /></details>}
              {!!node.vantages?.length && node.checks.length > 0 && (
                <button className="border" onClick={() => openView('明细表', node)}>{compareChecks(node)}</button>
              )}
              {node.checks.length > 0 && (
                <button className="border" onClick={() => openView('性能', node)}>
                  查看性能
                </button>
              )}
              {project && <button onClick={()=>openView('事件记录',node)}>查看相关事件</button>}
              {node.checks.length > 0 && (
                <small>最近检查 · {node.latest?.At ? new Date(node.latest.At*1000).toLocaleString() : '等待采样'}</small>
              )}
            </Topology>
          )}
          {(deviceFilter || (graph && project && data.Role !== 'viewer')) && (
            <div className="between scanGroups">
            {deviceFilter && <details open={!!current}><summary>{current || '筛选设备'}</summary><select aria-label="筛选设备" value={current} onChange={(e) => { filter(e.target.value); select('') }}>
              <option value="">全部设备</option>
              {unbound && <option value="?">未绑定设备</option>}
              {hosts.map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select></details>}
            {graph && project && data.Role !== 'viewer' && (
              <Links {...{ list, catalog, project, request, reload, Modal }} space={data.Space} focus={node?.key}
                showAll={(k) => { filter(''); select(k) }} />
            )}
            </div>
          )}
          {health && <CoverageBar key={current} health={health} count={model.nodes.length} locate={select} />}
          {!!unconfirmed.length && <details>
            <summary>尚未确认调用方 · {unconfirmed.length}</summary>
            <small>数据服务可以独立监控。同属一个项目不能证明发生了调用。知道谁在使用它时，可以在管理依赖中确认，否则可以跳过。</small>
            {unconfirmed.map(n => <button key={n.key} onClick={() => select(n.key)}>{origin(n)} · {n.name}</button>)}
          </details>}
          {!!(proofs.length || observed.length) && (
            <details>
              <summary>平台关联证据 · {evidence.length}{!!observed.length && ` · 实测线索 ${observed.length}`}</summary>
              <small>域名绑定说明入口归属，响应标记与跳转只说明访问路径。没有调用证据时，后台依赖仍未知。仅确认过的依赖用于定位影响。</small>
              {evidence.map(({left, right, type}) => (
                <div className="row scanGroups" key={JSON.stringify([left.key, right.key,type])}>
                  <strong>{observed.some(r=>r.left===left && r.right===right) ? '检查线索' : '平台配置'} · {type}</strong>
                  {observed.some(r=>r.left===left && r.right===right) && <small>检查于 {new Date(left.latest.At * 1000).toLocaleString('zh-CN')}</small>}
                  {[left, right].map(n => <button key={n.key} onClick={() => select(n.key)}>
                    {origin(n)} · {n.name}
                  </button>)}
                </div>
              ))}
            </details>
          )}
          {!!missing?.size && <details className="scanGroups">
            <summary className="warn">入口检查未配齐 · {missing.size}</summary>
            <small>按整个项目核对 DNS、HTTP 和 HTTPS 证书。缺少检查不代表故障，点击入口查看补充建议。</small>
            {list.filter(n=>missing.has(n.key)).map(n=><div key={n.key}>
              <button onClick={()=>{filter('');select(n.key)}}>{n.name} · {missing.get(n.key)} →</button>
            </div>)}
          </details>}
          {!(graph && node) && (
            <>
              {project && <ProjectAssets nodes={visible} {...{selected,select,data,go,openView}}/>}
              {!project && <details open={archived || !!coverage || !!status || !!owner || !!kind || !visible.length}><summary>筛选与监控覆盖 · 列表 {visible.length} 项{!archived && !showProbes && grouped.size>0 && ' · '+grouped.size+' 项正常探针在容器详情中查看'}</summary>
              {!archived && <small role="status">本次筛选 {visible.length} 项 / 范围共 {model.nodes.length} 项{!showProbes && grouped.size>0 ? ' · 另有 '+grouped.size+' 项正常探针汇入容器' : ''} · 下方覆盖统计按整个范围计算</small>}
              {!archived && <CoverageSummary totals={totals} selected={coverage} count={model.nodes.length}
                change={value => { resetFilters(); select(''); setCoverage(value) }} />}
              {!!grouped.size && <button onClick={()=>toggleProbes(!showProbes)}>{showProbes?'收起':'展开'} {grouped.size} 项正常探针 · 已汇入容器详情</button>}
              <Table
                items={visible}
                filterKey={JSON.stringify([showProbes, stage, query, current, kind, owner, status, coverage])}
                filters={<>
                  {!profile && <Filter label="类型" value={kind} options={kinds} change={setKind} />}
                  {!project && <Filter label="项目归属" value={owner} change={setOwner}
                    options={{ ...Object.fromEntries([...projectNames({ candidates: list }), owner].filter(Boolean).map((name) => [name, name])), '*': '多个项目共享', '?': '独立资源' }} />}
                  {!archived && <Filter label="监控覆盖" value={coverage} change={setCoverage}
                    options={Object.fromEntries([...new Set([...Object.keys(totals), coverage])].filter(Boolean).map(s => [s, s + ' · ' + (totals[s] || 0)]))} />}
                  {!archived && <Filter label="监控状态" value={status} change={setStatus}
                    options={Object.fromEntries(statuses.map((s) => [s, s]))} />}
                </>}
                columns={['资源名称', profile && !archived ? profile[1] : '类型', '项目归属', profile && !archived ? profile[2] : '设备', '状态', ...(archived ? ['操作人', '操作时间'] : ['检查计划', '最近采样'])]}
                values={values}
                expanded={selected}

                select={(n) => select(selected === n ? '' : n.key)}
              /></details>}
              {!project && !archived && <AssetGroups nodes={visible} go={go}/>}
            </>
          )}
        </>
      )}
    </section>
  )
}

export function projectMenu(catalog) {
  const alerts=new Set((catalog.events || []).filter(e=>!e.Ended).map(e=>e.Key))
  return catalog.projects.filter(p=>!p.parent).map(p=>{
    const nodes=projectNodes(catalog.resources,p)
    return {id:p.id,title:p.title,state:nodes.some(n=>alerts.has(n.key))?'有风险':summary(nodes)}
  })
}

export function CatalogPage(props) {
  const { data, request, page } = props
  const [catalog, set] = useState(null)
  const [scan, start] = useState(null)
  const [error, warn] = useState(false)
  const [tick, refresh] = useState(0)

  const [scans, report] = useState([])
  const [reviewing,resume] = useState(false)
  useEffect(() => {
    if (scan && data.Role === 'viewer') start(null)
    if ((['projects','discovery'].includes(page) && scan) || page === 'policy' || page === 'notifications') return
    let canceled = false
    const scope = page === 'daily' || (page==='projects' && !props.initial) ? { operation: 'daily' }
      : page === 'resources' && props.initial && !props.initial.startsWith('@') ? { operation: 'detail', target: props.initial }
      : page === 'events' && props.initial ? { operation: 'incident', target: props.initial } : {}
    request('catalog', { space: data.Space, ...scope })
      .then((r) => {
        if (!canceled) {
          if (page === 'projects') props.setShortcuts(projectMenu(r.Catalog))
          if (scope.operation === 'detail' && r.Asset) {
            const node = r.Catalog.resources.find(n => n.key === scope.target)
            if (node) node.detail = { Asset: r.Asset, History: r.History || [] }
          }
          set(currentCatalog(r.Catalog))
          warn(false)
        }
      })
      .catch(() => {
        if (!canceled) warn(true)
      })
    return () => {
      canceled = true
    }
  }, [data, scan, tick, page, props.initial])
  if (page === 'policy') return data.Role === 'viewer' ? null : <Policy {...props} />
  if (page === 'notifications') return data.Role === 'viewer' ? null : <Notifications {...props} Table={Table} />
  if (error) return <p role="alert">读取项目失败，请刷新后重试。</p>
  if (!catalog) return <p>正在读取项目…</p>
  const entry = data.Role !== 'viewer' && <Entry {...props} scans={scans} stacks={scans.flatMap(s=>s.items)} catalog={catalog} schedule={schedule} reload={() => refresh(t => t + 1)}>
    <DiscoveredProjects {...props} catalog={catalog} report={report} start={start} />
  </Entry>
  if (page === 'discovery' && (!scan || data.Role === 'viewer'))
    return <>{(!props.initial || props.initial.startsWith('@')) && entry}{(!entry || (props.initial && !props.initial.startsWith('@'))) ? <Discovery {...props} catalog={catalog} initialize={data.Role === 'viewer' ? null : start} /> : null}</>
  if (page === 'daily' && entry && !scan && !catalog.resources.length) return <div className="dailyMonitor">{entry}</div>
  if (page === 'probes') return <Probes {...props} catalog={catalog} reload={() => refresh(tick + 1)} />
  if (!scan && ['daily', 'events'].includes(page))
    return <>
      {page==='daily' && data.Role!=='viewer' && <DiscoveredProjects catalog={catalog} data={data} request={request} countOnly={props.setPending}/>}
      <Monitor {...props} Table={Table} catalog={catalog} reload={() => refresh(tick + 1)} />
    </>
  return scan ? (
    <Initialize
      {...props}
      scan={scan}
      go={(p) => { start(null); set(null); props.go(p); props.reloadDevices() }}
      catalog={catalog}
      exit={() => {
        if (page !== 'projects' && !scan.focusKey) props.go('discovery', scan.graph.host)
        props.reloadDevices()
        set(null)
        start(null)
      }}
    />
  ) : (
    <Library reviewing={reviewing} startReview={scan=>{resume(true);start(scan)}} {...props} initial={props.initial} catalog={catalog} reload={() => refresh(tick + 1)} />
  )
}
