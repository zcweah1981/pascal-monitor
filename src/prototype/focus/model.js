import {
  Globe,
  Cloud,
  Database,
  HardDrives,
  LockKey,
  Stack,
  Plugs,
  Newspaper,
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
  'FuelScope',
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
export const menu = { 今日简报: Newspaper, 项目: Stack, 资源: Database, 接入管理: Plugs }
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
  数据库: [Database, '检查数据库是否能响应简单查询。连接失败可能影响读写。', '查询 8 ms'],
  缓存: [Lightning, '检查缓存能否及时响应。', '响应 3 ms'],
  服务器: [HardDrives, '承载代理和应用。采集失联时，公网检查仍然独立运行。', 'CPU 26%'],
  云平台: [Cloud, '核对平台授权范围内的部署或服务状态。', '部署正常'],
  服务: [Code, '核对服务状态，部署成功并不保证接口可访问。', '运行中'],
}
export function nodes(p, test = false, issue = false) {
  const items = []
  function add(type, name, parent, value, fields, shared = false) {
    const node = { type, name, parent, value: value || kinds[type][2], fields, shared }
    if (parent?.unavailable || (type === '云平台' && p.offline?.includes(name)) || (type === '服务器' && p.offline?.includes(type))) {
      node.unavailable = true
      node.fields = { 状态: '同步暂停，当前状态未知' }
    }
    items.push(node)
    return node
  }
  const host = p.sources.includes('服务器')
  const web = p.sources.includes('网站') || p.sources.includes('Cloudflare Pages') || host
  const domain =
    p.domain || (test ? 'test.' : '') + p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.example'
  const dns = p.sources.find((s) => s !== '域名与 DNS' && /DNS|Route 53/.test(s))
  const site = web || dns || p.checks?.some((c) => c.domain === domain) || (!p.added && p.i === 3)
  const root = site
    ? add('域名', domain, null, null, {
        注册商: p.domain ? '未查询' : '腾讯云（示例）',
        DNS服务商: dns || (!p.domain ? 'Cloudflare' : '待核实'),
        注册到期: p.domain ? '待查询' : '2027-09-16',
        记录类型: [...new Set([...(host ? ['A'] : []), ...(p.checks || []).filter((c) => c.type === '域名').map((c) => c.method)])].join(' / ') || (p.domain ? '待核实' : 'CNAME'),
        注册日期: p.domain ? '未查询' : '2024-09-16',
        解析目标: host ? '192.0.2.18' : p.domain ? '待核实' : 'edge.example',
      })
    : null
  if (site && (web || p.i === 3)) {
    if (!p.http)
      add('证书', 'HTTPS', root, null, {
        签发机构: "Let's Encrypt",
        覆盖域名: domain,
        剩余有效期: '43 天',
        协议: 'TLS 1.3',
        证书类型: 'DV',
        检查频率: '每天',
      })
    add(
      '网站',
      p.path && p.path !== '/' ? p.path : '网站首页',
      root,
      '200 · ' + ((p.ms || 86) + (test ? 25 : 0)) + ' ms',
      {
        检查地址: (p.http ? 'http' : 'https') + '://' + domain + (p.path || '/'),
        请求方式: 'GET',
        预期状态: 'HTTP 200',
        检查频率: '每分钟',
        检测位置: '公网探针',
        超时上限: '10 秒',
      },
    )
  }
  if (host) {
    const server = add(
      '服务器',
      test ? '测试主机' : p.i < 2 ? '生产主机' : p.hostName || '应用主机',
      root,
      'CPU 26%',
      {
        服务商: '腾讯云 CVM',
        地域: '上海',
        配置: '2 核 · 4 GB',
        系统: 'Ubuntu 24.04',
        内存使用: '57%',
        磁盘使用: issue && !test && p.i === 0 ? '83%' : '63%',
      },
    )
    add('代理', test ? 'Nginx' : 'Caddy', server, null, {
      监听端口: '443',
      绑定域名: domain,
      上游: 'api:8080',
      协议: 'HTTPS',
      来源: '代理配置',
      运行位置: server.name,
    })
    add('容器', 'Docker · ' + p.name, server, null, {
      镜像: 'app:1.8',
      容器端口: '8080',
      运行时间: '4 天',
      重启次数: '0',
      内存: '124 MB',
      运行位置: server.name,
    })
    add('服务', p.name + ' API', server, '200 · 42 ms', {
      健康路径: '/health',
      监听端口: '8080',
      运行方式: 'Docker',
      入口: domain,
      检查类型: 'HTTP',
      检查频率: '每分钟',
    })
    if (p.i === 0)
      add('缓存', 'Redis', server, null, {
        端口: '6379',
        版本: '7.2',
        内存使用: '38%',
        检查方式: 'PING',
        连接数: '16',
        运行位置: server.name,
      })
    if (p.worker)
      add('服务', '通知 Worker', server, '运行中', {
        运行方式: 'systemd',
        检查方式: '进程存活',
        主机: server.name,
      })
    if (p.reader)
      add('服务', 'Reader', server, null, {
        运行方式: 'systemd',
        状态: 'active',
        进程数: '1',
        主机: server.name,
      })
  }
  function db(platform, shared) {
    add(
      '数据库',
      'PostgreSQL',
      platform,
      null,
      {
        实例: shared ? 'pg-shared' : 'pg-main',
        版本: 'PostgreSQL 16',
        端口: '5432',
        检查方式: '只读查询',
        连接池: '24 / 100',
        部署位置: platform.name,
      },
      shared,
    )
  }
  if (host && p.i < 2 && !test) {
    const cluster = add(
      '云平台',
      '托管数据库',
      root,
      '实例在线',
      {
        服务商: '腾讯云',
        地域: '上海',
        实例类型: '高可用版',
        计费方式: '按量',
        存储: '100 GB',
        实例: 'pg-shared',
      },
      true,
    )
    db(cluster, true)
  }
  for (const s of p.sources)
    if (['Vercel', 'Railway', 'Supabase', 'Cloudflare','Cloudflare Pages','Cloudflare Workers'].includes(s)) {
      const platform = add('云平台', s, root, s === 'Supabase' ? '服务正常' : '部署正常', {
        服务商: s,
        环境: '生产',
        授权方式: '只读',
        项目: p.name,
        来源: '平台接口',
        同步频率: '每 5 分钟',
      })
      if (s === 'Supabase') db(platform, false)
      else
        add(
          '服务',
          s === 'Railway' ? 'API 服务' : s === 'Cloudflare' || s==='Cloudflare Workers' ? 'Worker' : '前端站点',
          platform,
          '部署成功',
          { 托管平台: s, 环境: '生产', 部署分支: 'main', 来源: '只读授权' },
        )
    }
  for (const check of p.checks || []) {
    if (check.primary || (check.type === '域名' && check.domain === domain)) continue
    if (check.type === '证书' && check.domain === domain && check.port === '443' && web && !p.http) continue
    add(check.type, check.name, check.domain === domain ? root : null, check.value, check.fields)
  }
  // 演示同一站点的三条公网路径，使用保留域名，不请求站点。
  if (p.slow && !test && root && host) {
    const web = items.find(n => n.type === '网站')
    const cert = items.find(n => n.type === '证书')
    for (const [name, ms, days, peak] of [
      [domain, 1881, 48, 3580],
      ['go.' + domain, 2884, 39, 7913],
      ['www.' + domain, 1832, 47, 8981],
    ]) {
      const dns = name === domain ? root : add('域名', name, null, null, {...root.fields})
      const tls = dns === root ? cert : add('证书', 'HTTPS', dns, null, {...cert?.fields})
      if (tls) {
        tls.name = name
        tls.value = '剩余 ' + days + ' 天'
        Object.assign(tls.fields, {覆盖域名:name, 剩余有效期:days+' 天'})
      }
      const entry = dns === root ? web : add('网站', name, dns, null, {...web.fields})
      Object.assign(entry, {name, peak, value: ms+' ms', redirect: dns !== root ? domain : ''})
      Object.assign(entry.fields, {检查地址:'https://'+name, 路径:entry.redirect ? '跳转至 '+domain+' · 最终返回 200' : '直接访问 · 返回 200'})
    }
  }
  if (p.before) {
    const old = nodes(p.before,test,issue)
    for (const n of items) {
      n.existing = old.some(prev=>prev.name===n.name && prev.type===n.type)
      n.checking = !n.existing
    }
  }
  return items
}
export const affected = (p, mode) => p.i < 2 && mode === 'issue' && p.sources.includes('服务器')
export const tabs = ['拓扑图', '资源明细', '性能趋势', '事件记录']
