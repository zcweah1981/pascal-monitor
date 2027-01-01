import test from 'node:test'
import assert from 'node:assert/strict'
import { pendingCounts, deskRows, savedSources, signature, stamp, recommendedDraft, previewCoverage, reviseDraft, deploymentGroups } from '../src/console/desk.js'

const catalog = { projects: [], resources: [], ignored: [] }
const fixture = (id, name, env, domains, provider = 'vercel') => ({
  ID: id,
  Provider: provider,
  Snapshot: { ID: id, Name: name, Label: env, Env: env, Domains: domains },
  Checked: 1000,
})

const scanFor = (host, title, site) => ({
  items: [{ host, title, sites: [site], services: ['api'], roles: ['api'] }],
  scan: { revision: 1, graph: { host, candidates: ['site','domain','container','host'].map(kind => ({
    key: host + '/' + kind, kind, projects: [title], recommended: true,
    name: ['site','domain'].includes(kind) ? site : kind,
  })) } },
})
const discover = (sources, scans = [], c = catalog) => deskRows(c, scans, savedSources({ Sources: sources }, 1000000))
test('34 项候选只组合两个同名部署和唯一绑定，保留独立数据服务与仅解析记录', () => {
  const sources = [
    fixture('v','Orchid','production',['a.example','b.example']),
    fixture('r','Orchid / web','production',['c.example','d.example'],'railway'),
    fixture('pg','Data','services',[],'supabase'),
    fixture('zone','DNS','dns',['a.example',...Array.from({length:27},(_,i)=>'other'+i+'.example')],'dns'),
  ]
  for(const order of [sources,[...sources].reverse()]){
    const rows=discover(order)
    assert.equal(rows.length,34)
    assert.equal(rows.filter(n=>n.dnsOnly).length,27)
    assert.equal(recommendedDraft(rows,catalog,true).Picks.length,0)
    const [[name,sets]]=deploymentGroups(rows)
    assert.equal(name,'Orchid')
    assert.deepEqual(sets.map(s=>s.length),[3,3])
    const apps=reviseDraft({Picks:[]},sets.flat(),[name],catalog)
    const all=reviseDraft(apps,rows.filter(n=>n.service),[name],catalog)
    assert.equal(all.Picks.length,7)
    assert.deepEqual(all.Links,[])
    assert.equal(new Set(all.Picks.map(p=>p.Key)).size,7)
  }
  assert.equal(deploymentGroups(discover([{...sources[0],Issue:'denied'},...sources.slice(1)])).length,0)
})
test('图上调整同入口归属只清除失效依赖，移除最后一个测试节点时取消草稿配对', () => {
  const items = [{key:'west/site',host:'west',revision:7},{key:'west/domain',host:'west',revision:7}]
  const draft = {
    Picks:[...items.map(n=>({Key:n.key,Projects:['测试']})),{Key:'east/app',Projects:['生产']}],
    Links:[{From:'west/site',To:'db',Project:'测试'},{From:'east/app',To:'db',Project:'生产'}],
    Parents:{测试:'生产'},
  }
  const c = {projects:[],resources:[{key:'db',projects:['生产','测试']}]}
  const moved = reviseDraft(draft,items,['独立站'],c)
  assert.deepEqual(moved.Links,[draft.Links[1]])
  assert.deepEqual(moved.Parents,{})
  assert.equal(moved.Picks.filter(p=>p.Host==='west' && p.Revision===7 && p.Projects[0]==='独立站').length,2)
  assert.deepEqual(reviseDraft(draft,items,[],c).Picks,[draft.Picks[2]])
  assert.equal(draft.Links.length,2)
})
test('跳转别名按已确认的同主机目标成组核对，冲突或跨主机不推荐', () => {
  const alias = scanFor('west','web','www.shop.example')
  alias.scan.graph.candidates = alias.scan.graph.candidates.slice(0,2).map(n => ({
    ...n, evidence:'redirect-to:shop.example', recommended:false,
  }))
  const site = {kind:'site',name:'shop.example',host:'west',projects:['商城'],checks:[]}
  const run = resources => discover([], [alias], {...catalog,resources,projects:[{title:'商城',id:'a'}]})
  const rows = run([site])
  assert(rows.every(n => n.hint === '商城' && n.bucket === '待核对'))
  assert.equal(recommendedDraft(rows,catalog,true).Picks.length,0)
  assert(run([{...site,host:'east'}]).every(n => !n.hint))
  assert(run([site,{...site,projects:['其他']}]).every(n => !n.hint))
})
test('双向匹配完整入口，已确认的云归属贯穿代理、主机和服务，不按组件名建新项目', () => {
  const app = { ...fixture('one', 'frontend', 'production', ['www.shop.example']), Project: 'shop' }
  const c = { ...catalog, projects: [{ id: 'shop', title: '商城' }], hosted: [app] }
  const rows = discover([fixture('zone','shop.example','dns',['www.shop.example','help.shop.example'],'dns')],
    [scanFor('east','backend','www.shop.example')], c)
  assert.equal(rows.length, 5)
  const draft = recommendedDraft(rows, c, true)
  assert.equal(draft.Picks.length, 4)
  assert(draft.Picks.every(p => p.Projects.join() === '商城'))
  assert.deepEqual(draft.Links, [])
  assert.match(rows.find(r => r.kind === 'site' && r.host).source, /dns/)
  assert.match(rows.find(r => r.name === 'help.shop.example').reason, /解析/)
})
test('不同来源重名、同入口多归属、环境冲突和失效绑定不参与一键推荐', () => {
  const a = fixture('one','Shop','production',['www.shop.example'])
  const b = fixture('two','Shop','production',['other.shop.example'],'pages')
  const run = sources => recommendedDraft(discover(sources), catalog, true).Picks
  assert.equal(run([a,b]).length, 0)
  assert.equal(run([a,fixture('c','Other','production',a.Snapshot.Domains)]).length, 0)
  assert.equal(run([a,fixture('d','Shop','preview',a.Snapshot.Domains)]).length, 0)
  const stale = { ...a, Checked: 300 }
  assert.equal(run([stale,fixture('dns','shop.example','dns',a.Snapshot.Domains,'dns')]).length, 0)
  const denied = { ...a, Issue: 'denied' }
  assert.equal(run([denied,b]).length, 2)
  const existing = { ...catalog, projects: [{ id: 'p', title: 'Shop' }] }
  assert.equal(recommendedDraft(discover([a], [], existing), existing, true).Picks.length, 0)
})
test('按云项目身份配对生产与预览，只给所有者带入配对。不同环境不会共用检查', () => {
  const a = fixture('prod','Shop','production',['www.shop.example'])
  const b = fixture('qa','Shop','preview',['preview.shop.example'])
  b.Snapshot.ID = a.Snapshot.ID
  const rows = discover([b,a])
  const draft = recommendedDraft(rows,catalog,true)
  assert.equal(draft.Picks.length,3)
  assert.match(rows.find(n => n.name === 'preview.shop.example').reason,/登录/)
  assert.deepEqual(draft.Parents, { 'Shop 测试':'Shop' })
  assert.deepEqual(recommendedDraft(rows,catalog,false).Parents, {})
  assert.deepEqual(recommendedDraft(discover([a,b]),catalog,true),draft)
})
test('Railway 同项目同环境的多个服务跟随唯一入口，数据库缺少证据保持待确认', () => {
  const api = fixture('api','store / api','env-id',['api.shop.example'],'railway')
  const worker = fixture('worker','store / worker','env-id',[],'railway')
  for (const s of [api,worker]) Object.assign(s.Snapshot,{Project:'rail-id',Label:'production'})
  const rows = discover([worker,api,fixture('db','store','services',[],'supabase')],[scanFor('west','shop','api.shop.example')])
  assert.equal(recommendedDraft(rows,catalog,true).Picks.length,6)
  assert.deepEqual(rows.find(r => r.key === 'cloud:worker').titles,['shop'])
  assert.deepEqual(rows.find(r => r.key === 'cloud:db').titles,[])
})

test('同一 Supabase 实例沿用已确认的项目，其他实例和授权失效的记录保持待核对', () => {
  const platform = { ...fixture('ref','DB','services',[],'supabase'), Project:'p' }
  const rest = fixture('rest','DB','public',[],'supabase_public')
  rest.Snapshot.ID = platform.Snapshot.ID
  const picks = app => {
    const c = {...catalog, hosted:[app], projects:[{id:'p',title:'商城'}]}
    return recommendedDraft(discover([rest],[],c),c,true).Picks
  }
  assert.deepEqual(picks(platform).map(p => p.Projects),[['商城']])
  assert.deepEqual(picks({...platform,Issue:'denied'}),[])
  rest.Snapshot.ID = 'different'
  assert.deepEqual(picks(platform),[])
})
test('两台 VPS 共用入口时按同一部署归类，接入次序不改变推荐，保留两台主机', () => {
  const domain = 'www.shop.example'
  const east = scanFor('east','shop',domain)
  const west = scanFor('west','shop',domain)
  const dns = fixture('zone','shop.example','dns',[domain],'dns')
  const cloud = fixture('app','frontend','production',[domain])
  const draft = (sources,scans) => recommendedDraft(discover(sources,scans),catalog,true)
  const result = draft([dns,cloud],[east,west])
  assert.deepEqual(result,draft([cloud,dns],[west,east]))
  assert.equal(result.Picks.filter(p => p.Key.endsWith('/host')).length,2)
  assert.equal(result.Picks.filter(p => p.Key === 'cloud:app').length,1)
  assert(result.Picks.every(p => p.Projects.join() === 'shop'))
  assert.deepEqual(result.Links,[])
})
test('VPS 配对同时要求项目和入口证据，增量发现沿用已连接的生产身份', () => {
  const prod = scanFor('east','shop','shop.example')
  const qa = scanFor('west','shop-qa','qa.shop.example')
  assert.deepEqual(recommendedDraft(discover([], [qa,prod]),catalog,true).Parents,{'shop-qa':'shop'})
  assert.deepEqual(recommendedDraft(discover([], [qa,scanFor('east','shop','other.example')]),catalog,true).Parents,{})
  const verified = { ...fixture('one','Pine','production',['app.shop.example']), Project:'p' }
  const existing = { ...catalog, hosted:[verified], projects:[{ id:'p', title:'商城' }] }
  const preview = fixture('one','Pine','preview',[])
  assert.deepEqual(recommendedDraft(discover([preview],[],existing),existing,true).Parents,{'Pine 测试':'商城'})
  const other = { ...preview, Provider:'pages' }
  assert.deepEqual(recommendedDraft(discover([other],[],existing),existing,true).Parents,{})
})
test('预览按入口检查覆盖，不用同项目其他证书填补缺口', () => {
  const web = {kind:'site',key:'home',name:'a.example',checks:[{kind:'http'}]}
  const cert = {kind:'certificate',name:'b.example',checks:[{kind:'tls'}]}
  const dns = {kind:'domain',name:'a.example',checks:[{kind:'dns'}]}
  const result = previewCoverage([web,cert,dns,{kind:'container',checks:[]}])
  assert.equal(result.checked,3)
  assert.equal(result.missing.get('home'),'缺少 TLS 检查')
  const checked = { ...web, protocol:'https', projects:['store'] }
  const alias = { ...web, key:'alias', checks:[], projects:['store'] }
  const covered = previewCoverage([alias,checked,dns,{ ...cert,name:web.name }])
  assert.equal(covered.reused,1)
  assert.equal(covered.missing.size,0)
  for (const difference of [{name:'a.example/ready'}, {protocol:'http'}, {projects:['other']}]) {
    assert.match(previewCoverage([alias,{...checked,...difference}]).missing.get('alias'),/HTTP/)
  }
  assert.equal(previewCoverage([{ ...web,protocol:'http' },dns]).missing.size,0)
})
test('分离生产和预览，同域多来源只提一次，数据库不创建业务', () => {
  const sources = savedSources(
    {
      Sources: [
        fixture('a', 'Shop', 'production', ['www.shop.example']),
        fixture('b', 'Shop', 'preview', ['preview.shop.example']),
        fixture('zone', 'shop.example', 'dns', ['www.shop.example'], 'dns'),
        fixture('db', 'Shop', 'production', [], 'supabase'),
      ],
    },
    1000000,
  )
  const rows = deskRows(catalog, [], sources)
  assert.equal(rows.length, 5)
  assert.deepEqual(rows.find((n) => n.key === 'cloud:db').titles, [])
  assert.deepEqual(rows.find((n) => n.key === 'https://preview.shop.example').titles, ['Shop 测试'])
  const web = rows.find((n) => n.name === 'www.shop.example')
  assert.deepEqual(web.titles, ['Shop'])
  assert.match(web.source, /dns/)
  assert.match(web.source, /vercel/)
})
test('主机和代理按实际项目共享，保留不同主机的实例，已登记与排除的键不再推荐', () => {
  const scans = ['a', 'b'].map((host) => ({
    items: ['store', 'blog'].map((title) => ({ host, title, sites: [], services: ['web'], roles: ['web'] })),
    scan: {
      revision: 3,
      graph: {
        host,
        candidates: ['host', 'proxy', 'web'].map((name) => ({
          name,
          key: host + '/' + name,
          projects: name === 'host' ? [] : name === 'proxy' ? ['blog', 'store'] : ['blog'],
          kind: name === 'host' ? 'host' : 'container',
        })),
      },
    },
  }))
  const rows = deskRows({ ...catalog, ignored: ['a/web'], resources: [{ key: 'b/web', projects: [] }] }, scans, [])
  assert.equal(rows.length, 4)
  for (const n of rows) assert.deepEqual([...n.titles].sort(), ['blog', 'store'])
  assert.equal(new Set(rows.map((n) => n.key)).size, 4)
})
test('过期和失效来源不可直接确认，已接入平台增量继续显示', () => {
  const zone = fixture('zone', 'shop.example', 'dns', ['www.shop.example'], 'dns')
  const cold = savedSources({ Sources: [zone] }, 1600000)
  assert.equal(deskRows(catalog, [], cold)[0].stale, true)
  assert.equal(deskRows(catalog, [], savedSources({ Sources: [{ ...zone, Issue: 'denied' }] })).length, 0)
  const active = { ...catalog, hosted: [zone] }
  assert.equal(deskRows(active, [], cold)[0].stale, false)
})

test('单次任务不进入常驻服务，纠正按逻辑键和项目 ID 保存，证据变化后重新核对', () => {
  const unit = { kind: 'systemd', key: 'h/systemd/store.service', name: 'store.service', projects: ['store'], evidence: 'systemd-local' }
  const c = { projects: [{ id: 'p', title: '商城' }], resources: [] }
  const rows = (n, d) => deskRows(c, [{ items: [], scan: { revision: 7, graph: { host: 'h', candidates: [n] } } }], [], d)[0]
  const d = { Decisions: { [unit.key]: { Mode: 'assign', Evidence: unit.evidence, Projects: ['p'] } } }
  assert.deepEqual(rows(unit).titles, [])
  assert.deepEqual(rows(unit, d).titles, ['商城'])
  c.projects[0].title = '新名称'
  assert.deepEqual(rows(unit, d).titles, ['新名称'])
  assert.equal(rows({ ...unit, evidence: 'systemd-oneshot' }, d).bucket, '单次任务')
  assert.equal(rows({ ...unit, key: 'other' }, d).memory, '')
  c.projects.length = 0
  assert.equal(rows(unit, d).changed, true)
  assert.equal(rows({ ...unit, name: 'pascal-0123456789abcdef.service' }).bucket, '采集与运维')
})
test('快照换版、容器替换、宿主机项目列表变化不重复提醒，来源变化要提示', async () => {
  const n = { kind: 'container', key: 'h/app', source: 'h', projects: ['a','b'] }
  assert.equal(await stamp(signature(n)), await stamp(signature({ ...n, revision: 3, instance: 'new', projects: ['b','a'] })))
  assert.notEqual(signature(n), signature({ ...n, source: 'dns' }))
  assert.equal(signature({ ...n, kind: 'host' }), signature({ ...n, kind: 'host', projects: ['new'] }))
})

test('生产推荐保留跨环境共享节点，只剪掉测试归属',()=>{
  const titles = ['alpha', 'alpha-test', 'bravo']
  const stacks = titles.map((t, i) => scanFor('vps', t, ['alpha.example', 'test.alpha.example', 'bravo.example'][i]))
  const candidates = stacks.flatMap(({scan}, i) => scan.graph.candidates.slice(0, 3).map(n => ({
    ...n, key: titles[i] + '/' + n.kind, name: n.kind === 'container' ? titles[i] : n.name,
  })))
  for (const key of ['caddy', 'host'])
    candidates.push({ key, name: key, kind: key === 'host' ? 'host' : 'container', projects: titles, recommended: true })
  const rows = discover([], [{items: stacks.flatMap(s => s.items), scan: {revision: 1, graph: {host: 'vps', candidates}}}])
  const prod = recommendedDraft(rows, catalog, true, false)
  assert.equal(prod.Picks.length, 8)
  assert.deepEqual(prod.Picks.find(p => p.Key === 'caddy').Projects, ['alpha', 'bravo'])
  assert.ok(prod.Picks.every(p => !p.Projects.includes('alpha-test')))
  const all = recommendedDraft(rows, catalog, true, true)
  assert.equal(all.Picks.length, 11)
  assert.equal(all.Picks.find(p => p.Key === 'host').Projects.length, 3)
})

test('同机验证批次只分组，跳转和系统服务保留待核对，不凭名称创建监控', () => {
  const scan = (host, names) => ({items:[],scan:{revision:1,graph:{host,candidates:names.map(name=>({
    key:host+'/'+name, name, projects:[], recommended:false, kind:name.endsWith('.service')?'systemd':name.includes('.')?'site':'container',
    evidence:name.endsWith('.service')?'systemd-local':name.includes('.')?'route-unresolved:redirect':'no-compose-labels'
  }))}}})
  const rows = discover([], [scan('one',['pmst1234same-0','pmst1234same-1','example.org','reader.service']),
    scan('two',['pmst1234same-2'])])
  assert.equal(rows.length,5)
  assert.equal(rows.filter(n=>n.batch==='pmst1234same').length,2)
  assert.ok(rows.every(n=>n.bucket==='待核对' && !n.titles.length))
  assert.match(rows.find(n=>n.kind==='site').problem,/跳转/)
  assert.match(rows.find(n=>n.kind==='systemd').problem,/系统服务/)
  assert.deepEqual(recommendedDraft(rows,catalog).Picks,[])
})

test('完整长测批次仅折叠显示，序号缺失、跨机和用户决策不会被吞掉', () => {
  const candidates = ['pmf1123rc2','pmstabcdsame'].flatMap(batch=>Array.from({length:20},(_,i)=>{
    const instance=batch+i
    return {key:'one/instance/'+instance,instance,kind:'container',projects:[],name:batch+'-'+i,
      recommended:false,evidence:'no-compose-labels'}
  }))
  const scan = {items:[],scan:{revision:1,graph:{host:'one',candidates}}}
  const rows = discover([], [scan])
  assert.equal(rows.filter(n=>n.bucket==='长测资源').length,40)
  assert.deepEqual(recommendedDraft(rows,catalog,true).Picks,[])
  const decisions = {[candidates[0].key]:{Mode:'defer',Evidence:'no-compose-labels'}}
  const corrected = deskRows(catalog,[scan],[],{Decisions:decisions})
  assert.equal(corrected[0].bucket,'暂不推荐')
  assert.equal(corrected.filter(n=>n.bucket==='待核对').length,19)
  candidates[1].name=candidates[0].name
  assert.equal(discover([], [scan]).filter(n=>n.bucket==='长测资源').length,20)
})

test('简报按项目去重，来源角标按资源计，未知归属单列', () => {
  const rows = [
    { host: 'a', bucket: '项目建议', titles: ['A'] },
    { bucket: '共享资源', titles: ['A','B'] },
    { host: 'a', bucket: '待核对', titles: [] },
    { host: 'b', bucket: '长测资源', titles: ['C'] },
  ]
  const pair=['site','domain'].map(kind=>({...rows[2],kind,name:'example.org',aliasGroup:'www',problem:'归属未知'}))
  assert.equal(pendingCounts('s',pair).decisions,1)
  assert.deepEqual(pendingCounts('s',rows), {space:'s',agent:2,cloud:1,projects:2,unassigned:1,decisions:1})
})

test('same project default names stay selectable without duplicate recommendations',()=>{
 const app={...fixture('team','sample','production',['shop.example','app.vercel.app']),Project:'p'}
 app.Snapshot.Deployment='deployment'
 const c={...catalog,projects:[{id:'p',title:'Shop'}],resources:[{name:'shop.example',key:'site',kind:'site',protocol:'https',projects:['Shop'],checks:['http']}],hosted:[app,app]}
 const rows=deskRows(c,[],[])
 assert.equal(rows.length,1)
 assert.equal(rows[0].coveredBy,'shop.example')
 assert.equal(recommendedDraft(rows,c,true).Picks.length,0)
 c.resources[0].checks=[]
 assert.equal(deskRows(c,[],[]).some(r=>r.coveredBy),false)
})
test('one unlabelled sighting stays inspectable outside pending',()=>{
 const {scan}=scanFor('west','Shop','shop.example')
 const n={key:'west/instance/solo',instance:'solo',name:'single',kind:'container',projects:[],recommended:false,evidence:'no-compose-labels',firstSeen:true}
 scan.graph.candidates=[n]
 const list=()=>deskRows(catalog,[{scan,items:[]}],[])
 assert.equal(list()[0].bucket,'临时容器')
 assert.equal(pendingCounts('a',list()).agent,0)
 n.firstSeen=false
 assert.equal(pendingCounts('a',list()).agent,1)
})