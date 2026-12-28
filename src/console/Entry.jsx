import React, { useState, useEffect } from 'react'
import { Cloud, Globe, HardDrives, TreeStructure } from '@phosphor-icons/react'
import { JobEntry } from '../Jobs'
import { Hosted } from '../Hosted'
import { infrastructureName } from './discovery.js'
import { additions } from './findings.js'
import { Review } from './Review.jsx'

import { Desk } from './Desk.jsx'
import { savedSources } from './desk.js'

export function Entry({ page, scans, rescan, catalog, data, request, go, add, reload, schedule, stacks, children }) {
  const [mode, show] = useState('')
  const [busy, lock] = useState(false)
  const [input, edit] = useState('')
  const [url, change] = useState('')
  const [owner, choose] = useState('')
  const [result, finish] = useState('')
  const [error, warn] = useState('')
  const active = (data.Devices || []).filter((d) => d.State !== 'revoked')
  const [desk, update] = useState(null)
  const [failure, fail] = useState(false)
  const [collected, report] = useState('')
  useEffect(() => {
    let live = true
    request('desk-load', { space: data.Space })
      .then((r) => {
        if (live) {
          fail(false)
          update(prev => prev && prev.Version > r.Desk.Version ? prev : r.Desk)
        }
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [data, request])
  const sources = savedSources(desk)
  const pending = sources.filter((s) => !s.stale)
  const fresh = additions(catalog, pending)
  async function collect(binding, digest, choices) {
    if (!desk) throw Error('请先刷新工作台。')
    let current = desk
    const failed = []
    const targets = choices || [{ ID: binding.target, Env: binding.operation }]
    for (const target of targets) {
      const args = { ...binding, space: data.Space, target: target.ID, operation: target.Env }
      try {
        const proof = digest || (await request('hosted-preview', args)).Hosted.Digest
        if (!proof) throw Error()
        const r = await request('desk-add', { ...args, digest: proof, version: current.Version })
        if (r.Hosted.Issue) throw Error()
        current = r.Desk
        update(prev => prev.Version > r.Desk.Version ? prev : r.Desk)
      } catch (e) {
        if (!choices) throw e.status ? e : Error('来源验证失败，请核对授权后重试。')
        failed.push(target.Name + ' · ' + target.Label)
      }
    }
    if (failed.length === targets.length) throw Error('本次未能加入来源，请核对授权或刷新工作台。')
    open('')
    report('已保存 ' + (targets.length - failed.length) + ' 个来源，尚未开启监控。' +
      (failed.length ? '未能加入，需重新读取：' + failed.join('、') : '可以继续连接其他来源，或直接预览。'))
  }
  const created = catalog.projects.find((p) => p.title === result)
  const ready = active.find((d) => d.Revision && !d.AwaitingScan && d.State === 'online')
  function open(next) {
    report('')
    show(next)
    change('')
    choose('')
    edit('')
    finish('')
    warn('')
  }
  function done(name) {
    open('')
    finish(name)
    reload()
  }
  const review = (props) => (
    <Review {...{ catalog, data, request, schedule, stacks, done, pending, collect }} {...props} />
  )
  const connect = {
    review,
    collect,
    provider: ['dns', 'vercel'].includes(mode) ? mode : '',
    open: () => open('vercel'),
    close: () => open(''),
  }
  function attach(id, domain) {
    open('web')
    choose(id)
    change('https://' + domain)
  }
  async function manual(e) {
    e.preventDefault()
    if (busy) return
    lock(true)
    try {
      await request('project-create', { space: data.Space, title: input.trim(), generation: catalog.generation })
      done(input.trim())
    } catch (e) {
      warn(e.message)
      if (e.status === 409) reload()
    } finally {
      lock(false)
    }
  }
  function read(e) {
    e.preventDefault()
    const text = input.trim()
    const raw = text.includes('://') ? text : 'https://' + text
    if (
      !/^https?:\/\/[^\s:@?#%\\]+$/i.test(raw) ||
      raw
        .split('/')
        .slice(3)
        .some((p) => p === '.' || p === '..')
    ) {
      return warn('请填写完整的公网网址，不含端口、凭据、参数或片段。')
    }
    try {
      const parsed = new URL(raw)
      change(parsed.href)
    } catch {
      warn('请核对网址格式。')
    }
  }
  return (
    <section className="scanPage entry">
      {!mode && (
        <>
          <h2>{catalog.resources.length ? '添加监控来源' : '你想先监控什么？'}</h2>
          <small>按任意顺序连接服务器、DNS 或云平台。我们会自动整理项目，确认前不会开启监控。</small>
          {result && (
            <div className="taskSummary" role="status">
              <b>已确认 · {result}</b>
              <small>
                {created && !catalog.resources.some((n) => n.projects.includes(created.title))
                  ? '空项目尚未开启监控。'
                  : '在项目拓扑中查看首检结果。没有读数的检查会显示待验证。'}
              </small>
              {created && (
                <div className="row">
                  <button className="primary" onClick={() => go('projects', created.id)}>查看项目拓扑</button>
                  <button className="border" onClick={() => go('notifications')}>设置并试发通知</button>
                </div>
              )}
            </div>
          )}
          <div className="entryOptions">
            <section className="taskSummary">
              <b><Globe /> 网站与接口</b>
              <span>输入域名或网址，检查访问、解析和证书。无需安装软件。</span>
              <button className="primary" onClick={() => open('web')}>监控网址</button>
            </section>
            <section className="taskSummary">
              <b>
                <HardDrives /> 服务器 / VPS
              </b>
              <span>复制一条命令安装 Agent，自动发现服务和关联网站。</span>
              <div className="row">
                <button className="border" onClick={add}>
                  安装 Agent
                </button>
                {active.length > 0 && (
                  <button onClick={() => (ready ? go('discovery', ready.Host) : go('devices'))}>
                    {ready ? '核对主机' : '配对进度'}
                  </button>
                )}
              </div>
            </section>
          </div>
          <div className="entryOptions">
            <section className="taskSummary">
              <b>
                <Globe /> DNS 解析
              </b>
              <span>从 Cloudflare 或 DigitalOcean 读取域名，匹配服务器和云应用。</span>
              <button className="border" onClick={() => open('dns')}>
                连接 DNS
              </button>
            </section>
            <section className="taskSummary">
              <b>
                <Cloud /> 云平台与数据库
              </b>
              <span>读取 Vercel、Railway、Cloudflare 和 Supabase 的项目与环境。</span>
              <button className="border" onClick={() => open('vercel')}>
                连接云平台
              </button>
            </section>
          </div>
          {!!fresh.length && (
            <details>
              <summary><TreeStructure /> 仅核对平台域名 · {fresh.length}</summary>
              <span>已连接平台中尚未开启 HTTPS 检查的域名。失效授权和归档项不参与推荐。</span>
              <button className="border" onClick={() => open('changes')}>
                查看增量发现
              </button>
            </details>
          )}
        </>
      )}
      <div hidden={!!mode}>
        {desk ? (
          <Desk {...{ desk, update, sources, scans, data, request, catalog, reload, go, rescan, collected, page }} />
        ) : (
          <p>{failure ? '工作台读取失败，请刷新页面。' : '正在读取发现结果…'}</p>
        )}
        {active.length > 0 && (
          <details>
            <summary>按主机单独核对</summary>
            {children}
          </details>
        )}
      </div>
      {mode === 'web' &&
        (url ? (
          review({
            url,
            owner,
            domains: [new URL(url).hostname],
            label: '公开网址',
            back: () => {
              edit(url)
              change('')
            },
          })
        ) : (
          <form className="reviewFlow" onSubmit={read}>
            <label>
              公开网址
              <input
                type="text"
                inputMode="url"
                required
                autoFocus
                value={input}
                placeholder="https://example.com/health"
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <small>输入有权监控的公网域名或完整网址。省略协议时使用 HTTPS。保留具体路径，确认后首次检测。</small>
            {error && (
              <p role="alert" className="red">
                {error}
              </p>
            )}
            <div className="row">
              <button type="button" onClick={() => open('')}>
                取消
              </button>
              <button className="primary">识别网址</button>
            </div>
          </form>
        ))}
      {mode === 'manual' && (
        <form className="reviewFlow" onSubmit={manual}>
          <label>
            手动创建空项目
            <input autoFocus required value={input} maxLength={48} onChange={(e) => edit(e.target.value)} />
          </label>
          <small>适用于单独接收任务回执的业务。不会创建资源或开启检查。</small>
          {error && (
            <p role="alert" className="red">
              {error}
            </p>
          )}
          <div className="row">
            <button type="button" disabled={busy} onClick={() => open('')}>
              取消
            </button>
            <button className="primary" disabled={busy || !input.trim() || infrastructureName(input)}>
              确认创建空项目
            </button>
          </div>
        </form>
      )}
      {mode === 'changes' && review({ domains: fresh.map((r) => r.domain), label: '增量发现', back: () => open('') })}
      {connect.provider && <Hosted key={mode} {...{ catalog, data, request, reload, go, attach, connect }} />}
      {!mode && (
        <>
          <details>
            <summary>已连接平台与授权管理 · {catalog.hosted?.length || 0}</summary>
            <Hosted {...{ catalog, data, request, reload, go, attach, connect }} />
          </details>
          <JobEntry key={data.Space} {...{ catalog, data, request, reload }} current={catalog.projects[0]} />
          <button onClick={() => open('manual')}>手动创建空项目</button>
        </>
      )}
    </section>
  )
}
