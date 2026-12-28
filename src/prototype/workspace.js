import { projects as examples, model } from './data.js'
import previews from './orion.json' with { type: 'json' }

export const labels = {
  good: '正常',
  warn: '预警',
  red: '异常',
  unknown: '未知',
  pending: '待验证',
  denied: '未授权',
  paused: '已暂停',
}
export const roles = ['工作空间所有者', '管理员', '只读成员', '平台管理员']
export function permissions(role) {
  const billing = role === roles[0]
  const edit = billing || role === roles[1]
  return { billing, edit, workspace: edit || role === roles[2] }
}

export const names = ['共享基础设施', '松果文档', '蓝鲸相册', '预发布环境', '待归类']
const ids = ['', 'pine', 'whale', 'stage']
const category = {
  host: 'VPS',
  container: 'Docker',
  database: '数据库',
  site: '网站',
  domain: '域名',
  certificate: 'TLS 证书',
}
// Legacy demo IDs and simulated readings are confined to this adapter.
const display = [
  ['vps', 'host', 'orion-01', 'CPU 18%', 18],
  ['edge', 'container', 'caddy-edge', '运行 32 天', 3],
  ['docs', 'domain', 'pine.example', '剩余 182 天'],
  ['tls', 'certificate', 'pine.example', '剩余 64 天'],
  ['http', 'site', 'pine.example', '200 · 86 ms', 86],
  ['web', 'container', 'pine-web', '运行 12 天', 8],
  ['db', 'database', 'pine-postgres', '进程在线'],
  ['photo', 'domain', 'whale.example', '剩余 95 天'],
  ['album', 'site', 'whale.example', '200 · 128 ms', 128],
  ['img', 'container', 'whale-api', '运行 6 天', 16],
  ['stage', 'container', 'pine-stage', '测试环境 · 已停止'],
  ['task', 'container', 'migrate-once', '一次性任务 · 已退出'],
  ['tool', 'container', 'worker-07', '运行 2 天', 4],
]
export function candidates(limited = false) {
  const preview = limited ? previews.limited : previews.normal
  return display.flatMap(([id, kind, raw, reading, metric]) => {
    const c = preview.candidates.find((r) => r.kind === kind && r.name === raw)
    if (!c) return []
    const name = kind === 'host' ? 'Orion-01' : raw + (kind === 'site' ? ' /' : kind === 'certificate' ? ' TLS' : '')
    const shared = kind === 'host' || c.projects.length > 1
    const group = shared ? 0 : c.projects.length ? ids.indexOf(c.projects[0]) : 4
    const proof = c.excluded
      ? reading
      : {
          host: '主机标识 · Orion-01',
          'no-compose-labels': '无项目标签',
          'proxy-routes': '共享代理 · 两条已匹配路由',
          'route-unresolved': '容器未授权 · 上游待确认',
        }[c.evidence] ||
        c.evidence
          .replace('compose:', 'Compose · ')
          .replace('tls+', '证书与')
          .replace('route:', '代理 / 网络 / 服务 · ')
    return [
      {
        id,
        key: c.key,
        cat: category[kind],
        name,
        group,
        proof,
        reading,
        metric,
        limited,
        excluded: c.excluded,
        confidence: c.confidence,
        recommended: c.recommended,
      },
    ]
  })
}
export const groups = (rows) => [...new Set(rows.map((r) => r.group))].filter((g) => g > 0 && g < 4).sort()
export const projectId = (g) => ids[g]

export function confirmRows(rows, selected, role) {
  if (!permissions(role).edit || selected.some((r) => r.group === 4)) return rows
  const byKey = new Map(rows.map((r) => [r.key, r]))
  for (const r of selected) if (!byKey.has(r.key)) byKey.set(r.key, r)
  return [...byKey.values()]
}

export function restoreRows(saved) {
  if (!Array.isArray(saved)) return []
  const rows = []
  for (const entry of saved) {
    const item = candidates(entry?.limited === true).find((r) => r.key === entry?.key || r.id === entry?.id)
    if (!item || rows.some((r) => r.key === item.key)) continue
    const group = item.group === 0 ? 0 : entry.group
    if (!Number.isInteger(group) || group < 0 || group >= ids.length || (group === 0 && item.group !== 0)) continue
    rows.push({ ...item, group, frequency: ['1', '3', '5', '10'].includes(entry.frequency) ? entry.frequency : '5' })
  }
  return rows
}

function monitored(r, status) {
  return { ...r, status, metric: [], value: labels[status], fields: { 状态: labels[status] } }
}

function agentResources(rows, sampled, denied) {
  const linked = groups(rows).map(projectId)
  return rows.map((row) => {
    const local = ['Docker', '数据库'].includes(row.cat)
    const projectIds = row.group
      ? [projectId(row.group)]
      : row.id === 'vps'
        ? linked
        : linked.filter((id) => ['pine', 'whale'].includes(id))
    const status = denied && local ? 'denied' : row.excluded ? 'paused' : sampled.includes(row.key) ? 'good' : 'pending'
    const metric =
      status === 'good' && row.metric
        ? [[row.cat === '网站' ? '响应时间' : 'CPU', row.metric, row.cat === '网站' ? ' ms' : '%']]
        : []
    const value = status === 'good' ? row.reading : labels[status]
    const fields = { 读数: value, 采集源: 'Orion-01', 发现依据: row.proof }
    if (row.cat === '网站') fields.探测周期 = (row.frequency || 5) + ' 分钟'
    if (row.excluded) fields.暂停原因 = row.reading
    return {
      key: row.key,
      id: row.id,
      name: row.name,
      cat: row.cat,
      projectIds,
      hostKey: local || row.id === 'vps' ? 'orion-01/host' : null,
      status,
      metric,
      value,
      fields,
      proof: row.proof,
      excluded: row.excluded,
    }
  })
}

function summarize(p) {
  const state = ['red', 'warn', 'denied', 'unknown', 'pending', 'paused', 'good'].find((s) =>
    p.nodes.some((n) => n.status === s),
  )
  if (!p.agent && !p.nodes.some((r) => r.status === 'paused')) return p
  const counts = Object.keys(labels)
    .map((s) => [s, p.nodes.filter((r) => r.status === s).length])
    .filter(([, n]) => n)
  const title =
    state === 'pending' ? '等待首次采样' : state === 'paused' && counts.length > 1 ? '部分已暂停' : labels[state]
  const impact = counts.map(([s, n]) => labels[s] + ' ' + n + ' 项').join(' · ')
  const proof =
    p.nodes
      .filter((r) => r.status === state)
      .map((r) => r.name)
      .join('、') +
    ' · ' +
    title
  const fix =
    {
      paused: '检查主机配额及服务启用状态。',
      pending: '等待首次检测，或在模拟场景中完成采样。',
      denied: '授予元数据权限后重新扫描。',
      good: '继续观察后续采样。',
    }[state] || p.fix
  const active = ['red', 'warn', 'denied'].includes(state)
  const events = [[p.time, title, proof]]
  if (p.agent && p.time !== '22:40') events.push(['22:40', '确认监控范围', '已登记资源，等待首次采样。'])
  return {
    ...p,
    level: state,
    title,
    impact,
    proof,
    fix,
    events,
    active,
    priority: active ? '今日' : title,
    focus: p.nodes.findIndex((r) => r.status === state),
  }
}

export function workspace({
  rows = [],
  modes = {},
  empty = false,
  sampled = [],
  denied = false,
  free = false,
  keep,
} = {}) {
  const built = empty ? [] : examples.map((p) => model(p, modes[p.id] || 0))
  const resources = built
    .flatMap((p) =>
      p.nodes.map((r) => {
        const host = r.cat === 'VPS' ? r : p.nodes.find((n) => n.cat === 'VPS' && n.name === r.fields.宿主机)
        const hostKey = host?.key ?? (p.id === 2 && r.cat === '数据库' ? p.nodes[2].key : null)
        return { ...r, projectIds: [p.id], hostKey }
      }),
    )
    .concat(agentResources(rows, sampled, denied))
  const hostKeys = resources.filter((r) => r.cat === 'VPS').map((r) => r.key)
  const priority = hostKeys.includes(keep) ? keep : hostKeys[0]
  const current = resources.map((r) => (free && r.hostKey && r.hostKey !== priority ? monitored(r, 'paused') : r))
  const imported = groups(rows).map((g) => ({
    id: ids[g],
    name: names[g],
    agent: true,
    domain: 'Orion-01',
    time: current.some((r) => r.projectIds.includes(ids[g]) && sampled.includes(r.key)) ? '22:45' : '22:40',
    fix: '检查采集证据。',
    a: '主机',
    b: '网站',
    h: 'Orion-01',
  }))
  const projects = [...built, ...imported].map((p) => {
    const nodes = current.filter((r) => r.projectIds.includes(p.id))
    const keys = new Set(nodes.map((r) => r.key))
    const edges = p.agent
      ? previews.normal.edges.filter(
          (e) =>
            keys.has(e.from) &&
            keys.has(e.to) &&
            !(e.evidence.startsWith('route:') && rows.some((r) => r.limited && r.key === e.from)),
        )
      : []
    return summarize({ ...p, nodes, edges })
  })
  return { projects, resources: current, hosts: current.filter((r) => r.cat === 'VPS'), priority }
}

// Independent interactive redesign. Classic examples keep their own storage.
export {groups as resourceGroups,groupFor,uid,space,project,resource,levels,tabs,active,visible,isIssue,groupNodes,health,describe,website,merge,disconnect,check,archive} from './studio/model.js'
