function platformTargets(nodes,catalog,project) {
  const targets = new Map()
  const stage = project.stage === 'testing' ? 'preview' : project.stage ? 'production' : ''
  for (const app of catalog.hosted || []) {
    if (app.Issue || app.Project !== project.id || !app.Snapshot?.ID ||
        !['vercel','railway','pages','workers','supabase_public'].includes(app.Provider)) continue
    const node = nodes.find(n => n.key === '@web/platform/' + app.ID && n.provider === app.Provider)
    if (!node) continue
    const names = app.Provider === 'supabase_public' ? [app.Snapshot.ID + '.supabase.co'] : app.Snapshot.Domains || []
    for (const name of names) {
      const host = name.toLowerCase()
      if (targets.has(host) && targets.get(host) !== node) targets.set(host,null)
      else targets.set(host,stage && node.environment && node.environment !== stage ? null : node)
    }
  }
  return targets
}

// Response headers can be forwarded by proxies. Require an independent
// exact binding and keep the result separate from confirmed dependencies.
export function observedRoutes(nodes,catalog,project) {
  const targets = platformTargets(nodes,catalog,project)
  const routes = []
  for (const left of nodes) {
    const sample = left.latest
    if (left.kind !== 'site' || (left.protocol || 'https') !== 'https' || !sample?.At) continue
    const host = left.name.split('/')[0].toLowerCase()
    const rule = left.assertion
    const target = rule?.Contains?.split(' 307 ')[0]
    const dest = target?.startsWith('https://') && URL.canParse(target) ? new URL(target) : null
    const redirect = dest && dest.hostname !== host && [301,307,308].includes(rule.Status) &&
      sample.State === 'ok' && sample.Code === rule.Status
    const right = targets.get(redirect ? dest.hostname : host)
    if (!right || right.provider === 'supabase_public' && (!redirect || !/^\/(auth|rest)\/v1\//.test(dest.pathname))) continue
    const via = ['pages','workers'].includes(right.provider) ? 'cloudflare' : right.provider
    if (!redirect && (!via || via !== sample.ResponseVia)) continue
    routes.push({left,right,type:redirect ? '实测 HTTPS ' + sample.Code + ' 跳转至 ' + dest.hostname :
      'HTTPS 响应含 ' + via + ' 标记，域名绑定一致'})
  }
  return routes
}

// Keep the trace local. Never retain URLs, headers, tokens or response bodies.
export function requestPairs(har, nodes, catalog, project, now = Date.now()) {
  if (!Array.isArray(har?.log?.entries)) throw Error()
  const targets = platformTargets(nodes,catalog,project)
  const sites = new Map()
  for (const n of nodes) {
    if (n.kind !== 'site' || (n.protocol || 'https') !== 'https') continue
    const key = n.name.replace(/^([^/]+)\/$/,'$1')
    sites.set(key,sites.has(key) ? null : n)
  }
  const matches = new Map()
  for (const e of har.log.entries) {
    const req = e?.request
    const status = e?.response?.status
    const at = Date.parse(e?.startedDateTime)
    if (!Number.isFinite(at) || at > now || now - at > 86400000 ||
        !['fetch','xhr','document'].includes(e?._resourceType) || req?.method === 'OPTIONS' ||
        !Number.isInteger(status) || status < 200 || status > 599 || !Array.isArray(req?.headers) ||
        e._fromCache || e.response._fetchedViaServiceWorker) continue
    const ref = req.headers.find(h => String(h?.name).toLowerCase() === 'referer')?.value
    if (!ref || !URL.canParse(ref) || !URL.canParse(req.url)) continue
    const a = new URL(ref), b = new URL(req.url)
    if ([a,b].some(u => u.protocol !== 'https:' || u.port || u.username || u.password) || a.hostname === b.hostname) continue
    const right = targets.get(b.hostname)
    if (!right || right.provider === 'supabase_public' && !/^\/(auth|rest)\/v1\//.test(b.pathname)) continue
    const source = targets.get(a.hostname)
    if (source === null || source?.environment && right.environment && source.environment !== right.environment) continue
    const left = sites.get(a.hostname + (a.pathname === '/' ? '' : a.pathname))
    const endpoint = sites.get(b.hostname + (b.pathname === '/' ? '' : b.pathname))
    if (!left || endpoint === null) continue
    const target = endpoint || right
    const id = JSON.stringify([left.key,target.key])
    const old = matches.get(id)
    if (!old || old.at < at) matches.set(id,{ left, right:target, at, status, count: (old?.count || 0) + 1 })
    else old.count++
  }
  return [...matches.values()]
}
