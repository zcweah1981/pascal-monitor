// @ts-check
/** @import { Catalog, Incident, Resource } from './monitoring' */

// Traverse each direction independently. Crossing a proxy must retain route proof.
// Public entry edges follow browsing order. A page failure alone does not break DNS.
/** @param {Catalog['edges']} edges @param {string} target */
export function websiteSignals(edges, target) {
  const publicEdges = edges.filter(e => ['route-domain', 'tls-domain', 'tls-site'].includes(e.evidence))
  /** @type {Set<string>} */
  const context = new Set()
  /** @type {Set<string>} */
  const affected = new Set()
  for (const { from, to } of publicEdges) {
    if (to === target) context.add(from)
    if (from === target) affected.add(to)
  }
  return { context, affected }
}

/** @param {Catalog['edges']} edges @param {string} start */
export function impactPaths(edges, start, reverse = false) {
  /** @type {Map<string, {next: string, evidence: string}[]>} */
  const adjacent = new Map()
  for (const { from, to, evidence } of edges) {
    const key = reverse ? to : from
    const neighbors = adjacent.get(key) ?? []
    neighbors.push({ next: reverse ? from : to, evidence })
    adjacent.set(key, neighbors)
  }
  /** @type {Map<string, string[]>} */
  const paths = new Map()
  const queue = [{ key: start, path: [start], proof: '', environment: '' }]
  /** @type {Set<string>} */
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

/** @param {Incident} event @param {Catalog} catalog @param {Map<string, Resource>} nodes */
export function incidentScope(event, catalog, nodes) {
  const { resources } = catalog
  const edges = event.Rule === 'authorization' ? [] : catalog.edges || []
  const incoming = impactPaths(edges.filter(e => !['route-domain', 'tls-domain', 'tls-site'].includes(e.evidence)), event.Key, true)
  const target = nodes.get(event.Key)
  const { context, affected } = websiteSignals(edges, event.Key)
  // Host pressure affects workloads, not every DNS record discovered there.
  // A missing heartbeat only removes confidence in local readings.
  const internal = ['host', 'container', 'systemd', 'database']
  const hostScope = target?.host && (event.Rule === 'offline' || target.kind === 'host')
  if (hostScope && event.Rule !== 'offline') {
    for (const edge of edges) {
      const site = nodes.get(edge.from)
      const upstream = nodes.get(edge.to)
      if (site?.kind === 'site' && upstream?.host === target.host && internal.includes(upstream.kind) &&
          edge.evidence.startsWith('route:')) {
        incoming.set(edge.from, [event.Key,edge.to,edge.from])
      }
    }
  }
  const impacted =
    hostScope
      ? resources.filter(n => n.key !== event.Key &&
          (n.host === target.host && internal.includes(n.kind) || incoming.has(n.key) && event.Rule !== 'offline'))
      : [...new Set([...affected, ...incoming.keys()])].map((k) => nodes.get(k)).filter(n => n !== undefined)
  // A route through a shared proxy implicates the matched sites, not every tenant of the proxy.
  const sharedHops = new Set(edges.filter(e => e.evidence.startsWith('route:') &&
    incoming.get(e.from)?.at(-2) === e.to).map(e => e.from))
  const projects = new Set(target?.projects || [])
  for (const node of impacted) {
    if (node.kind === 'container' && node.projects?.length > 1 && sharedHops.has(node.key)) continue
    for (const project of node.projects || []) projects.add(project)
  }
  return { incoming, target, context, impacted, projects }
}

// This is an investigation order, not a probability. Only follow confirmed routes.
/** @param {Incident} event @param {Catalog} catalog */
export function rankCauses(event, catalog) {
  const target = catalog.resources.find((n) => n.key === event.Key)
  if (!target) return []
  const internal = ['host', 'container', 'systemd', 'database'].includes(target.kind)
  /** @type {Map<string, string[]>} */
  const paths =
    event.Rule === 'authorization' || event.Rule === 'offline' || event.Rule === 'expiry' || event.Rule === 'tls-expiry' ? new Map() : impactPaths(catalog.edges, event.Key)
  paths.set(target.key, [target.key])
  /** @type {Map<string, Incident>} */
  const active = new Map()
  for (const e of catalog.events || []) {
    if (e.Ended || e.Rule === 'authorization' && event.Rule !== 'authorization') continue
    const old = active.get(e.Key)
    if (!old || e.Rule === 'offline' || (old.Rule !== 'offline' && e.Opened < old.Opened)) active.set(e.Key, e)
  }
  const results = []
  for (const node of catalog.resources) {
    const e = active.get(node.key)
    const offline = e?.Rule === 'offline' && node.host === target.host && internal
    const path = paths.get(node.key)
    if (!path && !offline) continue
    if (event.Rule === 'authorization' && node !== target) continue
    const state = node.latest?.State
    if (!e && !['warn', 'bad'].includes(state || '') && node !== target) continue
    const reasons = []
    let score = 0
    if (offline) {
      score += 70
      reasons.push('同机采集中断')
    }
    if (state === 'bad') {
      score += 35
      reasons.push(node.latest?.Text || '检查异常')
    }
    if (state === 'warn') {
      score += 15
      reasons.push(node.latest?.Text || '检查异常')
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
    if (path && path.length > 1) {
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
