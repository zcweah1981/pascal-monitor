import React, { useState, useEffect } from 'react'
import { TreeStructure } from '@phosphor-icons/react'
import { checkAdvice } from './checkAdvice.js'
import { bindingProofs, scopeLabel } from './business.js'
import { deskRows, signature, stamp, recommendedDraft, previewCoverage } from './desk.js'
import { kinds, routes } from './discovery.js'
import { Topology } from './Discovery.jsx'

const unique = (a) => [...new Set(a.filter(Boolean))]
const parse = (s) => unique(s.split(/[,，、]/).map((x) => x.trim()))
function Trial({ catalog, titles, sources }) {
  const [title, show] = useState(titles[0])
  const [key, pick] = useState('')
  const graph = { edges: catalog.edges, candidates: catalog.resources }
  const model = routes(graph, title)
  const project = catalog.projects.find(p => p.title === title)
  const coverage = previewCoverage(model.nodes)
  const proofs = bindingProofs(model.nodes, catalog.hosted, project.id)
  const dns = model.nodes.filter(n => n.kind === 'domain' &&
    sources.some(s => !s.stale && s.Snapshot.Env === 'dns' && s.domains.includes(n.name)))
  return (
    <>
      <div className="row">
        <b>拓扑预览</b>
        <select aria-label="预览项目" value={title} onChange={(e) => show(e.target.value)}>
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
      {model.nodes.length > 0 && (
        <Topology
          scan={{ graph, trial: true, states: {} }}
          model={model}
          query=""
          node={model.nodes.find((n) => n.key === key) || model.nodes.find(n => n.kind === 'site') || model.nodes[0]}
          proofs={proofs}
          set={pick}
        />
      )}
    </>
  )
}

export function Desk({ desk, update, sources, scans, data, request, catalog, reload, go, rescan, collected, page }) {
  const heading = React.useRef(null)
  useEffect(() => {
    if (collected) heading.current?.scrollIntoView({block: 'center'})
  }, [collected])
  const [expanded, expand] = useState(!!desk.Draft.Picks?.length)
  const [local, set] = useState(null)
  const [editing, baseVersion] = useState(null)
  const [trial, preview] = useState(null)
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const [notice, tell] = useState('')
  const [done, finish] = useState([])
  const [filter, search] = useState('')
  const [link, edit] = useState({})
  const [forget, ask] = useState('')
  const draft = local || desk.Draft
  const picks = draft.Picks || [],
    parents = draft.Parents || {},
    links = draft.Links || []
  const selected = new Map(picks.map((p) => [p.Key, p]))
  const [scope, focus] = useState('待处理')
  const [baseline, mark] = useState(null)
  const rows = deskRows(catalog, scans, sources, desk)
  const signatures = JSON.stringify(rows.map(signature))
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
  const pending = rows.filter((n) => ['待核对', '项目建议', '共享资源'].includes(n.bucket))
  const reusable = rows.filter(n => n.bucket === '可复用检查')
  const dnsOnly = rows.filter(n => n.bucket === '仅解析记录')
  const uncertain = pending.filter(n => n.bucket === '待核对')
  const suggested = recommendedDraft(rows, catalog, data.Role === 'owner')
  const projectNames = unique(suggested.Picks.flatMap(p => p.Projects))
  const shared = suggested.Picks.filter(p => p.Projects.length > 1).length
  const tooMany = suggested.Picks.length > 512 || suggested.Picks.filter(p => p.Key.startsWith('https://')).length > 32 ||
    unique(suggested.Picks.map(p => p.Host)).length > 32
  const changes = hashes && desk.Reviewed ? rows.filter((n, i) => !known.has(hashes[i])) : []
  const failedRuns = rows.filter((n) => n.run?.state === 'failed')
  const categories = new Map([
    ['待处理', pending],
    ['新增或变更', changes],
    ...(failedRuns.length ? [['任务失败', failedRuns]] : []),
    ['已选', rows.filter((n) => selected.has(n.key))],
    ['全部', rows],
  ])
  for (const n of rows) {
    if (!categories.has(n.bucket)) categories.set(n.bucket, [])
    categories.get(n.bucket).push(n)
  }
  const byKey = new Map(rows.map((n) => [n.key, n]))
  const devices = (data.Devices || []).filter((d) => d.State !== 'revoked')
  const titles = unique(picks.flatMap((p) => p.Projects))
  const options = unique([...catalog.projects.map((p) => p.title), ...titles, ...rows.flatMap((r) => r.titles)])
  const lost = picks.filter((p) => {
    const n = byKey.get(p.Key)
    return !n || n.stale || (n.revision && n.revision !== p.Revision)
  })
  const groups = new Map()
  for (const n of categories.get(scope) || []) {
    const group = n.bucket === '待核对' && n.problem && !n.memory
      ? '待确认归属 · ' + (n.host || n.source)
      : !['待核对', '项目建议', '共享资源'].includes(n.bucket)
        ? n.bucket + ' · ' + (n.host || n.source)
        : n.titles.length > 1 ? '共享资源' : n.titles[0] || '待确认归属 · ' + (n.host || n.source)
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
    set({ ...draft, ...delta })
    warn('')
    tell('')
    preview(null)
    finish([])
  }
  function choose(nodes, checked) {
    const next = new Map(selected)
    for (const n of nodes) {
      if (!checked) next.delete(n.key)
      else if (!n.stale && !next.has(n.key))
        next.set(n.key, { Key: n.key, Host: n.host || '', Revision: n.revision || 0, Projects: n.titles })
    }
    const values = [...next.values()]
    const keep = new Set(values.flatMap((p) => p.Projects))
    change({
      Picks: values,
      Parents: Object.fromEntries(Object.entries(parents).filter(([t,p]) => keep.has(t) && (keep.has(p) || catalog.projects.some(x => x.title === p)))),
      Links: links.filter(
        (l) =>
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
  async function run(action, { source, operation, node, proposal } = {}) {
    if (busy) return
    lock(true)
    warn('')
    tell('')
    ask('')
    finish([])
    try {
      const writes = ['save', 'preview'].includes(action)
      const r = await request('desk-' + action, {
        space: data.Space,
        version: local && action !== 'load' ? editing : desk.Version,
        source,
        operation,
        resources: action === 'seen' ? hashes : undefined,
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
      if (writes || action === 'confirm' || action === 'load') set(null)
      preview(action === 'preview' ? { ...r.Catalog, previewID: r.Desk.PreviewID } : null)
      if (action === 'confirm') {
        finish(r.Catalog.projects.filter((p) => titles.includes(p.title)))
        tell('已确认监控。首次读数返回前显示待验证。')
        if (!catalog.resources.length && page === 'daily')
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
    lost.length ||
    !picks.length ||
    picks.some((p) => !p.Projects.length || (!p.Host && p.Projects.length > 1)) ||
    picks.filter((p) => p.Key.startsWith('https://')).length > 32
  const validTrial =
    trial && desk.PreviewID && trial.previewID === desk.PreviewID && desk.Generation === catalog.generation && desk.Expires > Date.now() / 1000
  return (
    <section className="desk">
      <div className="between">
        <h2 ref={heading}>
          <TreeStructure /> 统一发现工作台
        </h2>
        <button className="border" onClick={() => expand(!expanded)}>
          {expanded ? '收起工作台' : '集中核对'}
        </button>
      </div>
      {collected && !notice && !validTrial && <small role="status">{collected}</small>}
      {!validTrial && (
        <div className="taskSummary">
          <div className="between">
            <b>{pending.length
              ? `${projectNames.length} 个项目范围 · ${suggested.Picks.length} 项可直接预览`
              : rows.length ? '没有新的归属需要核对' : '连接后，在这里查看自动归类结果'}</b>
            {!picks.length && suggested.Picks.length > 0 && !tooMany &&
              <button className="primary" disabled={busy} onClick={() => {
                expand(true)
                run('preview', {proposal: suggested})
              }}>预览推荐方案</button>}
          </div>
          {projectNames.length > 0 && <small>{projectNames.slice(0, 5).join('、')}{projectNames.length > 5 ? ' 等' : ''}
            {shared > 0 && ` · ${shared} 项共享资源`}
            {Object.keys(suggested.Parents).length > 0 && ` · ${Object.keys(suggested.Parents).length} 组生产与测试环境`}
          </small>}
          <div className="row">
            {uncertain.length > 0 && <button className="border" disabled={busy} onClick={() => {
              expand(true)
              if (!picks.length && !tooMany && suggested.Picks.length) change(suggested)
              focus('待核对')
              search('')
            }}>只看待核对 · {uncertain.length}</button>}
            {!!reusable.length && <button disabled={busy} onClick={() => {
              expand(true)
              focus('可复用检查')
              search('')
            }}>可复用检查 · {reusable.length}</button>}
            {!!dnsOnly.length && <button disabled={busy} onClick={() => {
              expand(true)
              focus('仅解析记录')
              search('')
            }}>仅解析记录 · {dnsOnly.length}</button>}
            <small>{tooMany ? '候选较多，请展开工作台分批选择。' : uncertain.length
              ? '未确认的归属单独保留，不影响其他项目接入。' : '预览不会开启监控，可以返回调整。'}</small>
          </div>
          <small>
            {scans.length} / {devices.length} 台 VPS 可核对 · {sources.length} 个已保存来源 · {rows.length} 项候选
            {!!picks.length && ` · 已选 ${picks.length} 项`}{local ? ' · 草稿未保存' : ''}
          </small>
        </div>
      )}
      {desk.Reviewed > 0 && changes.length > 0 && (
        <button
          onClick={() => {
            expand(true)
            focus('新增或变更')
          }}
        >
          查看 {changes.length} 项新增或变更
        </button>
      )}
      {local && editing !== desk.Version && (
        <p className="warn">
          其他页面或来源已有更新。请先核对，再 <button onClick={() => run('load')}>放弃本地修改并重读草稿</button>
        </p>
      )}
      {failedRuns.length > 0 && (
        <button
          className="signal-bad"
          onClick={() => {
            focus('任务失败')
            search('')
            expand(true)
          }}
        >
          查看 {failedRuns.length} 项任务失败
        </button>
      )}
      {notice && <div role="status">{notice}</div>}
      {done.map((p) => (
        <button key={p.id} onClick={() => go('projects', p.id)}>
          查看项目拓扑 · {p.title}
        </button>
      ))}
      {expanded && (
        <>
          <details>
            <summary>来源与增量更新</summary>
            {devices.map((d) => (
              <div className="between" key={d.Host}>
                <span>
                  {d.Host} ·{' '}
                  {scans.some((s) => s.scan.graph.host === d.Host)
                    ? '可核对'
                    : d.State === 'online'
                      ? '等待最新快照'
                      : '未在线'}
                </span>
                <button
                  disabled={busy || d.State !== 'online' || d.Rescan === 'pending'}
                  onClick={() => rescan([d.Host])}
                >
                  重新发现
                </button>
              </div>
            ))}
            {sources.map((s) => (
              <div className="between" key={s.ID}>
                <span>
                  {s.label} · {s.domains.length} 个域名 · {new Date(s.Checked * 1000).toLocaleString()}{' '}
                  {s.Issue ? '读取失败' : s.stale ? '需要更新' : ''}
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
          </details>
          {validTrial ? (
            <>
              <Trial catalog={trial} titles={titles} sources={sources} />
              <div className="row">
                <button className="border" disabled={busy} onClick={() => preview(null)}>
                  返回纠正
                </button>
                <button className="primary" disabled={busy || !!lost.length} onClick={() => run('confirm')}>
                  确认批量监控
                </button>
                <small>
                  共 {titles.length} 个项目范围，{picks.length} 项选择。确认后开始检查，仅监控有权访问的目标。
                  {Object.entries(parents).map(([test,prod]) => <span key={test}> {test} 将作为 {prod} 的测试环境，告警独立判断。</span>)}
                </small>
              </div>
            </>
          ) : (
            <>
              {trial && <p className="warn">预览已失效，请重新预览。</p>}
              <div className="reviewFlow">
                <div className="row">
                  <select aria-label="筛选候选" value={scope} onChange={(e) => focus(e.target.value)}>
                    {Array.from(new Set([...categories.keys(), scope])).map((k) => (
                      <option key={k} value={k}>
                        {k} · {categories.get(k)?.length || 0}
                      </option>
                    ))}
                  </select>
                  <small>
                    {desk.Reviewed
                      ? '上次核对 ' + new Date(desk.Reviewed * 1000).toLocaleString()
                      : '首次核对可记下清单，下次只看变化。'}
                  </small>
                  <button disabled={busy || !hashes || !rows.length || rows.length > 2048} onClick={() => run('seen')}>
                    记下当前全部 {rows.length} 项
                  </button>
                </div>
                <small>
                  {scope === '仅解析记录' ? '解析记录可能指向内部服务。仅勾选允许公开检查的网址，再选择所属项目。'
                    : scope === '任务失败' || scope === '单次任务'
                    ? '这里显示发现时的执行结果。勾选任务并确认项目后，才会持续检查失败和恢复。漏跑判断需另外配置预期周期。'
                    : '先选资源，再预览拓扑。只有确认后才开启监控。单次任务、采集组件和暂缓项可在筛选中查看。'}
                </small>
                <input
                  type="search"
                  placeholder="筛选项目、主机、域名或类型"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />
                <datalist id="desk-projects">
                  {options.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </datalist>
                <div className="reviewList">
                  {!groups.size && <p>暂无匹配的新增资源。可检查来源状态，或继续接入。</p>}
                  {[...groups]
                    .sort(
                      ([a], [b]) =>
                        Number(a.startsWith('待确认归属')) - Number(b.startsWith('待确认归属')) || a.localeCompare(b),
                    )
                    .map(([name, items]) => {
                      const chosen = items.filter((n) => selected.has(n.key))
                      const eligible = items.filter(
                        (n) => !n.stale && (n.run || !['单次任务', '暂不推荐', '临时容器'].includes(n.bucket)),
                      )
                      return (
                        <details key={scope + name} open={scope === '任务失败' || undefined}>
                          <summary>
                            {name} · {chosen.length} / {items.length} 项{' '}
                            {items.every((n) => n.test) ? ' · 测试线索' : ''}
                            {items[0].problem && items.every(n => n.problem === items[0].problem) && ' · ' + items[0].problem}
                          </summary>
                          <div className="row">
                            <button
                              disabled={!eligible.length || busy}
                              onClick={() => choose(chosen.length ? items : eligible, !chosen.length)}
                            >
                              {chosen.length ? '取消本组' : '选择本组'}
                            </button>
                            {chosen.length > 0 && (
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
                          {items.map((n) => (
                            <div key={n.key} className="between">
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
                                  <small>
                                    {n.source}
                                    {n.reason && (
                                      <span className={n.run?.state === 'failed' ? 'signal-bad' : ''}>
                                        {' '}
                                        · {n.reason}
                                      </span>
                                    )}
                                    {n.stale ? ' · 请先更新发现' : ''}
                                  </small>
                                  {selected.has(n.key) && checkAdvice(n) && <small>检查建议 · {checkAdvice(n)}</small>}
                                </span>
                              </label>
                              {selected.has(n.key) && (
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
                                    清除偏好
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
                                      暂不推荐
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
                          ))}
                        </details>
                      )
                    })}
                </div>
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
                <div className="row">
                  <button className="border" disabled={busy || !local} onClick={() => run('save')}>
                    保存草稿
                  </button>
                  <button className="primary" disabled={busy || !!invalid} onClick={() => run('preview')}>
                    批量预览拓扑
                  </button>
                  <small>
                    {invalid && picks.length
                      ? '请为每项选择归属，独立网址每批最多 32 个。'
                      : local
                        ? '离开页面前请保存草稿。'
                        : '确认前不会开启监控。'}
                  </small>
                </div>
              </div>
            </>
          )}
          {busy && <small role="status">正在核对…</small>}
          {error && (
            <p className="red" role="alert">
              {error} <button onClick={() => run('load')}>放弃本地修改并重读草稿</button>
            </p>
          )}
        </>
      )}
    </section>
  )
}
