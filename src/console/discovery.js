export const kinds = {
  platform: '托管服务',
  job: '任务回执',
  host: '宿主机',
  domain: '域名',
  certificate: 'TLS 证书',
  site: '网站',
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
  'conditional-only': '仅有条件分支',
  'route-unresolved:redirect': '重定向',
  'route-unresolved:unix': '本机套接字',
  'route-unresolved:external': '外部上游',
}

export const origin = n => n.host || n.provider || (n.kind === 'job' ? '任务回执' : '公网直连')
export const envName = env => ({ production: '生产', preview: '预览' }[env] || env)
export function evidence(node) {
  if (node.provider) return [node.provider, envName(node.environment), '已确认关联'].filter(Boolean).join(' · ')
  if (node.evidence === 'public-url') return '由工作空间成员确认的公网目标'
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
  const source = ['container', 'database'].includes(node.kind)
    ? 'docker'
    : ['site', 'domain', 'certificate'].includes(node.kind) ? 'proxy' : ''
  const state = graph[source]
  if (!source || !state || state === 'ok') return '本次未见'
  return (source === 'docker' ? 'Docker ' : '代理') + moduleLabel[state]
}

// Review against the confirmed inventory, not just the immediately preceding
// scan. Manual projects, ignored keys and check selection are independent.
export function reviewScan({ graph }, catalog) {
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
  const rows = candidates.map((node) => {
    const { key, projects, kind } = node
    const prior = known.get(key)
    const row = {
      key, node, prior,
      projects: prior?.projects || (projects.length ? projects : kind === 'host' ? [host] : []),
    }
    const held = inactive.get(key)
    if (held) {
      if (held.projects.length) row.projects = held.projects
      return { ...row, lifecycle: held.lifecycle, mode: 'defer', change: describe(held) }
    }
    if (!prior) {
      if (ignored.has(key)) return { ...row, mode: 'ignore', change: '已跳过' }
      if (!initial) return { ...row, mode: 'defer', change: '新增待确认' }
      return { ...row, mode: node.recommended && !node.excluded ? 'monitor' : 'ignore', change: '首次发现' }
    }
    const partial = (graph.docker !== 'ok' && ['site', 'certificate', 'domain'].includes(kind)) ||
      (graph.proxy !== 'ok' && prior.evidence === 'proxy-routes')
    if (partial) return { ...row, mode: 'defer', change: '证据不完整' }
    const mode = prior.checks.length ? 'monitor' : 'record'
    let change = '未变化'
    if (prior.instance !== node.instance) change = '实例替换'
    else if (prior.kind !== kind || prior.name !== node.name || prior.evidence !== node.evidence) change = '识别变化'
    else if (prior.excluded !== node.excluded) change = '状态变化'
    else if (graph.docker === 'ok' && graph.proxy === 'ok' &&
      JSON.stringify(before.get(key)) !== JSON.stringify(after.get(key))) change = '依赖变化'
    return { ...row, mode, change }
  })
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

// Traverse each direction independently. Crossing a proxy must retain route proof.
// Public entry edges follow browsing order. A page failure alone does not break DNS.
export function websiteSignals(edges, target) {
  const publicEdges = edges.filter(e => ['route-domain', 'tls-domain', 'tls-site'].includes(e.evidence))
  const context = new Set()
  const affected = new Set()
  for (const { from, to } of publicEdges) {
    if (to === target) context.add(from)
    if (from === target) affected.add(to)
  }
  return { context, affected }
}

export function impactPaths(edges, start, reverse = false) {
  const adjacent = new Map()
  for (const { from, to, evidence } of edges) {
    const key = reverse ? to : from
    if (!adjacent.has(key)) adjacent.set(key, [])
    adjacent.get(key).push({ next: reverse ? from : to, evidence })
  }
  const paths = new Map()
  const queue = [{ key: start, path: [start], proof: '', environment: '' }]
  const seen = new Set()
  for (const { key, path, proof, environment } of queue) {
    for (const { next, evidence } of adjacent.get(key) || []) {
      if (path.includes(next)) continue
      if (proof.startsWith('route:') && evidence.startsWith('route:') && evidence !== proof) continue
      const env = evidence.startsWith('manual:source:') ? evidence.slice(14) : environment
      if (environment && environment !== env) continue
      const id = JSON.stringify([next, evidence, env])
      if (seen.has(id)) continue
      seen.add(id)
      const chain = [...path, next]
      if (!paths.has(next)) paths.set(next, chain)
      queue.push({ key: next, path: chain, proof: evidence, environment: env })
    }
  }
  return paths
}

// This is an investigation order, not a probability. Only follow confirmed routes.
export function rankCauses(event, catalog) {
  const target = catalog.resources.find((n) => n.key === event.Key)
  if (!target) return []
  const internal = ['host', 'container', 'database'].includes(target.kind)
  const paths =
    event.Rule === 'offline' || event.Rule === 'expiry' ? new Map() : impactPaths(catalog.edges, event.Key)
  paths.set(target.key, [target.key])
  const active = new Map()
  for (const e of catalog.events || []) {
    if (e.Ended) continue
    const old = active.get(e.Key)
    if (!old || e.Rule === 'offline' || (old.Rule !== 'offline' && e.Opened < old.Opened)) active.set(e.Key, e)
  }
  const results = []
  for (const node of catalog.resources) {
    const e = active.get(node.key)
    const offline = e?.Rule === 'offline' && node.host === target.host && internal
    const path = paths.get(node.key)
    if (!path && !offline) continue
    const state = node.latest?.State
    if (!e && !['warn', 'bad'].includes(state) && node !== target) continue
    const reasons = []
    let score = 0
    if (offline) {
      score += 70
      reasons.push('同机采集中断')
    }
    if (state === 'bad') {
      score += 35
      reasons.push(node.latest.Text)
    }
    if (state === 'warn') {
      score += 15
      reasons.push(node.latest.Text)
    }
    if (e) {
      score += 20
      reasons.push('活动告警')
      if (e.Opened < event.Opened) {
        score += 15
        reasons.push('先于所选故障触发')
      }
      if (e.Opened > event.Opened) {
        score -= 10
        reasons.push('晚于所选故障触发')
      }
    }
    if (path?.length > 1) {
      score += Math.min(3, path.length - 1) * 5
      reasons.push('依赖路径 ' + (path.length - 1) + ' 跳')
    }
    if (!reasons.length) continue
    results.push({ node, score, reasons, opened: e?.Opened })
  }
  return results.sort(
    (a, b) =>
      b.score - a.score || (a.opened ?? Infinity) - (b.opened ?? Infinity) || a.node.key.localeCompare(b.node.key),
  )
}

export function incidentScope(event, catalog, nodes) {
  const { resources } = catalog
  const edges = catalog.edges || []
  const incoming = impactPaths(edges.filter(e => !['route-domain', 'tls-domain', 'tls-site'].includes(e.evidence)), event.Key, true)
  const target = nodes.get(event.Key)
  const { context, affected } = websiteSignals(edges, event.Key)
  const impacted =
    target && (event.Rule === 'offline' || target.kind === 'host')
      ? resources.filter(
          (n) =>
            n.host === target?.host &&
            n.key !== event.Key &&
            (event.Rule !== 'offline' || ['host', 'container', 'database'].includes(n.kind)),
        )
      : [...new Set([...affected, ...incoming.keys()])].map((k) => nodes.get(k)).filter(Boolean)
  return { incoming, target, context, impacted }
}
