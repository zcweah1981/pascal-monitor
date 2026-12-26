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
  // Only device-offline incidents use a narrower impact scope on the same resource.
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
    const scopeKey = (event.Rule === 'offline' ? 'offline:' : 'resource:') + event.Key
    let projects = scopes.get(scopeKey)
    if (!projects) {
      const { target, impacted } = incidentScope(event, catalog, nodes)
      projects = new Set([target, ...impacted].flatMap(n => n?.projects || []))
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
    unknown: monitored.filter(n => !n.latest?.At || n.latest.State === 'unknown').length,
    opened: b?.Opened ?? opened, recovered: b?.Recovered ?? recovered,
    ongoing: b?.Ongoing ?? ongoing, expiry: b?.Expiry ?? expiry,
  }
}

/** @param {string} hash @param {string} space */
export function consoleLink(hash, space) {
  const params = new URLSearchParams(hash.slice(1))
  const page = params.get('page')
  const focus = params.get('id')
  if (space && params.get('space') === space && page && ['projects', 'resources', 'events'].includes(page) &&
      focus && focus.length <= 1024) return { page, focus }
  return { page: 'daily', focus: '' }
}
