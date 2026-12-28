// Only the offline prototype imports this scenario. No connection or account secrets.
export const uid = () => crypto.randomUUID()
export const levels = {
  ok: '正常',
  late: '任务未上报',
  down: '检查异常',
  pending: '待验证',
  paused: '已暂停',
  archived: '已归档',
  removed: '已移除',
  registered: '仅登记',
  denied: '授权失效',
  offline: '已离线',
  unknown: '状态未知',
}
export const tabs = { map: '拓扑图', list: '资源明细', perf: '性能趋势', incidents: '事件记录' }
export const groups = {
  全部资源: [],
  域名: ['域名'],
  'SSL 证书': ['证书'],
  网站与接口: ['网站', '接口'],
  服务器与设备: ['服务器'],
  容器与服务: ['容器', '系统服务'],
  托管应用: ['托管应用'],
  数据库与缓存: ['数据库', '缓存'],
  '任务与 AI': ['任务'],
  外部探针: ['外部探针'],
}
export const groupFor = (n) => Object.keys(groups).find((g) => groups[g].includes(n?.type)) || '全部资源'
export const isIssue = (n) => ['late', 'down', 'denied', 'offline'].includes(n.state)
export const visible = (n) => !n.pairing && !['archived', 'removed'].includes(n.state)
export const active = (n) => visible(n) && !['paused', 'registered', 'denied'].includes(n.state)
// A binding is a project/environment pair. Never infer the Cartesian product of two lists.
export const scopes = (n) => n.scopes ?? (n.projects || n.scopeIds || []).map((id) => id + '/' + n.env)
export const splitScope = (key) =>
  !key.includes('/') ? [key] : [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)]
export const environments = (n) => [...new Set(scopes(n).map((k) => splitScope(k)[1]))]
export const envLabel = (n) => environments(n).join(' / ') || n.env
export function assign(n, keys) {
  n.scopes = [...new Set(keys)]
  n.projects = [...new Set(n.scopes.map((k) => splitScope(k)[0]))]
  n.env = environments(n)[0] || n.env
  return n
}
export const belongs = (n, id, env) =>
  scopes(n).some((k) => {
    const [pid, e] = splitScope(k)
    return (!id || id === pid) && (!env || env === e)
  })
export function scopeName(s, key) {
  const [id, env] = splitScope(key)
  return (s.projects.find((p) => p.id === id)?.name || '未归类') + ' · ' + env
}
export const groupNodes = (space, id, env) => space.nodes.filter((n) => visible(n) && belongs(n, id, env))
export const health = (nodes) =>
  nodes.find(isIssue)?.state ||
  (nodes.some((n) => n.state === 'unknown')
    ? 'unknown'
    : nodes.some((n) => n.state === 'pending')
      ? 'pending'
      : nodes.some(active)
        ? 'ok'
        : nodes.some((a) => a.state === 'registered')
          ? 'registered'
          : nodes.length
            ? 'paused'
            : 'empty')
export function resource(id, name, type, p, detail, props = {}) {
  return { id, name, type, projects: Array.isArray(p) ? p : [p], env: '生产', detail, state: 'ok', ...props }
}
export function project(id, name) {
  return { id, name, envs: ['生产'] }
}
export function space(name, empty = false) {
  const projects = ['拾光周报', 'Pascal Monitor', 'AgencyScope', 'ThreadWiser', '山海图库'].map((x, i) =>
    project(['weekly', 'pascal', 'agency', 'thread', 'gallery'][i], x),
  )
  projects[2].envs.push('测试')
  const nodes = [
    resource('domain', 'weekly.example.com', '域名', 'weekly', '解析正常 · 还有 126 天到期'),
    resource('web', 'Vercel', '网站', 'weekly', 'HTTP 200 · 82 ms', {
      url: 'https://weekly.example.com',
      provider: 'Vercel',
    }),
    resource('api', 'Railway', '接口', 'weekly', 'HTTP 200 · 94 ms', { provider: 'Railway' }),
    resource('db', 'Supabase', '数据库', ['weekly', 'thread'], '查询正常 · 12 ms', { provider: 'Supabase' }),
    resource('job', '周报任务', '任务', 'weekly', '上次收到任务消息是 09:30。', { state: 'late', source: 'n8n' }),
    resource('sign', 'SIGN', '服务器', 'pascal', 'CPU 18% · 内存 42%'),
    resource('console', '控制台', '容器', 'pascal', '已运行 12 天', { host: 'sign' }),
    resource('site', 'monitor.example.com', '网站', 'pascal', 'HTTP 200 · 59 ms'),
    resource('cert', 'monitor.example.com', '证书', 'pascal', '还剩 69 天'),
    resource('gallery-cert', 'gallery.example.com', '证书', 'gallery', '还剩 26 天'),
    resource('east', '华东节点', '服务器', ['agency', 'thread'], 'CPU 26% · 内存 57%'),
    resource('agencyweb', 'AgencyScope API', '接口', 'agency', 'HTTP 200 · 116 ms'),
    resource('preview', '预览站', '网站', 'agency', 'HTTP 200 · 88 ms', { env: '测试' }),
    resource('cache', 'Redis', '缓存', ['agency', 'thread'], '连接正常 · 3 ms', { host: 'east' }),
    resource('threadweb', 'ThreadWiser', '网站', 'thread', 'HTTP 200 · 91 ms'),
    resource('threadjob', '关键词提醒', '任务', 'thread', '接收端已确认', { source: 'Hermes Agent' }),
    resource('library', 'gallery.example.com', '网站', 'gallery', 'HTTP 200 · 78 ms'),
    resource('cdn', 'Cloudflare DNS', '域名', 'gallery', '解析正常', { provider: 'Cloudflare' }),
    resource('images', '图片服务', '系统服务', 'gallery', '进程在线', { state: 'registered' }),
  ]
  nodes.push(
    resource('north', '华北节点', '服务器', 'gallery', 'CPU 12% · 内存 38%'),
    resource('stage', '测试节点', '服务器', 'agency', 'CPU 8% · 内存 21%', { env: '测试' }),
    resource('media', 'gallery-web', '容器', 'gallery', '已运行 7 天', { host: 'north' }),
    resource('worker', 'report-worker', '容器', 'thread', '已运行 23 天', { host: 'east' }),
    resource('gateway', 'agency-api', '容器', 'agency', '已运行 4 天', { host: 'east' }),
    resource('release', 'Weekly Web', '托管应用', 'weekly', '部署就绪', {
      provider: 'Vercel',
      domain: 'weekly.example.com',
      released: '08:45',
    }),
    resource('backend', 'Weekly API', '托管应用', 'weekly', '部署就绪', { provider: 'Railway', released: '08:38' }),
    resource('pages', 'Gallery Pages', '托管应用', 'gallery', '部署就绪', {
      provider: 'Cloudflare',
      domain: 'gallery.example.com',
      released: '昨天 19:28',
    }),
  )
  for (const n of nodes) Object.assign(n, examples[n.id])
  const edges = [
    ['web', 'release'],
    ['api', 'backend'],
    ['library', 'pages'],
    ['library', 'media'],
    ['media', 'north'],
    ['preview', 'stage'],
    ['threadjob', 'worker'],
    ['worker', 'east'],
    ['gateway', 'east'],
    ['cache', 'east'],
    ['agencyweb', 'gateway'],
    ['domain', 'web'],
    ['web', 'api'],
    ['api', 'db'],
    ['api', 'job'],
    ['site', 'cert'],
    ['site', 'console'],
    ['console', 'sign'],
    ['agencyweb', 'cache'],
    ['threadweb', 'db'],
    ['threadweb', 'cache'],
    ['threadweb', 'threadjob'],
    ['cdn', 'library'],
    ['library', 'images'],
    ['library', 'gallery-cert'],
  ]
  const events = [
    {
      id: 'notice',
      node: 'job',
      title: '周报任务已 12 分钟没有上报',
      at: '09:42',
      phase: '待处理',
      scopeIds: ['weekly'],
      env: '生产',
      scope: '拾光周报',
      proof: '最近上报 09:30，网页检查返回 HTTP 200。',
      names: ['域名', 'Vercel', 'Railway', 'Supabase', '周报任务'],
    },
    {
      id: 'history',
      node: 'site',
      title: '控制台访问超时',
      at: '08:22',
      phase: '已恢复',
      ended: '08:26',
      scopeIds: ['pascal'],
      env: '生产',
      scope: 'Pascal Monitor',
      proof: '入口连续两次超时，随后三次检查通过。',
      names: ['网站', '证书', '控制台', 'SIGN'],
    },
    {
      id: 'slow',
      node: 'agencyweb',
      title: 'API 响应超时',
      at: '09:16',
      ended: '09:22',
      phase: '已恢复',
      scopeIds: ['agency'],
      env: '生产',
      scope: 'AgencyScope',
      proof: '09:14 容器 CPU 升至 96%，09:16 接口请求超时。Redis 仍能响应。时间接近不能证明因果。',
      names: ['AgencyScope API', 'agency-api', '华东节点', 'Redis'],
    },
    {
      id: 'preflight',
      node: 'preview',
      title: '预览站返回 503',
      at: '09:04',
      ended: '09:08',
      phase: '已恢复',
      scopeIds: ['agency'],
      env: '测试',
      scope: 'AgencyScope',
      proof: '预览站返回 503，测试节点仍在上报。09:08 复测通过。',
      names: ['预览站', '测试节点'],
    },
  ]
  for (const e of events) e.frames = demoFrames({ nodes, edges }, e)
  return {
    id: uid(),
    name,
    projects: empty ? [] : projects,
    nodes: empty ? [] : nodes,
    edges: empty ? [] : edges,
    events: empty ? [] : events,
    probes: empty ? [] : [{ id: 'west', name: '美西节点', target: 'site', ms: 127 }],
    members: [{ name: 'admin', role: '所有者', state: '已加入' }],
    logs: [],
    tasks: [],
    windows: [],
    channels: empty
      ? []
      : [
          { name: 'Webhook', enabled: true },
          { name: 'Telegram', enabled: true },
        ],
    deliveries: empty
      ? []
      : ['Webhook', 'Telegram'].map((name) => ({
          name,
          at: '09:42',
          subject: '周报任务已 12 分钟没有上报',
          status: name === 'Webhook' ? '接收端已确认' : '渠道已接受',
        })),
    policy: { interval: '1 分钟', failure: '3 次', recovery: '2 次', retention: '30 天' },
  }
}
export function describe(n) {
  if (!n) return ['还没有监控数据。', '先添加网站或服务器。']
  switch (n.state) {
    case 'late':
      return ['周报可能延迟，发送结果还不能确认。', '检查任务进程和网络连接。']
    case 'unknown':
      return ['没有近期采样，无法判断健康状态。', '请到服务器与设备核对连接和授权。']
    case 'offline':
      return ['主机停止上报，公网访问结果仍独立判断。', '检查 Agent 和主机网络。']
    case 'down':
      if (n.upstream && n.provider === 'Supabase')
        return ['管理 API 报告数据库服务异常。', '核对平台健康和独立公网检查，再排查使用方。']
      if (n.type === '托管应用') return ['最近部署失败，公网入口另行检测。', '核对发布记录与正在提供服务的版本。']
      return ['检测没有通过，使用此资源的服务可能受影响。', '核对最近的响应和依赖关系。']
    case 'pending':
      return ['还没有收到首次读数。', '完成首次检查后再判断。']
    case 'denied':
      return ['平台配置无法同步，之前的检查结果已过期。', '重新授权后再检查。']
    case 'registered':
      return ['只登记了归属，尚未设置检查。', '开启监控后再进行首次检查。']
    case 'removed':
      return ['已解除项目归属，仅保留历史。', '由所有者重新发现并确认纳管。']
    case 'paused':
    case 'archived':
      return ['已停止检查，历史记录保留。', '恢复监控后重新检测。']
    default:
      return [n.detail, '最近检查通过，暂无需处理。']
  }
}
export function website(input, pid, env) {
  let u
  try {
    u = new URL(input.includes('://') ? input : 'https://' + input)
  } catch {
    return []
  }
  if (
    !['http:', 'https:'].includes(u.protocol) ||
    !u.hostname.includes('.') ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    return []
  return [
    resource(uid(), u.hostname, '域名', pid, '解析正常'),
    resource(uid(), u.hostname + u.pathname, '网站', pid, 'HTTP 200 · 86 ms', { url: u.href }),
    ...(u.protocol === 'https:' ? [resource(uid(), u.hostname, '证书', pid, '还有 64 天到期')] : []),
  ].map((n) => ({ ...n, env }))
}
// Preserve the observed graph at the time of the event, including nodes later archived or moved.
export function capture(s, event, at, label) {
  const nodes = s.nodes.filter(
    (n) =>
      (visible(n) && scopes(n).some((k) => scopes(event).includes(k))) ||
      (visible(n) && n.id === event.node && !scopes(event).length),
  )
  const ids = new Set(nodes.map((n) => n.id))
  return {
    at,
    label,
    nodes: nodes.map((n) => {
      const { id, type, name, state, detail, env, upstream, host, provider, source, cpu, memory, ms, days, run } = n
      return assign(
        {
          id,
          type,
          name,
          state,
          detail: state === 'ok' || state === 'late' ? detail : describe(n)[0],
          env,
          upstream,
          host,
          provider,
          source,
          cpu,
          memory,
          ms,
          days,
          run: run && { ...run },
        },
        scopes(n).filter((k) => scopes(event).includes(k)),
      )
    }),
    edges: s.edges
      .filter(([a, b, k]) => ids.has(a) && ids.has(b) && (!k || scopes(event).includes(k)))
      .map((e) => [...e]),
  }
}
export function projectEvents(s, pid, env) {
  return s.events.filter((e) =>
    e.scopeIds ? belongs(e, pid, env) : e.env === env && groupNodes(s, pid, env).some((n) => n.id === e.node),
  )
}
// Use only the saved observations in this event, not today's measurements.
export function eventComparison(event, nodes) {
  const at = event.frames.find((f) => f.at === event.at)
  if (!at) return []
  const findings = []
  for (const n of nodes) {
    const cpu = ['服务器', '容器'].includes(n.type)
    const points = event.frames
      .filter((f) => f.at <= event.at)
      .map((f) => ({ at: f.at, value: metric(f.nodes.find((a) => a.id === n.id) || {}) }))
      .filter((p) => p.value != null)
    if (points.length < 2) continue
    const peak = points.reduce((a, b) => (b.value > a.value ? b : a))
    const start = points[0].value
    const current = points.at(-1)
    if (peak.value > start && (cpu ? peak.value - start >= 20 : peak.value >= 2 * start && peak.value - start >= 50))
      findings.push({
        at: peak.at,
        text: n.name + (cpu ? ' CPU ' : ' 响应 ') + start + ' → ' + peak.value + (cpu ? '%' : ' ms'),
      })
    else if (!cpu && current.at === event.at && current.value === start)
      findings.push({ at: current.at, text: n.name + ' 仍为 ' + current.value + ' ms' })
  }
  return findings.sort((a, b) => a.at.localeCompare(b.at))
}
export function snapshot(frame, pid, env) {
  const nodes = groupNodes(frame, pid, env)
  return {
    nodes,
    edges: frame.edges.filter(
      (edge) =>
        (!edge[2] || edge[2] === pid + '/' + env) && edge.slice(0, 2).every((id) => nodes.some((n) => n.id === id)),
    ),
  }
}
function demoFrames(s, e) {
  const frame = (at, label, changes = {}) => {
    const f = capture(s, e, at, label)
    for (const n of f.nodes) Object.assign(n, changes[n.id])
    return f
  }
  if (e.id === 'slow')
    return [
      ['09:10', '故障前', 110, 13, 24, 3],
      ['09:14', '容器负载升高', 850, 96, 81, 4],
      ['09:16', '接口超时', null, 94, 83, 3],
      ['09:19', '响应恢复中', 720, 56, 49, 4],
      ['09:22', '复测通过', 128, 17, 29, 3],
    ].map(([t, label, ms, cpu, host, cache]) =>
      frame(t, label, {
        agencyweb: {
          ms,
          state: ms == null ? 'down' : 'ok',
          detail: ms == null ? '请求超时，未收到响应' : 'HTTP 200 · ' + ms + ' ms',
        },
        gateway: { cpu, detail: 'CPU ' + cpu + '%' },
        east: { cpu: host, detail: 'CPU ' + host + '%' },
        cache: { ms: cache, detail: '连接正常 · ' + cache + ' ms' },
      }),
    )
  if (e.id === 'notice')
    return [
      frame('09:30', '收到心跳', { job: { state: 'pending', detail: '已收到心跳，尚无执行结果' } }),
      frame(e.at, '错过截止时间'),
    ]
  return [
    frame(e.at, e.id === 'history' ? '访问超时' : '预览站异常', {
      [e.node]: { state: 'down', detail: e.id === 'history' ? '未收到响应' : 'HTTP 503' },
    }),
    frame(e.ended, '复测通过'),
  ]
}
export function deliver(s, subject, event) {
  s.deliveries.unshift(
    ...s.channels
      .filter((c) => c.enabled)
      .map((c) => ({
        name: c.name,
        subject: event.affected?.length ? subject + ' · ' + event.affected.join('、') : subject,
        eventId: event.id,
        status: c.name === 'Webhook' ? '接收端已确认' : '渠道已接受',
        at: subject.startsWith('已恢复') ? '09:43' : '09:42',
      })),
  )
}
export function disconnect(s, n) {
  for (const a of s.nodes)
    if (a.host === n.id && !['网站', '证书', '域名'].includes(a.type) && ['ok', 'pending'].includes(a.state))
      a.state = 'unknown'
}
export function check(s, n, ok = true) {
  if (n.type === '服务器') {
    if (!ok) disconnect(s, n)
    else for (const a of s.nodes) if (a.host === n.id && a.state === 'unknown') a.state = 'pending'
  }
  const e = s.events.find((e) => e.node === n.id && !e.ended)
  n.state = ok ? 'ok' : n.type === '服务器' ? 'offline' : 'down'
  if (n.type === '任务') {
    n.run = ok
      ? { deadline: n.run?.deadline, start: '09:42', duration: 18, result: '任务已完成', receipt: '接收端已确认' }
      : { start: '09:42', result: '执行失败' }
    n.detail = ok ? '已收到任务结果和独立收件回执' : '执行失败'
  }
  if (e && ok) {
    e.ended = '09:43'
    e.phase = '已恢复'
    if (e.frames) e.frames.push(capture(s, e, e.ended, '复测通过'))
    if (!e.muted && !e.suppression) deliver(s, '已恢复 · ' + e.title, e)
  }
  if (!ok && !e) {
    const scope = s.projects
      .filter((p) => n.projects.includes(p.id))
      .map((p) => p.name)
      .join('、')
    const title = n.name + ' · ' + levels[n.state]
    const rule = policyFor(s, n)
    const maintenance = s.windows.some((w) => w.target === n.id || w.target === 'all')
    const suppression = maintenance
      ? '维护期间，仅记录事件'
      : rule.notify === '仅记录'
        ? '按策略仅记录，不发送通知'
        : !s.channels.some((c) => c.enabled)
          ? '未启用渠道，仅记录事件'
          : ''
    s.events.unshift({
      id: uid(),
      node: n.id,
      title,
      at: '09:42',
      phase: '待处理',
      scope,
      scopeIds: n.projects.slice(),
      env: n.env,
      scopes: [...scopes(n)],
      affected: scopes(n).map((k) => scopeName(s, k)),
      rule,
      suppression,
      muted: !!suppression,
      proof: n.upstream
        ? describe(n)[0]
        : n.type === '托管应用'
          ? '平台报告部署失败，公网访问结果单独判断。'
          : '连续检查失败，具体原因仍需核对。',
      names: s.nodes.filter((x) => visible(x) && scopes(x).some((k) => scopes(n).includes(k))).map((x) => x.name),
    })
    const event = s.events[0]
    event.frames = [capture(s, event, event.at, '检查异常')]
    if (n.upstream) {
      const first = event.frames[0]
      event.paths = scopes(n).map((scope) => {
        const graph = snapshot(first, ...splitScope(scope))
        const paths = impact(graph.nodes, graph.edges, n.id)
        return {
          name: scopeName(s, scope),
          users: paths.map((path) => graph.nodes.find((x) => x.id === path[0]).name),
          entry: graph.nodes.find((x) => x.type === '网站')?.detail,
        }
      })
    }
    if (!suppression) deliver(s, title, event)
  }
}
export function archive(s, a, remove = false) {
  if (a.type === '服务器') disconnect(s, a)
  a.state = remove ? 'removed' : 'archived'
  s.edges = s.edges.filter((e) => e[0] !== a.id && e[1] !== a.id)
  if (remove) {
    assign(a, [])
    s.probes = s.probes.filter((p) => p.target !== a.id)
  }
}
export function merge(s, from, to) {
  for (const graph of [s, ...s.events.flatMap((e) => e.frames || [])])
    for (const edge of graph.edges) if (edge[2]?.startsWith(from + '/')) edge[2] = to + edge[2].slice(from.length)
  const remap = (n) => scopes(n).map((k) => (k.startsWith(from + '/') ? to + k.slice(from.length) : k))
  for (const n of s.nodes) assign(n, remap(n))
  for (const e of s.events) {
    if (e.scopeIds) {
      e.scopes = [...new Set(remap(e))]
      e.scopeIds = [...new Set(e.scopeIds.map((id) => (id === from ? to : id)))]
    }
    for (const f of e.frames || []) for (const n of f.nodes) assign(n, remap(n))
  }
  for (const env of s.projects.find((p) => p.id === from).envs) if (s.overrides) delete s.overrides[from + '/' + env]
  const target = s.projects.find((p) => p.id === to)
  target.envs = [...new Set([...target.envs, ...s.projects.find((p) => p.id === from).envs])]
  s.projects = s.projects.filter((p) => p.id !== from)
}

// Structured readings in the offline demo. Do not infer receipt from a successful process.
const examples = {
  sign: { cpu: 18, memory: 42, disk: 36, rx: 2.1, tx: 0.8 },
  east: { cpu: 26, memory: 57, disk: 86, rx: 5.2, tx: 1.3 },
  north: { cpu: 12, memory: 38, disk: 48, rx: 1.3, tx: 0.4 },
  stage: { cpu: 8, memory: 21, disk: 32, rx: 0.3, tx: 0.1 },
  console: { cpu: 8, memory: 27, restarts: 0 },
  media: { cpu: 5, memory: 14, restarts: 0 },
  gateway: { cpu: 11, memory: 28, restarts: 1 },
  worker: { cpu: 6, memory: 19, restarts: 0 },
  db: { connections: 14, size: '1.8 GB', auth: '通过', rest: '未授权' },
  cache: { connections: 7, size: '128 MB', queue: 3, oldest: '18 秒' },
  cdn: { dns: '正常' },
  domain: { dns: '正常' },
  cert: { chain: '通过', match: '匹配' },
  'gallery-cert': { chain: '通过', match: '匹配' },
  job: { run: { heartbeat: '09:30', deadline: '09:40' }, frequency: '每 10 分钟' },
  threadjob: {
    run: {
      start: '09:30',
      duration: 32,
      deadline: '10:35',
      result: '任务已完成',
      model: '成功',
      tool: '成功',
      receipt: '接收端已确认',
    },
    frequency: '每小时',
  },
}
export function restoreExamples(s) {
  // Keep previous workspaces and edits when loading the original demo.
  for (const n of s.nodes) for (const [k, v] of Object.entries(examples[n.id] || {})) n[k] ??= v
}
export const reading = (n, key) => {
  if (n?.state !== 'ok' || n.pairing) return
  if (n[key] != null) return n[key]
  const pattern = { ms: /(\d+)\s*ms/, days: /(\d+)\s*天/, cpu: /CPU\s*(\d+)%/, memory: /内存\s*(\d+)%/ }[key]
  const value = pattern && n.detail?.match(pattern)?.[1]
  if (value != null) return Number(value)
}
export const metric = (n) => reading(n, ['服务器', '容器'].includes(n.type) ? 'cpu' : 'ms')
export const probeRows = (s) =>
  s.probes.map((p) => {
    const target = s.nodes.find((n) => n.id === p.target)
    return {
      ...p,
      type: '外部探针',
      env: target?.env,
      projects: target?.projects || [],
      state: p.offline ? 'offline' : !target || !active(target) ? 'paused' : p.failed ? 'down' : 'ok',
      detail: p.failed ? '该地区访问失败' : p.ms + ' ms',
    }
  })
export const defaults = {
  notify: '即时通知',
  interval: '1 分钟',
  failure: '3 次',
  recovery: '2 次',
  retention: '30 天',
  cpu: '90%',
  memory: '90%',
  disk: '90%',
  tls: '14 天',
  domain: '30 天',
  latency: '1000 ms',
}
export function applicableRules(n) {
  const extra = {
    服务器: ['cpu', 'memory', 'disk'],
    容器: ['cpu', 'memory'],
    网站: ['latency'],
    接口: ['latency'],
    域名: ['domain'],
    证书: ['tls'],
  }
  return ['notify', 'interval', 'failure', 'recovery', 'retention', ...(extra[n.type] || [])]
}
export const spacePolicy = (s) => ({ ...defaults, ...s.policy })
export const environmentPolicy = (s, env) =>
  env === '测试'
    ? {
        ...spacePolicy(s),
        interval: '5 分钟',
        failure: '5 次',
        retention: '7 天',
        notify: '仅记录',
        ...s.overrides?.['template/测试'],
      }
    : spacePolicy(s)
export const ruleSummary = (rule) => '每 ' + rule.interval + ' · 连续失败 ' + rule.failure + ' · ' + rule.notify
export function policyFor(s, n, inherit = false) {
  const base = spacePolicy(s)
  const configs = scopes(n).map((k) => ({ ...environmentPolicy(s, splitScope(k)[1]), ...s.overrides?.[k] }))
  const result = { ...base }
  if (configs.length)
    for (const key of Object.keys(defaults)) {
      if (key === 'notify') {
        result.notify = configs.some((c) => c.notify === '即时通知') ? '即时通知' : '仅记录'
        continue
      }
      const values = configs.map((c) => c[key]).sort((a, b) => parseInt(a) - parseInt(b))
      result[key] = ['retention', 'recovery', 'tls', 'domain'].includes(key) ? values.at(-1) : values[0]
    }
  return inherit ? result : { ...result, ...s.overrides?.['resource/' + n.id] }
}
export const policyOrigin = (s, n) =>
  s.overrides?.['resource/' + n.id]
    ? '资源例外'
    : scopes(n).length > 1
      ? '共享资源 · 合并策略'
      : scopes(n).some((k) => s.overrides?.[k])
        ? '项目环境例外'
        : n.env === '测试'
          ? '测试环境默认'
          : '工作空间默认'
export const roles = {
  域名: '将访问地址解析到公网入口。注册到期和解析失败需要分别处理。',
  网站: '从公网检查用户能否打开页面，并验证预期内容。',
  接口: '为上游服务提供请求响应。接口超时可能导致页面部分功能不可用。',
  证书: '验证 HTTPS 身份与有效期。证书失效可能触发浏览器拦截。',
  服务器: '承载应用和后台服务。Agent 失联时，外部检查仍然独立有效。',
  容器: '运行应用实例。进程在线时仍需检查实际响应。',
  系统服务: '由系统管理的后台进程。服务状态与接口检查分别判断。',
  数据库: '为关联服务存取数据。连接、只读查询和平台接口分别验证。',
  缓存: '提供快速读写。可连接不能证明后台队列正在被消费。',
  任务: '按计划执行后台工作。心跳只说明进程有回应，结果与收件需要独立回执。',
  托管应用: '提供云端部署。最近一次发布失败时，上一版本仍可能对外服务。',
}
export const relation = (a, b) =>
  [a, b].some((n) => n.type === '服务器')
    ? '承载'
    : [a, b].some((n) => ['证书', '域名', '托管应用'].includes(n.type))
      ? '关联'
      : '依赖'
export const edgeIn = (edge, scope) => !edge[2] || edge[2] === scope
export const edgeType = (edge, a, b) => edge[3] || relation(a, b)
// Walk upstream one confirmed edge at a time. Binding facts never carry fault impact.
export function impact(nodes, edges, id) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  if (!byId.has(id) || byId.get(id).state === 'denied') return []
  const paths = [[id]],
    seen = new Set([id])
  for (const path of paths) {
    for (const e of edges) {
      const [a, b] = e
      if (b !== path[0] || seen.has(a) || !byId.has(a) || byId.get(a).state === 'denied') continue
      if (edgeType(e, byId.get(a), byId.get(b)) === '关联') continue
      paths.push([a, ...path])
      seen.add(a)
    }
  }
  return paths.slice(1)
}

export function layoutGraph(nodes, edges) {
  const depth = new Map(),
    pending = new Set(nodes.map((n) => n.id))
  while (pending.size) {
    const ready = [...pending].filter((id) => !edges.some(([a, b]) => b === id && pending.has(a)))
    // A cycle has no first node. Keep all its edges and break the layout tie only.
    if (!ready.length) ready.push(pending.values().next().value)
    for (const id of ready) {
      depth.set(id, Math.max(0, ...edges.filter(([, b]) => id === b).map(([a]) => (depth.get(a) ?? -1) + 1)))
      pending.delete(id)
    }
  }
  const cols = Math.max(1, ...depth.values()) + 1
  const buckets = Array.from({ length: cols }, () => [])
  for (const n of nodes) buckets[depth.get(n.id)].push(n.id)
  const height = Math.max(370, Math.max(...buckets.map((a) => a.length)) * 127 + 64)
  const layout = nodes.map((n) => {
    const col = depth.get(n.id),
      items = buckets[col]
    return [(100 * (col + 0.5)) / cols, 50 + ((items.indexOf(n.id) - (items.length - 1) / 2) * 12800) / height]
  })
  return { cols, layout, height }
}
