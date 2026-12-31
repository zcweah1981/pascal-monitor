import { projectReadings, siteReading } from './projectHealth.js'
import { containerDepth } from './checkAdvice.js'
import { coverageLabel } from './briefing.js'
import { incidentScope, rankCauses } from './impact.js'

export function inventoryHint(n, catalog) {
  if (n.checks.length) return null
  if (['site', 'domain', 'certificate'].includes(n.kind)) {
    const check = { site: 'http', domain: 'dns', certificate: 'tls' }[n.kind]
    const peers = catalog.resources.filter(r => r.key !== n.key &&
      r.kind === n.kind && r.name === n.name && r.checks.some(c => c.kind === check) &&
      (n.kind !== 'site' || ((r.protocol || 'https') === (n.protocol || 'https') &&
        n.projects.every(t=>r.projects.includes(t)))) &&
      r.projects.some(t => n.projects.includes(t)))
    if (peers.length === 1) return {
      title: '同项目已有公网检查', peer: peers[0],
      text: (peers[0].assertion ? '公网检查另有响应要求。' : '') + '仅复用相同目标的公网结果，不代表各台源站内部健康。',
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

// Keep ownership separate from technical proximity. Only join the two
// halves of a proxy route when they share the very same proof.
export function coverageMap(catalog) {
  const nodes = new Map(catalog.resources.map(n => [n.key,n]))
  const links = new Map()
  const domains = new Map()
  for (const e of catalog.edges || []) {
    if (e.evidence === 'route-domain') domains.set(e.to, nodes.get(e.from))
    if (!e.evidence.startsWith('route:')) continue
    if (!links.has(e.from)) links.set(e.from, [])
    links.get(e.from).push(e)
  }
  const routes = new Map()
  const entries = new Map()
  for (const site of nodes.values()) {
    if (site.kind !== 'site') continue
    for (const edge of links.get(site.key) || []) {
      const via = nodes.get(edge.to)
      if (!via || via.host !== site.host) continue
      const next = (links.get(via.key) || []).filter(e => e.evidence === edge.evidence)
      const app = next.length === 1 ? nodes.get(next[0].to) : via
      if (!app || app.host !== site.host || next.length > 1 || app.evidence === 'proxy-routes') continue
      for (const key of new Set([via.key, app.key])) {
        if (!entries.has(key)) entries.set(key, new Set())
        entries.get(key).add(site)
      }
      const domain = domains.get(site.key)
      const route = [domain?.host === site.host && domain, site, app].filter(Boolean)
      for (const n of route) {
        // Do not pick an arbitrary entry when multiple paths converge.
        routes.set(n.key, routes.has(n.key) ? null : route)
      }
    }
  }
  const map = new Map()
  for (const n of nodes.values()) {
    const label = coverageLabel(n)
    const hint = inventoryHint(n,catalog)
    const route = routes.get(n.key)
    let group = '监控盲区'
    if (n.firstPending || label === '有检测结果' || label === '按需等待') group = label
    else if (hint?.peer) {
      if (coverageLabel(hint.peer) === '有检测结果') group = '可复用检查'
      else hint.text = '已有同类检查，但当前没有有效结果。先排查原检查，避免重复开启。'
    } else if (hint && !n.projects.length && n.evidence !== 'proxy-routes') {
      if (route || n.kind === 'site' || n.kind === 'domain' || n.kind === 'certificate') {
        hint.title = '入口未监控'
        hint.text = '已登记入口，尚未检查此环节。先核对公开范围和项目归属，管理页面不要直接作为探测目标。'
      } else if (n.kind !== 'host') {
        group = '待定范围'
        hint.text = '没有已确认的项目依赖。工具可保持仅登记，同机或同组不能证明被项目使用。'
      }
    }
    const depth = group==='有检测结果' && ['container','database'].includes(n.kind) ? containerDepth(n,catalog) : undefined
    map.set(n.key,{label,group,hint,route,depth,entries:[...(entries.get(n.key) || [])]})
  }
  return map
}

export function projectEffects(node, catalog, event) {
  const index = new Map(catalog.resources.map(n => [n.key,n]))
  const { impacted, projects, incoming, entries:sites } = incidentScope(event || {Key:node.key,Rule:'check'},catalog,index)
  return [...projects].map(title => {
    const entries = sites.filter(n => n.projects.includes(title))
    const bad = entries.find(n=>n.checks.length && n.latest?.State==='bad')
    const external = entries.find(n=>n.vantages?.some(v=>v.State==='online' && v.Latest?.State==='bad'))
    const risk = entries.find(n=>n.checks.length && n.latest?.State==='warn')
    const missing = entries.find(n=>!n.checks.length || !n.latest?.At || n.latest.State!=='ok')
    const {slowest,status:reading} = projectReadings(entries)
    const slow = reading==='访问偏慢' && slowest
    const status = !entries.length ? '暂无关联入口' : bad ? '关联入口异常' : external ? '外部探测异常'
      : risk ? '关联入口有风险' : missing ? '入口读数不足' : slow ? '可访问 · '+siteReading(slow) : '关联入口正常'
    const entry = bad || external || risk || missing || slow || entries[0]
    const focus = (event?.Rule !== 'offline' && entry) || [node,...impacted].find(n => n.projects.includes(title))
    const path = incoming.get(focus?.key)
    const chain = path ? path.slice().reverse().map(k=>index.get(k)?.name).join(' → ')
      : focus && focus!==node && focus===entry ? node.name+' → '+entry.name : focus?.name
    const independent = !entries.length && catalog.resources.filter(n=>n.kind==='site' && n.projects.includes(title) && n.checks.length)
    const separate = independent.length ? projectReadings(independent).status : ''
    return { title, status, separate, key: focus?.key, chain:chain || focus?.name, count:entries.length }
  })
}

export function projectHealth(nodes, events) {
  const active = new Map()
  const keys = new Set(nodes.map((n) => n.key))
  for (const e of events || []) {
    if (!e.Ended && keys.has(e.Key) && (!active.has(e.Key) || e.Rule === 'offline')) active.set(e.Key, e)
  }
  const issues = [],
    waiting = [],
    gaps = [],
    inventory = []
  for (const n of nodes) {
    if (!n.checks.length) inventory.push(n)
    else if (n.firstPending || coverageLabel(n) === '按需等待') waiting.push(n)
    else if (coverageLabel(n) !== '有检测结果') gaps.push(n)
    if (active.has(n.key) || ['bad', 'warn'].includes(n.latest?.State)) issues.push(n)
  }
  return { active, issues, gaps, inventory, waiting, checked: nodes.length - waiting.length - inventory.length - gaps.length }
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
