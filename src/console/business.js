// @ts-check
/** @typedef {{ id:string, title:string, stage?:string }} Project */
/** @typedef {{ host:string, key:string, name:string, projects:string[], kind:string, evidence?:string, provider?:string, environment?:string }} Node */
/** @typedef {{ ID:string, Provider:string, Project:string, Issue?:string, Snapshot:{ID:string,Domains?:string[],Label:string,Env:string,Project:string} }} Binding */
/** @typedef {{title:string,host:string,sites:string[],roles:string[],services:string[]}} Stack */
/** @typedef {{projects:Project[], resources:Node[], hosted?:Binding[]}} Inventory */
// These are review hints. Only confirmed memberships and edges drive monitoring.
/** @param {string} s */
const compact = s => s.toLowerCase().replace(/[\s._-]+/g, '')
const testing = /(^|[._-])(dev|development|test|testing|qa|stage|staging|preview|sandbox|uat)([._-]|$)/i
const production = /(^|[._-])(prod|production|live)([._-]|$)/i
const tools = /^(?:3x-ui|xray(?:-client)?|hysteria2|searxng|uptime-kuma|9router|cli-?proxy-?api|pgadmin\d*|supabase|postgres(?:ql)?|redis|mysql|mariadb|nginx|caddy)$/i
const support = /^(?:db|database|cache|panel|proxy|(?:.+-)?redis)$/i
const suffix = /[-_.](?:dev|development|test|testing|qa|stage|staging|preview|sandbox|uat|prod|production|live|worker|collector|intelligence|infra|wechat|api|backend|frontend|web)$/i
/** @param {string} title */
function baseName(title) {
  while (suffix.test(title)) title = title.replace(suffix, '')
  return compact(title)
}

/** @param {Stack} p */
function infrastructure(p) {
  if (tools.test(p.title) || /[-_.](infra|3x-ui|hysteria2)$/i.test(p.title)) return true
  return p.roles.some(s => tools.test(s)) && p.roles.every(s => tools.test(s) || support.test(s))
}

/** @param {Stack[]} items @param {Inventory} catalog */
export function classifyBusinesses(items, catalog) {
  const byName = new Map(), bySite = new Map(), bindings = new Map()
  const projects = new Map((catalog.projects || []).map(p => [p.id, p.title]))
  for (const a of catalog.hosted || []) {
    if (!['railway', 'vercel', 'pages', 'workers', 'dns', 'digitalocean'].includes(a.Provider) || a.Issue || !projects.has(a.Project)) continue
    for (const domain of a.Snapshot.Domains || []) {
      const key = domain.toLowerCase()
      if (!bindings.has(key)) bindings.set(key, new Set())
      bindings.get(key).add(['dns','digitalocean'].includes(a.Provider) ? 'DNS · 同域名记录' : a.Provider + ' · ' + projects.get(a.Project) + ' · ' + a.Snapshot.Label)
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
  // Only durable, unambiguous assignments on this same host and stack can
  // suggest an owner for a new service. Match IDs through current memberships.
  const assigned = new Map()
  for (const n of catalog.resources || []) {
    if (!n.host || !n.evidence?.startsWith('compose:')) continue
    const key = n.host + '/' + n.evidence.slice(8).split('/')[0]
    const title = n.projects.length === 1 ? n.projects[0] : ''
    assigned.set(key, assigned.has(key) && assigned.get(key) !== title ? '' : title)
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
    const remembered = assigned.get(p.host + '/' + p.title)
    const match = remembered ?? byName.get(byName.has(name) ? name : base)
    const owner = match || ''
    const peer = match === undefined && name !== base && primary.get(base)
    const platforms = [...new Set(p.sites.flatMap(site => [...(bindings.get(site.toLowerCase()) || [])]))]
    const test = testing.test(p.title) || p.sites.some(s => testing.test(s.split('.')[0]))
    const environment = test ? '测试' : (production.test(p.title) || p.sites.some(s => staging.has(base + '/' + s))) ? '生产候选' : p.sites.length ? '公网 · 待核对' : '待核对'
    const category = infra ? '基础设施' : test ? '测试环境' : owner ? '已有项目组件' : peer ? '组件候选' : p.sites.length ? '独立业务候选' : '待核对'
    const duplicates = Math.max(0, ...p.sites.map(s => bySite.get(s).size))
    const needsOwner = Boolean(infra || test || match !== undefined || peer || platforms.length || duplicates > 1)
    return { ...p, owner, remembered, peer, category, environment, duplicates, platforms, needsOwner }
  })
}

// Platform metadata corroborates a binding, never a runtime call or a dependency.
/** @param {Node[]} nodes @param {Binding[] | undefined} hosted @param {string} projectID */
export function bindingProofs(nodes, hosted, projectID) {
  const proofs = []
  const local = new Map(nodes.map(n => [n.key, n]))
  const apps = []
  const sites = nodes.filter(n => n.kind === 'site')
  for (const a of hosted || []) {
    const n = local.get('@web/platform/' + a.ID)
    const s = a.Snapshot
    if (!n || n.provider !== a.Provider || a.Project !== projectID || a.Issue || !s?.ID) continue
    const domains = a.Provider === 'supabase_public' ? [s.ID + '.supabase.co'] : s.Domains || []
    for (const site of sites) {
      if (domains.some(d => d.toLowerCase() === site.name.split('/')[0].toLowerCase())) {
        proofs.push({ left: site, right: n, type: ['dns','digitalocean'].includes(a.Provider) ? 'DNS 同名记录' : a.Provider === 'supabase_public' ? '公开接口域名' : '绑定域名' })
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

// Same environment names accepted by validateStage. Unknown labels cannot establish a deployment.
/** @param {string | undefined} env */
export function deploymentStage(env) {
  if (!env) return ''
  if (/^(prod|production)$/i.test(env)) return 'production'
  if (/^(test|testing|stage|staging|preview|development|dev)$/i.test(env)) return 'preview'
  return ''
}

/** @param {Node[]} list @param {{hosted?:Binding[],edges:{from:string}[],dismissed?:string[][]}} catalog @param {Project} project */
export function dependencyHints(list, catalog, project) {
  const bindings = bindingProofs(list, catalog.hosted, project.id)
  const connected = new Set(catalog.edges.map(e => e.from))
  const dismissed = new Set((catalog.dismissed || []).map(pair => JSON.stringify(pair)))
  const hints = bindings.filter(({ left, type }) => type !== 'DNS 同名记录' && left.kind === 'site' && !left.host && !connected.has(left.key))
  const seen = new Set(), ambiguous = new Set()
  for (const {left} of hints) {
    if (seen.has(left.key)) ambiguous.add(left.key)
    seen.add(left.key)
  }
  const expected = project.stage === 'testing' ? 'preview' : 'production'
  return hints.filter(({left,right}) => !ambiguous.has(left.key) && !dismissed.has(JSON.stringify([left.key,right.key])) &&
    deploymentStage(right.environment) === expected)
}

/** @param {Node[]} list */
export function deploymentRows(list) {
  const rows = new Map()
  for (const n of list) {
    const stack = n.evidence?.startsWith('compose:') ? n.evidence.slice(8).split('/')[0] : ''
    const source = n.host || n.provider || (n.kind === 'job' ? '任务' : '公网')
    const service = stack && n.key.startsWith(n.host + '/compose/') ? n.key.split('/').slice(2).join(' / ') : stack
    const label = service || (n.provider ? n.name : n.host ? '主机与入口' : '直接接入')
    const key = JSON.stringify([source, label])
    if (!rows.has(key)) rows.set(key, { source, label, nodes: [] })
    rows.get(key).nodes.push(n)
  }
  return [...rows.values()]
}

/** @param {Project} p */
export function scopeLabel(p) {
  return !p.stage || (p.stage === 'testing' ? /测试$/ : /生产$/).test(p.title) ? p.title : p.title + (p.stage === 'testing' ? ' · 测试' : ' · 生产')
}
