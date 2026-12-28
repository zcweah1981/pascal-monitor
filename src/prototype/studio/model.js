// Only the offline prototype imports this scenario. No connection or account secrets.
export const uid = () => crypto.randomUUID()
export const levels = {
  ok: '正常',
  late: '任务未上报',
  down: '访问异常',
  pending: '待验证',
  paused: '已暂停',
  archived: '已归档',
  removed: '已移除',
  registered: '仅登记',
  denied: '授权失效',
  offline: '已离线',
  unknown: '状态未知',
}
export const tabs = { overview: '概览', map: '拓扑图', list: '明细表', perf: '性能', time: '回放' }
export const groups = {
  全部资源: [],
  域名: ['域名'],
  'SSL 证书': ['证书'],
  网站与接口: ['网站', '接口'],
  服务器: ['服务器'],
  容器与服务: ['容器', '系统服务'],
  数据库与缓存: ['数据库', '缓存'],
  '任务与 AI': ['任务'],
}
export const groupFor = (n) => Object.keys(groups).find((g) => groups[g].includes(n?.type)) || '全部资源'
export const isIssue = (n) => ['late', 'down', 'denied', 'offline'].includes(n.state)
export const visible = (n) => !n.pairing && !['archived', 'removed'].includes(n.state)
export const active = (n) => visible(n) && !['paused', 'registered', 'denied'].includes(n.state)
export const groupNodes = (space, id, env) =>
  space.nodes.filter((n) => visible(n) && n.projects.includes(id) && (!env || n.env === env))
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
    resource('db', 'Supabase', '数据库', 'weekly', '查询正常 · 12 ms', { provider: 'Supabase' }),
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
  const edges = [
    ['domain', 'web'],
    ['web', 'api'],
    ['api', 'db'],
    ['api', 'job'],
    ['site', 'cert'],
    ['cert', 'console'],
    ['console', 'sign'],
    ['agencyweb', 'east'],
    ['agencyweb', 'cache'],
    ['threadweb', 'east'],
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
  ]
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
          status: '接收端已确认',
        })),
    policy: { interval: '5 分钟', failure: '3 次', recovery: '2 次', retention: '30 天' },
  }
}
export function describe(n) {
  if (!n) return ['还没有监控数据。', '先添加网站或服务器。']
  switch (n.state) {
    case 'late':
      return ['周报可能延迟，发送结果还不能确认。', '检查任务进程和网络连接。']
    case 'unknown':
      return ['没有近期采样，无法判断健康状态。', '请到设备管理核对连接和授权。']
    case 'offline':
      return ['主机停止上报，公网访问结果仍独立判断。', '检查 Agent 和主机网络。']
    case 'down':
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
export function deliver(s, subject) {
  s.deliveries.unshift(
    ...s.channels.filter((c) => c.enabled).map((c) => ({ name: c.name, subject, status: '接收端已确认', at: '09:42' })),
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
  if (ok && n.id === 'job') n.detail = '已收到任务结果，接收端已确认。'
  if (e && ok) {
    e.ended = '09:43'
    e.phase = '已恢复'
    if (!e.muted) deliver(s, '已恢复 · ' + e.title)
  }
  if (!ok && !e) {
    const scope = s.projects
      .filter((p) => n.projects.includes(p.id))
      .map((p) => p.name)
      .join('、')
    const title = n.name + ' · ' + levels[n.state]
    const muted = s.windows.some((w) => w.target === n.id || w.target === 'all')
    s.events.unshift({
      id: uid(),
      node: n.id,
      title,
      at: '09:42',
      phase: '待处理',
      scope,
      scopeIds: n.projects.slice(),
      env: n.env,
      muted,
      proof: '连续检查失败，具体原因仍需核对。',
      names: s.nodes
        .filter((x) => visible(x) && x.projects.some((id) => n.projects.includes(id)) && x.env === n.env)
        .map((x) => x.name),
    })
    if (!muted) deliver(s, title)
  }
}
export function archive(s, a, remove = false) {
  if (a.type === '服务器') disconnect(s, a)
  a.state = remove ? 'removed' : 'archived'
  s.edges = s.edges.filter((e) => !e.includes(a.id))
  if (remove) {
    a.projects = []
    s.probes = s.probes.filter((p) => p.target !== a.id)
  }
}
export function merge(s, from, to) {
  for (const n of s.nodes) n.projects = [...new Set(n.projects.map((id) => (id === from ? to : id)))]
  for (const e of s.events) if (e.scopeIds) e.scopeIds = [...new Set(e.scopeIds.map((id) => (id === from ? to : id)))]
  const target = s.projects.find((p) => p.id === to)
  target.envs = [...new Set([...target.envs, ...s.projects.find((p) => p.id === from).envs])]
  s.projects = s.projects.filter((p) => p.id !== from)
}
