// Keep the trace local. Never retain URLs, headers, tokens or response bodies.
export function requestPairs(har, nodes, catalog, project, now = Date.now()) {
  if (!Array.isArray(har?.log?.entries)) throw Error()
  const targets = new Map()
  const stage = project.stage === 'testing' ? 'preview' : project.stage ? 'production' : ''
  for (const app of catalog.hosted || []) {
    if (app.Issue || app.Project !== project.id || !app.Snapshot?.ID ||
        !['vercel','railway','pages','workers','supabase_public'].includes(app.Provider)) continue
    const node = nodes.find(n => n.key === '@web/platform/' + app.ID && n.provider === app.Provider)
    if (!node || stage && node.environment && node.environment !== stage) continue
    const names = app.Provider === 'supabase_public' ? [app.Snapshot.ID + '.supabase.co'] : app.Snapshot.Domains || []
    for (const name of names) {
      const host = name.toLowerCase()
      if (targets.has(host) && targets.get(host) !== node) targets.set(host,null)
      else targets.set(host,node)
    }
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
    const sites = nodes.filter(n => n.kind === 'site' && (n.protocol || 'https') === 'https' &&
      n.name.replace(/\/$/,'') === (a.hostname + a.pathname).replace(/\/$/,''))
    if (sites.length !== 1) continue
    const left = sites[0]
    const id = JSON.stringify([left.key,right.key])
    const old = matches.get(id)
    if (!old || old.at < at) matches.set(id,{ left, right, at, status, count: (old?.count || 0) + 1 })
    else old.count++
  }
  return [...matches.values()]
}
