import { classifyBusinesses } from './business.js'
import { impactPaths, websiteSignals } from './impact.js'
export { impactPaths, websiteSignals }
export { rankCauses, incidentScope } from './impact.js'

export const kinds = {
  platform: '托管服务',
  job: '任务回执',
  host: '宿主机',
  domain: '域名',
  certificate: 'TLS 证书',
  site: '网站',
  systemd: '系统服务',
  container: '容器',
  database: '数据库',
}
export const moduleLabel = { ok: '已采集', denied: '权限不足', unchecked: '未检查' }
export function scanStatus(d) {
  if (d.Rescan === 'pending') return '等待复扫结果'
  if (d.Rescan === 'expired') return '复扫超时'
  if (d.AwaitingScan && d.State !== 'revoked') return '等待新身份上报'
  if (d.ResultRevision !== d.Revision) return ''
  if (d.Rescan === 'updated') return '复扫有变化'
  if (d.Rescan === 'unchanged') return '复扫无变化'
  return ''
}
const reasons = {
  running: '运行中',
  stopped: '已停止',
  exited: '已退出',
  test: '测试资源',
  'one-off': '一次性任务',
}
const sources = {
  receipt: '主动回执',
  host: '设备身份',
  'no-compose-labels': '缺少完整 Compose 标签',
  'proxy-routes': '共享网络与转发配置',
  'route-unresolved': '上游缺失或匹配不唯一',
  'systemd-task': '单次任务 · 检查最近执行结果，退出后无需保持运行',
  'systemd-oneshot': '单次任务 · 请用任务回执监控执行结果',
  'systemd-local': '本机 systemd 服务 · 请确认项目归属',
  'systemd-conditional': '条件路由 · Unix 套接字匹配本机服务，需确认范围',
  'systemd-socket': 'Unix 套接字 · 已匹配 systemd 服务',
  'conditional-only': '仅有条件分支',
  'route-unresolved:redirect': '重定向',
  'route-unresolved:unix': '本机套接字 · 请核对本机服务后指定归属',
  'route-unresolved:external': '外部上游',
}

export const origin = n => n.host || n.provider || (n.kind === 'job' ? '任务回执' : '公网直连')
export const envName = env => ({ production: '生产', preview: '预览' }[env] || env)
export function evidence(node) {
  if (node.evidence?.startsWith('redirect-to:')) return '跳转到 ' + node.evidence.slice(12) + ' · 请确认项目归属'
  if (node.provider) return [node.provider, envName(node.environment), '已确认关联'].filter(Boolean).join(' · ')
  if (node.evidence === 'public-url') return '由工作空间成员确认的公网目标'
  if (!node.evidence) return node.proof || '待核对'
  const proof = node.evidence.replace(/^tls\+/, '')
  if (proof.startsWith('compose:')) return 'Compose · ' + proof.slice(8).replace('/', ' / ')
  if (proof.startsWith('route:')) {
    const [proxy, network, upstream] = proof.slice(6).split('/')
    return proxy + ' → ' + upstream + ' · 网络 ' + network
  }
  return sources[proof] || '待核对'
}

export function describe(node, scan) {
  if (node.lifecycle) return node.lifecycle.Status === 'archived' ? '已归档' : '已移除'
  if (node.instance && node.latest?.Instance && node.instance !== node.latest.Instance)
    return '采样实例 · ' + node.latest.Text
  if (node.checks?.length && node.latest?.Text === '容器运行中 · 仅存活检测') return '容器运行中 · 无 Docker 自检'
  if (node.kind==='certificate' && node.checks?.length && node.latest?.TLSExpires && node.latest.Days!=null &&
      node.latest.State!=='unknown' && /^(证书)?剩余 -?\d+ 天$/.test(node.latest.Text))
    return '当前剩余 '+node.latest.Days+' 天'
  if (node.checks) return node.checks.length ? node.latest?.Text || '待验证' : '仅登记'
  if (node.excluded) return reasons[node.excluded] || '不推荐'
  if (node.instance && scan.states[node.instance]) return reasons[scan.states[node.instance]]
  if (node.kind === 'host') return '采集来源'
  return node.recommended ? '待验证' : '待确认'
}

export function projectNames(graph) {
  return [...new Set(graph.candidates.flatMap((n) => n.projects))].sort((a, b) => a.localeCompare(b))
}
export function inGroup(node, project) {
  if (!project) return true
  if (project === '?') return !node.projects.length
  if (project === '*') return node.projects.length > 1
  return node.projects.includes(project)
}

// Match each ingress and upstream by the entire proof. Matching only by the
// shared proxy would connect every site to every service behind it.
// Derive branches only from this view's graph, including during replay.
export function siteBranches(nodes, edges, proofs = []) {
  const index = new Map(nodes.map(n=>[n.key,n]))
  const local = edges.filter(e=>index.has(e.from) && index.has(e.to))
  const hosts = new Map(nodes.filter(n=>n.kind==='host').map(n=>[n.host || n.name,n.key]))
  const sites = nodes.filter(n=>n.kind==='site')
  return sites.map(site=>{
    const keys = new Set([site.key,...websiteSignals(local,site.key).context])
    const redirects = []
    let target = site
    while (target.evidence?.startsWith('redirect-to:')) {
      const name = target.evidence.slice(12).toLowerCase()
      const matches = sites.filter(n=>target.host && n.host===target.host && n.name.toLowerCase()===name)
      if (matches.length !== 1 || keys.has(matches[0].key)) break
      redirects.push({from:target.key,to:matches[0].key})
      target = matches[0]
      keys.add(target.key)
    }
    const unresolved = target.evidence?.startsWith('redirect-to:')
    if (!unresolved) {
      for (const k of impactPaths(local,target.key).keys()) keys.add(k)
      for (const {left,right} of proofs) {
        if (left.key !== target.key || !index.has(right.key)) continue
        keys.add(right.key)
        for (const k of impactPaths(local,right.key).keys()) keys.add(k)
      }
    }
    for (const k of keys) {
      const n = index.get(k)
      if (n.kind !== 'site' && n.kind !== 'domain' && n.kind !== 'certificate' && hosts.has(n.host))
        keys.add(hosts.get(n.host))
    }
    return {site,keys,redirects,target,unresolved}
  }).sort((a,b)=>a.site.name.localeCompare(b.site.name))
}

export function routes(graph, project) {
  const nodes = graph.candidates.filter((n) => inGroup(n, project))
  const index = new Map(nodes.map((n) => [n.key, n]))
  const incoming = new Map(),
    outgoing = new Map()
  const links = []
  for (const edge of graph.edges) {
    if (!index.has(edge.from) || !index.has(edge.to)) continue
    if (edge.evidence.startsWith('manual:')) {
      links.push({ chain: [index.get(edge.from), index.get(edge.to)], proof: edge.evidence })
      continue
    }
    if (!incoming.has(edge.to)) incoming.set(edge.to, [])
    incoming.get(edge.to).push(edge)
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, new Map())
    outgoing.get(edge.from).set(edge.evidence, edge)
  }
  const paths = [],
    used = new Set()
  function append(items, proof) {
    const chain = items.filter(Boolean)
    chain.forEach((n) => used.add(n.key))
    paths.push({ chain, proof })
  }
  for (const site of nodes.filter((n) => n.kind === 'site')) {
    const before = (incoming.get(site.key) || []).map((e) => index.get(e.from))
    const prefix = [before.find((n) => n.kind === 'domain'), before.find((n) => n.kind === 'certificate'), site]
    let matched = false
    for (const edge of outgoing.get(site.key)?.values() || []) {
      const next = outgoing.get(edge.to)?.get(edge.evidence)
      if (edge.evidence === 'systemd-socket' || (edge.evidence.includes('/@unix/') && index.get(edge.to)?.kind === 'systemd')) {
        append([...prefix, index.get(edge.to)], edge.evidence)
        matched = true
        continue
      }
      if (!next) continue
      append([...prefix, index.get(edge.to), index.get(next.to)], edge.evidence)
      matched = true
    }
    if (!matched) append(prefix, '')
  }
  const other = nodes.filter((n) => n.kind !== 'host' && !used.has(n.key))
  const host = graph.candidates.find((n) => n.kind === 'host')
  const lanes = new Map()
  for (const n of nodes) {
    const name = n.host ?? graph.host
    if (!lanes.has(name)) lanes.set(name, { name, paths: [], other: [], host: n.host !== undefined ? undefined : host })
    if (n.kind === 'host') lanes.get(name).host = n
  }
  for (const p of paths) lanes.get(p.chain[0].host ?? graph.host).paths.push(p)
  for (const n of other) lanes.get(n.host ?? graph.host).other.push(n)
  return { nodes, paths, other, host, links, lanes: [...lanes.values()] }
}

function missingReason(node, graph) {
  if (node.kind === 'systemd') return graph.systemd === 'ok' ? '本次未见' : 'systemd 未检查'
  const source = ['container', 'database'].includes(node.kind)
    ? 'docker'
    : ['site', 'domain', 'certificate'].includes(node.kind) ? 'proxy' : ''
  const state = graph[source]
  if (!source || !state || state === 'ok') return '本次未见'
  return (source === 'docker' ? 'Docker ' : '代理') + moduleLabel[state]
}

// Review against the confirmed inventory, not just the immediately preceding
// scan. Manual projects, ignored keys and check selection are independent.
export const infrastructureName = title => ['supabase', '主机监控'].includes(title.trim().toLowerCase())

// A previously imported public check may have kept its @web key. Only reuse the
// decision when the same host's complete route is still present in the catalog.
export function linkedPublic(graph, catalog) {
  const aliases = new Set()
  const publicNodes = new Map(catalog.resources.filter(n => !n.host && n.checks?.length)
    .map(n => [n.key, n]))
  if (!publicNodes.size) return aliases
  const edges = new Set((catalog.edges || []).map(e => JSON.stringify([e.from, e.to, e.evidence])))
  const linked = (e, from, to) => edges.has(JSON.stringify([from, to, e.evidence]))
  for (const site of graph.candidates.filter(n => n.kind === 'site')) {
    const key = '@web/site/https/' + site.name
    if (!publicNodes.has(key)) continue
    const routes = graph.edges.filter(e => e.from === site.key)
    if (!routes.length || !routes.every(e => linked(e, key, e.to))) continue
    aliases.add(site.key)
    for (const e of graph.edges.filter(e => e.to === site.key)) {
      const node = graph.candidates.find(n => n.key === e.from)
      if (!node) continue
      const source = '@web/' + node.kind + '/' + node.name
      if (publicNodes.has(source) && linked(e,source,key)) aliases.add(node.key)
    }
  }
  return aliases
}

// A shared proxy and the machine's union of memberships are not business identities.
export function businessCandidates(graph, catalog) {
  const held = new Set([...catalog.resources, ...(catalog.inactive || [])].map(n => n.key).concat(catalog.ignored || []))
  for (const key of linkedPublic(graph,catalog)) held.add(key)
  const groups = new Map()
  for (const n of graph.candidates) {
    if (n.excluded || held.has(n.key) || n.projects.length !== 1) continue
    const title = n.projects[0]
    if (infrastructureName(title)) continue
    const site = n.kind === 'site' && (n.evidence.startsWith('route:') || n.evidence.startsWith('systemd-'))
    const app = n.kind === 'container' && n.evidence.startsWith('compose:')
    if (!site && !app) continue
    if (!groups.has(title)) groups.set(title, { title, host: graph.host, sites: [], services: [], roles: [] })
    const group = groups.get(title)
    if (site) group.sites.push(n.name)
    else {
      group.services.push(n.name)
      group.roles.push(n.evidence.split('/').at(-1))
    }
  }
  return classifyBusinesses([...groups.values()], catalog).sort((a,b) => Number(!a.sites.length) - Number(!b.sites.length) || a.title.localeCompare(b.title))
}

export function reviewScan({ graph, business, needsOwner }, catalog) {
  const { host, candidates } = graph
  const known = new Map(catalog.resources.filter((n) => n.host === host).map((n) => [n.key, n]))
  const inactive = new Map((catalog.inactive || []).filter((n) => n.host === host).map((n) => [n.key, n]))
  const ignored = new Set(catalog.ignored)
  const seen = new Set(candidates.map((n) => n.key))
  const initial = !known.size && !inactive.size
  const links = (edges) => {
    const bySource = new Map()
    for (const { from, to, evidence } of edges) {
      if (!known.has(from) || !known.has(to) || !seen.has(to) || evidence.startsWith('manual:')) continue
      if (!bySource.has(from)) bySource.set(from, [])
      bySource.get(from).push([to, evidence])
    }
    for (const pairs of bySource.values()) pairs.sort()
    return bySource
  }
  const before = links(catalog.edges)
  const after = links(graph.edges)
  const aliases = linkedPublic(graph,catalog)
  const suggestions = businessCandidates(graph, catalog)
  const restricted = new Set(suggestions.filter(p => p.needsOwner).map(p => p.title))
  const applications = new Set(suggestions.map(p => p.title))
  if (business && needsOwner) restricted.add(business)
  const rows = candidates.map((node) => {
    const { key, projects, kind } = node
    const prior = known.get(key)
    const row = {
      key, node, prior,
      projects: prior?.projects || (kind === 'host' ? [] : projects.filter(p => !infrastructureName(p))),
    }
    const held = inactive.get(key)
    if (held) {
      if (held.projects.length) row.projects = held.projects
      return { ...row, lifecycle: held.lifecycle, mode: 'defer', change: describe(held) }
    }
    if (!prior) {
      if (aliases.has(key)) return { ...row, mode:'defer', change:'已复用公网检查' }
      if (ignored.has(key)) return { ...row, mode: 'ignore', change: '已跳过' }
      if (!initial) return { ...row, mode: 'defer', change: '新增待确认' }
      if (kind !== 'host' && node.evidence !== 'proxy-routes' && projects.some(p => restricted.has(p) || (kind === 'database' && !applications.has(p)))) {
        return { ...row, mode: 'defer', change: '待核对归属' }
      }
      return { ...row, mode: node.recommended && kind !== 'systemd' && !node.excluded && (kind === 'host' || row.projects.length) ? 'monitor' : 'ignore', change: '首次发现' }
    }
    const partial = (graph.docker !== 'ok' && ['site', 'certificate', 'domain'].includes(kind)) ||
      (graph.proxy !== 'ok' && prior.evidence === 'proxy-routes')
    if (partial) return { ...row, mode: 'defer', change: '证据不完整' }
    if (kind !== 'host' && !prior.projects.length && !prior.checks.length)
      return { ...row, mode: 'defer', change: '独立基础设施' }
    const mode = node.evidence === 'systemd-oneshot' ? 'defer' : prior.checks.length ? 'monitor' : 'record'
    let change = '未变化'
    if (prior.instance !== node.instance) change = '实例替换'
    else if (prior.kind !== kind || prior.name !== node.name || prior.evidence !== node.evidence) change = '识别变化'
    else if (prior.excluded !== node.excluded) change = '状态变化'
    else if (graph.docker === 'ok' && graph.proxy === 'ok' &&
      JSON.stringify(before.get(key)) !== JSON.stringify(after.get(key))) change = '依赖变化'
    return { ...row, mode, change }
  })
  if (business) {
    for (const row of rows) {
      const { node, prior } = row
      const related = node.kind === 'host' || node.projects.includes(business)
      if (!related || aliases.has(row.key) || row.lifecycle || ignored.has(row.key) || node.excluded || row.change === '证据不完整') {
        row.mode = 'defer'
        continue
      }
      const assigned = restricted.has(business) ? [] : [business]
      row.projects = [...new Set([...(prior?.projects || []), ...assigned])]
      if (!prior) row.mode = node.recommended ? 'monitor' : 'record'
    }
  } else if (initial) {
    const targets = new Set(rows.filter(r => r.mode === 'monitor' && r.node.kind !== 'host' && r.node.evidence !== 'proxy-routes')
      .flatMap(r => r.projects))
    for (const row of rows) {
      if (row.node.kind === 'host') row.projects = [...targets]
      if (row.node.evidence === 'proxy-routes') {
        row.projects = row.projects.filter(p => targets.has(p))
        if (!row.projects.length && row.mode === 'monitor') row.mode = 'defer'
      }
    }
  }
  const absent = [...known.values()].filter((n) => !seen.has(n.key))
    .map((prior) => ({ key: prior.key, prior, projects: prior.projects, change: missingReason(prior, graph) }))
  return { rows, absent, initial }
}

export function changes(current, prior) {
  function links(graph) {
    const map = new Map()
    for (const e of graph.edges || []) {
      if (!map.has(e.from)) map.set(e.from, [])
      map.get(e.from).push([e.to, e.evidence])
    }
    return map
  }
  const oldLinks = links(prior.graph),
    newLinks = links(current.graph)
  const before = new Map(prior.graph.candidates.map((n) => [n.key, n]))
  const result = []
  for (const node of current.graph.candidates) {
    const old = before.get(node.key)
    before.delete(node.key)
    if (!old) {
      result.push([node, '本次发现'])
      continue
    }
    const tags = []
    if (old.instance !== node.instance) tags.push('实例替换')
    if (old.projects.join() !== node.projects.join()) tags.push('归属变化')
    if (JSON.stringify(oldLinks.get(node.key)) !== JSON.stringify(newLinks.get(node.key))) tags.push('依赖变化')
    if (prior.states[old.instance] !== current.states[node.instance] || old.excluded !== node.excluded)
      tags.push('状态变化')
    if (
      old.name !== node.name ||
      old.kind !== node.kind ||
      old.evidence !== node.evidence ||
      old.recommended !== node.recommended
    )
      tags.push('识别变化')
    if (tags.length) result.push([node, tags.join('、')])
  }
  for (const node of before.values()) result.push([node, missingReason(node, current.graph)])
  return result
}
