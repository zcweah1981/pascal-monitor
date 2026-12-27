// These are review hints. Only confirmed memberships and edges drive monitoring.
const compact = s => s.toLowerCase().replace(/[\s._-]+/g, '')
const testing = /(^|[._-])(dev|development|test|testing|qa|stage|staging|preview|sandbox|uat)([._-]|$)/i
const production = /(^|[._-])(prod|production|live)([._-]|$)/i
const tools = /^(?:3x-ui|xray(?:-client)?|hysteria2|searxng|uptime-kuma|9router|cli-?proxy-?api|pgadmin\d*|supabase|postgres(?:ql)?|redis|mysql|mariadb|nginx|caddy)$/i
const support = /^(?:db|database|cache|panel|proxy|(?:.+-)?redis)$/i
const suffix = /[-_.](?:dev|development|test|testing|qa|stage|staging|preview|sandbox|uat|prod|production|live|worker|collector|intelligence|infra|wechat|api|backend|frontend|web)$/i
function baseName(title) {
  while (suffix.test(title)) title = title.replace(suffix, '')
  return compact(title)
}

function infrastructure(p) {
  if (tools.test(p.title) || /[-_.](infra|3x-ui|hysteria2)$/i.test(p.title)) return true
  return p.roles.some(s => tools.test(s)) && p.roles.every(s => tools.test(s) || support.test(s))
}

export function classifyBusinesses(items, catalog) {
  const byName = new Map(), bySite = new Map(), bindings = new Map()
  const projects = new Map((catalog.projects || []).map(p => [p.id, p.title]))
  for (const a of catalog.hosted || []) {
    if (!['railway', 'vercel'].includes(a.Provider) || a.Issue || !projects.has(a.Project)) continue
    for (const domain of a.Snapshot.Domains || []) {
      const key = domain.toLowerCase()
      if (!bindings.has(key)) bindings.set(key, new Set())
      bindings.get(key).add(a.Provider + ' · ' + projects.get(a.Project) + ' · ' + a.Snapshot.Label)
    }
  }
  for (const p of catalog.projects || []) {
    const key = compact(p.title)
    byName.set(key, byName.has(key) ? '' : p.title)
  }
  for (const p of items) for (const site of p.sites) {
    if (!bySite.has(site)) bySite.set(site, new Set())
    bySite.get(site).add(p.host)
  }
  const primary = new Map(), staging = new Set()
  for (const p of items) {
    if (infrastructure(p)) continue
    if (testing.test(p.title)) {
      for (const s of p.sites) {
        const plain = s.replace(/^(?:staging|test|dev|preview|qa)\./i, '')
        if (plain !== s) staging.add(baseName(p.title) + '/' + plain)
      }
    } else if (p.sites.length) {
      const name = compact(p.title)
      if (!primary.has(name) || primary.get(name) === p.title) primary.set(name, p.title)
      else primary.set(name, '')
    }
  }
  return items.map(p => {
    const infra = infrastructure(p)
    const name = compact(p.title)
    const base = baseName(p.title)
    const match = byName.get(byName.has(name) ? name : base)
    const owner = match || ''
    const peer = match === undefined && name !== base && primary.get(base)
    const platforms = [...new Set(p.sites.flatMap(site => [...(bindings.get(site.toLowerCase()) || [])]))]
    const test = testing.test(p.title) || p.sites.some(s => testing.test(s.split('.')[0]))
    const environment = test ? '测试' : (production.test(p.title) || p.sites.some(s => staging.has(base + '/' + s))) ? '生产候选' : p.sites.length ? '公网 · 待核对' : '待核对'
    const category = infra ? '基础设施' : test ? '测试环境' : owner ? '已有项目组件' : peer ? '组件候选' : p.sites.length ? '独立业务候选' : '待核对'
    const duplicates = Math.max(0, ...p.sites.map(s => bySite.get(s).size))
    const needsOwner = Boolean(infra || test || match !== undefined || peer || platforms.length || duplicates > 1)
    return { ...p, owner, peer, category, environment, duplicates, platforms, needsOwner }
  })
}

// Platform metadata corroborates a binding, never a runtime call or a dependency.
export function bindingProofs(nodes, hosted, projectID) {
  const proofs = []
  const local = new Map(nodes.map(n => [n.key, n]))
  const apps = []
  const sites = nodes.filter(n => n.kind === 'site' && !n.host)
  for (const a of hosted || []) {
    const n = local.get('@web/platform/' + a.ID)
    const s = a.Snapshot
    if (!n || n.provider !== a.Provider || a.Project !== projectID || a.Issue || !s?.ID) continue
    const domains = a.Provider === 'supabase_public' ? [s.ID + '.supabase.co'] : s.Domains || []
    for (const site of sites) {
      if (domains.some(d => d.toLowerCase() === site.name.split('/')[0].toLowerCase())) {
        proofs.push({ left: site, right: n, type: a.Provider === 'supabase_public' ? '公开接口域名' : '绑定域名' })
      }
    }
    for (const other of apps) {
      const b = other.snapshot
      if (n.provider === 'railway' && other.node.provider === 'railway' && s.Project && s.Env &&
          s.Project === b.Project && s.Env === b.Env && s.ID !== b.ID) {
        proofs.push({ left: other.node, right: n, type: 'Railway 同项目同环境' })
      }
      if (((n.provider === 'supabase' && other.node.provider === 'supabase_public') ||
        (n.provider === 'supabase_public' && other.node.provider === 'supabase')) && s.ID === b.ID) {
        proofs.push({ left: other.node, right: n, type: 'Supabase 同一实例' })
      }
    }
    apps.push({ node: n, snapshot: s })
  }
  return proofs
}
