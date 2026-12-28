import { projectEffects } from './topologyHealth.js'

export const diskParts = {Images:'镜像层',Writable:'容器可写层',Volumes:'Docker 数据卷',Build:'非共享构建缓存',Logs:'容器 JSON 日志',SystemLogs:'系统日志',SystemCache:'系统缓存'}

export function diskComparison(capacity, period) {
  const {Current:now, Previous} = capacity.Sources || {}
  const trail = capacity.DiskTrail || (Previous ? [Previous] : [])
  const day = now && trail.filter(u=>Math.abs(now.At-u.At-86400)<=7200)
    .sort((a,b)=>Math.abs(now.At-a.At-86400)-Math.abs(now.At-b.At-86400))[0]
  const before = period==='day' && day || trail[0]
  const points = [now,...trail.slice(0,3)]
  const rows = Object.keys(diskParts).filter(k=>now?.[k]!=null).map(key=>{
    const diff = before?.[key]!=null ? now[key]-before[key] : null
    const rising = diff>0 && points.length===4 && points.slice(1).every((u,i)=>{
      const gap = points[i].At-u.At
      return gap>=5*3600 && gap<=7*3600 && u[key]!=null && points[i][key]>u[key]
    })
    return {key, size:now[key], diff, rising}
  }).sort((a,b)=>b.size-a.size)
  const fastest = rows.filter(r=>r.diff>=1048576).sort((a,b)=>b.diff-a.diff)[0]
  return {now,before,day,rows,fastest}
}

export function diskEstimate(d) {
  if (d.Reason === 'short') return '小时数据不足，暂不预测'
  if (d.Reason === 'unstable') return '用量波动较大，暂不预测'
  if (d.Reason === 'flat') return '未见持续增长，暂不预测'
  if (d.Hours > 720) return '按当前增速，预计剩余超过 30 天'
  if (!d.Hours) return '无可用空间'
  return '按当前增速，预计约 ' + (d.Hours < 48 ? d.Hours+' 小时' : +(d.Hours/24).toFixed(1)+' 天') + '后耗尽'
}

export function capacityRisks(n) {
  if (!n.capacity || n.latest?.State === 'unknown') return []
  const { CPU, Memory, Disk } = n.capacity
  const risks = []
  if (n.latest.Disk >= Disk.Limit) risks.push('根分区达到阈值')
  else if (!Disk.Reason && Disk.Hours <= 168) risks.push('根分区'+diskEstimate(Disk))
  else if (n.latest.Disk >= Disk.Limit - 5) risks.push('根分区接近阈值')
  else if (Disk.Change >= 2) risks.push('根分区增长较快')
  for (const [label, metric] of [['CPU',CPU],['内存',Memory]]) {
    if (metric?.High) risks.push(label+' 持续高负载'+(metric.BothHigh?'（两个时段）':''))
    else if (metric?.Change >= 15 && metric.Mean >= 60) risks.push(label+'增长较快')
  }
  return risks
}

export function growthLabel(g) {
  return [g.CPU && 'CPU +'+g.CPU.toFixed(1)+' 个百分点', g.MiB && '内存 +'+Math.round(g.MiB)+' MiB'].filter(Boolean).join(' · ')
}

export function growingWorkloads(node, catalog) {
  return catalog.resources.filter(n=>n.host===node.host && n.growth && n.latest?.State !== 'unknown')
    .sort((a,b)=>b.growth.CPU-a.growth.CPU || b.growth.MiB-a.growth.MiB)
}

export function capacitySummary(catalog) {
  const list = []
  for (const node of catalog.resources) {
    if (!node.capacity || node.latest?.State==='unknown') continue
    const risks = capacityRisks(node)
    const growing = growingWorkloads(node,catalog)
    if (!risks.length && !growing.length) continue
    const projects = projectEffects(node,catalog).map(e=>e.title)
    const disk = node.capacity.Disk
    const priority = node.latest.Disk>=disk.Limit || !disk.Reason && disk.Hours<=168 ? 0 : risks.length ? 1 : 2
    list.push({node, risks, projects, growing, priority})
  }
  return list.sort((a,b)=>a.priority-b.priority || b.node.latest.Disk-a.node.latest.Disk)
}
