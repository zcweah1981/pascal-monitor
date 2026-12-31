import { coverageLabel, siteSpeed } from './briefing.js'

export function projectCount(rows) {
  const count = new Set(rows.map(({p})=>p.parent || p.id)).size
  return count+' 个项目'+(count<rows.length?'的 '+rows.length+' 个环境':'')
}

export function scopeActivity(brief, keys) {
  if (!keys) return brief
  const items=(brief?.Activity || []).filter(r=>keys.has(r.Key))
  return {
    Recovered:items.reduce((n,r)=>n+r.Recovered,0),
    RecoveryGroups:items.reduce((n,r)=>n+r.RecoveryGroups,0),
    Recurring:items.flatMap(r=>r.Recurring || []).sort((a,b)=>b.Count-a.Count).slice(0,3),
  }
}

export function projectNodes(resources,project) {
  const owned = resources.filter(n=>n.projects.includes(project.title))
  const hosts = new Set(owned.map(n=>n.host).filter(Boolean))
  return [...owned,...resources.filter(n=>n.kind==='host' && hosts.has(n.host || n.name) && !owned.includes(n))]
}

// 仅供阅读趋势，告警始终以服务端策略为准。
// Only adjust the current display. History and alert decisions use the original sample.
export function currentCatalog(catalog, now = Date.now()/1000) {
  if (!catalog?.resources) return catalog
  return {...catalog,resources:catalog.resources.map(n=>{
    const p=n.latest
    if(n.kind!=='certificate' || !p?.TLSExpires || p.Days==null || p.State==='unknown') return n
    const Days=Math.floor((p.TLSExpires-now)/86400)
    return {...n,latest:{...p,Days}}
  })}
}

export function normalBeforeClose(samples, event) {
  if(event.Rule!=='check' || event.Phase!=='resolved') return []
  const normal=[]
  let next=event.Ended
  for (let i=samples.length-1;i>=0;i--) {
    const p=samples[i]
    if (p.At>event.Ended) continue
    if (p.At<=event.Opened || p.State!=='ok' || p.Replayed || p.Job?.Received ||
        (normal.length && normal[0].Instance!==p.Instance) || (p.Seconds && next-p.At>2*p.Seconds+10)) break
    normal.unshift(p)
    next=p.At
  }
  return normal
}

const bands = {CPU:[75,90], Memory:[80,90], Disk:[80,95], MS:siteSpeed, Days:[30,7]}
export function referenceGrade(node,metric,last) {
  const key = metric || (node.kind === 'site' ? 'MS' : node.kind === 'certificate' ? 'Days' : ['host','container'].includes(node.kind) ? 'CPU' : '')
  const x = last ?? node?.latest?.[key]
  if ((key==='MS' && node.kind!=='site') || !bands[key] || !Number.isFinite(x) || (!metric && node.latest.State === 'unknown')) return null
  const [a,b] = bands[key], days = key === 'Days'
  const grade = days ? x <= b ? 2 : x <= a ? 1 : 0 : x >= b ? 2 : x >= a ? 1 : 0
  return {key,x,a,b,days,grade}
}
export function siteReading(node) {
  const state = summary([node])
  return state==='访问偏慢' ? (referenceGrade(node).grade===2?'严重偏慢':'轻微偏慢') : state
}

export function projectReadings(nodes) {
  const sites = nodes.filter(n=>n.kind==='site' && n.checks.length)
  const inside = nodes.filter(n=>n.checks.length && !['site','domain','certificate'].includes(n.kind))
  const internal=inside.length ? summary(inside) : '无内部检查'
  const status=sites.length ? summary(sites) : '无入口检查'
  const slowest=sites.filter(n=>n.latest?.State==='ok' && Number.isFinite(n.latest.MS)).sort((a,b)=>b.latest.MS-a.latest.MS)[0]
  const risks=['异常','外部异常','有风险','超出参考范围']
  const target=risks.includes(status) ? sites.find(n=>summary([n])===status)
    : risks.includes(internal) ? inside.find(n=>summary([n])===internal)
    : status==='访问偏慢' ? slowest : null
  return {sites,inside,internal,status,slowest,target}
}

export function summary(nodes) {
  const active = nodes.filter((n) => n.checks.length)
  if (!active.length) return '仅登记'
  if (active.some((n) => n.latest?.State === 'bad')) return '异常'
  if (active.some((n) => n.vantages?.some((v) => v.State === 'online' && v.Latest?.State === 'bad'))) return '外部异常'
  if (active.some((n) => n.latest?.State === 'warn')) return '有风险'
  if (active.some((n) => n.latest?.State === 'unknown' && coverageLabel(n) !== '按需等待')) return '状态未知'
  if (active.every(n => coverageLabel(n) === '按需等待')) return '按需等待'
  if (!active.every(n=>n.latest)) return '待验证'
  if (active.some(n=>n.kind==='site' && referenceGrade(n)?.grade)) return '访问偏慢'
  if (active.some(n=>referenceGrade(n)?.grade)) return '超出参考范围'
  return '正常'
}

// An OK sample can precede the close of a consecutive-check incident.
export function observing(event, node) {
  const sample = node?.latest
  return event?.Rule === 'check' && !event.Ended && event.Key === node?.key &&
    sample?.State === 'ok' && !sample.Replayed && sample.At > event.Opened && !node.firstPending
}

export function registrarLabel(n) {
  if (n.public?.registrar) return n.public.registrar
  const r = n.registration
  if (r?.Source === 'provider') return '平台托管子域名'
  if (!r?.Checked) return '等待注册信息查询'
  if (r.State === 'unknown') return '注册信息未核实'
  return n.public?.registered ? '本次登记信息未含注册商' : '暂无注册商资料'
}
