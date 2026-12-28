import { website, scopes, project, visible, edgeIn } from './model.js'

export const vendors = [
  ['Cloudflare', 'API Token', 'Zone Read · DNS Read'],
  ['阿里云 DNS', 'RAM 只读身份', 'DescribeDomains · DescribeDomainRecords'],
  ['腾讯云 DNSPod', 'CAM 只读身份', 'DescribeDomainList · DescribeRecordList'],
  ['华为云 DNS', 'IAM 只读身份', '公网区域与记录集'],
  ['AWS Route 53', 'IAM 角色', '公开托管区域与记录集'],
  ['Google Cloud DNS', '只读服务账号', '托管区域与资源记录集'],
  ['Azure DNS', '只读应用身份', '公网 DNS 区域与记录集'],
]
export const accounts = ['松果工作室', '星桥团队']
export const zones = ['example.com', 'example.org']

// Two overlapping public zones deliberately exercise DNS migration and split account ownership.
export function candidates(s) {
  const byName = new Map()
  for (const conn of s.dnsAccounts || []) {
    const suffix = conn.zone
    for (const [prefix, type] of [
      ['shop', 'A'],
      ['shop', 'AAAA'],
      ['preview.shop', 'CNAME'],
      ...(s.expandedScan ? [['status.shop', 'CNAME']] : []),
      [conn.account === accounts[0] ? 'www.shop' : 'orders', 'CNAME'],
    ]) {
      const host = prefix + '.' + suffix
      if (!byName.has(host)) {
        const resources = s.nodes.filter(
          (n) =>
            (['证书', '域名'].includes(n.type) && n.name.toLowerCase() === host) ||
            (n.type === '网站' && n.url && new URL(n.url).href === 'https://' + host + '/'),
        )
        const keys = [...new Set(resources.flatMap(scopes))]
        const duplicate =
          resources.some((n) => !visible(n)) ||
          keys.length > 1 ||
          new Set(resources.map((n) => n.type)).size < resources.length
        const apps = s.nodes.filter((n) => n.domain === host && n.state === 'ok' && n.type === '托管应用')
        const suggested =
          keys.length === 1 ? keys[0] : apps.length === 1 && scopes(apps[0]).length === 1 ? scopes(apps[0])[0] : null
        byName.set(host, {
          host,
          // The demo zone has an explicit site tag on these aliases. A DNS zone alone isn't a project.
          site: 'shop.' + suffix,
          zone: suffix,
          types: [],
          sources: [],
          resources,
          duplicate,
          suggested,
          env: prefix === 'preview.shop' ? '测试' : '生产',
        })
      }
      const row = byName.get(host)
      if (!row.types.includes(type)) row.types.push(type)
      if (!row.sources.includes(conn)) row.sources.push(conn)
    }
  }
  return [...byName.values()]
}

export function addChecks(s, selected, projects) {
  const targets = new Set()
  for (const { host, scope } of selected) {
    const row = candidates(s).find((n) => n.host === host)
    if (!row || row.duplicate || !scope || row.resources.some((n) => !scopes(n).includes(scope))) continue
    const [id, env] = scope.split('/')
    let p = s.projects.find((x) => x.id === id)
    if (!p) {
      p = { ...project(id, projects.find((x) => x.id === id).name), envs: [] }
      s.projects.push(p)
    }
    if (!p.envs.includes(env)) p.envs.push(env)
    const nodes = website(host, id, env).map((n) => {
      const existing = row.resources.find((x) => x.type === n.type)
      if (existing) return existing
      if (n.type === '域名') n.dns = '正常'
      s.nodes.push(n)
      return n
    })
    const [domain, site, cert] = nodes
    for (const [a, b] of [
      [domain, site],
      [site, cert],
    ]) {
      if (!s.edges.some((e) => e[0] === a.id && e[1] === b.id && edgeIn(e, scope)))
        s.edges.push([a.id, b.id, scope, '关联', '同一 HTTPS 入口'])
    }
    targets.add(scope)
  }
  return [...targets]
}
