export const identities = [
  '工作室 · ops@example.com',
  '个人 · dev@example.org',
  '海外团队 · team@example.net',
]
export const targets = [
  { id: 'pine', name: '松果文档', domain: 'pine.example', team: '松果工作室' },
  { id: 'shop', name: '星桥商店', domain: 'shop.example', team: '星桥团队' },
  { id: 'lake', name: '云湖相册', domain: 'lake.example', team: '个人空间' },
  { id: 'notes', name: '北辰笔记', domain: 'notes.example', team: '北辰团队' },
]
export function available(account) {
  return [
    [0, 1],
    [2, 3],
    [1, 3],
  ][account].map((i) => targets[i])
}
export function seed(mode) {
  if (mode === 'new') return []
  return [
    ['云平台', 'Vercel', 0, '工作室前端', '正常'],
    ['云平台', 'Vercel', 1, '个人应用', '即将到期'],
    ['DNS', 'Cloudflare DNS', 0, '工作室域名', '正常'],
    ['DNS', '腾讯云 DNSPod', 1, '个人域名', '授权失效'],
    ['云平台', 'Railway', 0, '生产 API', '正常'],
    ['云平台', 'Supabase', 0, '托管数据库', '正常'],
    ['服务器', '服务器', 0, '上海节点', '正常'],
  ].map(([kind, vendor, account, name, status], i) => ({
    id: 'sample' + i,
    kind,
    vendor,
    account,
    name,
    status,
    auto: true,
    synced: status !== '授权失效',
    scopes:
      mode === 'issue' && kind === '服务器' ? ['pine', 'shop', 'notes'] : [available(account)[0].id],
    last: '12 分钟前',
  }))
}
export const usable = (c) => ['正常', '即将到期'].includes(c.status)
export const identity = (c) =>
  c.kind === '服务器' ? 'Linux Agent · ' + c.id : c.kind === '网站' ? c.domain : identities[c.account]
export function discover(connections, projects) {
  const groups = new Map()
  for (const c of connections.filter((c) => usable(c) && c.synced)) {
    for (const id of c.scopes) {
      const target = targets.find((t) => t.id === id) || c
      const old = projects.find(
        (p) =>
          p.siteKey === id || (p.domain === target.domain && (p.path || '/') === (target.path || '/')),
      )
      const q = groups.get(id) || {
        siteKey: id,
        name: old?.name || target.name,
        domain: target.domain,
        path: old?.path ?? target.path,
        http: old?.http ?? target.http,
        i: old?.i ?? 11,
        bindings: [],
        old,
      }
      if (c.kind === '网站') Object.assign(q, { path: c.path, http: c.http })
      q.bindings.push(c.workerSite && c.workerSite !== id ? { ...c, worker: false } : c)
      groups.set(id, q)
    }
  }
  return Array.from(groups.values())
}
// Only show additions. Existing bindings remain in the preview via combine().
export function changeKey(q) {
  return JSON.stringify([
    q.siteKey,
    ...q.bindings.map((c) => c.id + (c.worker ? '-worker' : '')).sort(),
  ])
}
export function changes(links, projects, ignored = []) {
  return discover(links, projects)
    .map((q) => ({
      ...q,
      bindings: q.bindings.filter((c) => !q.old?.refs?.includes(c.id) || (c.worker && !q.old.worker)),
    }))
    .filter((q) => q.bindings.length && !ignored.includes(changeKey(q)))
}
export function suspended(project, links) {
  const bound = links.filter((c) => project.refs?.includes(c.id))
  const active = bound.filter((c) => usable(c) && c.scopes.includes(project.siteKey))
  return bound.filter((c) => !active.some((a) => a.vendor === c.vendor))
}
export function combine(q, chosen, name, reader) {
  const selected = q.bindings.filter((c) => chosen.includes(c.id))
  const sources = selected.flatMap((c) =>
    c.kind === '服务器' || c.vendor === 'Vercel' ? ['网站', c.vendor] : [c.vendor],
  )
  return {
    ...q.old,
    siteKey: q.siteKey,
    hostName: selected.find((c) => c.kind === '服务器')?.name || q.old?.hostName,
    i: q.i,
    name,
    domain: q.domain,
    path: q.path,
    http: q.http,
    worker: q.old?.worker || selected.some((c) => c.worker),
    reader: reader || q.old?.reader,
    sources: [...new Set([...(q.old?.sources || []), ...sources])],
    refs: [...new Set([...(q.old?.refs || []), ...selected.map((c) => c.id)])],
  }
}

// Manual checks reuse an existing site's identity; never infer a database owner from a name.
export function manualPlan(check, projects, groups, owner) {
  const target = targets.find((t) => t.domain === check.domain)
  const match = (p) =>
    check.domain && (p.domain === check.domain || (target && p.siteKey === target.id))
  const old = projects.find((p) => !p.standalone && p.name === owner) || projects.find(match)
  const group = check.domain && groups.find((q) => (old ? old.siteKey === q.siteKey : match(q)))
  const base = group
    ? combine(
        group,
        group.bindings.map((c) => c.id),
        group.name,
        false,
      )
    : old || {
        siteKey: target?.id || check.domain || check.key,
        domain: check.domain,
        i: 11,
        name: target?.name || check.domain || check.name,
        sources: [],
        refs: [],
        added: true,
      }
  const checks = base.checks || []
  const duplicate = projects.find((p) => p.checks?.some((x) => x.key === check.key))
  const reuse =
    check.domain === base.domain &&
    (base.sources.includes('服务器') ||
      base.sources.includes('网站') ||
      base.sources.includes('Cloudflare Pages'))
  const covered =
    reuse &&
    ((check.type === '网站' && (base.path || '/') === check.path && !!base.http === check.http) ||
      (check.type === '证书' && !base.http && check.port === '443') ||
      (check.type === '域名' && check.method === 'A' && base.sources.includes('服务器')))
  const primary = check.type === '网站' && !reuse && check.domain === base.domain
  const project = {
    ...base,
    ...(primary ? { http: check.http, path: check.path } : {}),
    sources: [...new Set([...base.sources, ...(covered ? [] : [check.label])])],
    checks: covered ? checks : [...checks, { ...check, primary }],
  }
  return { project, old, group, duplicate: duplicate || (covered && !group ? old : null), covered }
}
