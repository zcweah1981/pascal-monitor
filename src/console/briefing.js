// @ts-check
/** @import { Catalog, Incident, Resource } from './monitoring' */
/** @typedef {{event: Incident, projects: Set<string>, priority: number}} Candidate */
import { incidentScope } from './impact.js'

/** @param {Incident} event @param {Resource | undefined} resource */
function priority(event, resource) {
  if (event.Rule === 'check' && resource && ['site', 'job'].includes(resource.kind)) return 3
  if (event.Rule === 'expiry' || event.Rule === 'tls-expiry') return 0
  if (event.Rule.startsWith('probe:')) return 1
  return 2
}

/** @param {Candidate} a @param {Candidate} b */
function compare(a, b) {
  return b.priority - a.priority || b.projects.size - a.projects.size ||
    Number(b.event.Phase === 'open') - Number(a.event.Phase === 'open') ||
    a.event.Opened - b.event.Opened || a.event.ID.localeCompare(b.event.ID)
}

/** @param {Catalog} catalog @param {number} now */
export function briefing(catalog, now) {
  const nodes = new Map(catalog.resources.map(n => [n.key, n]))
  /** @type {Map<string, Candidate[]>} */
  const groups = new Map()
  // Loss of synchronization is separate from a confirmed service failure.
  /** @type {Map<string, Set<string>>} */
  const scopes = new Map()
  const since = now - 86400
  let opened = 0, recovered = 0, ongoing = 0, expiry = 0
  for (const event of catalog.events || []) {
    if (event.Opened >= since) opened++
    if (event.Ended) {
      if (event.Phase !== 'disabled' && event.Ended >= since) recovered++
      continue
    }
    if (event.Opened < since) ongoing++
    if (event.Rule === 'expiry' || event.Rule === 'tls-expiry') expiry++
    const scopeKey = (event.Rule === 'offline' || event.Rule === 'authorization' ? event.Rule + ':' : 'resource:') + event.Key
    let projects = scopes.get(scopeKey)
    if (!projects) {
      projects = incidentScope(event, catalog, nodes).projects
      scopes.set(scopeKey, projects)
    }
    const candidate = { event, projects, priority: priority(event, nodes.get(event.Key)) }
    const key = event.Cluster || event.ID
    const members = groups.get(key)
    if (members) members.push(candidate)
    else groups.set(key, [candidate])
  }
  const pending = Array.from(groups.values(), members => ({
    ...members.sort(compare)[0],
    projects: new Set(members.flatMap(m => [...m.projects])),
    count: members.length,
  })).sort(compare)
  const b = catalog.brief
  const monitored = catalog.resources.filter(n => n.checks?.length)
  const covered = new Set(monitored.flatMap(n => n.projects))
  return {
    pending, monitored: monitored.length, covered: covered.size,
    tlsFailures: new Set(monitored.filter(n => n.kind === 'site' && n.latest?.State === 'bad' &&
      n.latest.Text === 'TLS 证书校验失败' && n.latest.At >= now - 300 && n.latest.At <= now)
      .map(n => n.name.split('/')[0].toLowerCase())).size,
    waiting: monitored.filter(n => coverageLabel(n) === '按需等待').length,
    unknown: monitored.filter(n => !n.latest?.At || n.latest.State === 'unknown').length,
    opened: b?.Opened ?? opened, recovered: b?.Recovered ?? recovered,
    ongoing: b?.Ongoing ?? ongoing, expiry: b?.Expiry ?? expiry,
  }
}

/** @param {string} hash @param {string} space */
export function consoleLink(hash, space, role = 'viewer') {
  const params = new URLSearchParams(hash.slice(1))
  const page = params.get('page')
  const focus = params.get('id')
  if (space && params.get('space') === space && params.get('view') === 'list' && page &&
      (['projects', 'resources', 'events', 'discovery', 'devices', 'probes', 'members', 'spaces'].includes(page) ||
       (['owner', 'admin'].includes(role) && ['policy', 'notifications', 'audit'].includes(page)))) {
    return { page, focus: '' }
  }
  if (space && params.get('space') === space && page &&
      (['projects', 'resources', 'events', 'discovery'].includes(page) || (page === 'notifications' && ['owner','admin'].includes(role))) &&
      focus && focus.length <= 1024) return { page, focus }
  return { page: 'daily', focus: '' }
}

/** @param {Resource} n */
export function coverageLabel(n) {
  if (!n.checks.length) return '仅登记'
  const v = n.latest
  if (!v) return '等待首检'
  if (v.State === 'unknown') {
    if (v.Text?.startsWith('检查延迟')) return '检查延迟'
    if (/按需任务/.test(v.Text || '')) return '按需等待'
    if (/未授权|授权失效|访问受限|权限|撤销/.test(v.Text || '')) return '授权受限'
    if (/过期|离线|未上报|采样中断/.test(v.Text || '')) return '读数中断'
    if (n.kind === 'domain' && n.dns?.State === 'ok') return 'DNS 正常 · 到期待核实'
    if (n.kind === 'site' && /未跟随跳转/.test(v.Text || '')) return '跳转待核实'
    if (n.kind === 'platform' && v.Text === '部署中') return '部署中'
    return '状态未知'
  }
  return v.At ? '有检测结果' : '等待首检'
}

// 网站速度参考线不改变检查状态或告警策略。
export const siteSpeed = [500, 1000]
