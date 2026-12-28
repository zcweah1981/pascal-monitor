import { assign, check, scopes, visible, edgeIn, project, space } from './model.js'

// Sanitized snapshots only. An upstream deployment identifier is independent of the user's target project.
export const sources = {
  Vercel: [
    '团队访问令牌',
    'Pine Studio · shop-web',
    '生产与预览部署、绑定域名',
    '使用限定团队的令牌，不读取源码和环境变量。',
  ],
  Railway: [
    'Viewer 账户令牌',
    'Shop · orders',
    '服务、环境、部署状态与域名',
    '项目令牌可能有写权限。演示使用 Viewer，仅查询指定项目。',
  ],
  Cloudflare: [
    '账户 API 令牌',
    'example.com · edge',
    'DNS、Workers 和 Pages',
    '区域和 DNS 读取、Workers Scripts 读取、Pages 读取。DNS 记录不能证明部署成功。',
  ],
  Supabase: [
    '管理 API 令牌',
    'Shop · main / sandbox',
    '项目引用、数据库与 REST 服务健康',
    '不读取业务表。管理 API 正常不能证明 SQL 查询或公开接口可用。',
  ],
  VPS: [
    '轻量 Agent 配对',
    'Orion · 生产与测试主机',
    '主机、Compose 标签、代理路由',
    '仅演示已授权的只读快照。不读取口令、日志正文，也不执行维护操作。',
  ],
}
export const providers = Object.keys(sources)
export const keyFor = (env, key) => 'pine-' + (env === '生产' ? 'live' : 'test') + '-' + key
export function catalog(env) {
  const live = env === '生产',
    id = (k) => keyFor(env, k)
  const domain = live ? 'shop.example.com' : 'preview.shop.example.com'
  const api = live ? 'orders.example.com' : 'qa.orders.example.com'
  const ref = live ? 'pine-live' : 'pine-sandbox'
  const web = live ? 'www.shop.example.com' : 'shop-preview.example.com'
  const origin = live ? 'Production' : 'Preview'
  const label = live ? 'production' : 'staging'
  const row = (key, name, type, provider, detail, signal, props = {}) => ({
    id: id(key),
    key,
    name,
    type,
    provider,
    detail,
    signal,
    env,
    upstream: env,
    projects: [],
    state: 'ok',
    ...props,
  })
  const deployed = { released: '09:38' }
  return [
    row('site', domain, '网站', undefined, 'HTTP 200 · 86 ms', '独立公网检查', {
      url: 'https://' + domain,
      ms: 86,
      source: '公网探测',
    }),
    row(
      'edge',
      live ? 'Shop Edge' : 'Shop Pages',
      '托管应用',
      'Cloudflare',
      '部署就绪',
      live ? 'Workers · 当前流量' : 'Pages · Preview',
      { domain, ...deployed },
    ),
    row('front', 'Shop Web', '托管应用', 'Vercel', '部署就绪', origin, {
      platformProject: 'Pine Studio/shop-web',
      domain: web,
      ...deployed,
    }),
    row('api', 'Orders API', '托管应用', 'Railway', '部署就绪', label, {
      platformProject: 'Shop/orders',
      domain: api,
      ...deployed,
    }),
    row('db', live ? 'Shop DB' : 'Sandbox DB', '数据库', 'Supabase', '服务在线', '项目引用 · ' + ref, { ref }),
    row('worker', '订单队列', '容器', 'VPS', '运行中', 'Compose · shop-' + label, {
      host: id('host'),
      cpu: 9,
      memory: 12,
      restarts: 0,
    }),
    row('host', live ? 'Orion-01' : 'Orion-QA', '服务器', 'VPS', 'CPU 24%', 'Agent · ' + label, {
      cpu: 24,
      memory: 52,
      disk: 41,
      rx: 1.1,
      tx: 0.6,
    }),
  ]
}
export const edgeKey = (scope, from, to) => [scope, from, to].join('|')
export const usable = (n) =>
  !!n && visible(n) && !['unknown', 'denied', 'pending', 'offline', 'paused', 'registered'].includes(n.state)
export function propose(s, rows) {
  const result = []
  const add = (a, b, kind, proof) => {
    if (!a || !b || !usable(a) || !usable(b) || (a.upstream && a.upstream !== b.upstream)) return
    for (const scope of scopes(a).filter((k) => scopes(b).includes(k))) {
      const key = edgeKey(scope, a.id, b.id)
      if (s.edges.some((e) => e[0] === a.id && e[1] === b.id && edgeIn(e, scope))) continue
      result.push({ key, scope, from: a.id, to: b.id, kind, proof, ignored: !!s.dismissed?.[key] })
    }
  }
  for (const env of ['生产', '测试']) {
    const get = (k) => rows.find((n) => n.id === keyFor(env, k))
    const edge = get('edge'),
      api = get('api'),
      db = get('db'),
      front = get('front'),
      worker = get('worker'),
      host = get('host')
    for (const app of [front, edge, api].filter(Boolean)) {
      const matches = rows.filter(
        (n) =>
          n.type === '网站' && n.url && new URL(n.url).hostname === app.domain && (!n.upstream || n.upstream === env),
      )
      if (matches.length === 1) add(matches[0], app, '关联', '完整域名一致 · ' + app.domain + '。仅确认域名绑定。')
    }
    if (env === '生产') add(edge, front, '依赖', '同一站点的入口与前端。请核实 Worker 是否转发到此部署。')
    add(front, api, '依赖', '前端与接口位于同一业务环境。请核实前端实际请求的接口。')
    add(api, db, '依赖', '项目归属相同。仅凭服务健康无法判断 API 使用哪个数据库。')
    add(worker, db, '依赖', '同一业务的后台容器。请核实它是否连接该实例。')
    if (worker && worker.host === host?.id) add(worker, host, '承载', 'Agent 快照中此容器的宿主机标识完全匹配。')
  }
  return result
}
export function forget(s, edge, scope) {
  const [a, b] = edge
  s.edges = s.edges.filter((e) => e !== edge)
  if (!edge[2]) {
    const end = s.nodes.find((n) => n.id === b)
    for (const key of scopes(s.nodes.find((n) => n.id === a)))
      if (key !== scope && scopes(end).includes(key)) s.edges.push([a, b, key, edge[3], edge[4]])
  }
  s.dismissed = { ...s.dismissed, [edgeKey(scope, a, b)]: true }
}
export function saveLinks(s, decisions) {
  for (const { key, scope, from, to, kind, proof, action, target } of decisions) {
    if (!['accept', 'ignore'].includes(action)) continue
    s.dismissed = { ...s.dismissed, [key]: action === 'ignore' || !!target }
    if (action === 'ignore') continue
    const b = target || to
    if (!s.edges.some((e) => e[0] === from && e[1] === b && edgeIn(e, scope)))
      s.edges.push([
        from,
        b,
        scope,
        target ? '依赖' : kind,
        target ? '用户纠正并确认' : kind === '依赖' ? '用户核实调用后确认' : proof,
      ])
  }
}
export function authorize(s, provider, enabled, range = '生产与测试') {
  s.access = { ...s.access, [provider]: range }
  s.grants = { ...s.grants, [provider]: enabled }
  for (const n of s.nodes.filter((n) => n.upstream && n.provider === provider && visible(n))) {
    const canRead = enabled && (range === '生产与测试' || range === n.upstream)
    if (!canRead && n.state !== 'denied') {
      n.priorState = n.state
      n.state = 'denied'
    }
    if (canRead && n.state === 'denied') {
      n.state = ['paused', 'registered', 'unknown'].includes(n.priorState) ? n.priorState : 'pending'
      delete n.priorState
    }
  }
}
export const allowed = (s, name, env) =>
  s.grants?.[name] && (!s.access?.[name] || s.access[name] === '生产与测试' || s.access[name] === env)
export function discover(s, env) {
  const rows = catalog(env).filter((n) => allowed(s, n.provider || 'Cloudflare', env))
  // Only reuse the exact public endpoint. Retain ambiguity for review instead of creating another check.
  const roots = rows.filter((n) => n.domain).map((n) => 'https://' + n.domain + '/')
  const existing = s.nodes.filter(
    (n) =>
      n.type === '网站' &&
      n.url &&
      visible(n) &&
      scopes(n).some((k) => k.endsWith('/' + env)) &&
      roots.includes(new URL(n.url).href),
  )
  return [
    ...existing,
    ...rows.filter((n) => !n.url || !existing.some((x) => new URL(x.url).href === new URL(n.url).href)),
  ]
}
export function recommend(s, inputs) {
  const urls = inputs.map((n) => (n.url ? new URL(n.url).hostname : n.domain)).filter(Boolean)
  const matches = s.nodes.filter(
    (n) =>
      usable(n) &&
      (inputs.some(
        (x) =>
          x.id === n.id || (x.platformProject && n.provider === x.provider && n.platformProject === x.platformProject),
      ) ||
        (n.type === '域名' && urls.includes(n.name)) ||
        (n.type === '网站' && n.url && urls.includes(new URL(n.url).hostname))),
  )
  return [...new Set(matches.flatMap((n) => n.projects))]
}
export function commitPlan(s, projects, rows, decisions) {
  for (const row of rows) {
    for (const key of scopes(row)) {
      const pid = key.split('/')[0],
        env = key.slice(pid.length + 1)
      let p = s.projects.find((p) => p.id === pid)
      if (!p) {
        p = { ...project(pid, projects.find((x) => x.id === pid).name), envs: [] }
        s.projects.push(p)
      }
      if (!p.envs.includes(env)) p.envs.push(env)
    }
    if (!s.nodes.some((n) => n.id === row.id)) s.nodes.push({ ...row, state: 'pending' })
  }
  saveLinks(s, decisions)
}
export function sampleBridge(failure = false) {
  const s = space('松果工作室', true)
  const p = project('shop', '星桥商城')
  for (const provider of providers) authorize(s, provider, true)
  for (const env of ['生产', '测试']) {
    const rows = catalog(env).map((n) => assign(n, [p.id + '/' + env]))
    commitPlan(
      s,
      [p],
      rows,
      propose(s, rows).map((x) => ({ ...x, action: 'accept' })),
    )
  }
  for (const n of s.nodes) n.state = 'ok'
  s.channels.push({ name: 'Webhook', enabled: true })
  if (failure)
    check(
      s,
      s.nodes.find((n) => n.id === keyFor('生产', 'db')),
      false,
    )
  return s
}
