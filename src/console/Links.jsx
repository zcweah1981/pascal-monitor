import React, { useState } from 'react'
import { observedRoutes } from './requests.js'
import { Requests } from './Requests.jsx'
import { dependencyHints } from './business.js'
import { kinds, origin, envName } from './discovery.js'

const label = (n) => [origin(n), n.name, kinds[n.kind], n.key.slice(-6)].filter(Boolean).join(' · ')

export function Links({ list, project, catalog, space, request, reload, Modal, focus, showAll }) {
  const [editing, edit] = useState(null)
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const nodes = new Map(list.map((n) => [n.key, n]))
  const links = catalog.edges.filter(
    (e) => e.evidence.startsWith('manual:') && nodes.has(e.from) && nodes.has(e.to),
  )
  const sources = list.filter(n => ['site', 'container', 'systemd', 'database', 'job', 'platform'].includes(n.kind))
  const observed = observedRoutes(list,catalog,project)
  const suggestions = dependencyHints(list, catalog, project).filter(h=>!observed.some(r=>r.left===h.left))
  for (const r of observed) {
    if (!catalog.edges.some(e=>e.from===r.left.key && e.to===r.right.key) &&
        !catalog.dismissed?.some(([a,b])=>a===r.left.key && b===r.right.key)) suggestions.unshift(r)
  }
  const mode = editing?.mode
  const sharing = mode === 'share' || mode === 'unshare'
  const options = catalog.resources.filter(n => n.kind !== 'host' && (mode === 'share'
    ? !nodes.has(n.key)
    : nodes.has(n.key) && n.projects.length > 1 && !catalog.hosted?.some(a => a.Project === project.id && n.key === '@web/platform/' + a.ID)))
  const shared = options.find(n => n.key === editing?.target)
  const from = nodes.get(editing?.source)
  const targets = from?.kind === 'site' && !from.host ? [...sources, ...list.filter(n => n.kind === 'host')] : sources
  const localService = n => ['container','database','systemd'].includes(n?.kind) && n.evidence !== 'proxy-routes'
  const to = nodes.get(editing?.target)
  const linked = links.find((e) => e.from === from?.key && e.to === to?.key)
  const environment = from?.environment || to?.environment || editing?.env
  function start(mode = 'link') {
    const n = sources.find((v) => v.key === focus) || sources[0]
    edit({ mode, source: n?.key || '', target: '', env: '', generation: catalog.generation })
    warn('')
  }
  async function dismiss(left, right) {
    if (busy) return
    lock(true)
    warn('')
    try {
      await request('dismiss-dependency', {space, name: project.id, generation: catalog.generation, source: left.key, target: right.key})
      reload()
    } catch (e) { warn(e.message) } finally { lock(false) }
  }
  async function save(e) {
    e.preventDefault()
    if (busy || (sharing ? !shared : !from || !to)) return
    lock(true)
    warn('')
    try {
      await request(sharing ? mode : linked ? 'unlink' : 'link', {
        space, name: project.id, generation: editing.generation, target: editing.target,
        ...(!sharing && { source: from.key, operation: linked ? '' : environment }),
      })
      edit(null)
      showAll(sharing ? '' : from.key)
      reload()
    } catch (e) {
      warn(e.status === 409 ? '请核对环境、循环依赖或目录变更。解除共享前请先移除仅在此项目生效的依赖。' : e.message)
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <button className="border" onClick={() => start()}>
        管理依赖 · {links.length}
      </button>
      <Requests key={JSON.stringify([space,project.id,catalog.generation,catalog.hosted?.map(h=>[h.ID,h.Issue,h.Snapshot.Domains])])}
        nodes={list} catalog={catalog} project={project} focus={showAll} busy={busy}
        review={(left,right) => {
          edit({mode:'link',source:left.key,target:right.key,env:project.stage === 'testing' ? 'preview' : 'production',generation:catalog.generation})
          warn('')
        }} />
      {!editing && error && <span role="alert" className="red">{error}</span>}
      {!!suggestions.length && (
        <details>
          <summary>待确认依赖 · {suggestions.length}</summary>
          <small>服务端回报表示本次检查中服务报告了下游调用。跳转和代理标记只说明入口路径。请核对后再计入故障影响。</small>
          {suggestions.map(({left, right, type}) => (
            <div key={JSON.stringify([left.key,right.key])} className="row">
              <span>{type} · {left.name} <span aria-label="待核对" style={{borderBottom:'1px dashed currentColor'}}>⟶</span> {right.name}</span>
              <button className="border" onClick={() => {
                edit({mode:'link',source:left.key,target:right.key,env:project.stage === 'testing' ? 'preview' : 'production',generation:catalog.generation})
                warn('')
              }}>核对依赖</button>
              <button disabled={busy} onClick={() => dismiss(left, right)}>不再推荐</button>
            </div>
          ))}
        </details>
      )}
      {editing && (
        <Modal close={() => edit(null)}>
          <form className="fields" onSubmit={save}>
            <h2>管理项目依赖</h2>
            <label>操作<select value={mode} onChange={e => start(e.target.value)}>
              <option value="link">确认或移除依赖</option>
              <option value="share">共享已有资源</option>
              <option value="unshare">解除本项目共享</option>
            </select></label>
            {sharing ? <>
              <label>选择资源<select required value={editing.target} onChange={e => edit({...editing,target:e.target.value})}>
                <option value="">{options.length ? '选择已确认的资源' : '暂无可选资源'}</option>
                {options.map(n => <option key={n.key} value={n.key}>{label(n)} · {n.projects.join('、')}</option>)}
              </select></label>
              <small>{project.title} · 仅更新归属和生效策略，复用原监控与历史。共享不会自动创建调用关系。</small>
            </> : <>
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
                <option value="">选择依赖资源</option>
                {targets
                  .filter(n => n.key !== from?.key && (!n.host || n.host !== from?.host || (localService(from) && localService(n))) && (!n.environment || !from?.environment || n.environment === from.environment))
                  .map((n) => (
                    <option key={n.key} value={n.key}>
                      {label(n)}
                    </option>
                  ))}
              </select>
            </label>
            {from && to && !linked && (from.environment || to.environment
              ? <small>环境 · {envName(environment)}</small>
              : <label>环境<select required value={editing.env} onChange={e => edit({...editing,env:e.target.value})}>
                  <option value="">请确认两端环境一致</option>
                  {Array.from(new Set(['production','preview',...catalog.resources.map(n => n.environment).filter(Boolean)])).map(env => <option key={env} value={env}>{envName(env)}</option>)}
                </select></label>)}
            {from && to && (
              <strong>
                {label(from)} → {label(to)}
              </strong>
            )}
            {from && to && <small>调用方 → 被依赖资源。{linked ? '移除后不再沿此路径分析故障。' : '下游异常时，将提示核对上游。'}涉及项目 · {from.projects.filter(t=>to.projects.includes(t)).join('、')}</small>}
            <small>历史版本保留，主机配置不变。</small></> }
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
                disabled={busy || (sharing ? !shared : !from || !to) || editing.generation !== catalog.generation}
              >
                {sharing ? mode === 'share' ? '确认共享' : '确认解除共享' : linked ? '确认移除依赖' : '确认添加依赖'}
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
