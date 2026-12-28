import { coverageLabel } from './briefing.js'
import { incidentScope, rankCauses } from './impact.js'

export function projectHealth(nodes, events) {
  const active = new Map()
  const keys = new Set(nodes.map((n) => n.key))
  for (const e of events || []) {
    if (!e.Ended && keys.has(e.Key) && (!active.has(e.Key) || e.Rule === 'offline')) active.set(e.Key, e)
  }
  const issues = [],
    gaps = [],
    inventory = []
  for (const n of nodes) {
    if (!n.checks.length) inventory.push(n)
    else if (coverageLabel(n) !== '有检测结果') gaps.push(n)
    if (active.has(n.key) || ['bad', 'warn'].includes(n.latest?.State)) issues.push(n)
  }
  return { active, issues, gaps, inventory, checked: nodes.length - inventory.length - gaps.length }
}

export function nodeImpact(node, catalog, event) {
  const index = new Map(catalog.resources.map((n) => [n.key, n]))
  const incident = event || { Key: node.key, Rule: 'check' }
  const { impacted, incoming, projects } = incidentScope(incident, catalog, index)
  const paths = impacted.map((n) => ({
    node: n,
    chain: incoming
      .get(n.key)
      ?.slice()
      .reverse()
      .map((k) => index.get(k)?.name)
      .join(' → '),
  }))
  const causes = event
    ? rankCauses(event, catalog)
        .filter((c) => c.node.key !== node.key)
        .slice(0, 3)
    : []
  return { paths, projects: [...projects], causes }
}
