import React, { useState } from 'react'
import { coverageLabel } from './briefing.js'
import { describe, kinds } from './discovery.js'
import { nodeImpact, projectEffects } from './topologyHealth.js'

const explanations = {
  '有检测结果': '包括正常、异常和有风险的读数。查看状态列了解实际结果。',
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
    <small>{explanations[selected] || '按当前设备范围统计。点击类别筛选，再次点击取消。'}</small>
  </div>
}

export function ProjectEffects({ node, catalog, event, go }) {
  if (!node) return null
  const effects = projectEffects(node,catalog,event)
  if (!effects.length) return <small>尚无已确认的项目归属或依赖路径。</small>
  return <div className="impactList">
    <small>按当前依赖核对入口，结果不代表整个项目的状态。</small>
    {effects.map(({title,status,key}) => {
      const project = catalog.projects.find(p => p.title === title)
      return project && <button key={project.id} onClick={() => go('projects',key ? '@impact/'+project.id+'/'+key : project.id)}>
        {title} · {status} →
      </button>
    })}
  </div>
}

export function CoverageAdvice({ node, info, go, review }) {
  if (!info) return null
  const {hint,route,group,label,entries} = info
  if (!hint && (entries?.length || route) && group==='有检测结果') {
    const peers = entries?.length ? entries : route.filter(n=>n.key!==node.key)
    return <div className="impactList">
      <b>{entries?.length ? '关联入口 · '+entries.length : '同一入口的其他环节'}</b>
      {peers.map(n=><button key={n.key} onClick={()=>go('resources',n.key)}>
        {kinds[n.kind]} · {n.name} · {describe(n)} →
      </button>)}
      <small>{node.latest?.DockerState==='running' ? '未取得 Docker 健康检查结果。请对照入口读数，容器运行不代表网站可用。' : '分别核对各环节的最近读数，公网响应不能证明源站正常。'}</small>
    </div>
  }
  if (!hint) return group === '监控盲区' || group === '按需等待'
    ? <small>{label} · {label === '按需等待' ? explanations[label] :
      label === '授权受限' ? '请在安装与集成核对只读权限。' :
      label === '等待首检' ? '等待首个采样周期后再判断。' : '请核对采集来源和最近检查时间，当前无法判断服务是否正常。'}</small> : null
  return <div className="impactList">
    <b>{group} · {hint.title}</b>
    {!!route?.length && <div className="row">
      {route.map(n=><button key={n.key} disabled={n.key===node.key} onClick={()=>go('resources',n.key)}>
        {kinds[n.kind]} · {n.name} · {describe(n)}
      </button>)}
    </div>}
    <small>{hint.text}</small>
    {hint.peer && <button className="border" onClick={() => go('resources', hint.peer.key)}>查看公网检查 · {describe(hint.peer)}</button>}
    {review && node.host && !node.excluded && <button className="border" onClick={() => review(node)}>核对监控范围</button>}
  </div>
}

export function CoverageBar({ health, count, locate }) {
  const [filter, set] = useState('')
  const groups = [
    ['issues', '异常与告警'],
    ['gaps', '暂无读数'],
    ['inventory', '仅登记'],
    ...(health.waiting.length ? [['waiting','按需等待']] : []),
  ]
  const list = health[filter] || []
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
            disabled={!health[id].length}
            onClick={() => set(filter === id ? '' : id)}
          >
            <span className={id === 'issues' && health.issues.length ? 'signal-bad' : ''}>
              {title} · {health[id].length}
            </span>
          </button>
        ))}
      </div>
      {!!list.length && (
        <div className="row">
          <small>
            {filter === 'waiting' ? explanations['按需等待'] : filter === 'inventory'
              ? '只保留关联，不检查状态。'
              : filter === 'gaps'
                ? '采集不足，不能据此判断服务故障。'
                : '按节点去重。活动告警与最新读数可能不同。'}
          </small>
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
  return (
    <>
      <small>
        {coverageLabel(node)}
        {node.latest?.At ? ' · 最近检查 ' + new Date(node.latest.At * 1000).toLocaleString('zh-CN') : ''}
      </small>
      <CoverageAdvice node={node} info={info} go={go} review={review} />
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
