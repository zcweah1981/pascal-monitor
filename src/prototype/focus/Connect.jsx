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

export const sections = ['自动发现', '外部平台']
const scopeName = (id) => targets.find((t) => t.id === id)?.domain || id
function Platforms({ links, save, scan, update, add, Dialog }) {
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
    save(c, now)
    edit(null)
    choose('全部')
    find('')
    notify(c.name + (now ? ' 已保存，已完成自动发现' : ' 已保存，尚未同步'))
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
              <span className="ok">{message}</span>
              <button className="plain" onClick={() => add()}>
                查看发现结果 <ArrowRight />
              </button>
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
                      <small>{c.synced ? '同步于 ' + c.last : '未同步'}</small>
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
                            <button
                              className="plain"
                              onClick={() => {
                                scan(c)
                                notify(c.name + ' 已同步')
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

function Discovery({ guided, addServer, links, projects, add, scan, apply, draft, revise }) {
  const { skip = [], names = {}, reader = '' } = draft
  const [tab, switchTo] = useState('待确认')
  const { ignored = [] } = draft
  const groups = changes(links, projects, ignored)
  const hidden = changes(links, projects).filter((q) => ignored.includes(changeKey(q)))
  const handled = projects.filter((p) => p.refs?.length)
  const daily = !guided
  const host = links.find(
    (c) =>
      c.kind === '服务器' && usable(c) && !c.worker && projects.some((p) => p.refs?.includes(c.id)),
  )
  const agents = links.filter((c) => c.kind === '服务器' && usable(c))
  const accounts = links.filter((c) => ['云平台', 'DNS'].includes(c.kind) && usable(c))
  const synced = links.filter((c) => usable(c) && c.synced)
  const last = synced.find((c) => c.last === '刚刚')?.last || synced[0]?.last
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
        {guided ? <h2>核对项目与监控范围</h2> : <h1>自动发现</h1>}
        <div className="line">
          <button
            className="primary"
            onClick={() => {
              switchTo('待确认')
              addServer()
            }}
          >
            <Plus />
            添加服务器
          </button>
          <button className="outline" onClick={() => add('网站')}>
            直接监控网址
          </button>
        </div>
      </div>
      {daily && (
        <>
          <div className="row">
            <p>
              已连接 {agents.length} 台服务器 · {accounts.length} 个外部账号
              {last && ' · 最近同步 ' + last}
            </p>
            <button
              className="plain"
              disabled={!links.some(usable)}
              onClick={() => {
                scan()
                switchTo('待确认')
              }}
            >
              <ArrowsClockwise />
              重新发现
            </button>
          </div>
          <nav>
            {[
              ['待确认', groups.length],
              ['已纳入监控', handled.length],
              ['已忽略', hidden.length],
            ].map(([name, count]) => (
              <button
                key={name}
                className={tab === name ? 'chosen' : ''}
                onClick={() => switchTo(name)}
              >
                {name} · {count}
              </button>
            ))}
          </nav>
        </>
      )}
      {daily && tab === '已纳入监控' ? (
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
              {synced.length} 个来源 · {groups.filter((q) => !q.old).length} 个新项目 ·{' '}
              {groups.filter((q) => q.old).length} 个项目有新增
            </p>
            {guided && (
              <button className="plain" disabled={!links.some(usable)} onClick={() => scan()}>
                <ArrowsClockwise />
                重新发现
              </button>
            )}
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

export function Connect({
  Dialog,
  source,
  pairId,
  links,
  setLinks,
  projects,
  apply,
  add,
  draft,
  revise,
}) {
  const [phase, setPhase] = useState(links.some((c) => usable(c) && c.synced) ? 2 : 0)
  const [drawer, openDrawer] = useState(pairId || (source === '添加服务器' ? 'new' : ''))
  const [device, select] = useState('')
  const platforms = links.filter((c) => ['云平台', 'DNS'].includes(c.kind))
  const discovery = source !== '外部平台' && source !== '网站'
  const first = !projects.length && !draft.ignored?.length
  const guided =
    discovery &&
    first &&
    (phase === 0 || links.some((c) => c.kind === '服务器' && usable(c) && c.synced))
  const steps = ['安装 Agent', '自动发现', '确认监控']
  const tasks = ['读取服务器环境', '识别 Docker 容器和系统服务', '解析代理路由和域名', '整理项目与依赖']
  if (platforms.some((c) => usable(c) && c.synced)) tasks.splice(3, 0, '关联已授权的平台与 DNS')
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
    openDrawer('')
    report('')
    select(label)
    advance(0)
    setPhase(1)
    window.scrollTo(0, 0)
  }
  function update(c) {
    setLinks((old) => old.map((x) => (x.id === c.id ? c : x)))
  }
  const [refreshed, report] = useState('')
  function scan(one) {
    report('已重新发现可用来源，未更改原有监控。')
    setLinks((old) =>
      old.map((x) => {
        if (one && x.id !== one.id) return x
        const c = one || x
        return usable(c) ? { ...c, synced: true, last: '刚刚' } : c
      }),
    )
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
    if (now) {
      if (source === '网站') add()
      else if (first) start(next.name)
      else {
        openDrawer('')
        report(next.name + ' 已连接，已更新待确认清单。')
        window.scrollTo(0, 0)
      }
    }
  }
  const review = discovery && (!guided || phase === 2)
  return (
    <div className={'access ' + ((guided && !review) || source === '网站' ? 'connect' : '')}>
      {guided && (
        <>
          <h1>自动发现</h1>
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
          {refreshed && <small role="status">{refreshed}</small>}
          <Discovery
            guided={guided}
            addServer={() => openDrawer('new')}
            {...{ links, projects, apply, add, scan, draft, revise }}
          />
        </>
      ) : guided ? (
        <>
          <Server links={links} save={save} />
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
        <Platforms links={platforms} {...{ save, scan, update, add, Dialog }} />
      )}
      {drawer && (
        <Dialog
          className="grantDrawer serverDrawer"
          title={drawer !== 'new' ? '重新配对 Agent' : '添加服务器'}
          close={() => openDrawer('')}
        >
          <Server existing={links.find((c) => c.id === drawer)} links={links} save={save} />
          <button className="back" onClick={() => openDrawer('')}>
            取消
          </button>
        </Dialog>
      )}
      <small>交互原型 · 只使用示例凭据，不发起真实授权或检测。刷新后重置。</small>
    </div>
  )
}
