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
            (event.Rule !== 'offline' || ['host', 'container', 'systemd', 'database'].includes(n.kind)),
        )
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
