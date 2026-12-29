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
import { Manual } from './Manual'
import { Authorize, Command, Server } from './Authorize'
import { identity, usable, changes, changeKey, combine, targets } from './connections'
import { Site } from './Site'
import { providers, belongs } from './providers'
import './connect.css'

export const sections = ['Agent 接入', '外部平台', '手动接入']
const scopeName = (id) => targets.find((t) => t.id === id)?.domain || id
function Platforms({ links, save, scan, update, count, review, Dialog }) {
  const [filter, choose] = useState('全部')
  const [text, find] = useState('')
  const [form, edit] = useState(null)
  const [cut, ask] = useState('')
  const [message, notify] = useState('')
  function show(c) {
    ask('')
    edit({ existing: c, provider: c ? providers.find((p) => belongs(p, c)) : null })
  }
  function store(c, now) {
    const id = save(c, now)
    edit(null)
    choose('全部')
    find('')
    notify({
      id: now ? id : null,
      text: c.name + (now ? ' 已保存，已完成自动发现' : ' 已保存，尚未同步'),
    })
  }
  function category(c) {
    return c.kind === 'DNS' ? 'DNS' : c.vendor === 'Supabase' ? '数据服务' : '云部署'
  }
  const rows = links.filter(
    (c) =>
      (filter === '全部' || filter === category(c)) &&
      [c.name, c.vendor, identity(c), ...c.scopes.map(scopeName)]
        .join(' ')
        .toLowerCase()
        .includes(text.trim().toLowerCase()),
  )
  return (
    <>
      <div className="row">
        <h1>外部平台</h1>
        <button className="primary" onClick={() => show(null)}>
          <Plus />
          新增
        </button>
      </div>
      {!links.length ? (
        <section className="box platformEmpty">
          <span className="tile">
            <Cloud />
          </span>
          <h2>还没有添加平台账号</h2>
          <p>点击「新增」，连接云平台、DNS 或数据服务。授权后先发现资源，由你确认监控。</p>
        </section>
      ) : (
        <>
          <div className="linkFilters">
            <nav>
              {['全部', '云部署', 'DNS', '数据服务'].map((k) => (
                <button className={k === filter ? 'chosen' : ''} key={k} onClick={() => choose(k)}>
                  {k}
                </button>
              ))}
            </nav>
            <input
              aria-label="搜索平台"
              placeholder="搜索平台、账号或域名"
              value={text}
              onChange={(e) => find(e.target.value)}
            />
          </div>
          {message && (
            <div className="row" role="status">
              <span className="ok">{message.text}</span>
              {message.id && (
                <button className="plain" onClick={() => review(message.id)}>
                  查看发现结果 <ArrowRight />
                </button>
              )}
            </div>
          )}
          <div className="assetTable">
            {rows.map((c) => {
              const Icon = c.kind === 'DNS' ? Globe : c.vendor === 'Supabase' ? Database : Cloud
              return (
                <details
                  className="linkItem"
                  key={c.id}
                  onToggle={(e) => {
                    if (!e.currentTarget.open && cut === c.id) ask('')
                  }}
                >
                  <summary className="vendor">
                    <span className="tile">
                      <Icon />
                    </span>
                    <b>
                      {c.name}
                      <small>
                        {!c.name.startsWith(c.vendor + ' · ') && c.vendor + ' · '}
                        {identity(c)}
                      </small>
                    </b>
                    <span>
                      {c.scopes.length === 1 ? scopeName(c.scopes[0]) : c.scopes.length + ' 项授权'}
                      <small>
                        {count(c) ? count(c) + ' 组待确认' : c.synced ? '同步于 ' + c.last : '未同步'}
                      </small>
                    </span>
                    <strong className={c.status === '正常' ? 'ok' : 'risk'}>
                      {c.status === '正常' ? <CheckCircle weight="fill" /> : <WarningCircle />}
                      {c.status === '即将到期' ? '3 天后到期' : c.status}
                    </strong>
                    <CaretDown />
                  </summary>
                  <section>
                    <b>授权范围 · {c.mode || c.vendor}</b>
                    <small>
                      {c.scopes.map(scopeName).join('、')} · {c.auto ? '自动发现' : '手动发现'}
                    </small>
                    {!usable(c) && <p>同步已暂停，历史记录和独立公网检查保留。</p>}
                    {cut === c.id ? (
                      <div className="line">
                        断开后停止同步，不会注销服务商令牌。
                        <button onClick={() => ask('')}>取消</button>
                        <button
                          className="outline"
                          onClick={() => {
                            update({ ...c, status: '已断开', synced: false })
                            ask('')
                            notify('')
                          }}
                        >
                          确定断开
                        </button>
                      </div>
                    ) : (
                      <div className="line">
                        <button className="plain" onClick={() => show(c)}>
                          {usable(c) ? '管理授权' : '重新授权'}
                        </button>
                        {usable(c) && (
                          <>
                            {c.synced && (
                              <button className="plain" onClick={() => review(c.id)}>
                                查看发现结果 <ArrowRight />
                              </button>
                            )}
                            <button
                              className="plain"
                              onClick={() => {
                                scan(c)
                                notify({ id: c.id, text: c.name + ' 已同步' })
                              }}
                            >
                              立即同步
                            </button>
                            <button
                              className="back"
                              onClick={() => {
                                update({ ...c, status: '授权失效', synced: false })
                                notify('')
                              }}
                            >
                              模拟失效
                            </button>
                            <button className="back" onClick={() => ask(c.id)}>
                              断开连接
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </section>
                </details>
              )
            })}
            {!rows.length && <p className="box">没有匹配的账号</p>}
          </div>
        </>
      )}
      {form && (
        <Dialog
          className="grantDrawer"
          title={form.existing ? '管理授权' : '新增外部平台'}
          close={() => edit(null)}
        >
          <label>
            服务商
            <select
              disabled={!!form.existing}
              value={form.provider?.name || ''}
              onChange={(e) =>
                edit({ ...form, provider: providers.find((p) => p.name === e.target.value) })
              }
            >
              <option value="" disabled>
                选择服务商
              </option>
              {providers.map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
            </select>
          </label>
          {form.provider ? (
            <Authorize
              key={form.provider.name}
              provider={form.provider}
              existing={form.existing}
              links={links}
              save={store}
            />
          ) : (
            <small>选择服务商后，在这里配置账号、只读凭据和允许发现的范围。</small>
          )}
          <button className="back" onClick={() => edit(null)}>
            取消
          </button>
        </Dialog>
      )}
    </>
  )
}

function AgentManagement({ current, update }) {
  const [pairing, pair] = useState(false)
  return (
    <section className="agentInfo">
      <div className="row">
        <div className="line">
          <h3>Agent 管理</h3>
          <small>Linux · 只读采集</small>
        </div>
        {!pairing && (
          <div className="line">
            <button className="plain" onClick={() => pair(true)}>
              重新配对
            </button>
            {usable(current) && (
              <button
                className="back"
                onClick={() => update({ ...current, status: '离线', synced: false })}
              >
                模拟离线
              </button>
            )}
          </div>
        )}
      </div>
      {pairing && (
        <>
          <p>仅在 {current.name} 上执行。配对后原凭据失效，已有监控和历史关联保留。</p>
          <Command action="复制配对命令" text={'# 演示 · pascal-agent pair --host ' + current.name} />
          <div className="line">
            <button
              className="primary"
              onClick={() => {
                update({ ...current, status: '正常', synced: true, last: '刚刚' })
                pair(false)
              }}
            >
              模拟重新配对
            </button>
            <button className="back" onClick={() => pair(false)}>
              取消
            </button>
          </div>
        </>
      )}
    </section>
  )
}
function Discovery({ current, update, links, projects, scan, apply, draft, revise }) {
  const { skip = [], names = {}, reader = '' } = draft
  const [opened, expand] = useState('')
  const [tab, switchTo] = useState('待确认')
  const { ignored = [] } = draft
  const relevant = (q) => q.bindings.some((c) => c.id === current.id)
  const all = changes(links, projects).filter(relevant)
  const groups = all.filter((q) => !ignored.includes(changeKey(q)))
  const hidden = all.filter((q) => ignored.includes(changeKey(q)))
  const handled = projects.filter((p) => p.refs?.includes(current.id))
  const host =
    current.kind === '服务器' && handled.length && !current.worker && usable(current) ? current : null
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
        <div>
          <h2>{current.name}</h2>
          <small>
            {usable(current) ? '已连接 · 最近发现 ' + current.last : '已离线 · 仅显示历史关联'}
          </small>
        </div>
        {usable(current) && (
          <button
            className="outline"
            onClick={() => {
              scan(current)
              switchTo('待确认')
            }}
          >
            <ArrowsClockwise />
            重新发现
          </button>
        )}
      </div>
      {current.kind === '服务器' && <AgentManagement {...{ current, update }} />}
      <nav>
        {[
          ['待确认', groups.length],
          ['已纳入监控', handled.length],
          ['已忽略', hidden.length],
        ].map(([name, count]) => (
          <button key={name} className={tab === name ? 'chosen' : ''} onClick={() => switchTo(name)}>
            {name} · {count}
          </button>
        ))}
      </nav>
      {tab === '已纳入监控' ? (
        <>
          <p>这里仅列出通过接入管理确认的项目及来源。</p>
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
      ) : tab === '已忽略' ? (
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
          {groups.length > 0 && (
            <p>
              {groups.filter((q) => !q.old).length} 个新项目 · {groups.filter((q) => q.old).length}{' '}
              个项目有新增。同一站点的来源已合并，只需确认一次。
            </p>
          )}
          {!groups.length ? (
            <div className="box">
              <h2>
                {!usable(current)
                  ? '等待服务器重新连接'
                  : projects.length
                    ? '没有待确认的新增资源'
                    : '还没有发现项目'}
              </h2>
              <p>
                {!usable(current)
                  ? '内部采集暂时不可用，已确认的关联将保留。'
                  : projects.length
                    ? '原有监控继续运行。连接的来源出现变化时，只需确认新增部分。'
                    : '安装 Agent、接入外部平台或直接输入网址。'}
              </p>
            </div>
          ) : (
            <>
              <div className="assetTable">
                {groups.map((q, i) => {
                  const keys = q.bindings.map((c) => q.siteKey + c.id)
                  const project = chosen[i]
                  const preview = nodes({
                    ...(project ||
                      combine(
                        q,
                        q.bindings.map((c) => c.id),
                        q.name,
                        false,
                      )),
                    before: q.old,
                  })
                  const open = opened === q.siteKey
                  const title = project?.name || q.name
                  return (
                    <section className="candidate" key={q.siteKey}>
                      <div className="pickProject">
                        <input
                          aria-label={'选择' + title}
                          type="checkbox"
                          checked={!!project}
                          onChange={(e) => enable(keys, e.target.checked)}
                        />
                        <button aria-expanded={open} onClick={() => expand(open ? '' : q.siteKey)}>
                          <span>
                            <b>{title}</b>
                            <small>{q.domain}</small>
                          </span>
                          <small>
                            {q.old ? '已有项目' : '新项目'} · 生产环境 · {preview.length} 项资源
                          </small>
                          <CaretDown />
                        </button>
                      </div>
                      {open && (
                        <div className="candidateBody">
                          <div className="row">
                            <h3>来源与归属</h3>
                            <button
                              className="back"
                              onClick={() => {
                                expand('')
                                revise({ ...draft, ignored: [...ignored, changeKey(q)] })
                              }}
                            >
                              忽略本次变化
                            </button>
                          </div>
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

                          <h3>{q.old ? '拓扑变化' : '拓扑预览'}</h3>
                          {!project && <small>此项目未勾选，以下仅预览发现结果。</small>}
                          <Site list={preview} preview waiting problem={() => false} owners={[]} />
                        </div>
                      )}
                    </section>
                  )
                })}
              </div>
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
          {host && (
            <button
              className="plain"
              onClick={() => scan({ ...host, worker: true, workerSite: handled[0].siteKey })}
            >
              模拟 {host.name} 新增后台服务 <ArrowRight />
            </button>
          )}
        </>
      )}
    </>
  )
}

export function Connect({
  Dialog,
  source,
  pairId,
  catalog,
  links,
  setLinks,
  projects,
  apply,
  add,
  draft,
  revise,
}) {
  const agents = links.filter((c) => c.kind === '服务器')
  const platforms = links.filter((c) => ['云平台', 'DNS'].includes(c.kind))
  const pending = changes(links, projects, draft.ignored)
  const count = (c) => pending.filter((q) => q.bindings.some((b) => b.id === c.id)).length
  const cloud = source === '外部平台'
  const [id, select] = useState(
    pairId || (cloud ? '' : (agents.find(count) || agents[0])?.id || 'install'),
  )
  const current = links.find((c) => c.id === id)
  const [query, search] = useState('')
  const selectedTab = React.useRef(null)
  useEffect(() => {
    selectedTab.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [id])
  const [scanning, scanHost] = useState('')
  const tasks = ['读取服务器环境', '识别 Docker 容器和系统服务', '解析代理路由和域名', '整理项目与依赖']
  if (platforms.some((c) => usable(c) && c.synced)) tasks.splice(3, 0, '关联已授权的平台与 DNS')
  const [index, advance] = useState(0)
  useEffect(() => {
    if (!scanning) return
    const timer = setTimeout(() => {
      if (index + 1 === tasks.length) scanHost('')
      else advance(index + 1)
    }, 750)
    return () => clearTimeout(timer)
  }, [scanning, index, tasks.length])
  function change(next) {
    search('')
    scanHost('')
    report('')
    select(next)
    window.scrollTo(0, 0)
  }
  function update(c) {
    setLinks((old) => old.map((x) => (x.id === c.id ? c : x)))
  }
  const [refreshed, report] = useState('')
  function scan(one) {
    report(one.name + ' 已重新发现，未更改原有监控。')
    setLinks((old) =>
      old.map((x) => {
        return x.id === one.id && usable(one) ? { ...one, synced: true, last: '刚刚' } : x
      }),
    )
  }
  function save(c, now) {
    const prior = links.find((x) => x.id === c.id)
    const next = {
      ...c,
      id: prior?.id || 'demo-' + (links.length + 1),
      status: '正常',
      synced: now,
      last: now ? '刚刚' : '',
    }
    const updated = prior
      ? links.map((x) => (x.id === prior.id ? next : x))
      : source === '外部平台'
        ? [next, ...links]
        : [...links, next]
    setLinks(
      source === '外部平台'
        ? updated
        : updated.map((x) => (now && x.auto && usable(x) ? { ...x, synced: true, last: '刚刚' } : x)),
    )
    if (!cloud) {
      change(next.id)
      advance(0)
      scanHost(next.name)
    }
    return next.id
  }
  const results = current && (
    <Discovery key={id} {...{ current, update, links, projects, scan, apply, draft, revise }} />
  )
  return (
    <div className="access">
      {source === '网站' || source === '手动接入' ? (
        <Manual {...{ Dialog, links, projects, catalog, apply, draft }} website={source === '网站'} />
      ) : cloud ? (
        current ? (
          <>
            <button className="back" onClick={() => change('')}>
              <ArrowLeft />
              外部平台
            </button>
            {results}
          </>
        ) : (
          <Platforms links={platforms} review={change} {...{ save, scan, update, count, Dialog }} />
        )
      ) : (
        <>
          <div className="row">
            <h1>Agent 接入</h1>
            {agents.length > 2 && (
              <input
                type="search"
                placeholder="搜索服务器"
                aria-label="搜索服务器"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            )}
          </div>
          <nav className="hostTabs" aria-label="服务器">
            <button
              ref={id === 'install' ? selectedTab : null}
              aria-pressed={id === 'install'}
              className={id === 'install' ? 'chosen' : ''}
              onClick={() => change('install')}
            >
              <Plus />
              安装 Agent
            </button>
            {agents
              .filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()))
              .map((c) => (
                <button key={c.id} className={id === c.id ? 'chosen' : ''} onClick={() => change(c.id)}>
                  <span className={usable(c) ? 'ok' : 'risk'}>●</span>
                  {c.name}
                  {count(c) > 0 && <em>{count(c)}</em>}
                </button>
              ))}
          </nav>
          <div className={scanning || !current ? 'agentFlow connect' : 'agentFlow'}>
            {scanning ? (
              <section className="box scanning" aria-live="polite">
                <h2>{scanning} 已连接</h2>
                <small>正在只读发现，确认后才开始监控。</small>
                {tasks.map((task, i) => (
                  <div key={task} className={i < index ? 'ok' : i === index ? 'running' : ''}>
                    {i < index ? (
                      <CheckCircle weight="fill" />
                    ) : i === index ? (
                      <ArrowsClockwise />
                    ) : (
                      <span />
                    )}
                    {task}
                  </div>
                ))}
              </section>
            ) : current ? (
              results
            ) : (
              <>
                <Server links={links} save={save} />
                <div className="line">
                  <small>没有服务器？</small>
                  <button className="plain" onClick={() => add('外部平台')}>
                    接入外部平台
                  </button>
                  <button className="plain" onClick={() => add('手动接入')}>
                    手动接入
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
      {refreshed && current && <small role="status">{refreshed}</small>}
      <small>交互原型 · 只使用示例凭据，不发起真实授权或检测。刷新后重置。</small>
    </div>
  )
}
