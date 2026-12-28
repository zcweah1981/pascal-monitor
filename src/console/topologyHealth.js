import { coverageLabel } from './briefing.js'
import { incidentScope, rankCauses } from './impact.js'

export function inventoryHint(n, catalog) {
  if (n.checks.length) return null
  if (['site', 'domain', 'certificate'].includes(n.kind)) {
    const check = { site: 'http', domain: 'dns', certificate: 'tls' }[n.kind]
    const peers = catalog.resources.filter(r => r.key !== n.key &&
      r.kind === n.kind && r.name === n.name && r.checks.some(c => c.kind === check) &&
      r.projects.some(t => n.projects.includes(t)))
    if (peers.length === 1) return {
      title: '同项目已有公网检查', peer: peers[0],
      text: '同名入口已从公网检测。请核对协议和路径，公网可达不能证明每台源站都正常。',
    }
  }
  if (n.evidence === 'proxy-routes' || n.projects.length > 1) return {
    title: '共享依赖', text: '先核对承载的项目。相同资源只需检查一次，关联项目可共同查看影响。',
  }
  if (!n.projects.length && n.kind !== 'host') return {
    title: '需核对归属', text: '独立工具可保持仅登记。如属业务依赖，先选择项目再预览检查。',
  }
  return { title: '可核对监控', text: '当前仅保存依赖关系，没有健康检查。请先预览检测范围。' }
}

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
