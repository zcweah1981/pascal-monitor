export const pendingReview = n => ['待核对', '项目建议', '共享资源'].includes(n.bucket)
import { classifyBusinesses } from './business.js'
import { inventoryHint } from './topologyHealth.js'
import { additions, matchEndpoints } from './findings.js'
import { infrastructureName, linkedPublic } from './discovery.js'

export function groupName(n) {
  const label = n.batch ? '疑似验证环境 ' + n.batch : n.kind === 'systemd' ? n.name :
    n.aliasGroup || n.evidence === 'route-unresolved:redirect' ? '跳转入口 ' + n.name : ''
  return n.bucket === '长测资源' ? '长测资源 · ' + n.batch + ' · ' + n.host : n.bucket === '待核对' && n.problem && !n.memory
    ? '待确认归属 · ' + (label ? label + ' · ' : '') + (n.host || n.source)
    : !['待核对', '项目建议', '共享资源'].includes(n.bucket)
      ? n.bucket + ' · ' + (n.host || n.source)
      : n.titles.length > 1 ? '共享资源' : n.titles[0] || '待确认归属 · ' + (n.host || n.source)
}

export function pendingCounts(space, rows) {
  const pending=rows.filter(pendingReview)
  const projects=new Set(pending.flatMap(n=>n.titles)).size
  const unknown=pending.filter(n=>!n.titles.length)
  const unassigned=unknown.length
  const decisions=new Set(unknown.map(groupName)).size
  const agent=pending.filter(n=>n.host).length
  return {space,agent,cloud:pending.length-agent,projects,unassigned,decisions}
}

export function savedSources(desk, now = Date.now()) {
  return (desk?.Sources || []).map((s) => ({
    ...s,
    key: s.ID,
    label: s.Provider + ' · ' + s.Snapshot.Name + ' · ' + s.Snapshot.Label,
    domains: s.Issue ? [] : s.Snapshot.Domains || [],
    stale: !!s.Issue || now / 1000 - s.Checked >= 600,
  }))
}
const testName = /(^|[._ -])(dev|development|test|qa|testing|stage|staging|preview|sandbox|uat)([._ -]|$)/i
const distinct = (names) => [...new Set(names.filter(Boolean))]
const platformFamily = ({ Provider: provider, Snapshot: n }) =>
  JSON.stringify([provider, n.Project || '', provider === 'railway' ? '' : n.ID])
function testingTitle(title, catalog) {
  const stage = catalog.projects.find(p => p.title === title)?.stage
  return stage ? stage === 'testing' : testName.test(title) || /测试$/.test(title)
}
const isTest = n => testName.test(n.Env) || testName.test(n.Label) || /预览|测试/.test(n.Label)
// Match only verified entry points or a provider's stable project/environment identity.
// A binding can justify a proposed owner, never an application call.
function associate(catalog, stacks, sources) {
  const existing = new Map(catalog.projects.map(p => [p.title, p]))
  const testing = t => testingTitle(t, catalog)
  const apps = (catalog.hosted || []).filter(a => !a.Issue)
  const owner = a => catalog.projects.find(p => p.id === a.Project)?.title
  const claims = new Map()
  function claim(domain, title) {
    if (title) claims.set(domain, distinct([...(claims.get(domain) || []), title]))
  }
  const publicName = s => s.toLowerCase().split('/')[0]
  for (const n of catalog.resources) {
    if (n.kind === 'site') for (const t of n.projects) claim(publicName(n.name), t)
  }
  const sameEnv = (a,b) => platformFamily(a) === platformFamily(b) && a.Snapshot.Env === b.Snapshot.Env
  for (const a of apps) {
    if (a.Snapshot.Env === 'dns') continue
    for (const d of a.Snapshot.Domains || []) claim(publicName(d), owner(a))
  }
  const entries = []
  const byStack = new Map(), byCloud = new Map(), byDomain = new Map()
  function add(entry) {
    entries.push(entry)
    for (const d of entry.domains) {
      if (!byDomain.has(d)) byDomain.set(d, new Set())
      byDomain.get(d).add(entry)
    }
    return entry
  }
  for (const p of stacks) {
    if (p.category === '基础设施') continue
    const test = p.category === '测试环境'
    const name = test && !testing(p.title) ? p.title + ' 测试' : p.title
    const item = add({
      name, test, domains: p.sites.map(publicName), anchors: [p.remembered],
      stack: p.title,
      weak: !p.remembered && !test && (p.owner || p.peer),
    })
    byStack.set(p.host + '/' + p.title, item)
  }
  const groups = new Map()
  for (const s of sources) {
    const n = s.Snapshot
    if (n.Env === 'dns' || (catalog.hosted || []).some(a => sameEnv(a,s) && a.Snapshot.ID === n.ID)) continue
    const service = ['supabase','supabase_public','database'].includes(s.Provider)
    const test = isTest(n)
    const key = JSON.stringify([platformFamily(s), n.Env])
    if (!groups.has(key)) {
      const name = s.Provider === 'railway' ? n.Name.split(' / ')[0] : n.Name
      const related = apps.filter(a => sameEnv(a,s) ||
        (['supabase','supabase_public'].includes(s.Provider) && ['supabase','supabase_public'].includes(a.Provider)
          && a.Snapshot.ID === n.ID))
      groups.set(key, {
        family: platformFamily(s), test, service, domains: [], anchors: related.map(owner),
        name: service || infrastructureName(name) ? '' : name + (test && !testing(name) ? ' 测试' : ''),
        unknown: s.Provider === 'railway' && !test && !/^(prod|production|live|生产)$/i.test(n.Label),
      })
    }
    const item = groups.get(key)
    if (!s.stale) {
      item.domains.push(...s.domains.map(publicName))
      item.active = true
    }
    byCloud.set(s.ID, item)
  }
  for (const item of groups.values()) if (item.active) add(item)
  const used = new Map()
  for (const root of entries) {
    if (root.group) continue
    const group = new Set([root])
    for (const item of group) {
      item.group = group
      for (const d of item.domains) for (const peer of byDomain.get(d)) group.add(peer)
    }
    const list = [...group]
    const domains = distinct(list.flatMap(x => x.domains))
    const anchors = distinct([...list.flatMap(x => x.anchors), ...domains.flatMap(d => claims.get(d) || [])])
    const servers = list.filter(x => !x.family)
    const names = distinct((servers.length ? servers : list).map(x => x.name))
    const title = anchors.length === 1 ? anchors[0] : names.length === 1 ? names[0] : ''
    const clash = list.some(x => !x.service && x.test !== root.test) ||
      (title && !root.service && testing(title) !== root.test)
    let reason = ''
    if (clash) reason = '生产与测试线索冲突，请确认环境'
    else if (anchors.length > 1 || (!anchors.length && names.length > 1) || list.filter(x => x.family).length > 1)
      reason = '同一入口指向多个项目，请确认归属'
    else if (list.some(x => x.unknown)) reason = '自定义环境，请确认对应项目'
    else if (!title) reason = '数据服务需要指定使用它的项目'
    else if (!anchors.length && (existing.has(title) || list.some(x => x.weak)))
      reason = '仅名称相似，请确认是否属于已有项目'
    if (title && ([...title].length > 48 || title.trim() !== title || /[,，、\r\n]|^[?*]$/.test(title) || infrastructureName(title)))
      reason = '请为项目指定简短名称'
    const result = { title: reason ? '' : title, reason, test: root.test,
      proof: anchors.length ? '沿用已确认的归属' : list.length > 1 ? '完整域名匹配 · ' + domains.find(d => byDomain.get(d).size > 1)
        : root.family ? '平台项目与环境一致' : '来自同一部署' }
    for (const x of list) x.result = result
    if (result.title && !anchors.length) {
      if (used.has(title)) {
        const warning = '不同来源同名，缺少共同入口，请分别确认'
        used.get(title).collision = title
        result.collision = title
        used.get(title).reason = warning
        result.reason = warning
      }
      used.set(title, result)
    }
  }
  // A test suffix alone is not enough. Require a corresponding full hostname too.
  for (const item of byStack.values()) {
    if (!item.test || item.result.reason) continue
    const base = item.stack.replace(/[._-](dev|test|testing|stage|staging|preview|qa|uat)$/i, '')
    const peers = distinct(item.domains.flatMap(domain => {
      const plain = domain.replace(/^(dev|test|testing|stage|staging|preview|qa|uat)\./i, '')
      if (plain === domain) return []
      return [...(byDomain.get(plain) || [])].filter(x => !x.test && x.stack === base && !x.result.reason)
        .map(x => x.result.title)
    }))
    if (peers.length === 1) item.parent = peers[0]
  }
  return { byStack, byCloud, byDomain, claims }
}

function testBatch(n) {
  if (n.kind !== 'container' || n.evidence !== 'no-compose-labels' || n.recommended !== false ||
      n.projects?.length || n.titles.length || n.memory || n.changed || n.stale) return
  return /^(pm(?:f\d+[a-f0-9]+rc\d+|st[a-f0-9]+same))-\d+$/i.exec(n.name)?.[1]
}

export function deskRows(catalog, scans, sources, desk = {}) {
  const held = new Set(
    [...catalog.resources, ...(catalog.inactive || [])].map((n) => n.key).concat(catalog.ignored || []),
  )
  const rows = []
  const stacks = classifyBusinesses(
    scans.flatMap((s) => s.items),
    catalog,
  )
  const { byStack, byCloud, byDomain, claims } = associate(catalog, stacks, sources)
  const linked = new Set()
  const previewDomains = new Set([...sources.filter(s => !s.stale), ...(catalog.hosted || []).filter(a => !a.Issue)]
    .filter(s => isTest(s.Snapshot)).flatMap(s => s.Snapshot.Domains || []))
  for (const s of sources) {
    const item = byCloud.get(s.ID)
    if (!item) continue
    const r = item.result
    rows.push({
      key: 'cloud:' + s.ID, name: s.Snapshot.Name, kind: 'platform', source: s.label,
      service: item.service, collision: r?.collision,
      titles: r?.title ? [r.title] : [], family: item.service ? '' : item.family,
      test: item.test, stale: s.stale, problem: r?.reason, proof: r?.proof,
    })
  }
  const publicRows = additions(catalog, sources)
  // Project domains do not prove execution against the same deployment.
  const optional = new Map()
  for (const app of catalog.hosted || []) {
    const s = app.Snapshot
    const suffix = app.Provider==='vercel' && s?.Env==='production' ? '.vercel.app'
      : app.Provider==='railway' && s?.Label==='production' ? '.up.railway.app' : ''
    if (!suffix || app.Issue || !s?.Deployment || !s.Domains?.length) continue
    const owner = catalog.projects.find(p=>p.id===app.Project)?.title
    const primary = catalog.resources.find(n=>n.kind==='site' && n.protocol==='https' && n.checks?.length &&
      n.projects?.includes(owner) && !n.name.endsWith(suffix) && s.Domains.includes(n.name))
    if (primary) for (const domain of s.Domains)
      if (domain.endsWith(suffix)) optional.set(domain, primary.name)
  }
  const matches = new Map(
    matchEndpoints(
      publicRows.map((r) => r.domain),
      catalog,
      stacks,
      sources.filter(s => !s.stale),
    ).map((r) => [r.domain, r]),
  )
  for (const { scan } of scans) {
    const { host, candidates } = scan.graph
    for (const key of linkedPublic(scan.graph, catalog)) held.add(key)
    for (const n of candidates) {
      if (n.excluded || held.has(n.key)) continue
      const groups = n.kind === 'host' ? stacks.filter(p => p.host === host).map(p => p.title) : n.projects
      const memberships = groups.map(t => byStack.get(host + '/' + t)).filter(Boolean)
      const results = memberships.map(m => m.result)
      const names = results.map(r => r.title)
      if (n.kind === 'host') names.push(...catalog.resources.filter(r => r.host === host).flatMap(r => r.projects))
      const domain = n.name.toLowerCase()
      const hit = ['domain', 'site', 'certificate'].includes(n.kind) && matches.get(domain)
      if (n.kind === 'site') linked.add(domain)
      const binding = hit && byDomain.get(domain)?.values().next().value?.result
      if (hit && !results.length) names.push(...(claims.get(domain) || []), binding?.title)
      const titles = distinct(names)
      const problem = results.find(r => r.reason)?.reason || binding?.reason ||
        (n.recommended === false ? '发现依据不完整，请核对后再监控' : '')
      rows.push({
        ...n,
        run: n.kind === 'systemd' ? scan.graph.runs?.[n.name] : undefined,
        source: distinct(['VPS · ' + host, ...(hit?.sources || [])]).join(' / '),
        host, revision: scan.revision, titles, problem,
        parent: memberships.length === 1 && n.kind !== 'host' ? memberships[0].parent : undefined,
        proof: titles.length > 1 ? '共享给 ' + titles.join('、') : results[0]?.proof || binding?.proof,
        test: results.length > 0 && results.every(r => r.test),
      })
    }
  }
  for (const { domain } of publicRows) {
    if (linked.has(domain) || held.has('@web/site/https/' + domain)) continue
    const r = matches.get(domain)
    const binding = byDomain.get(domain)?.values().next().value?.result
    const names = distinct([...(claims.get(domain) || []), binding?.title])
    const stale =
      !sources.some((s) => !s.stale && s.domains.some(d => d.toLowerCase() === domain)) &&
      !(catalog.hosted || []).some((a) => !a.Issue && a.Snapshot.Domains?.includes(domain))
    rows.push({
      key: 'https://' + domain, name: domain, kind: 'site',
      collision: binding?.collision,
      coveredBy: names.length===1 && !previewDomains.has(domain) && !binding?.reason && !stale ? optional.get(domain) : undefined,
      source: r.sources.join(' / '),
      titles: names.length === 1 ? names : [],
      dnsOnly: !binding && !names.length && !stale,
      problem: binding?.reason || (names.length > 1 ? '入口对应多个项目' : !names.length ? '仅发现解析记录，请确认公开用途与项目'
        : previewDomains.has(domain) ? '预览地址可能需要登录，请确认可公开访问' : ''),
      proof: binding?.proof || '沿用已有入口归属',
      test: binding?.test ?? testName.test(domain.split('.')[0]), stale,
    })
  }
  const titlesByHost = new Map()
  for (const n of catalog.resources)
    if (n.host) titlesByHost.set(n.host, distinct([...(titlesByHost.get(n.host) || []), ...n.projects]))
  for (const n of rows) {
    const pref = desk.Decisions?.[n.key]
    const owners = (pref?.Projects || []).map((id) => catalog.projects.find((p) => p.id === id)?.title)
    const task = n.evidence === 'systemd-task'
    const match =
      (task && pref?.Mode === 'task') || (pref && (pref.Evidence || '') === (n.evidence || '') && owners.every(Boolean))
    n.memory = n.evidence === 'systemd-oneshot' ? 'task' : match ? pref.Mode : ''
    n.changed = !!pref && !match
    const unit = n.kind === 'systemd' && (task || n.evidence === 'systemd-local')
    if (n.evidence === 'route-unresolved:redirect' && !n.memory && !n.titles.length)
      n.problem = '只发现跳转入口，目标未知。请核对域名归属。'
    const observe = n.firstSeen && !n.titles.length && !n.projects?.length && !n.recommended && !testBatch(n) && n.evidence==='no-compose-labels'
    const temp = n.kind === 'container' && /^pm-(?:discovery-)?lab-[a-f0-9]{4}(?:-|$)/.test(n.name)
    const helper =
      (unit && /^(?:pascal-[a-f0-9]{16}|tat_agent)\.service$/.test(n.name)) ||
      (n.kind === 'container' && /^pascal-(?:observer-|self-)/.test(n.name))
    if (n.host && n.evidence?.startsWith('redirect-to:') && !n.memory) {
      const target = n.evidence.slice(12)
      const sites = catalog.resources.filter(r => r.kind === 'site' && r.name === target)
      const owners = distinct([...sites.flatMap(r => r.projects), ...(claims.get(n.name) || []),
        ...(claims.get(target) || []), ...n.titles.filter(t => catalog.projects.some(p => p.title === t))])
      n.titles = []
      if (sites.some(r => r.host === n.host && r.projects.length === 1) && owners.length === 1)
        n.hint = owners[0]
      n.problem = '跳转至 ' + target + (n.hint ? ' · 目标归属 ' + n.hint : ' · 请核对目标归属') +
        '。主站正常不能证明别名可用。'
      n.aliasGroup = JSON.stringify([n.host,n.name,target])
    }
    if (unit && !helper) {
      const hints = (titlesByHost.get(n.host) || []).filter((t) => {
        const prefix = t.toLowerCase().split(/[ .]/)[0]
        return prefix.length >= 4 && n.name.toLowerCase().startsWith(prefix + '-')
      })
      if (hints.length === 1) n.hint = hints[0]
    }
    if (unit && !helper && !task && !n.memory)
      n.problem = n.hint ? '名称与 ' + n.hint + ' 相近，请确认项目和环境' : '系统服务未标明所属项目，请核对用途'
    if (helper || temp || unit) n.titles = []
    if (n.memory === 'assign') n.titles = owners
    n.test =
      n.test ||
      (n.titles.length > 0 && n.titles.every(t => testingTitle(t, catalog)))
    const taskHint =
      unit && /-(?:backup|renew|crawl|pull|reconcile|expire|repair|audit|watch|boot|recover)(?:-|\.)/.test(n.name)
    const duplicate = n.host && ['site','domain','certificate'].includes(n.kind) && n.titles.length &&
      inventoryHint({ ...n, projects:n.titles, checks:[] },catalog)?.peer
    if (duplicate) n.problem = '同项目已有公网检查，请核对是否需要独立监控'
    if (n.memory === 'defer') n.bucket = '暂不推荐'
    else if (task || n.memory === 'task') n.bucket = '单次任务'
    else if (n.stale || n.changed) n.bucket = '待核对'
    else if (!n.memory && (temp || observe)) n.bucket = '临时容器'
    else if (!n.memory && helper) n.bucket = '采集与运维'
    else if (!n.memory && n.dnsOnly) n.bucket = '仅解析记录'
    else if (duplicate) n.bucket = '可复用检查'
    else if (!n.titles.length || (n.problem && n.memory !== 'assign')) n.bucket = '待核对'
    else n.bucket = n.titles.length > 1 ? '共享资源' : '项目建议'
    if (n.memory || n.changed) delete n.coveredBy
    n.reason = observe && n.bucket==='临时容器' ? '首次发现且没有项目依据，下一次仍存在时再提示核对' : duplicate && n.bucket === '可复用检查' ? n.problem : task
      ? runLabel(n.run)
      : n.changed
        ? '依据已变化，请重新核对'
        : n.memory === 'assign'
          ? '按你记住的归属建议'
          : n.memory === 'task'
            ? '执行后退出，请用任务回执判断健康'
            : n.memory === 'defer'
              ? '已暂缓，随时可恢复'
              : helper
                ? '采集或主机管理组件'
                : temp
                  ? '疑似验证环境，请核对是否仍需保留'
                  : unit
                    ? [
                        taskHint ? '可能是定时任务，请核对运行方式' : '服务归属未确认',
                        n.hint ? '同机有 ' + n.hint + '，请确认是否共用此服务' : '可选已有项目或单独命名',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : n.problem || n.proof || ''
  }
  // Recognize complete Pascal soak runs only. A partial run remains reviewable.
  const batches = new Map()
  for (const n of rows) {
    const batch = testBatch(n)
    if (!batch || n.bucket !== '待核对') continue
    const id = JSON.stringify([n.host,batch])
    if (!batches.has(id)) batches.set(id, [])
    batches.get(id).push(n)
  }
  for (const group of batches.values()) {
    if (group.length < 2) continue
    const batch = testBatch(group[0])
    const complete = group.length === 20 && /^(pmf\d[a-f0-9]{3}rc\d+|pmst[a-f0-9]{4}same)$/.test(batch) &&
      new Set(group.map(n=>n.instance)).size === 20 &&
      group.every(n=>n.host && n.instance && n.key === n.host+'/instance/'+n.instance) &&
      group.every((_,i)=>group.some(n=>n.name===batch+'-'+i))
    for (const n of group) {
      n.batch = batch
      if (complete) n.bucket = '长测资源'
      n.reason = n.problem = complete ? '符合长测批次特征，未自动纳入监控' : '名称相似且无项目标签，请核对用途'
    }
  }
  // An endpoint can follow a deployment only when its exact binding is unambiguous.
  for (const n of rows) {
    if (!n.collision || n.host || n.test || n.memory || n.stale || n.changed || n.bucket !== '待核对') continue
    const matches = sources.filter(s => !s.stale && byCloud.get(s.ID)?.result.collision === n.collision &&
      (n.kind === 'platform' ? n.key === 'cloud:' + s.ID : s.domains.some(d => d.toLowerCase() === n.name)))
    if (matches.length === 1 && (n.kind === 'platform' || (!claims.has(n.name) && !previewDomains.has(n.name) && byDomain.get(n.name)?.size === 1)))
      n.deployment = 'cloud:' + matches[0].ID
  }
  return rows
}

export function deploymentGroups(rows) {
  const groups = new Map()
  for (const n of rows) {
    if (n.deployment !== n.key) continue
    if (!groups.has(n.collision)) groups.set(n.collision, [])
    groups.get(n.collision).push(rows.filter(r => r.deployment === n.key))
  }
  return [...groups].filter(([,sets]) => sets.length > 1)
}

export function previewCoverage(nodes) {
  const checks = nodes.flatMap(n => n.checks)
  const has = kind => checks.some(c => c.kind === kind)
  const sites = nodes.filter(n => n.kind === 'site')
  const missing = new Map()
  const reused = nodes.filter(n => !n.checks.length && n.projects &&
    inventoryHint(n, { resources:nodes })?.peer)
  for (const n of sites) {
    const domain = n.name.split('/')[0].toLowerCase()
    const gaps = []
    if (!n.checks.some(c => c.kind === 'http') && !reused.includes(n)) gaps.push('HTTP')
    for (const kind of ['dns','tls']) {
      if (kind === 'tls' && n.protocol === 'http') continue
      if (!nodes.some(x => x.kind === (kind === 'tls' ? 'certificate' : 'domain') && x.name.toLowerCase() === domain && x.checks.some(c => c.kind === kind)))
        gaps.push(kind.toUpperCase())
    }
    if (gaps.length) missing.set(n.key, '缺少 ' + gaps.join('、') + ' 检查')
  }
  const labels = { dns:'DNS', http:'HTTP', tls:'TLS', host:'主机心跳', container:'容器状态',
    platform:'平台同步', database:'数据库容器', systemd:'系统服务', job:'任务回执', expiry:'域名到期' }
  return {
    summary: distinct(checks.map(c => labels[c.kind] || c.kind.toUpperCase())).join('、'),
    checked: nodes.filter(n => n.checks.length).length,
    reused: reused.length,
    missing,
    hint: !has('http') ? '还不能判断公网访问是否正常。如有公开入口，请补充网址。'
      : has('container') || has('database') ? '容器运行不代表应用可用。首检后可补充健康路径或只读查询。'
      : has('platform') ? '公网响应和平台状态分别判断，部署成功不代表网站可用。' : '',
  }
}

// The returned selection is a draft for the server's rollback-only preview.
export function recommendedDraft(rows, catalog, owner, includeTest = true) {
  const selected = rows.filter(n => !n.coveredBy && ['项目建议','共享资源'].includes(n.bucket))
    .map(n => includeTest || n.test || n.titles.length < 2 ? n :
      { ...n, titles: n.titles.filter(t => !testingTitle(t, catalog)) })
    .filter(n => n.titles.length && (includeTest || !n.test))
    .sort((a,b) => a.key.localeCompare(b.key))
  const Picks = selected.map(n => ({ Key: n.key, Host: n.host || '', Revision: n.revision || 0, Projects: n.titles }))
  const pairs = []
  if (owner) {
    const fixed = new Set(catalog.projects.filter(p => p.stage).map(p => p.title))
    const titles = new Set(Picks.flatMap(p => p.Projects))
    for (const n of selected) {
      const [test] = n.titles
      if (n.parent && n.titles.length === 1 && titles.has(n.parent) && n.parent !== test &&
          !fixed.has(test) && !fixed.has(n.parent) && !n.memory) pairs.push([test,n.parent])
    }
    for (const family of distinct(selected.map(n => n.family))) {
      const members = selected.filter(n => n.family === family)
      const previous = (catalog.hosted || []).filter(a => !a.Issue && platformFamily(a) === family &&
        /^(production|prod|live|生产)$/i.test(a.Provider === 'railway' ? a.Snapshot.Label : a.Snapshot.Env))
      const prod = distinct([...members.filter(n => !n.test).flatMap(n => n.titles),
        ...previous.map(a => catalog.projects.find(p => p.id === a.Project)?.title)])
      const test = distinct(members.filter(n => n.test).flatMap(n => n.titles))
      if (prod.length === 1 && test.length === 1 && prod[0] !== test[0] && !fixed.has(prod[0]) && !fixed.has(test[0]))
        pairs.push([test[0], prod[0]])
    }
  }
  const unique = pairs.filter(([t,p]) => !pairs.some(([a,b]) => a === p || b === t || (a === t && b !== p) || (b === p && a !== t)))
  return { Picks, Parents: Object.fromEntries(unique), Links: [] }
}

// Rebuild the preview after an edit. Keep only links and environment pairs
// whose endpoints still belong to the selected projects.
export function reviseDraft(draft, items, projects, catalog) {
  const keys = new Set(items.map(n => n.key))
  const Picks = draft.Picks.filter(p => !keys.has(p.Key))
  if (projects.length) for (const n of items)
    Picks.push({ Key:n.key, Host:n.host || '', Revision:n.revision || 0, Projects:projects })
  const keep = new Set(Picks.flatMap(p => p.Projects))
  const member = (key,title) => Picks.some(p => p.Key === key && p.Projects.includes(title)) ||
    catalog.resources.some(n => n.key === key && n.projects.includes(title))
  const Links = (draft.Links || []).filter(l => keep.has(l.Project) && member(l.From,l.Project) && member(l.To,l.Project))
  const Parents = Object.fromEntries(Object.entries(draft.Parents || {}).filter(([test,prod]) =>
    keep.has(test) && (keep.has(prod) || catalog.projects.some(p => p.title === prod))))
  return { Picks, Links, Parents }
}

export function runLabel(run) {
  const time = run?.ended ? ' · ' + new Date(run.ended * 1000).toLocaleString('zh-CN', { hour12: false }) : ''
  return ({ success: '上次成功', failed: '上次失败', running: '执行中' }[run?.state] || '暂无执行结果') + time +
    (run?.next ? ' · 计划触发 ' + new Date(run.next * 1000).toLocaleString('zh-CN', { hour12: false }) : '')
}

// Ignore snapshot revision, collection time and replaceable container IDs.
export function signature(n) {
  return JSON.stringify([
    n.key,
    n.run ? 'systemd-local' : n.evidence,
    n.source,
    n.stale || false,
    n.kind === 'host' ? [] : [...(n.projects || [])].sort(),
  ])
}
export async function stamp(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}
