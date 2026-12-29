import React from 'react'
import { capacityRisks, capacitySummary, diskParts, diskComparison, diskEstimate, growingWorkloads, growthLabel } from './capacity.js'

const change = value => value == null ? '对照数据不足'
  : Math.abs(value)<0.05 ? '基本持平' : (value>0?'+':'')+value.toFixed(1)+' 个百分点'

export function CapacityNotice({catalog,go}) {
  const rows = capacitySummary(catalog)
  if (!rows.length) return null
  const alert = rows.filter(r=>r.risks.length).length
  const item = ({node,risks,growing,projects}) =>
    <button className="item" key={node.key} onClick={()=>go('resources',node.key)}>
      <span><b>{node.name} · {risks.join('、') || growing.length+' 个容器用量增长'}</b>
        <small>{node.latest?.Disk != null && '根分区已用 '+node.latest.Disk.toFixed(1)+'% · '}
          {node.capacity?.Root && '可用 '+volume(node.capacity.Root.availableBytes)+' · '}
          {node.capacity?.Disk && '近一天 '+change(node.capacity.Disk.Change)+' · '}</small>
        <small>{projects.length ? '关联 '+projects.length+' 个项目或环境' : '暂无已确认项目'}
          {risks.length>0 && growing.length>0 ? ' · '+growing.length+' 个容器用量增长' : ''}</small>
      </span>
      <span>查看趋势 →</span>
    </button>
  return <details className="briefStats" aria-label="容量提醒">
    <summary>
    <b className={alert?'warn':''}>{alert?'容量预警 · '+alert+' 台主机':'容器用量变化'}</b>
    · 展开查看实际用量与趋势</summary>
    {rows.slice(0,3).map(item)}
    {rows.length>3 && <details><summary>另有 {rows.length-3} 台主机</summary>{rows.slice(3).map(item)}</details>}
  </details>
}

function metric(name, v) {
  return <small>{name} · {v ? '近 15 分钟平均 '+v.Mean.toFixed(1)+'% · 较前 15 分钟 '+change(v.Change)+' · 阈值 '+v.Limit+'%' : '近期样本不足'}</small>
}

function volume(v) {
  const bytes = Math.abs(v)
  if (bytes === 0) return '0 B'
  if (bytes < 10486) return '<0.01 MiB'
  return bytes < 1073741824 ? (bytes/1048576).toFixed(2)+' MiB' : (bytes/1073741824).toFixed(2)+' GiB'
}

function DiskBreakdown({capacity}) {
  const [period, setPeriod] = React.useState('last')
  const {now, before, day, rows, fastest} = diskComparison(capacity, period)
  if (!rows.length) return <small>暂无磁盘来源数据。请核对 Agent 版本、采集范围和 Docker 读取权限。</small>
  const missing = Object.keys(diskParts).filter(k=>now[k]==null)
  const review = now.Review
  const age = before && Math.round((now.At-before.At)/60)
  const span = age < 60 ? age+' 分钟' : +(age/60).toFixed(1)+' 小时'
  return <details>
    <summary>磁盘占用来源 · {diskParts[rows[0].key]} {volume(rows[0].size)}</summary>
    <div className="impactList">
      <div className="row">
        <small>采集于 {new Date(now.At*1000).toLocaleString()}</small>
        {day && <select aria-label="磁盘对比时段" value={period} onChange={e=>setPeriod(e.target.value)}>
          <option value="last">与上次对比</option><option value="day">约 24 小时变化</option>
        </select>}
      </div>
      <small>{before ? '对比 '+span+'前' : '首次采集，约 6 小时后可比较变化'}{fastest && ' · 增加最多的是'+diskParts[fastest.key]+'（+'+volume(fastest.diff)+'）'}</small>
      {rows.map(({key,size,diff,rising})=><div key={key} className="row">
        <span>{diskParts[key]}</span><b>{volume(size)}</b>
        {before && <small>{diff==null?'缺少对照':diff===0?'无变化':(diff>0?'增加 ':'减少 ')+volume(diff)}{rising?' · 连续增长':''}</small>}
      </div>)}
      {!!missing.length && <small>未取得 · {missing.map(k=>diskParts[k]).join('、')}</small>}
      <b>清理前先核对</b>
      {review?.IdleDay!=null ? <small>闲置至少 24 小时的非共享构建缓存 · {volume(review.IdleDay)}
        {review.IdleWeek>0 && '，其中 '+volume(review.IdleWeek)+' 已闲置至少 7 天，优先核对这部分。'}
        {review.IdleDay>0 && '确认没有构建依赖后再清理，下次构建可能变慢。'}</small>
        : <small>缓存的使用状态或时间信息不足，无法估算闲置空间。</small>}
      {review?.UnusedImages!=null && <small>Docker 估计可回收的镜像空间 · {volume(review.UnusedImages)}。先保留在用版本、回退版本及其他项目需要的镜像。</small>}
      {review?.LargestLog>=104857600 && <small>最大单个容器日志 · {volume(review.LargestLog)}。检查日志轮转和保留上限，不要直接删除正在写入的日志。</small>}
      {now.SystemLogs>=1073741824 && <small>系统日志占用超过 1 GiB，核对归档周期和审计保留要求。</small>}
      <small>数据卷可能包含持久数据，不列入清理建议。统计仅覆盖 Docker 和默认目录，可能跨分区或重叠，不能相加。实际可释放量以清理后复测为准。</small>
    </div>
  </details>
}

export function CapacityDetail({node,catalog,go}) {
  if (node.growth) return <small>最近两个完整小时均值变化 · {growthLabel(node.growth)}。只比较同一实例，CPU 按单核计。</small>
  if (!node.capacity) return null
  const {CPU, Memory, Disk, Root} = node.capacity
  const risks = capacityRisks(node)
  const growing = growingWorkloads(node,catalog)
  const remaining = Root && Root.availableBytes / 1073741824
  const disk = node.latest.Disk
  const urgent = disk >= Disk.Limit-5 || !Disk.Reason && Disk.Hours<=168
  return <div className="impactList" aria-label="容量与趋势">
    <b>容量与趋势{risks.length>0 && <span className="warn"> · {risks.join('、')}</span>}</b>
    <DiskBreakdown key={node.key} capacity={node.capacity} />
    {metric('CPU',CPU)}
    {metric('内存',Memory)}
    <small>根分区 · {disk.toFixed(1)}%{Root && ' · 可用 '+(remaining<0.1 && remaining>0?'不足 0.1':remaining.toFixed(1))+' GiB'} · 阈值 {Disk.Limit}%</small>
    <small>近一天 {change(Disk.Change)} · {diskEstimate(Disk)}</small>
    {urgent && <small>先核对镜像、缓存、日志和数据卷。若用量无法回落，建议评估扩盘{Root && disk > 0.9*Disk.Limit &&
      '至至少 '+Math.ceil((Root.totalBytes-Root.availableBytes)/1073741824/(Disk.Limit*0.009))+' GiB（以阈值的 90% 为目标，按当前占用量估算）'}。</small>}
    {CPU?.High && <small>{CPU.BothHigh?'近两个 15 分钟时段都处于高负载，建议结合常态用量评估增加 CPU 核数。':'对照同机容器和主机趋势。若多个时段都接近满载，建议评估增加 CPU 核数。'}</small>}
    {Memory?.High && <small>对照容器内存变化和可用内存。若持续紧张，建议评估增加内存。</small>}
    {!!growing.length && <details>
      <summary>用量增长的容器 · {growing.length}</summary>
      <small>比较最近两个完整小时的同一实例，CPU 按单核计。变化只能用于排查。</small>
      {growing.map(n=><button key={n.key} onClick={()=>go('resources',n.key)}>{n.name} · {growthLabel(n.growth)} →</button>)}
    </details>}
    <details>
      <summary>如何判断容量风险</summary>
      <small>近 15 分钟平均达到阈值，且至少三分之二的读数达到阈值，才提示持续高负载。平均用量达到 60% 且较前一时段升高至少 15 个百分点，提示增长较快。</small>
      <small>根分区距阈值 5 个百分点以内、一天增长至少 2 个百分点或预计 7 天内耗尽时提醒。按约 24 小时净增速估算，突增、清理或样本不足时不推算日期。</small>
      <small>容器 CPU 增加至少 10 个百分点或内存增加至少 128 MiB 时列出。可在通知中心开启容量预警，常规告警继续沿用监控策略。</small>
    </details>
  </div>
}
