import { checkAdvice, planScope } from './checkAdvice.js'
import { observing, registrarLabel, summary, siteReading } from './projectHealth.js'
import { coverageLabel, siteSpeed } from './briefing.js'
import { resourceCategory, resourceGroups } from './resourceGroups.js'
import React, { useState, useEffect, useRef } from 'react'
import {
  ArrowRight,
  Globe,
  LockKey,
  HardDrives,
  Cube,
  Database,
  Pulse,
  Graph,
  ListBullets,
  ClockCounterClockwise,
  Stack,
  WarningCircle,
  ArrowLeft,
  ArrowsClockwise,
} from '@phosphor-icons/react'
import { useTable } from '../prototype/Table.jsx'
import { origin, envName, kinds, moduleLabel, evidence, describe, routes, siteBranches, projectNames, changes, inGroup, reviewScan, scanStatus } from './discovery.js'
import './discovery.css'

export const icons = {
  platform: Stack,
  job: ClockCounterClockwise,
  host: HardDrives,
  domain: Globe,
  certificate: LockKey,
  site: Pulse,
  systemd: Pulse,
  container: Cube,
  database: Database,
}
const tabs = [
  ['拓扑图', Graph],
  ['资源明细', ListBullets],
  ['项目归类', Stack],
  ['版本变化', ClockCounterClockwise],
]
function matches(n, text) {
  return [n.name, n.host, kinds[n.kind], ...n.projects, evidence(n)]
    .join(' ')
    .toLowerCase()
    .includes(text.toLowerCase().trim())
}
export function Table({ items, columns, values, select, renderLast, filters, filterKey, inline, expanded, detail, pageSize }) {
  const [filter, set] = useState('')
  const rows = items.filter((x) => !filter || values(x)[1] === filter)
  const table = useTable(rows, columns, values, filterKey ?? filter, pageSize)
  const options = [...new Set(items.map((x) => values(x)[1]))]
  return (
    <>
      <div className="between recordTools">
        <div className="row">
          {filters ?? <select aria-label={'筛选' + columns[1]} value={filter} onChange={(e) => set(e.target.value)}>
            <option value="">全部{columns[1]}</option>
            {options.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>}
          <small>{rows.length} 条记录</small>
        </div>
        {table.sortMenu}
      </div>
      {detail && expanded && !table.items.includes(expanded) && detail}
      {rows.length ? (
        <div className="records">
          <table>
            <thead>
              <tr>{table.headers}</tr>
            </thead>
            <tbody>
              {table.items.map((item, i) => (
                <React.Fragment key={item.key || i}>
                <tr>
                  {values(item).map((x, j) => (
                    <td key={j} data-field={columns[j]}>
                      {j === 0 && select ? (
                        <button aria-expanded={inline ? expanded === item : undefined} onClick={() => select(item)}>{x}{inline && (expanded === item ? ' ▴' : ' ▾')}</button>
                      ) : j === columns.length - 1 && renderLast ? (
                        renderLast(item)
                      ) : (
                        x
                      )}
                    </td>
                  ))}
                </tr>
                {detail && expanded === item && <tr className="inlineAsset"><td colSpan={columns.length}>{detail}</td></tr>}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">没有匹配的记录</div>
      )}
      {table.pager}
    </>
  )
}

function signal(n) {
  if (!n.checks?.length) return 'unknown'
  const state=summary([n])
  if (['异常','外部异常'].includes(state)) return 'bad'
  if (['有风险','访问偏慢','超出参考范围'].includes(state)) return 'warn'
  return state==='正常' ? 'ok' : 'unknown'
}

// Only draw relationships supplied by the catalog. Layout order is not evidence of a call.
function SiteMap({ siteFocus, model, scan, node, proofs, query, card, set, inspected }) {
  const board = useRef(null)
  const arrow = React.useId().replace(/:/g,'')
  const [lines, draw] = React.useState([])
  const sections = ['站点入口', '主机、托管与代理', '应用与服务', '数据与任务']
  const column = n => ['domain','certificate','site'].includes(n.kind) ? 0
    : ['host','platform'].includes(n.kind) || n.evidence==='proxy-routes' ? 1 : ['database','job'].includes(n.kind) ? 3 : 2
  const all = [...new Map(model.nodes.map(n => [n.key, n])).values()]
  const branches = siteBranches(all,scan.graph.edges,proofs)
  const [focus, change] = useState(siteFocus?.current)
  const branch = !query && branches.length > 1 && focus !== '' ?
    (branches.find(b=>b.site.key===focus && b.keys.has(node.key)) ||
     branches.find(b=>b.site.key===node.key) || branches.find(b=>b.keys.has(node.key))) : undefined
  const nodes = branch ? all.filter(n=>branch.keys.has(n.key)) : all
  const hosts = new Map(nodes.filter(n=>n.kind==='host').map(n=>[n.host || n.name,n.key]))
  const keys = new Set(nodes.map(n=>n.key))
  const edges = new Map()
  function connect(a,b,type) {
    if (!a || !b || a===b || !keys.has(a) || !keys.has(b)) return
    const key = JSON.stringify([a,b].sort())
    if (!edges.has(key)) edges.set(key,{a,b,type})
  }
  for (const b of branch ? [branch] : branches)
    for (const e of b.redirects) connect(e.from,e.to,'跳转')
  for (const e of scan.graph.edges) connect(e.from,e.to,'依赖')
  for (const p of proofs) connect(p.left.key,p.right.key,'配置')
  for (const n of nodes) if (n.host && !['domain','certificate','site'].includes(n.kind))
    connect(hosts.get(n.host),n.key,'承载')
  const adjacent = new Set([node.key])
  for (const {a,b} of edges.values()) {
    if (a===node.key) adjacent.add(b)
    if (b===node.key) adjacent.add(a)
  }
  // Follow each direction separately. A shared host or sibling is not a call path.
  const path = new Set()
  for (const [from,to] of [['a','b'],['b','a']]) {
    const seen = new Set([node.key])
    for (const key of seen) for (const edge of edges.values()) {
      if (edge[from]!==key || !['依赖','跳转'].includes(edge.type) || (branch && !branch.keys.has(edge[to]))) continue
      path.add(edge)
      seen.add(edge[to])
    }
  }
  const highlighted = new Set(adjacent)
  for (const edge of path) {highlighted.add(edge.a);highlighted.add(edge.b)}
  const siteCard = n=>card(n,false,false,inspected && highlighted.size>1 && !highlighted.has(n.key) && signal(n)==='ok')
  const shown = nodes.filter(n=>!query || matches(n,query) || adjacent.has(n.key))
  const groups = sections.map((title,i)=>({title,items:shown.filter(n=>column(n)===i)})).filter(g=>g.items.length)
  const order = ['domain','certificate','site']
  if (groups[0]?.title===sections[0]) groups[0].items.sort((a,b)=>a.name.split('/')[0].localeCompare(b.name.split('/')[0]) || order.indexOf(a.kind)-order.indexOf(b.kind))
  if (branch && branch.redirects.length) {
    const rank = [branch.site.key,...branch.redirects.map(e=>e.to)]
    groups[0].items.sort((a,b)=>rank.indexOf(a.key)-rank.indexOf(b.key))
  }
  // Keep siblings near their upstream instead of following discovery order.
  for (let i=1;i<groups.length;i++) {
    const previous = new Map(groups[i-1].items.map((n,j)=>[n.key,j]))
    const rank = new Map()
    for (const {a,b} of edges.values()) {
      const key = previous.has(a) ? b : a
      const position = previous.get(a) ?? previous.get(b)
      if (position != null && !rank.has(key)) rank.set(key,position)
    }
    groups[i].items.sort((a,b)=>(rank.get(a.key) ?? all.length)-(rank.get(b.key) ?? all.length))
  }
  // Preserve upstream order within each host. Headers and cards share the SVG layout order.
  for (const g of groups) {
    if (g.title===sections[0] || g.title===sections[1]) continue
    const byHost = new Map()
    for (const n of g.items) {
      const host=hosts.has(n.host) ? n.host : ''
      if (!byHost.has(host)) byHost.set(host,[])
      byHost.get(host).push(n)
    }
    g.byHost=byHost
    g.items=[...byHost.values()].flat()
  }
  // Group visually only. Every check keeps its own identity, source and edges.
  const entrances = new Map()
  const entryGroup = groups.find(g=>g.title===sections[0])
  for (const n of entryGroup?.items || []) {
    const name=n.name.split('/')[0]
    if (!entrances.has(name)) entrances.set(name,[])
    entrances.get(name).push(n)
  }
  if (entryGroup) entryGroup.items=[...entrances.values()].flat()
  const peers=nodes.filter(n=>n.key!==node.key && adjacent.has(n.key))
  const healthy=peers.filter(n=>signal(n)==='ok')
  const sequence = groups.flatMap(g=>g.items)
  React.useLayoutEffect(()=>{
    const viewport=board.current.parentElement
    const card=board.current.querySelector('[aria-pressed=true]')
    if (!card) return
    if (branch && node.key===branch.site.key) {
      viewport.scrollTo(0,0)
      return
    }
    const a=viewport.getBoundingClientRect(), b=card.getBoundingClientRect()
    if (b.top<a.top || b.bottom>a.bottom) viewport.scrollTop+=b.top-a.top-36
    if (b.left<a.left || b.right>a.right) viewport.scrollLeft+=b.left-a.left-12
  },[node.key,branch?.site.key])
  const geometry = JSON.stringify([sequence.map(n=>[n.key,n.name,signal(n)]),[...edges.values()],node.key])
  React.useLayoutEffect(()=>{
    const root=board.current
    function layout(){
      const box=root.getBoundingClientRect()
      const positions=new Map([...root.querySelectorAll('.scanNode')].map((el,i)=>[sequence[i].key,{...sequence[i],rect:el.getBoundingClientRect()}]))
      const paths=[]
      const compact = getComputedStyle(root).flexDirection==='column'
      // Reuse a track only outside its occupied spans. Give selected links first choice.
      const tracks = new Map()
      function lane(axis,start,end,count) {
        if (!tracks.has(axis)) tracks.set(axis,Array.from({length:count},()=>[]))
        const slots=tracks.get(axis)
        const lo=Math.min(start,end), hi=Math.max(start,end)
        const overlaps=slots.map(slot=>slot.filter(([a,b])=>a<=hi && b>=lo).length)
        const index=overlaps.indexOf(Math.min(...overlaps))
        slots[index].push([lo,hi])
        return 8+4*index
      }
      const selected = e=>Number(e.a===node.key || e.b===node.key)
      for(const edge of [...edges.values()].sort((a,b)=>selected(b)-selected(a))){
        const {a,b,type}=edge
        let from=positions.get(a),to=positions.get(b)
        if (!from || !to) continue
        const active=!!selected(edge) || path.has(edge)
        if(from.rect.left>to.rect.left) [from,to]=[to,from]
        const same=from.rect.left===to.rect.left
        if (!active && (compact || type==='承载' || (sequence.length>16 && type==='配置'))) continue
        if (type==='承载' && node.kind==='host' && peers.length>4) continue
        const x=from.rect.right-box.left,y=from.rect.top+from.rect.height/2-box.top
        const u=(same?to.rect.right:to.rect.left)-box.left,v=to.rect.top+to.rect.height/2-box.top
        const states=[signal(from),signal(to)]
        const status=['bad','warn','unknown'].find(s=>states.includes(s)) || 'ok'
        let d
        if (same) {
          const side=x+lane(x,y,v,4)
          d=`M${x} ${y} C${side+10} ${y} ${side+10} ${v} ${u} ${v}`
        } else if (u-x>from.rect.width) {
          const top=lane('top',x,u,5)-4
          const left=x+lane(x,y,top,4), right=u-lane(u,top,v,4)
          d=`M${x} ${y} H${left} V${top} H${right} V${v} H${u}`
        } else {
          const mid=(x+u)/2
          d=`M${x} ${y} C${mid} ${y} ${mid} ${v} ${u} ${v}`
        }
        paths.push({d,direct:!!selected(edge),active,status,type,reverse:from.key!==a})
      }
      draw(paths.sort((a,b)=>Number(a.active)-Number(b.active)))
    }
    layout()
    const observer=new ResizeObserver(layout)
    observer.observe(root)
    for (const el of root.querySelectorAll('.scanNode')) observer.observe(el)
    return ()=>observer.disconnect()
  },[geometry])
  const reading = n => siteReading(n)+(n.latest?.State==='ok' && n.latest.MS!=null?' '+n.latest.MS+' ms':'')
  const label = b => b.site.name + (branches.some(other=>other!==b && other.site.name===b.site.name) ? ' · '+(b.site.host || origin(b.site)) : '')
  function switchSite(key) {
    if (siteFocus) siteFocus.current=key
    change(key)
    if (key) set(key)
    board.current.parentElement.scrollTo(0,0)
  }
  return <>
    <div className="between mapCaption"><b><Graph/> 站点拓扑</b><small><span className="pointerHint">悬停看读数</span><span className="touchHint">左右滑动</span> · 点击看下方概况</small></div>
    <details className="mapLegend"><summary>连线说明</summary>实线表示依赖，虚线表示配置、跳转或承载。同一主机上的服务不一定互相调用。</details>
    {signal(node)==='warn' && node.kind==='site' && node.latest?.State==='ok' && <div className="siteImpact">
      <b>网站可访问，响应{siteReading(node)} · {node.latest.MS} ms</b>
      <span>正常参考低于 {siteSpeed[0]} ms。{branch?.redirects.length ? '入口配置了跳转。':''}{peers.length>0 && '直接关联的 '+peers.length+' 项中，'+healthy.length+' 项检查正常。'}尚不能确定哪一段耗时，先看性能趋势。</span>
    </div>}
    {(signal(node)==='bad' || node.latest?.State==='warn') && <div className="siteImpact" role="status">
      <b>{node.name} · {summary([node])} · {describe(node,scan)}</b>
      <span>{peers.length ? '图中直接关联 '+peers.length+' 项，其中 '+healthy.length+' 项检查正常。' : '暂无已确认的直接关联。'}尚不能据此判断故障原因。</span>
    </div>}
    {!query && branches.length > 1 && <div className="siteChoices" role="group" aria-label="按站点查看">
      <select aria-label="选择站点入口" value={branch?.site.key || ''} onChange={e=>switchSite(e.target.value)}>
        <option value="">全部资源 · {all.length}</option>
        {branches.map(b=><option key={b.site.key} value={b.site.key}>{label(b)} · {siteReading(b.site)}</option>)}
      </select>
      <button aria-pressed={!branch} onClick={()=>switchSite('')}>全部资源 · {all.length}</button>
      {branches.map(b=><button key={b.site.key} aria-pressed={b===branch}
        onClick={()=>switchSite(b.site.key)}>
        <span className={'signal-'+signal(b.site)} aria-hidden="true">● </span>
        <b title={reading(b.site)}>{label(b)}</b>
      </button>)}
    </div>}
    {branch && branch.redirects.length>0 && <details><summary>入口跳转 · {branch.target.name}</summary>
      <small>{branch.site.name} → {branch.target.name} · 按同机代理配置显示。共有 {branches.filter(b=>b.redirects.length && b.target.key===branch.target.key).length} 个入口跳转到此站点。</small></details>}
    {branch && (branch.unresolved || !nodes.some(n=>!['domain','site','certificate'].includes(n.kind))) &&
      <small>尚未确认这个入口的后端。可在「全部资源」查看项目中的其他服务。</small>}
    <div className="siteScroll"><div className="siteMap" ref={board}>
      <svg aria-hidden="true">
        <defs><marker id={arrow} orient="auto-start-reverse" markerWidth="5" markerHeight="5" refX="5" refY="2.5"><polygon points="0,0 5,2.5 0,5" fill="context-stroke"/></marker></defs>
        {lines.map((l,i)=><path key={i} d={l.d}
        {...(l.active && ['依赖','跳转'].includes(l.type) ? {[l.reverse?'markerStart':'markerEnd']:'url(#'+arrow+')'} : {})} data-direct={l.direct} data-active={l.active} data-type={l.type} data-link={l.type==='依赖'} data-ok={l.status==='ok'} data-status={l.status} data-reverse={l.reverse}/>)}</svg>
      {groups.map(g=><section key={g.title}><small>{g.title} · {g===entryGroup?entrances.size:g.items.length}</small>
        {g===entryGroup ? [...entrances].map(([name,checks])=><div key={name} className="entryBundle" role="group" aria-label={name}>

          {checks.map(siteCard)}
        </div>) : g.byHost ? [...g.byHost].map(([host,items])=><React.Fragment key={host}>
          {host && <small className="hostCaption">运行于 {host}</small>}
          {items.map(siteCard)}
        </React.Fragment>) : g.items.map(siteCard)}
      </section>)}
    </div></div>
    {adjacent.size>1 && <div className="row relatedNodes" aria-label="当前节点的直接关联">
      {[...edges.values()].filter(e=>e.a===node.key || e.b===node.key).map(({a,b,type})=>{
        const other=nodes.find(n=>n.key===(a===node.key ? b : a))
        return other && <button key={other.key} onClick={()=>set(other.key)}>
          {relation(type,a===node.key,other)+' · '+(other.evidence==='proxy-routes'?'反向代理':kinds[other.kind])+' · '+other.name}
        </button>
      })}
    </div>}
  </>
}

function relation(type,forward,other) {
  if (type==='承载') return forward?'承载':'运行于'
  if (type==='跳转') return forward?'跳转至':'来自'
  if (type!=='依赖') return '配置关联'
  if (other.kind==='certificate') return 'HTTPS 证书'
  if (other.kind==='domain') return '访问域名'
  if (other.evidence==='proxy-routes') return '请求转发'
  return forward?'依赖':'被以下资源使用'
}

export function Topology({ scan, model, query, node, set, detail, children, proofs = [], siteMap = false, events, siteFocus, coverage, inspected=true }) {
  const panel = useRef()
  const canvas = useRef()
  const previous = useRef(node.key)
  useEffect(() => {
    if (!siteMap && node.key !== previous.current && node.checks && getComputedStyle(panel.current).position !== 'static')
      canvas.current.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest', inline:'nearest'})
    previous.current = node.key
  }, [node.key])
  function inspect(key) {
    set(key)
    if (siteMap) requestAnimationFrame(()=>panel.current?.scrollIntoView({block:'nearest'}))
    else if (getComputedStyle(panel.current).position === 'static') panel.current.scrollIntoView({ block: 'nearest' })
  }
  const hasMatch = (p) => p.chain.some((n) => matches(n, query))
  const links = model.links.filter(hasMatch)
  const lanes = model.lanes.map((lane) => ({
    ...lane, paths: lane.paths.filter(hasMatch), other: lane.other.filter((n) => matches(n, query)),
  })).filter((lane) => lane.paths.length || lane.other.length || (lane.host && matches(lane.host, query)))
  const related = scan.graph.edges.filter((e) => e.from === node.key || e.to === node.key)
  const peers = new Map(model.nodes.map((n) => [n.key, n]))
  const connections = [...new Set(related.map((e) => (e.from === node.key ? e.to : e.from)))]
    .map((k) => peers.get(k))
    .filter(Boolean)
  const bindings = proofs.filter(p => p.left.key === node.key || p.right.key === node.key)
  const Icon = icons[node.kind]
  const watching = n => siteMap && events?.some(e=>observing(e,n))
  function card(n, cross = false, compact = false, muted = false) {
    const Glyph = icons[n.kind]
    const short = name => name.replace(/^.+?[-_](?=(?:api|web|redis|postgres|(?:historical-|realtime-)?worker)[-_]?[0-9]*$)/i,'')
    const alias = siteMap && n.kind==='container' && n.name.length>20 && !model.nodes.some(m=>
      m.key!==n.key && m.kind==='container' && short(m.name)===short(n.name)) ? short(n.name) : n.name
    const status = watching(n) ? '恢复观察中' : siteMap && n.checks?.length ? (n.latest?.State==='unknown' && signal(n)!=='bad' ? coverageLabel(n) : siteReading(n))
      : ({ ok:'正常', bad:'异常', warn:'需关注', unknown:'未知' }[n.latest?.State] || '待验证')
    return (
      <button
        key={n.key}
        aria-label={compact ? kinds[n.kind]+' · '+n.name+' · '+describe(n,scan) : undefined}
        title={n.name + ' · ' + describe(n, scan)}
        className="scanNode" data-muted={muted || undefined}
        data-related={node.checks && connections.some(c => c.key === n.key)}
        aria-pressed={inspected && node.key === n.key}
        onClick={() => inspect(n.key)}
      >
        <Glyph />
        <small>{siteMap && n.evidence==='proxy-routes'?'反向代理':cross || n.provider ? origin(n) : kinds[n.kind]}</small>
        {!compact && <b>{alias}{siteMap && n.host && model.nodes.some(m=>m!==n && m.kind===n.kind && m.name===n.name && m.host!==n.host) && ' · '+n.host}</b>}
        <small className={watching(n) ? 'signal-warn' : siteMap ? 'signal-'+signal(n) : n.latest ? 'signal-' + n.latest.State : n.excluded ? 'warn' : ''}>
          {n.checks?.length && n.latest && !scan.trial
            ? status
            : coverage?.get(n.key)?.group==='可复用检查'?'复用公网':describe(n, scan)}
        </small>
      </button>
    )
  }
  function path({ chain, proof }, i, host) {
    const domain = chain.find(n => n.kind === 'domain')
    const route = host && domain && !chain.includes(host) ? [domain, host, ...chain.filter(n => n !== domain)] : chain
    const cross = proof.startsWith('manual:')
    return (
      <div className="scanRoute" key={i}>
        <div className="chain">
          {route.map((n, j) => (
            <React.Fragment key={n.key}>
              {j > 0 && <span className="routeLine" data-flow={!scan.trial && n.latest?.State === 'ok' && route[j-1].latest?.State === 'ok'}><ArrowRight /></span>}
              {card(n, cross)}
            </React.Fragment>
          ))}
        </div>
        <small>
          {cross ? (proof === 'manual:cross-host' ? '跨主机依赖' : envName(proof.slice(14))) + (scan.trial ? ' · 预览关系' : ' · 管理员已确认') : proof
            ? (proof.endsWith('/conditional') ? '条件路由' : '默认路由') + (proof === 'systemd-socket' || proof.includes('/@unix/') ? ' · systemd 套接字' : ' · 共享网络 ' + proof.split('/')[1])
            : chain.every(n => n.evidence === 'public-url') ? '公网独立检测' : '上游待确认'}
        </small>
      </div>
    )
  }
  return (
    <div className={'scanGrid'+(siteMap?' siteGrid':'')}>
      {siteMap ? <SiteMap {...{siteFocus,model,scan,node,proofs,query,card,set,inspected}}/> : <div className="scanCanvas" ref={canvas}>
        {links.map((p,i) => path(p,i))}
        {lanes.map(({ name, host, paths, other }) => (
          <section className="hostLane" key={name || 'scan'}>
            {model.lanes.length > 1 && <h3>{name || '独立接入'}</h3>}
            {host && !paths.some(p => p.chain.some(n => n.kind === 'domain')) && (
              <div className="scanHost">
                <small>宿主机 · 关联 {host.projects.length} 个项目</small>
                {card(host)}
              </div>
            )}
            {paths.map((p,i) => path(p,i,host))}
            {other.length > 0 && (
              <>
                <small>其他资源 · {other.length}</small>
                <div className="scanLoose">{other.map((n) => card(n))}</div>
              </>
            )}
          </section>
        ))}
        {!links.length && !lanes.length && (
          <small>{query ? '没有匹配的路径' : '暂未发现可连接的服务，请核对采集范围。'}</small>
        )}
      </div>}
      <aside className="scanDetail" ref={panel} hidden={siteMap && !inspected}>
        <small>节点详情　/　{kinds[node.kind]}</small>
        <h3>
          <Icon />
          {node.name}
        </h3>
        <strong className={watching(node) ? 'signal-warn' : siteMap ? 'signal-'+signal(node):node.latest ? 'signal-' + node.latest.State : node.excluded ? 'warn' : ''}>
          {watching(node) && '恢复观察中 · 最新读数 '}{siteMap && node.kind==='site' && node.latest?.State==='ok' && node.latest.MS>=siteSpeed[0] && siteReading(node)+' · '}{coverage?.get(node.key)?.group==='可复用检查'?'复用公网检查 · 未单独验证源站':describe(node, scan)}
        </strong>
        {siteMap && <p>{node.kind==='domain' ? '将域名解析到站点入口。' : node.kind==='site' ? '从公网检查访问结果和响应时间。' : resourceGroups[resourceCategory(node)]?.[3]}</p>}
        {siteMap && node.kind==='domain' && <small>{node.dns?.Text || '解析待验证'} · 注册商 {registrarLabel(node)}{node.dnsHosts?.length ? ' · DNS 授权来源 '+node.dnsHosts.map(p=>p==='dns'?'Cloudflare':'DigitalOcean').join('、') : ''}</small>}
        {siteMap && children}
        <details open={!siteMap}><summary>{siteMap ? '关联资源与识别依据' : '识别依据'}</summary>
        {node.checks && !!connections.length && <small>直接相连的 {connections.length} 个节点</small>}
        {!!node.latest?.Task?.trigger && <small>最近触发 · {new Date(node.latest.Task.trigger*1000).toLocaleString('zh-CN')}</small>}
        {!!node.latest?.Task?.next && <small>计划触发 · {new Date(node.latest.Task.next*1000).toLocaleString('zh-CN')}</small>}
        {!!node.latest?.TaskEnded && <small>最近完成 · {new Date(node.latest.TaskEnded*1000).toLocaleString('zh-CN')}</small>}
        {!!bindings.length && <div>
          <small>平台关联 · 仅作归属依据</small>
          {bindings.map(({ left, right, type }) => {
            const peer = node.key === left.key ? right : left
            return <button key={peer.key} onClick={() => set(peer.key)}>{type} · {peer.name}</button>
          })}
        </div>}
        {!siteMap && children}
        <p>{scan.trial && (node.provider || node.evidence === 'public-url') ? '本次预览包含的' + (node.provider || '公网') + '资源' : evidence(node)}</p>
        <div>归属 · {node.projects.join('、') || '待确认'}</div>
        {node.checks ? (
          <div>
            {scan.trial ? '确认后 · ' + planScope(node) : node.host ? `来自 ${node.host} · 第 ${node.revision} 版` : `${origin(node)} · 已确认接入`}
          </div>
        ) : (
          <div>
            建议 · {node.excluded ? '暂不纳入' : node.recommended ? '可纳入预览' : '人工核对'} ·{' '}
            {node.confidence === 'high' ? '高' : '低'}置信度
          </div>
        )}
        {(scan.trial || !node.checks) && checkAdvice(node) && <small>检查建议 · {checkAdvice(node)}</small>}
        {(node.instance || (node.provider && node.latest?.Instance)) && (
          <div>
            {node.latest?.Instance ? '采样实例' : '发现时实例'} ·{' '}
            {(node.latest?.Instance || node.instance).slice(0, 12)}
          </div>
        )}
        {node.instance && node.latest?.Instance && node.instance !== node.latest.Instance && (
          <small className="warn">登记实例 · {node.instance.slice(0, 12)}，与采样不同</small>
        )}
        {!!connections.length && (
          <div>
            <small>相邻资源</small>
            {connections.map((n) => (
              <button key={n.key} onClick={() => set(n.key)}>
                {n.host && n.host + ' · '}{kinds[n.kind]} · {n.name}
              </button>
            ))}
          </div>
        )}
        </details>
        {detail && (
          <button className="border" onClick={detail}>
            查看资源明细 <ArrowRight />
          </button>
        )}
      </aside>
    </div>
  )
}

function Comparison({ review, query, project }) {
  const items = [...review.rows, ...review.absent].filter((r) =>
    (inGroup(r.node || r.prior, project) || (r.prior && inGroup(r.prior, project))) &&
    [r.node?.name, r.prior?.name, r.node?.instance, r.prior?.instance, r.change, ...r.projects, kinds[(r.node || r.prior).kind]]
      .join(' ').toLowerCase().includes(query.toLowerCase().trim()))
  const config = (r) => r.prior
    ? (r.prior.checks.length ? '监控中' : '仅登记') + ' · ' + r.prior.projects.join('、')
    : r.lifecycle ? r.change : r.mode === 'ignore' ? '已跳过' : '未入库'
  return (
    <>
      <p>对照当前已确认配置。新增项需选择后再预览，实例替换沿用原服务历史。本次未见或未授权的资源不会自动移除。</p>
      <Table
        key={project + query}
        columns={['资源名称', '复扫变化', '类型', '已确认配置', '登记实例', '本次实例']}
        items={items}
        values={(r) => [
          (r.node || r.prior).name, r.change, kinds[(r.node || r.prior).kind], config(r),
          r.prior?.instance?.slice(0, 12) || '—', r.node?.instance?.slice(0, 12) || '—',
        ]}
      />
    </>
  )
}

function Result({ scan, prior, query, review }) {
  const g = scan.graph
  const [project, pick] = useState('')
  const [tab, view] = useState(0)
  const [selected, set] = useState('')
  const formal = new Map((review?.rows || []).filter(r => r.prior).map(r => [r.key, r.prior]))
  const projects = projectNames(g)
  const model = routes(g, project)
  const nodes = model.nodes
  const node =
    nodes.find((n) => n.key === selected) ||
    nodes.find((n) => n.kind === 'site') ||
    nodes.find((n) => n.kind !== 'host') ||
    model.host
  const select = (n) => {
    set(n.key)
    view(0)
  }
  const group = (p) => {
    pick(p)
    set('')
    view(0)
  }
  const delta = prior ? changes(scan, prior).filter(([n]) => inGroup(n, project) && matches(n, query)) : []
  const changed = review && review.rows.filter((r) => !['未变化', '已跳过'].includes(r.change)).length + review.absent.length
  const groups = [...projects, ...(g.candidates.some((n) => !n.projects.length) ? ['?'] : [])].map((p) => {
    const members = g.candidates.filter((n) => inGroup(n, p))
    return { p, members, title: p === '?' ? '待确认' : p }
  })
  const summary = ({ members, title }) => [
    title,
    members.some((n) => n.kind === 'site') ? '含网站入口' : '无网站入口',
    members.length,
    members.filter((n) => n.projects.length > 1).length,
    members.filter((n) => n.kind === 'site').length,
    members.filter((n) => n.excluded).length,
  ]
  return (
    <>
      <div className="between scanGroups">
        <div className="row">
          <select value={project} aria-label="项目归类筛选" onChange={(e) => group(e.target.value)}>
            <option value="">全部候选项目 · {projects.length}</option>
            {groups.map(({ p, title }) => (
              <option key={p} value={p}>
                {title}
              </option>
            ))}
            {g.candidates.some((n) => n.projects.length > 1) && <option value="*">共享资源</option>}
          </select>
          <span>{nodes.length} 项候选资源</span>
          <small>{review ? '已登记 ' + nodes.filter(n => formal.has(n.key)).length + ' · 已配置监控 ' + nodes.filter(n => formal.get(n.key)?.checks.length).length : '历史快照'} · 正式归属以入库为准</small>
        </div>
        <small>采集于 {new Date(g.collectedAt).toLocaleString('zh-CN', { hour12: false })}</small>
      </div>
      <div className="scanTabs">
        {tabs.map(([label, Icon], i) => (
          <button key={label} aria-pressed={tab === i} onClick={() => view(i)}>
            <Icon />
            {label}
          </button>
        ))}
        {review && !review.initial && (
          <button aria-pressed={tab === 4} onClick={() => view(4)}>
            <ArrowsClockwise />复扫对比 · {changed}
          </button>
        )}
      </div>
      {tab === 4 && review && <Comparison review={review} project={project} query={query} />}
      {tab === 0 && (
        <Topology scan={scan} model={model} query={query} node={node} set={set} detail={() => view(1)} />
      )}
      {tab === 1 && (
        <Table
          key={project + query}
          columns={['资源名称', '类型', '候选归属', '正式纳管', '采集时状态', '识别依据']}
          items={nodes.filter((n) => matches(n, query))}
          values={(n) => [
            n.name,
            kinds[n.kind],
            n.projects.join('、') || '待确认',
            !review ? '历史快照' : formal.has(n.key) ? (formal.get(n.key).checks.length ? '已配置监控' : '仅登记') : '未纳管',
            describe(n, scan),
            evidence(n),
          ]}
          select={select}
        />
      )}
      {tab === 2 && (
        <>
          <p>按 Compose 标签和代理转发关系归类。共享资源在各项目中分别列出，全部项目按资源键去重。</p>
          <Table
            key={query}
            columns={['候选项目', '入口类型', '资源', '共享', '网站', '暂不纳入']}
            items={groups.filter((x) => x.title.toLowerCase().includes(query.toLowerCase().trim()))}
            values={summary}
            select={(x) => group(x.p)}
          />
        </>
      )}
      {tab === 3 &&
        (prior ? (
          <>
            <p>
              第 {prior.revision} 版 → 第 {scan.revision} 版 · 本次未见的资源仍保留历史，不能据此判断已删除。
            </p>
            <Table
              key={project + query}
              columns={['资源名称', '变化', '类型', '项目归属']}
              items={delta}
              values={([n, tag]) => [n.name, tag, kinds[n.kind], n.projects.join('、') || '待确认']}
            />
          </>
        ) : (
          <div className="empty">这是第一次发现，暂无更早版本。</div>
        ))}
    </>
  )
}

export function Discovery({ data, initial, request, query, states, add, initialize, catalog, rescan, busy }) {
  const devices = (data.Devices || []).filter(d => d.State !== 'revoked' || d.Host === initial)
  const [choice, choose] = useState(initial)
  const device = devices.find((d) => d.Host === choice) || devices.find((d) => d.Revision) || devices[0]
  const [rev, version] = useState(0)
  const [result, update] = useState(null)
  const host = device?.Host
  const latest = device?.Revision || 0
  const current = rev || latest
  // A successful rescan can renew the timestamp without creating a revision.
  const key = JSON.stringify([data.Space, host, current, current === latest ? device?.Received : 0])
  useEffect(() => {
    if (!latest) return
    let canceled = false
    const get = (revision) => request('discovery', { space: data.Space, host, revision }).then((r) => r.Scan)
    Promise.all([get(current), current > 1 ? get(current - 1) : null])
      .then(([scan, prior]) => {
        if (!canceled) update({ key, scan, prior })
      })
      .catch(() => {
        if (!canceled) update({ key, error: true })
      })
    return () => {
      canceled = true
    }
  }, [data, host, current, key])
  if (!device)
    return (
      <div className="empty">
        <h3>尚无设备</h3>
        <p>接入 Linux Agent 后，在这里查看项目和依赖关系。</p>
        {data.Role !== 'viewer' && (
          <button className="primary" onClick={() => add()}>
            安装 Agent
          </button>
        )}
      </div>
    )
  const loaded = result?.key === key
  const scan = loaded && result.scan
  const g = scan?.graph
  const review = scan && current === latest ? reviewScan(scan, catalog) : null
  const waiting = device.Rescan === 'pending'
  return (
    <section className="scanPage">
      <div className="between">
        <div className="row">
          <select
            aria-label="选择设备"
            value={host}
            onChange={(e) => {
              choose(e.target.value)
              version(0)
            }}
          >
            {devices.map((d) => (
              <option key={d.Host}>{d.Host}</option>
            ))}
          </select>
          <span className={'tag ' + (device.State === 'online' ? 'good' : 'unknown')}>{states[device.State]}</span>
          {initialize && device.State === 'online' && (
            <button className="border" disabled={busy || waiting} onClick={() => { version(0); rescan([host]) }}>
              <ArrowsClockwise />{waiting ? '复扫中' : '立即复扫'}
            </button>
          )}
          {device.State === 'revoked' && <strong>历史发现快照 · 已停止更新</strong>}
          {g && device.State !== 'revoked' &&
            ['docker', 'proxy', 'systemd'].filter(k => g[k]).map((k) => (
              <small key={k} className={g[k] === 'ok' ? 'good' : 'warn'}>
                {k === 'docker' ? 'Docker' : k === 'systemd' ? 'systemd' : '代理'} · {moduleLabel[g[k]]}
              </small>
            ))}
        </div>
        {!!latest && (
          <div className="row">
            <button disabled={current <= 1} onClick={() => version(current - 1)}>
              <ArrowLeft />
              上一版
            </button>
            <strong>
              第 {current} / {latest} 版
            </strong>
            <button disabled={current >= latest} onClick={() => version(current + 1 === latest ? 0 : current + 1)}>
              下一版
              <ArrowRight />
            </button>
            {initialize && scan && current === latest && device.State !== 'revoked' && !device.AwaitingScan && (
              <button className="primary" disabled={busy || waiting} onClick={() => initialize(scan)}>
                {review.initial ? '选择监控范围' : '核对并更新资源'}
              </button>
            )}
            {!!rev && <button onClick={() => version(0)}>最新</button>}
          </div>
        )}
      </div>
      {device.State !== 'revoked' && scanStatus(device) && (
        <p role="status" className={device.Rescan === 'expired' ? 'warn' : ''}>
          {scanStatus(device)}
          {waiting ? ' · 由 Agent 在下次心跳按原授权范围采集，等待最多 2 分钟。'
            : device.Rescan === 'expired' ? ' · 请核对 Agent 版本、时钟和连接。旧版仍按原周期上报。'
              : device.Completed ? ' · ' + new Date(device.Completed * 1000).toLocaleString('zh-CN', { hour12: false }) : ''}
        </p>
      )}
      {!latest ? (
        <div className="empty">
          {device.State === 'revoked' ? '没有保留的历史快照。' : device.State === 'pending' ? '等待配对，配对后将自动刷新。' : '尚未收到快照，请检查 Agent 连接。'}
        </div>
      ) : !loaded ? (
        <p>正在读取发现结果…</p>
      ) : result.error ? (
        <p role="alert">快照暂不可用，请刷新后重试。</p>
      ) : (
        <>
          {(device.State !== 'online' || current !== latest || g.docker !== 'ok' || g.proxy !== 'ok') && (
            <p className="row warn">
              <WarningCircle />
              {device.State !== 'online' || current !== latest ? '仅显示历史记录，当前运行状态未知。' : ''}
              {g.docker !== 'ok' || g.proxy !== 'ok' ? '部分模块未采集，不能据此判断资源缺失。' : ''}
            </p>
          )}
          <Result key={key + (current === latest)} scan={scan} prior={result.prior} query={query} review={review} />
        </>
      )}
    </section>
  )
}
