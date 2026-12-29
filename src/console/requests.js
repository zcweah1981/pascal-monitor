import { deploymentStage } from './business.js'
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
      else targets.set(host,stage && node.environment && deploymentStage(node.environment) !== stage ? null : node)
    }
  }
  return targets
}

// Response headers can be forwarded by proxies. Require an independent
// exact binding and keep the result separate from confirmed dependencies.
export function observedRoutes(nodes,catalog,project) {
  const targets = platformTargets(nodes,catalog,project)
  const routes = []
  const now = Date.now()/1000
  const stage = project.stage === 'testing' ? 'preview' : 'production'
  const valid = n => n && (n.provider === 'supabase_public' && !n.environment || deploymentStage(n.environment) === stage)
  for (const left of nodes) {
    const sample = left.latest
    if (left.kind !== 'site' || (left.protocol || 'https') !== 'https' || !sample?.At) continue
    const host = left.name.split('/')[0].toLowerCase()
    const source = targets.get(host)
    if (sample.State === 'unknown' || !Number.isFinite(sample.At) || sample.At > now || now - sample.At > 600 || source === null || (source && !valid(source))) continue
    if (source && sample.GatewayKey && source.provider !== 'supabase_public') {
      const gateway = [...targets.values()].find(n => n?.key === sample.GatewayKey)
      const via = ['pages','workers'].includes(source.provider) ? 'cloudflare' : source.provider
      if (gateway?.provider === 'supabase_public' && via === sample.ResponseVia &&
          valid(gateway))
        routes.push({left,right:gateway,type:'响应含 Supabase 网关标记，项目标识匹配 · 请核对转发关系'})
    }
    if (source && sample.Calls) {
      for (const [key,status] of Object.entries(sample.Calls)) {
        const endpoint = nodes.find(n => n.key === key && n.kind === 'site' && (n.protocol || 'https') === 'https')
        if (!endpoint || !Number.isInteger(status) || status < 200 || status > 599) continue
        const [domain,...parts] = endpoint.name.split('/')
        const dest = targets.get(domain.toLowerCase())
        if (!valid(dest) || dest === source) continue
        if (dest.provider === 'supabase_public' && !/^(auth|rest)\/v1\//.test(parts.join('/'))) continue
        routes.push({left,right:endpoint,type:'服务端回报调用 · 下游 HTTP ' + status})
      }
    }
    const rule = left.assertion
    const target = rule?.Contains?.split(' 307 ')[0]
    const dest = target?.startsWith('https://') && URL.canParse(target) ? new URL(target) : null
    const redirect = dest && dest.hostname !== host && [301,307,308].includes(rule.Status) &&
      sample.State === 'ok' && sample.Code === rule.Status
    const right = targets.get(redirect ? dest.hostname : host)
    if (!valid(right) || right.provider === 'supabase_public' && (!redirect || !/^\/(auth|rest)\/v1\//.test(dest.pathname))) continue
    const via = ['pages','workers'].includes(right.provider) ? 'cloudflare' : right.provider
    if (!redirect && (!via || via !== sample.ResponseVia)) continue
    routes.push({left,right,type:redirect ? '实测 HTTPS ' + sample.Code + ' 跳转至 ' + dest.hostname :
      'HTTPS 响应含 ' + via + ' 标记，域名绑定一致'})
  }
  return groupEvidence(routes)
}

// Keep the direction and stable endpoint keys. A binding never upgrades a hint to a confirmed call.
export function groupEvidence(rows) {
  const pairs = new Map()
  for (const {left,right,type} of rows) {
    const id = JSON.stringify([left.key,right.key])
    if (!pairs.has(id)) pairs.set(id,{left,right,reasons:new Set()})
    pairs.get(id).reasons.add(type)
  }
  return [...pairs.values()].map(({left,right,reasons})=>({left,right,type:[...reasons].join(' · ')}))
}

// Accept only a direct HTTP client child of a server span in the same trace.
function serverCalls(batches, now) {
  const spans = new Map()
  for (const batch of batches) for (const scope of batch.scopeSpans)
    for (const span of scope.spans) {
      if (!/^(?!0{32}$)[a-f0-9]{32}$/i.test(span.traceId) || !/^(?!0{16}$)[a-f0-9]{16}$/i.test(span.spanId)) continue
      const key = span.traceId + ':' + span.spanId
      spans.set(key, spans.has(key) ? null : span)
    }
  const calls = []
  const attr = (s, key) => s.attributes?.find(a => a.key === key)?.value
  const str = (s, key) => attr(s,key)?.stringValue
  for (const child of spans.values()) {
    if (![3,'SPAN_KIND_CLIENT'].includes(child?.kind)) continue
    const parent = spans.get(child.traceId + ':' + child.parentSpanId)
    if (![2,'SPAN_KIND_SERVER'].includes(parent?.kind)) continue
    const times = [parent.startTimeUnixNano,child.startTimeUnixNano,child.endTimeUnixNano,parent.endTimeUnixNano]
    if (!times.every(t => typeof t === 'string' && /^\d{19}$/.test(t)) ||
        !times.every((t,i) => !i || t >= times[i-1]) || Number(times[3])/1e6 > now) continue
    const host = str(parent,'server.address'), path = str(parent,'url.path')
    const ref = str(parent,'url.full') || (str(parent,'url.scheme') === 'https' && /^[a-z0-9.-]+$/i.test(host || '') &&
      path?.startsWith('/') && 'https://' + host + path)
    calls.push({ref, url:str(child,'url.full'), status:Number(attr(child,'http.response.status_code')?.intValue),
      at:Math.floor(Number(times[2])/1e6), server:true})
  }
  return calls
}

function browserCalls(entries) {
  const calls = []
  for (const e of entries) {
    const req = e?.request
    if (!['fetch','xhr','document'].includes(e?._resourceType) || req?.method === 'OPTIONS' ||
        !Array.isArray(req?.headers) || e._fromCache || e.response?._fetchedViaServiceWorker) continue
    const ref = req.headers.find(h => String(h?.name).toLowerCase() === 'referer')?.value
    calls.push({ref,url:req.url,status:e.response?.status,at:Date.parse(e.startedDateTime)})
  }
  return calls
}

// Keep the trace local. Never retain URLs, headers, tokens or response bodies.
export function requestPairs(har, nodes, catalog, project, now = Date.now()) {
  const calls = Array.isArray(har?.resourceSpans) ? serverCalls(har.resourceSpans,now) : browserCalls(har.log.entries)
  const targets = platformTargets(nodes,catalog,project)
  const sites = new Map()
  for (const n of nodes) {
    if (n.kind !== 'site' || (n.protocol || 'https') !== 'https') continue
    const key = n.name.replace(/^([^/]+)\/$/,'$1')
    sites.set(key,sites.has(key) ? null : n)
  }
  const matches = new Map()
  for (const {ref,url,status,at,server} of calls) {
    if (!Number.isFinite(at) || at > now || now - at > 86400000 ||
        !Number.isInteger(status) || status < 200 || status > 599 ||
        !ref || !URL.canParse(ref) || !URL.canParse(url)) continue
    const a = new URL(ref), b = new URL(url)
    if ([a,b].some(u => u.protocol !== 'https:' || u.port || u.username || u.password) || a.hostname === b.hostname) continue
    const right = targets.get(b.hostname)
    if (!right || right.provider === 'supabase_public' && !/^\/(auth|rest)\/v1\//.test(b.pathname)) continue
    const source = targets.get(a.hostname)
    if (server && (!source || source === right) || source === null || source?.environment && right.environment && source.environment !== right.environment) continue
    const left = sites.get(a.hostname + (a.pathname === '/' ? '' : a.pathname))
    const endpoint = sites.get(b.hostname + (b.pathname === '/' ? '' : b.pathname))
    if (!left || endpoint === null) continue
    const target = endpoint || right
    const id = JSON.stringify([left.key,target.key])
    const old = matches.get(id)
    if (!old || old.at < at) matches.set(id,{ left, right:target, at, status, server, count: (old?.count || 0) + 1 })
    else old.count++
  }
  return [...matches.values()]
}
