import React, { useState } from 'react'
import { coverageLabel } from './briefing.js'
import { describe, kinds } from './discovery.js'
import { nodeImpact } from './topologyHealth.js'

export function CoverageBar({ health, count, locate }) {
  const [filter, set] = useState('')
  const groups = [
    ['issues', '异常与告警'],
    ['gaps', '暂无读数'],
    ['inventory', '仅登记'],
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
            {filter === 'inventory'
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

export function NodeImpact({ node, catalog, event, go, locate, detail }) {
  const { paths, projects, causes } = nodeImpact(node, catalog, event)
  return (
    <>
      <small>
        {coverageLabel(node)}
        {node.latest?.At ? ' · 最近检查 ' + new Date(node.latest.At * 1000).toLocaleString('zh-CN') : ''}
      </small>
      {!node.checks.length && <small>此节点只登记了依赖关系，不会触发健康告警。</small>}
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
        <small>{projects.join('、') || '未关联项目'}</small>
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
