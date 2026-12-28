import React from 'react'
import { capacityRisks, capacitySummary, diskEstimate, growingWorkloads, growthLabel } from './capacity.js'

const change = value => value == null ? '对照数据不足'
  : Math.abs(value)<0.05 ? '基本持平' : (value>0?'+':'')+value.toFixed(1)+' 个百分点'

export function CapacityNotice({catalog,go}) {
  const rows = capacitySummary(catalog)
  if (!rows.length) return null
  const alert = rows.filter(r=>r.risks.length).length
  const item = ({node,risks,growing,projects}) =>
    <button className="item" key={node.key} onClick={()=>go('resources',node.key)}>
      <span><b>{node.name} · {risks.join('、') || growing.length+' 个容器用量增长'}</b>
        <small>{projects.length ? '关联 '+projects.length+' 个项目或环境' : '暂无已确认项目'}
          {risks.length>0 && growing.length>0 ? ' · '+growing.length+' 个容器用量增长' : ''}</small>
      </span>
      <span>查看趋势 →</span>
    </button>
  return <section className="scanGroups" aria-label="容量提醒">
    <b className={alert?'warn':''}>{alert?'容量预警 · '+alert+' 台主机':'容器用量变化'}</b>
    {rows.slice(0,3).map(item)}
    {rows.length>3 && <details><summary>另有 {rows.length-3} 台主机</summary>{rows.slice(3).map(item)}</details>}
  </section>
}

function metric(name, v) {
  return <small>{name} · {v ? '近 15 分钟平均 '+v.Mean.toFixed(1)+'% · 较前 15 分钟 '+change(v.Change)+' · 阈值 '+v.Limit+'%' : '近期样本不足'}</small>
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
      <small>容器 CPU 增加至少 10 个百分点或内存增加至少 128 MiB 时列出。容量提醒仅供规划，告警和通知沿用监控策略。</small>
    </details>
  </div>
}
