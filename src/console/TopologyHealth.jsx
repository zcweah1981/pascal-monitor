import React, { useState } from 'react'
import { scopeLabel } from './business.js'
import { capacityRisks } from './capacity.js'
import { checkAdvice, explainIssue, pressurePeers } from './checkAdvice.js'
import { coverageLabel } from './briefing.js'
import { describe, kinds } from './discovery.js'
import { nodeImpact, projectEffects } from './topologyHealth.js'

const explanations = {
  '有检测结果': '有读数也可能异常。容器可按仅存活、仅端口、自检或健康路径进一步筛选。',
  '等待首检': '已启用检查，首个结果返回前不判断正常或异常。',
  '按需等待': '已启用检查，当前没有任务需要执行。等待期间不判断成功或失败。',
  '监控盲区': '入口、已关联资源或共享依赖缺少有效检测。打开资源可查看原因和下一步。',
  '可复用检查': '同项目已有同名、同类型的公网检测。复用前请核对协议和路径，源站健康仍需单独检查。',
  '待定范围': '暂无项目或入口证据。独立工具可保留登记，确认是关键依赖后再启用监控。',
}

export function CoverageSummary({ totals, selected, change, count }) {
  return <div className="scanGroups">
    <div className="row" role="group" aria-label="覆盖概况">
      <b>覆盖概况 · {count}</b>
      {Object.keys(explanations).filter(k => totals[k]).map(k =>
        <button key={k} aria-pressed={selected===k} className={selected===k?'border':''}
          onClick={()=>change(selected===k?'':k)}>
          <span className={k==='监控盲区'?'warn':''}>{k} · {totals[k]}</span>
        </button>)}
    </div>
    <small>{explanations[selected] || '按资源计数，含汇入容器详情的探针。有读数不一定正常。点击类别筛选。'}</small>
  </div>
}

export function IssueAdvice({ node, catalog, event, go }) {
  const text = explainIssue(node,event)
  if (!text) return null
  const peers = pressurePeers(node,catalog,event)
  return <div className="impactList">
    <small>{text}</small>
    {!!peers.length && <details>
      <summary>同期 CPU 较高的容器 · {peers.length}</summary>
      <small>与主机采样相差不超过 90 秒，单核满载计 100%。仅供排查，不能据此确定原因。</small>
      {peers.map(n=><button key={n.key} onClick={()=>go('resources',n.key)}>
        {n.name} · {n.latest.CPU.toFixed(1)}% →
      </button>)}
    </details>}
  </div>
}

export function ProjectEffects({ node, catalog, event, go, collapsed=false }) {
  if (!node) return null
  const effects = projectEffects(node,catalog,event)
  const priority = status => status.includes('异常') ? 0 : /风险|偏慢/.test(status) ? 1 : 2
  effects.sort((a,b)=>priority(a.status)-priority(b.status))
  if (!effects.length) return collapsed ? null : <small>尚无已确认的项目归属或依赖路径。</small>
  const counts = new Map()
  for (const {status} of effects) {
    const label = status==='暂无关联入口' ? '未证实入口关联' : status.includes('偏慢') ? '可访问但偏慢' : status
    counts.set(label,(counts.get(label) || 0)+1)
  }
  const list = <div className="impactList">
    {effects.length > 1 && <b>当前关联 {effects.length} 个项目或环境 · {[...counts].map(([label,n])=>label+' '+n).join('，')}</b>}
    <small>{event?.Ended ? '以下为当前关系与读数，非事发快照。' : '按项目查看依赖路径。入口异常优先显示，不能据此判定整个项目中断。'}</small>
    {effects.map(({title,status,key,chain,count,separate}) => {
      const project = catalog.projects.find(p => p.title === title)
      const impact = status==='关联入口正常' ? '暂未发现入口受影响' :
        status.includes('异常') ? '已确认探测异常，原因待核实' : '可能受影响'
      return project && <button key={project.id} onClick={() => go('projects',key ? '@impact/'+project.id+'/'+key : project.id)}>
        <span>{scopeLabel(project)} · {event && impact+' · '}<span className={priority(status)<2?'warn':''}>{separate ? '未证实与入口相连 · 网站独立检查：'+(separate==='正常'?'可访问':separate) : status}</span>{count>1 && '（共 '+count+' 个入口）'}
          {count>0 && chain && <small> · {chain}</small>}
        </span>
      </button>
    })}
  </div>
  return collapsed ? <details><summary>查看项目影响 · {effects.length}</summary>{list}</details> : list
}

export function CoverageAdvice({ node, info, go, review, catalog, event }) {
  if (!info) return null
  return <>
    <IssueAdvice {...{node,catalog,event,go}} />
    {info.depth && <small className={info.depth.attention?'warn':''}>{info.depth.label} · {info.depth.text}</small>}
    <CoverageDetail {...{node,info,go,review}} />
  </>
}

function CoverageDetail({ node, info, go, review }) {
  const {hint,route,group,label,entries} = info
  if (!hint && (entries?.length || route) && group==='有检测结果') {
    const peers = entries?.length ? entries : route.filter(n=>n.key!==node.key)
    return <div className="impactList">
      <b>{entries?.length ? '关联入口 · '+entries.length : '同一入口的其他环节'}</b>
      {peers.map(n=><button key={n.key} onClick={()=>go('resources',n.key)}>
        {kinds[n.kind]} · {n.name} · {describe(n)} →
      </button>)}
      <small>分别核对各环节的最近读数，公网响应不能证明源站正常。</small>
    </div>
  }
  if (!hint) return group === '监控盲区' || group === '按需等待' || group === '等待首检'
    ? <small>{label} · {label === '按需等待' ? explanations[label] :
      label === 'DNS 正常 · 到期待核实' ? '域名可以解析，注册到期时间尚未核实。请在注册商处核对续费日期。' :
      label === '跳转待核实' ? '检查停在跳转响应。请核对最终网址或设置跳转断言。' :
      label === '部署中' ? '等待平台报告部署结果，当前版本能否访问请查看公网入口。' :
      label === '授权受限' ? '请在接入管理核对只读权限。' :
      label === '等待首检' ? (group === '等待首检' ? explanations[label] : '首检已超时，请核对采集来源和检查计划。') : '请核对采集来源和最近检查时间，当前无法判断服务是否正常。'}</small> : null
  return <div className="impactList">
    <b>{group} · {hint.title}</b>
    {!!route?.length && <div className="row">
      {route.map(n=><button key={n.key} disabled={n.key===node.key} onClick={()=>go('resources',n.key)}>
        {kinds[n.kind]} · {n.name} · {describe(n)}
      </button>)}
    </div>}
    <small>{hint.text}</small>
    {!hint.peer && group==='监控盲区' && checkAdvice(node) && <small>检查建议 · {checkAdvice(node)}</small>}
    {hint.peer && <button className="border" onClick={() => go('resources', hint.peer.key)}>查看公网检查 · {describe(hint.peer)}</button>}
    {review && node.host && !node.excluded && <button className="border" onClick={() => review(node)}>核对监控范围</button>}
  </div>
}

export function CoverageBar({ health, count, locate }) {
  const [filter, set] = useState('')
  const buckets={...health, first:health.waiting.filter(n=>n.firstPending), demand:health.waiting.filter(n=>!n.firstPending)}
  const groups = [
    ['issues', '异常与告警'],
    ['gaps', '暂无读数'],
    ['inventory', '仅登记'],
    ...(buckets.first.length ? [['first','等待首检']] : []),
    ...(buckets.demand.length ? [['demand','按需等待']] : []),
  ]
  const list = buckets[filter] || []
  return (
    <div className="scanGroups">
      <div className="row">
        <b>
          有检测结果 {health.checked} / {count}
        </b>
        {groups.map(([id, title]) => (
          <button
            key={id}
            className={filter === id ? 'border' : ''}
            aria-pressed={filter === id}
            disabled={!buckets[id].length}
            onClick={() => set(filter === id ? '' : id)}
          >
            <span className={id === 'issues' && health.issues.length ? 'signal-bad' : ''}>
              {title} · {buckets[id].length}
            </span>
          </button>
        ))}
      </div>
      {!!list.length && (
        <div className="row">
          <small>
            {filter === 'demand' ? '暂无任务执行结果，不代表故障。' : filter === 'first' ? '已开启检查，等待首个结果。' : filter === 'inventory'
              ? '只保留关联，不检查状态。'
              : filter === 'gaps'
                ? '采集不足，不能据此判断服务故障。'
                : '按节点去重。活动告警与最新读数可能不同。'}
          </small>
          {['first','demand'].includes(filter) && list.slice(0,3).map(n=><button key={n.key} onClick={()=>locate(n.key)}>{n.name}</button>)}
          <select aria-label="定位资源" value="" onChange={(e) => locate(e.target.value)}>
            <option disabled value="">
              选择要定位的节点
            </option>
            {list.map((n) => (
              <option key={n.key} value={n.key}>
                {n.name} · {n.host || kinds[n.kind]} · {health.active.get(n.key)?.Message || describe(n)}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  )
}

export function NodeImpact({ node, catalog, event, go, locate, detail, review, info }) {
  const { paths, causes } = nodeImpact(node, catalog, event)
  const risks = capacityRisks(node)
  return (
    <>
      <small>
        {coverageLabel(node)}
        {node.latest?.At ? ' · 最近检查 ' + new Date(node.latest.At * 1000).toLocaleString('zh-CN') : ''}
      </small>
      {!!risks.length && <small className="warn">容量预警 · {risks.join('、')}，在明细查看趋势和建议。</small>}
      <CoverageAdvice {...{catalog,event}} node={node} info={info} go={go} review={review} />
      {event && (
        <button className="border" onClick={() => go('events', event.ID)}>
          查看事件 · {event.Message}
        </button>
      )}
      <button className="border" onClick={detail}>
        查看资源明细
      </button>
      <div className="impactList">
        <b>
          {event?.Rule === 'offline' ? '采集中断范围' : '可能影响'} · {paths.length} 项资源
        </b>
        <ProjectEffects {...{node,catalog,event,go}} />
        {event?.Rule === 'offline' && <small>主机失联时，公网入口仍按独立检查判断。</small>}
        {!paths.length && <small>暂无已确认的上游依赖。</small>}
        {paths.length > 0 && (
          <details open={paths.length <= 4}>
            <summary>查看影响路径</summary>
            {paths.map(({ node: target, chain }) => (
              <button key={target.key} onClick={() => locate(target.key)}>
                {chain || target.name} · {describe(target)}
              </button>
            ))}
          </details>
        )}
      </div>
      {!!causes.length && (
        <div>
          <b>建议先排查</b>
          {causes.map((c) => (
            <button key={c.node.key} onClick={() => locate(c.node.key)}>
              {c.node.name} · {c.reasons.join('、')}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
