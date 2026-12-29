import React, { useState, useEffect } from 'react'
import {
  Globe,
  Cloud,
  ArrowRight,
  ArrowLeft,
  Database,
  CaretDown,
  Plus,
  ArrowsClockwise,
  WarningCircle,
  CheckCircle,
} from '@phosphor-icons/react'
import { nodes } from './model'
import { Authorize, Server, Website } from './Authorize'
import { identity, usable, changes, changeKey, combine, targets } from './connections'
import { Site } from './Site'
import { providers, belongs } from './providers'
import './connect.css'

export const sections = ['安装 Agent', '外部平台', '发现结果']
const scopeName = (id) => targets.find((t) => t.id === id)?.domain || id
function Platforms({ links, save, scan, update }) {
  const [filter, choose] = useState('全部')
  const [text, find] = useState('')
  const [opened, open] = useState('')
  const [form, edit] = useState(null)
  const [cut, ask] = useState('')
  function show(p, c = null) {
    open(p)
    edit(c)
    ask('')
  }
  const warning = links.filter((c) => ['授权失效', '即将到期'].includes(c.status))
  const rows = providers
    .map((p) => ({
      p,
      accounts: links.filter((c) => belongs(p, c)),
      category:
        p.name === 'Supabase'
          ? '数据服务'
          : p.modes[0][0] === 'DNS' && p.name !== 'Cloudflare'
            ? 'DNS'
            : '云部署',
    }))
    .filter(
      ({ p, accounts, category }) =>
        (filter === '全部' ||
          (filter === '已连接' && accounts.some(usable)) ||
          category === filter ||
          (filter === 'DNS' && p.name === 'Cloudflare')) &&
        [p.name, ...accounts.flatMap((c) => [c.name, identity(c)])]
          .join(' ')
          .toLowerCase()
          .includes(text.trim().toLowerCase()),
    )
  return (
    <>
      <div className="row">
        <p>选择服务商，授权读取项目或域名。可连接多个账号。</p>
        {links.some(usable) && (
          <button className="outline" onClick={() => scan()}>
            <ArrowsClockwise />
            同步全部平台
          </button>
        )}
      </div>

      {warning.length > 0 && (
        <div className="renew">
          <WarningCircle />
          <div>
            <b>授权提醒</b>
            {warning.map((c) => (
              <button
                className="plain"
                key={c.id}
                onClick={() => {
                  choose('全部')
                  find('')
                  show(providers.find((p) => belongs(p, c)).name, c)
                }}
              >
                {c.name} · {c.status === '即将到期' ? '3 天后到期' : c.status}
                <ArrowRight />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="linkFilters">
        <nav>
          {['全部', '已连接', '云部署', 'DNS', '数据服务'].map((k) => (
            <button
              className={k === filter ? 'chosen' : ''}
              key={k}
              onClick={() => {
                choose(k)
                show('')
              }}
            >
              {k}
            </button>
          ))}
        </nav>
        <input
          aria-label="搜索平台"
          placeholder="搜索服务商、账号或备注"
          value={text}
          onChange={(e) => find(e.target.value)}
        />
      </div>
      <div className="assetTable">
        {rows.map(({ p, accounts, category }) => {
          const Icon = category === 'DNS' ? Globe : category === '数据服务' ? Database : Cloud
          const alerts = accounts.filter((c) => warning.includes(c))
          const expanded = opened === p.name
          return (
            <div key={p.name} className="linkItem">
              <button
                className="vendor"
                aria-expanded={expanded}
                onClick={() => show(expanded ? '' : p.name, accounts.length ? null : {})}
              >
                <span className="tile">
                  <Icon />
                </span>
                <b>
                  {p.name}
                  <small>
                    {p.name === 'Cloudflare'
                      ? 'DNS · Pages · Workers'
                      : category === 'DNS'
                        ? '域名与解析记录'
                        : category === '数据服务'
                          ? '数据库与 API 健康'
                          : '项目、部署与域名'}
                  </small>
                </b>
                <span>{accounts.length ? accounts.length + ' 个账号' : '未连接'}</span>
                <strong className={alerts.length ? 'risk' : 'plain'}>
                  {alerts.length
                    ? alerts.length + ' 项提醒'
                    : accounts.length
                      ? '管理账号'
                      : '连接账号'}
                </strong>
                <CaretDown />
              </button>
              {expanded && (
                <section>
                  {accounts.map((c) => (
                    <div key={c.id} className="account">
                      <div className="row">
                        <b>
                          {c.name} · {c.mode || c.vendor}
                        </b>
                        <strong className={c.status === '正常' ? 'ok' : 'risk'}>
                          {c.status}
                          {c.status === '即将到期' ? ' · 3 天' : ''}
                        </strong>
                      </div>
                      <small>
                        {identity(c)} · {c.scopes.map(scopeName).join('、')} ·{' '}
                        {c.auto ? '自动发现' : '手动发现'} ·{' '}
                        {c.synced ? '上次同步 ' + c.last : '未同步'}
                      </small>
                      {!usable(c) && <p>同步暂停，原有记录保留。独立公网检查继续运行。</p>}
                      {cut === c.id ? (
                        <div className="line">
                          断开将停止此账号同步，不会撤销服务商令牌。
                          <button onClick={() => ask('')}>取消</button>
                          <button
                            className="outline"
                            onClick={() => {
                              update({ ...c, status: '已断开', synced: false })
                              ask('')
                            }}
                          >
                            确定断开
                          </button>
                        </div>
                      ) : (
                        <div className="line">
                          <button className="plain" onClick={() => show(p.name, c)}>
                            {usable(c) ? '更新授权与范围' : '重新授权'}
                          </button>
                          {usable(c) && (
                            <>
                              <button className="plain" onClick={() => scan(c)}>
                                立即同步
                              </button>
                              <button
                                className="back"
                                onClick={() => {
                                  show(p.name)
                                  update({ ...c, status: '授权失效', synced: false })
                                }}
                              >
                                模拟失效
                              </button>
                              <button
                                className="back"
                                onClick={() => {
                                  edit(null)
                                  ask(c.id)
                                }}
                              >
                                断开连接
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  {form ? (
                    <Authorize
                      key={p.name + (form.id || 'new')}
                      provider={p}
                      existing={form.id ? form : null}
                      links={links}
                      save={(c, now) => {
                        save(c, now)
                        edit(null)
                      }}
                      cancel={() => show(accounts.length ? p.name : '')}
                    />
                  ) : (
                    <button className="plain" onClick={() => show(p.name, {})}>
                      <Plus />
                      连接其他账号
                    </button>
                  )}
                </section>
              )}
            </div>
          )
        })}
        {!rows.length && <p className="box">没有匹配的服务商或账号</p>}
      </div>
    </>
  )
}

function Discovery({ guided, links, projects, add, scan, apply, draft, revise }) {
  const { skip = [], names = {}, reader = '' } = draft
  const [tab, switchTo] = useState('待确认')
  const { ignored = [] } = draft
  const groups = changes(links, projects, ignored)
  const hidden = changes(links, projects).filter((q) => ignored.includes(changeKey(q)))
  const handled = projects.filter((p) => p.refs?.length)
  const daily = !guided && (handled.length > 0 || hidden.length > 0)
  const host = links.find(
    (c) =>
      c.kind === '服务器' && usable(c) && !c.worker && projects.some((p) => p.refs?.includes(c.id)),
  )
  const agents = links.filter((c) => c.kind === '服务器' && usable(c))
  const accounts = links.filter((c) => ['云平台', 'DNS'].includes(c.kind) && usable(c))
  const chosen = groups.map((q) => {
    const ids = q.bindings.filter((c) => !skip.includes(q.siteKey + c.id)).map((c) => c.id)
    return ids.length
      ? combine(
          q,
          ids,
          (names[q.siteKey] ?? q.name).trim(),
          reader === q.siteKey && q.bindings.some((c) => ids.includes(c.id) && c.kind === '服务器'),
        )
      : null
  })
  const batch = chosen.filter(Boolean)
  const servers = batch.filter(
    (q) => !q.reader && !projects.some((p) => p.siteKey === q.siteKey && p.hostName) && q.hostName,
  )
  const valid =
    batch.length > 0 &&
    batch.every(
      (q) =>
        q.name &&
        !projects.some(
          (p) =>
            p.name.toLowerCase() === q.name.toLowerCase() &&
            p.siteKey !== q.siteKey &&
            (p.domain !== q.domain || (p.path || '/') !== (q.path || '/')),
        ),
    ) &&
    new Set(batch.map((q) => q.name.toLowerCase())).size === batch.length
  function enable(keys, on) {
    revise({ ...draft, skip: on ? skip.filter((k) => !keys.includes(k)) : [...skip, ...keys] })
  }
  return (
    <>
      <div className="row">
        {guided ? <h2>核对项目与监控范围</h2> : <h1>{daily ? '增量发现' : '发现结果'}</h1>}
        <div className="line">
          <button className="plain" onClick={() => add()}>
            <Plus />
            添加服务器
          </button>
          <button className="outline" onClick={() => add('外部平台')}>
            外部平台
          </button>
        </div>
      </div>
      {daily && (
        <nav>
          {[
            ['待确认', groups.length],
            ['已处理', handled.length],
            ['已忽略', hidden.length],
          ].map(([name, count]) => (
            <button key={name} className={tab === name ? 'chosen' : ''} onClick={() => switchTo(name)}>
              {name} · {count}
            </button>
          ))}
        </nav>
      )}
      {daily && tab === '已处理' ? (
        <>
          <p>已确认的项目与来源。后续发现只提示新增部分。</p>
          {handled.map((p) => (
            <details className="box" key={p.siteKey}>
              <summary>
                {p.name} · {nodes(p).length} 项资源
              </summary>
              <p>
                {p.domain} · {p.sources.join(' / ')}
              </p>
            </details>
          ))}
          {!handled.length && <p>还没有已确认的项目。</p>}
        </>
      ) : daily && tab === '已忽略' ? (
        <>
          {!hidden.length && <p>没有忽略的变化</p>}
          {hidden.map((q) => (
            <div key={q.siteKey} className="box row">
              <b>
                {q.name} · {q.domain}
              </b>
              <button
                className="plain"
                onClick={() => {
                  revise({ ...draft, ignored: ignored.filter((k) => k !== changeKey(q)) })
                  switchTo('待确认')
                }}
              >
                恢复到待确认
              </button>
            </div>
          ))}
        </>
      ) : (
        <>
          {!daily && agents.length > 0 && (
            <details className="agentInfo">
              <summary>
                <CheckCircle weight="fill" />{' '}
                {agents.length === 1 ? agents[0].name : agents.length + ' 台服务器'} 已连接 ·
                只读发现完成
              </summary>
              {agents.map((c) => (
                <p key={c.id}>{c.name} · Ubuntu 24.04 · 4 核 · 8 GB · Docker、Caddy 和系统服务</p>
              ))}
            </details>
          )}
          <div className="row">
            <p>
              {links.filter((c) => usable(c) && c.synced).length} 个来源 ·{' '}
              {groups.filter((q) => !q.old).length} 个新项目 · {groups.filter((q) => q.old).length}{' '}
              个项目有新增
            </p>
            <button className="plain" disabled={!links.some(usable)} onClick={() => scan()}>
              <ArrowsClockwise />
              重新发现
            </button>
          </div>
          {links.some((c) => !usable(c)) && <small>已跳过失效或断开的连接，原有监控不会被删除。</small>}
          {!groups.length ? (
            <div className="box">
              <h2>{projects.length ? '没有待确认的新增资源' : '还没有发现项目'}</h2>
              <p>
                {projects.length
                  ? '原有监控继续运行。连接的来源出现变化时，只需确认新增部分。'
                  : '安装 Agent、接入外部平台或直接输入网址。'}
              </p>
              {!projects.length && (
                <button className="plain" onClick={() => add('网站')}>
                  直接监控网址
                </button>
              )}
            </div>
          ) : (
            <>
              <p>
                {daily
                  ? '只需确认新发现的来源或服务。已纳入的资源保持原有监控。'
                  : '已按域名和部署关系整理项目。可修改名称、排除来源或展开拓扑，确认后才开始监控。'}
              </p>
              {groups.map((q, i) => {
                const keys = q.bindings.map((c) => q.siteKey + c.id)
                const project = chosen[i]
                const preview = project ? nodes({ ...project, before: q.old }) : []
                return (
                  <section className="box candidate" key={q.siteKey}>
                    <div className="row">
                      <label>
                        <input
                          type="checkbox"
                          checked={!!project}
                          onChange={(e) => enable(keys, e.target.checked)}
                        />
                        <b>{project?.name || q.name}</b>
                      </label>
                      <small>
                        {q.old ? '已有项目' : '新项目'} · 生产环境 · {preview.length} 项资源
                      </small>
                    </div>
                    <small>
                      {q.domain} · {q.old ? '新增 ' : ''}
                      {q.bindings
                        .map((c) =>
                          c.worker && q.old?.refs?.includes(c.id) ? '通知 Worker' : c.vendor,
                        )
                        .join(' / ')}
                    </small>
                    {daily && (
                      <button
                        className="back"
                        onClick={() => revise({ ...draft, ignored: [...ignored, changeKey(q)] })}
                      >
                        忽略本次变化
                      </button>
                    )}
                    <details>
                      <summary>核对来源与归属</summary>
                      {!q.old && (
                        <label>
                          项目名称
                          <input
                            maxLength={60}
                            value={names[q.siteKey] ?? q.name}
                            onChange={(e) =>
                              revise({ ...draft, names: { ...names, [q.siteKey]: e.target.value } })
                            }
                          />
                        </label>
                      )}
                      {q.bindings.map((c, j) => (
                        <label key={c.id}>
                          <input
                            type="checkbox"
                            checked={!skip.includes(keys[j])}
                            onChange={(e) => enable([keys[j]], e.target.checked)}
                          />
                          {c.name}
                          {c.name.startsWith(c.vendor) ? '' : ' · ' + c.vendor}
                          <small>
                            {c.kind === 'DNS'
                              ? '域名解析'
                              : c.kind === '服务器'
                                ? c.worker && q.old?.refs?.includes(c.id)
                                  ? '通知 Worker · 同一部署目录'
                                  : 'Caddy 路由'
                                : c.vendor === 'Supabase'
                                  ? '已验证的数据库绑定'
                                  : c.vendor === 'Railway'
                                    ? 'API 部署绑定'
                                    : '网站入口'}{' '}
                            · {q.domain}
                          </small>
                        </label>
                      ))}
                      {q.old && <small>取消勾选仅跳过本次导入，保留已有资源。</small>}
                    </details>
                    {project && (
                      <details>
                        <summary>
                          {q.old ? '查看拓扑变化' : '拓扑预览'} · {preview.length} 项资源
                        </summary>
                        <Site list={preview} preview waiting problem={() => false} owners={[]} />
                      </details>
                    )}
                  </section>
                )
              })}
              {servers.length > 0 && (
                <label>
                  Reader 后台服务归属待确认
                  <select
                    value={servers.some((s) => s.siteKey === reader) ? reader : ''}
                    onChange={(e) => revise({ ...draft, reader: e.target.value })}
                  >
                    <option value="">暂时跳过</option>
                    {servers.map((q) => (
                      <option key={q.siteKey} value={q.siteKey}>
                        {q.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!valid && <p className="risk">请至少选择一个项目，名称不能留空或与其他项目重复。</p>}
              <div className="row">
                <small>已选 {batch.length} 个项目 · 只检查健康状态，不修改应用。</small>
                <button className="primary" disabled={!valid} onClick={() => apply(batch)}>
                  {batch.length && batch.every((q) => projects.some((p) => p.siteKey === q.siteKey))
                    ? '确认新增监控'
                    : '确认并开始监控'}
                  <ArrowRight />
                </button>
              </div>
            </>
          )}
          {daily && host && (
            <button className="plain" onClick={() => scan({ ...host, worker: true })}>
              模拟 {host.name} 新增后台服务 <ArrowRight />
            </button>
          )}
          {agents.length > 0 && !accounts.length && (
            <div className="row">
              <small>有托管应用或 DNS 账号？可稍后补充，已有监控不受影响。</small>
              <button className="plain" onClick={() => add('外部平台')}>
                补充外部平台 <ArrowRight />
              </button>
            </div>
          )}
        </>
      )}
    </>
  )
}

export function Connect({ source, pairId, links, setLinks, projects, apply, add, draft, revise }) {
  const [phase, setPhase] = useState(0)
  const [device, select] = useState('')
  const platforms = links.filter((c) => ['云平台', 'DNS'].includes(c.kind))
  const guided = source !== '发现结果' && source !== '网站'
  const steps = [source === '安装 Agent' ? '安装 Agent' : '授权平台', '自动发现', '确认监控']
  const agent = source === '安装 Agent'
  const tasks = agent
    ? ['读取服务器环境', '识别 Docker 容器和系统服务', '解析代理路由和域名', '整理项目与依赖']
    : ['读取已授权范围', '匹配域名与部署', '整理项目与依赖']
  const [index, advance] = useState(0)
  useEffect(() => {
    if (phase !== 1) return
    const timer = setTimeout(() => {
      if (index + 1 === tasks.length) setPhase(2)
      else advance(index + 1)
    }, 750)
    return () => clearTimeout(timer)
  }, [phase, index, tasks.length])
  function start(label) {
    select(label)
    advance(0)
    setPhase(1)
    window.scrollTo(0, 0)
  }
  function update(c) {
    setLinks((old) => old.map((x) => (x.id === c.id ? c : x)))
  }
  const [refreshed, report] = useState(false)
  function scan(one) {
    report(true)
    setLinks((old) =>
      old.map((x) => {
        if ((one && x.id !== one.id) || (!one && source === '外部平台' && !platforms.includes(x)))
          return x
        const c = one || x
        return usable(c) ? { ...c, synced: true, last: '刚刚' } : c
      }),
    )
    if (source === '外部平台') start(one?.name || '外部平台')
  }
  function save(c, now) {
    const prior = links.find(
      (x) => x.id === c.id || (c.kind === '网站' && x.kind === '网站' && x.scopes[0] === c.scopes[0]),
    )
    const next = {
      ...c,
      id: prior?.id || 'demo-' + (links.length + 1),
      status: '正常',
      synced: now,
      last: now ? '刚刚' : '',
    }
    const updated = prior ? links.map((x) => (x.id === prior.id ? next : x)) : [...links, next]
    setLinks(
      updated.map((x) => (now && x.auto && usable(x) ? { ...x, synced: true, last: '刚刚' } : x)),
    )
    if (now) {
      if (source === '网站') add('发现结果')
      else start(next.name)
    }
  }
  const review = phase === 2 || source === '发现结果'
  return (
    <div className={'access ' + ((agent && !review) || source === '网站' ? 'connect' : '')}>
      {guided && (
        <>
          <h1>{agent ? '安装轻量 Agent' : '外部平台'}</h1>
          <ol className="stages" aria-label="接入进度">
            {steps.map((title, i) => (
              <li
                key={title}
                aria-current={i === phase ? 'step' : undefined}
                className={i < phase ? 'past' : i === phase ? 'active' : ''}
              >
                {i < phase ? <CheckCircle weight="fill" /> : <b>{i + 1}</b>}
                {title}
              </li>
            ))}
          </ol>
        </>
      )}
      {phase === 1 ? (
        <section className="box scanning" aria-live="polite">
          <h2>{device} 已连接</h2>
          <small>正在只读发现，确认后才会开始监控。</small>
          {tasks.map((task, i) => (
            <div key={task} className={i < index ? 'ok' : i === index ? 'running' : ''}>
              {i < index ? <CheckCircle weight="fill" /> : i === index ? <ArrowsClockwise /> : <span />}
              {task}
              {i === index ? '…' : ''}
            </div>
          ))}
        </section>
      ) : review ? (
        <>
          {refreshed && !guided && <small role="status">已重新发现可用来源，未更改原有监控。</small>}
          <Discovery {...{ guided, links, projects, apply, add, scan, draft, revise }} />
        </>
      ) : agent ? (
        <>
          <Server existing={links.find((c) => c.id === pairId)} links={links} save={save} />
          <div className="line">
            <small>没有服务器？</small>
            <button className="plain" onClick={() => add('外部平台')}>
              接入外部平台
            </button>
            <button className="plain" onClick={() => add('网站')}>
              直接监控网址
            </button>
          </div>
        </>
      ) : source === '网站' ? (
        <>
          <button className="back" onClick={() => add()}>
            <ArrowLeft />
            返回
          </button>
          <Website save={save} />
        </>
      ) : (
        <Platforms links={platforms} {...{ save, scan, update }} />
      )}
      <small>交互原型 · 只使用示例凭据，不发起真实授权或检测。刷新后重置。</small>
    </div>
  )
}
