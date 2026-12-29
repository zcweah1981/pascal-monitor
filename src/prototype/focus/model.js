import {
  Globe,
  Cloud,
  Database,
  HardDrives,
  LockKey,
  Stack,
  Plugs,
  Newspaper,
  Bell,
  Cube,
  Lightning,
  Cpu,
  Planet,
  ChartBar,
  GasPump,
  PenNib,
  Robot,
  Books,
  FileText,
  ChatCircle,
  Code,
} from '@phosphor-icons/react'
const names = Object.values(
  import.meta.glob('./names.private.json', { eager: true, import: 'default' }),
)[0] || [
  'AgencyScope',
  '星桥商城',
  'Pascal Monitor',
  'ThreadWiser',
  '拾光周报',
  '山海图库',
  'Hermes 中文站',
  '青禾助手',
  '松果课堂',
  '云端报告',
  '简历工坊',
]
export const [first, second] = names
export const menu = { 今日简报: Newspaper, 项目: Stack, 资源: Database, 事件: Bell, 安装与集成: Plugs }
export const icons = [
  ChartBar,
  GasPump,
  Lightning,
  ChatCircle,
  Planet,
  PenNib,
  Robot,
  Cpu,
  Books,
  HardDrives,
  FileText,
]
export const initial = names.map((name, i) => ({
  name,
  i,
  ms: [128, 91, 63, 102, 89, 134, 76, 85, 135, 99, 75][i],
  sources: i === 3 ? ['Vercel', 'Railway', 'Supabase'] : ['网站', '服务器'],
}))
export const kinds = {
  域名: [Globe, '核对域名能否解析到网站入口。', '解析正常'],
  网站: [Planet, '从公网打开页面，确认是否收到预期响应。', 'HTTP 200'],
  证书: [LockKey, '检查加密连接是否可信、证书是否将到期。', '剩余 43 天'],
  代理: [Stack, '接收网站请求，转发给项目的应用服务。', '转发正常'],
  容器: [Cube, '运行应用服务。容器在线时仍需单独检查公网访问。', '运行中'],
  数据库: [Database, '检查共享数据库是否能响应简单查询。连接失败可能影响读写。', '查询 8 ms'],
  缓存: [Lightning, '检查缓存能否及时响应。', '响应 3 ms'],
  服务器: [HardDrives, '承载代理和应用。采集失联时，公网检查仍然独立运行。', 'CPU 26%'],
  云平台: [Cloud, '核对平台授权范围内的部署或服务状态。', '部署正常'],
  服务: [Code, '检查后台服务是否运行。', '运行中'],
}
export function nodes(p, test = false) {
  const items = []
  const add = (type, name, level, detail) =>
    items.push({ type, name, level, value: detail || kinds[type][2] })
  const host = p.sources.includes('服务器')
  const web = p.sources.includes('网站') || host
  if (web || p.sources.some((s) => /DNS|Route 53/.test(s)))
    add('域名', p.domain || p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.example', web ? 6 : 0)
  if (web) {
    if (!p.http) add('证书', 'HTTPS', 6)
    add(
      '网站',
      test ? '预览站' : p.path && p.path !== '/' ? p.path : '网站首页',
      0,
      '200 · ' + ((p.ms || 86) + (test ? 25 : 0)) + ' ms',
    )
  }
  if (host) {
    add('代理', test ? 'Nginx' : 'Caddy', 1)
    add('容器', p.name + ' API', 2)
    if (p.i < 2 && !test) add('数据库', 'PostgreSQL', 3)
    if (p.i === 0) add('缓存', 'Redis', 3)
    add('服务器', test ? '测试主机' : p.i < 2 ? '生产主机' : '应用主机', 4)
  }
  for (const s of p.sources)
    if (['Vercel', 'Railway', 'Supabase', 'Cloudflare'].includes(s))
      add('云平台', s, 5, s === 'Supabase' ? '服务正常' : '部署正常')
  if (p.reader) add('服务', 'Reader', 5)
  return items
}
export const affected = (p, mode) => p.i < 2 && mode === 'issue' && p.sources.includes('服务器')
export const tabs = ['拓扑图', '资源明细', '性能趋势', '事件记录']
