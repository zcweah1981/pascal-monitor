import { classifyBusinesses } from './business.js'
import { additions, matchEndpoints } from './findings.js'
import { infrastructureName, linkedPublic } from './discovery.js'

export function savedSources(desk, now = Date.now()) {
  return (desk?.Sources || []).map((s) => ({
    ...s,
    key: s.ID,
    label: s.Provider + ' · ' + s.Snapshot.Name + ' · ' + s.Snapshot.Label,
    domains: s.Issue ? [] : s.Snapshot.Domains || [],
    stale: !!s.Issue || now / 1000 - s.Checked >= 600,
  }))
}
const testName = /(^|[._ -])(dev|development|test|qa|testing|stage|staging|preview|sandbox|uat)([._ -]|$)/i
const distinct = (names) => [...new Set(names.filter(Boolean))]
export function deskRows(catalog, scans, sources, desk = {}) {
  const held = new Set(
    [...catalog.resources, ...(catalog.inactive || [])].map((n) => n.key).concat(catalog.ignored || []),
  )
  const rows = []
  const stacks = classifyBusinesses(
    scans.flatMap((s) => s.items),
    catalog,
  )
  const titleOf = (p) =>
    p.category === '基础设施'
      ? ''
      : p.remembered || (p.category === '测试环境' ? p.title : p.owner || p.peer || p.title)
  const byStack = new Map(stacks.map((p) => [p.host + '/' + p.title, titleOf(p)]))
  const domains = new Map()
  for (const p of stacks)
    for (const name of p.sites) {
      const key = name.toLowerCase().split('/')[0]
      domains.set(key, distinct([...(domains.get(key) || []), titleOf(p)]))
    }
  const linked = new Set()
  const cloud = new Map()
  for (const s of sources) {
    const n = s.Snapshot
    if (
      n.Env === 'dns' ||
      (catalog.hosted || []).some(
        (a) =>
          a.Provider === s.Provider &&
          a.Snapshot.Project === n.Project &&
          a.Snapshot.ID === n.ID &&
          a.Snapshot.Env === n.Env,
      )
    )
      continue
    const test = testName.test(n.Env) || testName.test(n.Label) || /预览|测试/.test(n.Label)
    const hints = matchEndpoints(n.Domains || [], catalog).flatMap((x) => [
      ...x.owners,
      ...(domains.get(x.domain) || []),
    ])
    const names = distinct(hints).filter(
      (t) =>
        test ===
        (testName.test(t) || /测试$/.test(t) || catalog.projects.some((p) => p.title === t && p.stage === 'testing')),
    )
    const service = /^(supabase|supabase_public|database)$/.test(s.Provider)
    const title =
      names.length === 1
        ? names[0]
        : service || names.length || infrastructureName(n.Name)
          ? ''
          : n.Name + (test && !testName.test(n.Name) ? ' 测试' : '')
    if (!s.stale) for (const name of n.Domains || []) cloud.set(name, distinct([...(cloud.get(name) || []), title]))
    rows.push({
      key: 'cloud:' + s.ID,
      name: n.Name,
      kind: 'platform',
      source: s.label,
      titles: title ? [title] : [],
      test,
      stale: s.stale,
    })
  }
  const publicRows = additions(catalog, sources)
  const matches = new Map(
    matchEndpoints(
      publicRows.map((r) => r.domain),
      catalog,
      stacks,
      sources,
    ).map((r) => [r.domain, r]),
  )
  for (const { scan } of scans) {
    const { host, candidates } = scan.graph
    for (const key of linkedPublic(scan.graph, catalog)) held.add(key)
    for (const n of candidates) {
      if (n.excluded || held.has(n.key)) continue
      let titles = distinct(n.projects.map((t) => byStack.get(host + '/' + t)))
      if (n.kind === 'host')
        titles = distinct([
          ...stacks.filter((p) => p.host === host).map(titleOf),
          ...catalog.resources.filter((n) => n.host === host).flatMap((n) => n.projects),
        ])
      const domain = n.name.toLowerCase()
      const hit = ['domain', 'site', 'certificate'].includes(n.kind) && matches.get(domain)
      if (n.kind === 'site') linked.add(domain)
      if (hit && !titles.length)
        titles = distinct([...hit.owners, ...(domains.get(domain) || []), ...(cloud.get(domain) || [])])
      const source = distinct(['VPS · ' + host, ...(hit?.sources || [])]).join(' / ')
      rows.push({
        ...n,
        run: n.kind === 'systemd' ? scan.graph.runs?.[n.name] : undefined,
        source,
        host,
        revision: scan.revision,
        titles,
        test: titles.some((t) => testName.test(t)),
      })
    }
  }
  for (const { domain } of publicRows) {
    if (linked.has(domain) || held.has('@web/site/https/' + domain)) continue
    const r = matches.get(domain)
    const names = distinct([...r.owners, ...(domains.get(domain) || []), ...(cloud.get(domain) || [])])
    const stale =
      !sources.some((s) => !s.stale && s.domains.includes(domain)) &&
      !(catalog.hosted || []).some((a) => !a.Issue && a.Snapshot.Domains?.includes(domain))
    rows.push({
      key: 'https://' + domain,
      name: domain,
      kind: 'site',
      source: r.sources.join(' / '),
      titles: names.length === 1 ? names : [],
      test: testName.test(domain.split('.')[0]),
      stale,
    })
  }
  const titlesByHost = new Map()
  for (const n of catalog.resources)
    if (n.host) titlesByHost.set(n.host, distinct([...(titlesByHost.get(n.host) || []), ...n.projects]))
  for (const n of rows) {
    const pref = desk.Decisions?.[n.key]
    const owners = (pref?.Projects || []).map((id) => catalog.projects.find((p) => p.id === id)?.title)
    const task = n.evidence === 'systemd-task'
    const match =
      (task && pref?.Mode === 'task') || (pref && (pref.Evidence || '') === (n.evidence || '') && owners.every(Boolean))
    n.memory = n.evidence === 'systemd-oneshot' ? 'task' : match ? pref.Mode : ''
    n.changed = !!pref && !match
    const unit = n.kind === 'systemd' && (task || n.evidence === 'systemd-local')
    const temp = n.kind === 'container' && /^pm-(?:discovery-)?lab-[a-f0-9]{4}(?:-|$)/.test(n.name)
    const helper =
      (unit && /^(?:pascal-[a-f0-9]{16}|tat_agent)\.service$/.test(n.name)) ||
      (n.kind === 'container' && /^pascal-(?:observer-|self-)/.test(n.name))
    if (unit && !helper) {
      const hints = (titlesByHost.get(n.host) || []).filter((t) => {
        const prefix = t.toLowerCase().split(/[ .]/)[0]
        return prefix.length >= 4 && n.name.toLowerCase().startsWith(prefix + '-')
      })
      if (hints.length === 1) n.hint = hints[0]
    }
    if (helper || temp || unit) n.titles = []
    if (n.memory === 'assign') n.titles = owners
    n.test =
      n.test ||
      n.titles.some(
        (t) =>
          testName.test(t) || /测试$/.test(t) || catalog.projects.some((p) => p.title === t && p.stage === 'testing'),
      )
    const taskHint =
      unit && /-(?:backup|renew|crawl|pull|reconcile|expire|repair|audit|watch|boot|recover)(?:-|\.)/.test(n.name)
    n.bucket =
      n.memory === 'defer'
        ? '暂不推荐'
        : task || n.memory === 'task'
          ? '单次任务'
          : n.stale || n.changed
            ? '待核对'
            : n.memory !== 'assign' && temp
              ? '临时容器'
              : n.memory !== 'assign' && helper
                ? '采集与运维'
                : n.titles.length > 1
                  ? '共享资源'
                  : !n.titles.length
                    ? '待核对'
                    : '项目建议'
    n.reason = task
      ? runLabel(n.run)
      : n.changed
        ? '依据已变化，请重新核对'
        : n.memory === 'assign'
          ? '按你记住的归属建议'
          : n.memory === 'task'
            ? '执行后退出，请用任务回执判断健康'
            : n.memory === 'defer'
              ? '已暂缓，随时可恢复'
              : helper
                ? '采集或主机管理组件'
                : temp
                  ? '疑似验证环境，请核对是否仍需保留'
                  : unit
                    ? [
                        taskHint ? '可能是定时任务，请核对运行方式' : '服务归属未确认',
                        n.hint && '名称与 ' + n.hint + ' 相似，仅作参考',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : ''
  }
  return rows
}

export function runLabel(run) {
  const time = run?.ended ? ' · ' + new Date(run.ended * 1000).toLocaleString('zh-CN', { hour12: false }) : ''
  return ({ success: '上次成功', failed: '上次失败', running: '执行中' }[run?.state] || '暂无执行结果') + time +
    (run?.next ? ' · 计划触发 ' + new Date(run.next * 1000).toLocaleString('zh-CN', { hour12: false }) : '')
}

// Ignore snapshot revision, collection time and replaceable container IDs.
export function signature(n) {
  return JSON.stringify([
    n.key,
    n.run ? 'systemd-local' : n.evidence,
    n.source,
    n.stale || false,
    n.kind === 'host' ? [] : [...(n.projects || [])].sort(),
  ])
}
export async function stamp(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}
