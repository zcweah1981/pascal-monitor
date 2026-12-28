import { classifyBusinesses } from './business.js'
import { additions, matchEndpoints } from './findings.js'
import { infrastructureName } from './discovery.js'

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
export function deskRows(catalog, scans, sources) {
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
      rows.push({ ...n, source, host, revision: scan.revision, titles, test: titles.some((t) => testName.test(t)) })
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
  return rows
}
