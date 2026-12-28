import { candidates, names } from '../workspace.js'
import { resource, uid, visible, project, space, scopes, assign, website, edgeIn } from './model.js'
import { suggestion } from './discovery.js'
import { candidates as dns } from './dns.js'
import { authorize, discover, edgeKey } from './platforms.js'
import previews from '../orion.json' with { type: 'json' }

const types = { VPS: '服务器', Docker: '容器', 'TLS 证书': '证书' }
export function hostRows(s, existing, machine, label, limited, groups, owner) {
  return candidates(limited === '容器权限不足')
    .filter((c) => limited !== '仅主机' || c.id === 'vps')
    .map((c) => {
      const old = s.nodes.find(
        (n) => (n.id === machine && c.id === 'vps') || (n.host === machine && n.discovery === c.key),
      )
      const previous = s.findHosts?.[machine]?.rows.find((n) => n.discovery === c.key)
      const conflict = !old && limited === '环境线索冲突' && c.id === 'web'
      const hint = suggestion(c.name)
      const pending = c.group === 4 || conflict
      const needsProject = !old && groups.some((g) => g.id === c.group && s.projects.some((a) => a.id === g.pid))
      return {
        ...resource(
          old?.id || previous?.id || (c.id === 'vps' ? machine : uid()),
          c.id === 'vps' ? label.trim() : c.name,
          types[c.cat] || c.cat,
          [],
          c.reading,
          {
            env: old?.env || (pending ? '' : hint.env || '生产'),
            scopes: old ? scopes(old) : [],
            projects: old?.projects || [],
            corrected: old?.corrected,
            route: ['docs', 'tls', 'http', 'photo', 'album'].includes(c.id),
            conflict,
            host: c.id === 'vps' ? undefined : machine,
            discovery: c.key,
            proof: conflict
              ? 'Compose 标为 production，部署标签为 staging。'
              : needsProject
                ? c.proof + ' · 同名项目需核对'
                : c.proof,
          },
        ),
        selected: c.id === 'vps' || ((old ? visible(old) : c.recommended) && !existing?.excluded?.includes(c.key)),
        locked: old?.state === 'removed' && !owner,
        restore: old && !visible(old),
        originalGroup: c.group,
        group: needsProject
          ? 4
          : old && scopes(old).length && c.group === 4
            ? old.projects[0]
            : c.group === 3
              ? 1
              : c.group,
        old: !!old,
      }
    })
}
export function saveScan(s, machine, label, limited, rows) {
  s.findHosts = { ...s.findHosts, [machine]: { machine, label, limited, rows } }
}
export function demoFindings() {
  const s = space('松果工作室', true)
  const machine = uid()
  const mode = '环境线索冲突'
  saveScan(s, machine, 'Orion-01', mode, hostRows(s, null, machine, 'Orion-01', mode, [], true))
  s.dnsAccounts = [
    { id: uid(), name: 'Cloudflare', account: '松果工作室', zone: 'example.com' },
    { id: uid(), name: '腾讯云 DNSPod', account: '星桥团队', zone: 'example.com' },
  ]
  for (const name of ['Cloudflare', 'Vercel', 'Railway', 'Supabase']) authorize(s, name, true, '生产')
  return s
}

// Group by stable source identity first. A shared server, an account or a similar name cannot merge projects.
export function findings(s) {
  const groups = new Map(),
    infra = [],
    loose = [],
    connections = []
  const current = (id) => s.nodes.find((n) => n.id === id)
  function group(key, name) {
    if (!groups.has(key)) groups.set(key, { key, name, items: [], sources: new Set(), saved: s.picks?.[key] || {} })
    return groups.get(key)
  }
  const put = (g, n, source, why) => {
    g.sources.add(source)
    const item = g.items.find((x) => x.id === n.id)
    if (!item) g.items.push({ ...n, why, source })
    else if (item.source !== source) {
      item.source += '、' + source
      item.why += ' · ' + why
    }
  }
  for (const { machine, label, limited, rows } of Object.values(s.findHosts || {})) {
    const host = current(machine)
    if (host && !host.pairing && (!visible(host) || host.revoked)) continue
    const usable = rows.filter((n) => !host?.excluded?.includes(n.discovery))
    const shared = usable.filter((n) => n.originalGroup === 0)
    if (limited === '仅主机') {
      infra.push(...shared)
      continue
    }
    const keyFor = (key) => usable.find((n) => n.discovery === key)?.id
    for (const e of (limited === '容器权限不足' ? previews.limited : previews.normal).edges) {
      const a = keyFor(e.from),
        b = keyFor(e.to)
      if (a && b) connections.push([a, b, '依赖', '代理快照'])
    }
    for (const n of usable) {
      if (!n.originalGroup || /已停止|已退出/.test(n.detail)) continue
      if (n.originalGroup === 4) {
        if (!current(n.id) || s.placement?.[n.id]) loose.push(n)
        continue
      }
      const g = group(machine + '/' + n.originalGroup, names[n.originalGroup])
      g.device = label
      put(g, n, n.route ? 'Caddy' : 'Docker', n.proof)
      g.shared = shared
    }
    if (s.expandedScan && limited !== '容器权限不足') {
      const worker = resource(machine + '-pine-index', 'pine-index', '容器', [], '运行 2 小时', {
        host: machine,
        discovery: 'pine/index/1',
      })
      const parent = groups.get(machine + '/1')
      if (parent) put(parent, worker, 'Docker', '新容器 · Compose 项目与文档站相同')
      const next = group(machine + '/notes', '北辰笔记')
      next.shared = shared.filter((x) => x.id === machine)
      next.device = label
      put(
        next,
        resource(machine + '-notes', 'notes-web', '容器', [], '运行 1 小时', {
          host: machine,
          discovery: 'notes/web/1',
        }),
        'Docker',
        '独立 Compose 项目 · notes',
      )
    }
    infra.push(...shared)
  }
  const hosts = new Map()
  // A host label or a parent zone cannot disambiguate two reverse proxies.
  const routeGroups = new Map()
  for (const g of groups.values())
    for (const item of g.items) {
      if (item.type !== '域名' || !item.route) continue
      const host = item.name
      routeGroups.set(host, routeGroups.has(host) ? null : g)
    }
  const rememberSite = (g, host, rows, source, proof, env) => {
    const nodes = rows.map((n) => {
      const same = (x) => x.type === n.type && (n.url ? x.url && new URL(x.url).href === n.url : x.name === host)
      const route = g.items.find(
        (x) =>
          x.route &&
          x.type === n.type &&
          (n.type === '证书'
            ? x.name === host + ' TLS'
            : n.type === '网站' && n.url === 'https://' + host + '/' && x.name === host + ' /'),
      )
      const candidate = g.items.find(same) || route
      const known = s.nodes.find(same)
      // A Caddy snapshot can arrive after a standalone check. Reuse its identity in this preview only.
      if (known && candidate?.route && candidate.id !== known.id && !current(candidate.id)) {
        for (const edge of connections) {
          if (edge[0] === candidate.id) edge[0] = known.id
          if (edge[1] === candidate.id) edge[1] = known.id
        }
        candidate.id = known.id
      }
      const old = candidate || known
      const item = old || { ...n, id: 'web/' + (n.url || host) + '/' + n.type, projects: [], env }
      put(g, item, source, proof)
      return item
    })
    connections.push([nodes[0].id, nodes[1].id, '关联', '同一网址'])
    if (nodes[2]) connections.push([nodes[1].id, nodes[2].id, '关联', '同一网址'])
  }
  for (const row of dns(s)) {
    const g = group(
      'dns/' + (row.site === 'shop.' + row.zone ? row.zone : row.host),
      row.site ? (row.zone === 'example.com' ? '星桥商城' : '星桥海外') : row.host,
    )
    hosts.set(row.host, g)
    if (row.duplicate) {
      g.warning = '已有归属冲突或归档记录，请先在资源页核对。'
      continue
    }
    const proof = row.sources.map((x) => x.name + ' · ' + x.account).join('、') + ' · ' + row.types.join(' / ')
    rememberSite(g, row.host, website(row.host, '', row.env), 'DNS', proof + ' · 站点标签 ' + row.site, row.env)
  }
  for (const url of s.entries || []) {
    const host = new URL(url).hostname
    const g = hosts.get(host) || routeGroups.get(host) || group('url/' + host, host)
    if (routeGroups.get(host) === null) g.warning = '多台服务器提供同一入口，请先核对归属。'
    hosts.set(host, g)
    rememberSite(g, host, website(url, '', '生产'), '手动网址', url, suggestion(host).env || '生产')
  }
  for (const env of ['生产', '测试']) {
    for (const n of discover(s, env)) {
      if (
        n.type === '网站' &&
        hosts.get(new URL(n.url).hostname)?.items.some((x) => x.url && new URL(x.url).href === new URL(n.url).href)
      )
        continue
      if (n.provider === 'Supabase' || n.provider === 'VPS') {
        if (!current(n.id) || s.placement?.[n.id]) loose.push(n)
        continue
      }
      const bound = n.domain || new URL(n.url).hostname
      const g = hosts.get(bound) || group('app/' + bound, n.name)
      hosts.set(bound, g)
      if (n.domain) {
        const site = g.items.find((x) => x.url && new URL(x.url).hostname === bound)
        if (site) connections.push([site.id, n.id, '关联', '完整域名一致'])
      }
      put(g, n, n.provider || '公网探测', (n.signal || '已接入网站') + ' · ' + bound)
    }
  }
  for (const n of [...loose]) {
    const placed = s.placement?.[n.id]
    const existing = s.projects.find((p) => p.id === placed?.pid)
    const g =
      groups.get(placed?.key) ||
      (placed?.key.startsWith('manual/') &&
        (existing || placed.name) &&
        group(placed.key, existing?.name || placed.name))
    if (!g) {
      if (current(n.id)) loose.splice(loose.indexOf(n), 1)
      continue
    }
    if (existing) g.saved = { ...g.saved, pid: existing.id }
    const item = { ...n, env: placed.env, manual: !current(n.id) }
    put(g, item, n.provider || 'Docker', '手动指定归属 · ' + (n.proof || n.signal))
    if (n.host) g.shared = [...new Set([...(g.shared || []), ...infra.filter((x) => x.id === n.host)])]
    loose.splice(loose.indexOf(n), 1)
  }
  const list = []
  for (const g of groups.values()) {
    const saved = g.saved
    const known = g.items.map((n) => current(n.id)).filter(Boolean)
    if (known.some((n) => !visible(n))) g.warning = '存在归档或已移除记录，请先核对。'
    const matches = [...new Set(known.flatMap((n) => n.projects))]
    const target =
      s.projects.find((p) => p.id === saved.pid) ||
      (!saved.name || known.length ? s.projects.find((p) => p.id === (matches.length === 1 ? matches[0] : null)) : null)
    g.pid = target?.id || 'found-' + g.key.replaceAll('/', '-')
    g.name = target?.name || saved.name || g.name
    g.fresh = g.items.filter((n) => !current(n.id) && !saved.skip?.includes(n.id))
    g.sharedFor = (n) =>
      (g.shared || []).filter(
        (x) =>
          x.id === n.host || connections.some(([a, b]) => (a === n.id && b === x.id) || (b === n.id && a === x.id)),
      )
    if (
      g.fresh.flatMap(g.sharedFor).some((x) => {
        const node = current(x.id)
        return node && !node.pairing && !visible(node)
      })
    )
      g.warning = '共享资源已归档或移除，请先核对。'
    g.conflicts = g.fresh.filter((n) => !n.env && !saved.env?.[n.id])
    g.path = [
      ...connections,
      ...g.items
        .concat(g.shared || [])
        .filter((n) => n.host)
        .map((n) => [n.id, n.host, '承载', '主机只读快照']),
    ].filter(
      ([a, b], i, edges) =>
        edges.findIndex((e) => e[0] === a && e[1] === b) === i &&
        [a, b].every((id) => g.items.concat(g.shared || []).some((n) => n.id === id)),
    )
    g.known = known
    g.sources = [...g.sources]
    const clash =
      !target &&
      (s.projects.some((p) => p.name === g.name) ||
        [...groups.values()].some((x) => x !== g && x.name === g.name && !saved.name))
    g.reason =
      g.warning ||
      (g.conflicts.length
        ? '生产与测试标记冲突'
        : matches.length > 1 && !target
          ? '关联了多个项目，请指定归属'
          : clash
            ? '存在同名项目，请确认归属'
            : '')
    g.state = saved.ignore
      ? '已忽略'
      : g.warning
        ? '需确认'
        : !g.fresh.length
          ? '已接入'
          : g.reason
            ? '需确认'
            : '可直接监控'
    g.envFor = (n) => saved.env?.[n.id] || n.env
    g.envs = [
      ...new Set(
        [
          ...g.fresh.map(g.envFor),
          ...known.flatMap((n) =>
            scopes(n)
              .filter((k) => k.startsWith(g.pid + '/'))
              .map((k) => k.slice(g.pid.length + 1)),
          ),
        ].filter(Boolean),
      ),
    ]
    list.push(g)
  }
  return { list, infra, loose, connections }
}

export function confirmFindings(s, keys) {
  const { list } = findings(s)
  const connections = []
  const added = [],
    targets = new Set(),
    attached = new Set()
  for (const g of list.filter((x) => keys.includes(x.key) && x.state === '可直接监控')) {
    let p = s.projects.find((x) => x.id === g.pid)
    if (!p) {
      p = { ...project(g.pid, g.name), envs: [] }
      s.projects.push(p)
    }
    s.picks = { ...s.picks, [g.key]: { ...g.saved, pid: p.id } }
    connections.push(...g.path.filter(([a, b]) => !g.saved.unlinked?.includes(a + '|' + b)))
    for (const n of g.fresh) {
      const env = g.envFor(n),
        scope = p.id + '/' + env
      targets.add(scope)
      if (!p.envs.includes(env)) p.envs.push(env)
      for (const x of [n, ...g.sharedFor(n)]) {
        let node = s.nodes.find((a) => a.id === x.id)
        if (node?.pairing && x.type === '服务器') {
          node.pairing = false
          node.state = 'pending'
          added.push(node.id)
        }
        if (!node) {
          node = assign({ ...x, state: 'pending' }, [scope])
          s.nodes.push(node)
          added.push(x.id)
        } else if (!node.corrected && visible(node) && !scopes(node).includes(scope)) {
          assign(node, [...scopes(node), scope])
          attached.add(node.id + ':' + scope)
        }
      }
    }
  }
  for (const [a, b, kind, why] of connections) {
    const start = s.nodes.find((n) => n.id === a),
      end = s.nodes.find((n) => n.id === b)
    if (!start || !end) continue
    for (const scope of scopes(start).filter((k) => targets.has(k) && scopes(end).includes(k))) {
      if (!added.includes(a) && !added.includes(b) && !attached.has(a + ':' + scope) && !attached.has(b + ':' + scope))
        continue
      if (s.dismissed?.[edgeKey(scope, a, b)]) continue
      if (!s.edges.some((e) => e[0] === a && e[1] === b && edgeIn(e, scope))) s.edges.push([a, b, scope, kind, why])
    }
  }
  for (const h of Object.values(s.findHosts || {})) {
    const host = s.nodes.find((n) => n.id === h.machine)
    if (!host || !added.some((id) => id === host.id || s.nodes.some((n) => n.id === id && n.host === host.id))) continue
    host.snapshots = [
      {
        id: uid(),
        mode: h.limited,
        items: h.rows.map((n) => ({ name: n.name, type: n.type, included: s.nodes.some((x) => x.id === n.id) })),
      },
      ...(host.snapshots || []),
    ]
  }
  if (added.length) s.firstBatch = { added, targets: [...targets] }
}
