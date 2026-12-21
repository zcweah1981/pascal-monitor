import React, { useState } from 'react'
import { kinds } from './discovery.js'

const label = (n) => [n.host, n.name, kinds[n.kind]].join(' · ')

export function Links({ list, project, catalog, space, request, reload, Modal, focus, showAll }) {
  const [editing, edit] = useState(null)
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const nodes = new Map(list.map((n) => [n.key, n]))
  const links = catalog.edges.filter(
    (e) => e.evidence === 'manual:cross-host' && nodes.has(e.from) && nodes.has(e.to),
  )
  const targets = list.filter((n) => n.kind === 'container' || n.kind === 'database')
  const hosts = new Set(targets.map((n) => n.host))
  const sources = list.filter(
    (n) => ['site', 'container', 'database'].includes(n.kind) && (hosts.size > 1 || !hosts.has(n.host)),
  )
  const from = nodes.get(editing?.source)
  const to = nodes.get(editing?.target)
  const linked = links.some((e) => e.from === from?.key && e.to === to?.key)
  function start() {
    const n = sources.find((v) => v.key === focus) || sources[0]
    edit({ source: n.key, target: '', generation: catalog.generation })
    warn('')
  }
  async function save(e) {
    e.preventDefault()
    if (busy || !from || !to) return
    lock(true)
    warn('')
    try {
      await request(linked ? 'unlink' : 'link', { space, name: project.id, ...editing })
      edit(null)
      showAll(from.key)
      reload()
    } catch (e) {
      warn(e.status === 409 ? '项目已变化或存在循环依赖。请核对依赖方向后重新打开。' : e.message)
    } finally {
      lock(false)
    }
  }
  if (!targets.length || !sources.length) return <small>需要不同主机上的网站或服务与目标容器。</small>
  return (
    <>
      <button className="border" onClick={start}>
        跨主机依赖 · {links.length}
      </button>
      {editing && (
        <Modal close={() => edit(null)}>
          <form className="fields" onSubmit={save}>
            <h2>管理跨主机依赖</h2>
            <small>{project.title} · 从调用方指向依赖的服务。请先核实真实调用关系。</small>
            {links.length > 0 && (
              <label>
                已确认的依赖
                <select
                  value={linked ? links.findIndex((v) => v.from === from.key && v.to === to.key) : ''}
                  onChange={(e) => {
                    const edge = links[e.target.value]
                    edit({ ...editing, source: edge?.from || sources[0].key, target: edge?.to || '' })
                    warn('')
                  }}
                >
                  <option value="">新增依赖</option>
                  {links.map((edge, i) => (
                    <option key={i} value={i}>
                      {label(nodes.get(edge.from))} → {label(nodes.get(edge.to))}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              调用方
              <select
                required
                value={editing.source}
                onChange={(e) => {
                  edit({ ...editing, source: e.target.value, target: '' })
                  warn('')
                }}
              >
                {sources.map((n) => (
                  <option key={n.key} value={n.key}>
                    {label(n)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              依赖服务
              <select
                required
                value={editing.target}
                onChange={(e) => {
                  edit({ ...editing, target: e.target.value })
                  warn('')
                }}
              >
                <option value="">选择另一台主机的服务</option>
                {targets
                  .filter((n) => n.host !== from?.host)
                  .map((n) => (
                    <option key={n.key} value={n.key}>
                      {label(n)}
                    </option>
                  ))}
              </select>
            </label>
            {from && to && (
              <strong>
                {label(from)} → {label(to)}
              </strong>
            )}
            <small>将更新同时包含两端的项目拓扑和故障影响分析。历史版本保留，主机配置不变。</small>
            {error && (
              <span role="alert" className="red">
                {error}
              </span>
            )}
            <div className="row">
              <button type="button" onClick={() => edit(null)}>
                取消
              </button>
              <button
                className="primary"
                disabled={busy || !from || !to || editing.generation !== catalog.generation}
              >
                {linked ? '确认移除依赖' : '确认添加依赖'}
              </button>
            </div>
            {editing.generation !== catalog.generation && (
              <small role="alert">项目已更新，请重新打开。</small>
            )}
          </form>
        </Modal>
      )}
    </>
  )
}
