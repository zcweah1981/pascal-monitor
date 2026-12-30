import React, { useState } from 'react'
import { deploymentRows } from './business.js'
import { infrastructureName } from './discovery.js'
import { Table } from './Discovery.jsx'
import { summary } from './Monitor.jsx'

export function Environments({ picker, project, catalog, data, choose, request, reload, Modal }) {
  const [editing, edit] = useState(false)
  const [target, pick] = useState('')
  const [title, name] = useState('')
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const parent = project.parent || project.id
  const prod = catalog.projects.find(p => p.id === parent)
  const test = catalog.projects.find(p => p.parent === parent)
  const available = catalog.projects.filter(p => p.id !== parent && !p.stage)
  async function save(e) {
    e.preventDefault()
    if (busy) return
    lock(true)
    try {
      await request(test ? 'environment-unpair' : 'environment-pair', {
        space: data.Space, name: parent, target: test?.id || target,
        title: target ? '' : title.trim(), generation: catalog.generation,
      })
      edit(false)
      reload()
    } catch (e) {
      warn(e.status === 409 ? '环境或项目已变化，请核对项目名并刷新。' : e.message)
    } finally { lock(false) }
  }
  if (picker) return test && <select aria-label="切换环境" value={project.id}
      onChange={e => choose(e.target.value === parent ? prod : test)}>
      {[prod, test].map(p => <option key={p.id} value={p.id}>{p===prod?'生产环境':'测试环境'}</option>)}
    </select>
  return <>
    {data.Role === 'owner' && <button onClick={() => {
      edit(true); pick(''); name((project.title.slice(0, 40) + ' 测试')); warn('')
    }}>{test ? '管理环境' : '添加测试环境'}</button>}
    {editing && <Modal close={() => !busy && edit(false)}>
      <form className="fields" onSubmit={save}>
        <h2>{prod.title} · 环境管理</h2>
        {test ? <>
          <strong>生产 · {prod.title} / 测试 · {test.title}</strong>
          <small>解除后两个环境将分别显示为独立项目，保留策略、检查、告警和历史。</small>
        </> : <>
          <small>当前项目作为生产环境。测试环境单独设置分级策略、检查与告警，通知使用工作空间渠道。共享资源按更严格的策略统一检查。</small>
          <label>测试环境来源<select value={target} onChange={e => pick(e.target.value)}>
            <option value="">新建空环境</option>
            {available.map(p => <option key={p.id} value={p.id}>关联已有项目 · {p.title}</option>)}
          </select></label>
          {!target && <label>测试环境名称<input value={title} maxLength={48} onChange={e => name(e.target.value)} /></label>}
          <small>关联已有项目不会改变资源归属。接入新资源时请选择对应的环境名称。</small>
        </>}
        {error && <span role="alert" className="red">{error}</span>}
        <div className="row">
          <button type="button" disabled={busy} onClick={() => edit(false)}>取消</button>
          <button className="primary" disabled={busy || (!test && !target && (!title.trim() || infrastructureName(title)))}>{test ? '确认解除关联' : '确认添加环境'}</button>
        </div>
      </form>
    </Modal>}
  </>
}

export function Deployments({ list, query, show }) {
  const groups = deploymentRows(list)
  const values = g => [g.label, g.source, g.nodes.length, g.nodes.filter(n => n.projects.length > 1).length, summary(g.nodes)]
  return <details>
    <summary>部署与共享资源 · {groups.length} 组</summary>
    <small>按主机、Compose 项目、服务和实例槽位或接入来源汇总。点击名称定位到资源明细，共享节点只采集一次。</small>
    <Table columns={['部署名称', '来源', '资源', '共享', '状态']} values={values} filterKey={query}
      items={groups.filter(g => values(g).join(' ').toLowerCase().includes(query.trim().toLowerCase()))}
      select={g => show(g.nodes[0])} />
  </details>
}
