import React, { useState } from 'react'
import {
  Globe,
  Cloud,
  ArrowRight,
  ArrowLeft,
  CaretRight,
  CaretDown,
  Plus,
  ArrowsClockwise,
  WarningCircle,
  CheckCircle,
} from '@phosphor-icons/react'
import { nodes } from './model'
import { Authorize, Server, Website, Permission } from './Authorize'
import { identity, usable, changes, combine, targets } from './connections'
import { Site } from './Site'
import './connect.css'

const choices = [
  ['云平台', Cloud, 'Vercel、Railway、Supabase、Cloudflare'],
  ['DNS', Globe, 'Cloudflare DNS、DNSPod、阿里云等 7 个服务商'],
]
export const sections = ['安装 Agent', '外部平台', '发现结果']
const scopeName = (id) => targets.find((t) => t.id === id)?.domain || id
function Platforms({ links, edit, create, scan, update }) {
  const [filter, choose] = useState('全部')
  const [text, find] = useState('')
  const [cut, ask] = useState('')
  const rows = links.filter(
    (c) =>
      (filter === '全部' || c.kind === filter) &&
      [c.name, c.vendor, identity(c)].join(' ').toLowerCase().includes(text.trim().toLowerCase()),
  )
  return (
    <>
      <div className="row">
        <h1>外部平台</h1>
        <button className="primary" onClick={create}>
          <Plus />
          添加平台
        </button>
      </div>
      {!links.length ? (
        <section className="box">
          <h2>连接云平台或 DNS 账号</h2>
          <p>可使用多个邮箱，只读授权后自动关联已有站点。无需安装 Agent。</p>
          <button className="plain" onClick={create}>
            选择服务商
            <ArrowRight />
          </button>
        </section>
      ) : (
        <>
          <div className="row">
            <p>{links.filter(usable).length} 个可用账号 · 只读同步，确认后才开始监控</p>
            <button className="outline" disabled={!links.some(usable)} onClick={() => scan()}>
              <ArrowsClockwise />
              同步平台
            </button>
          </div>
          <div className="linkFilters">
            <nav>
              {['全部', ...choices.map((c) => c[0])].map((k) => (
                <button key={k} className={k === filter ? 'chosen' : ''} onClick={() => choose(k)}>
                  {k}
                </button>
              ))}
            </nav>
            <input
              aria-label="搜索连接"
              placeholder="搜索别名、账号或平台"
              value={text}
              onChange={(e) => find(e.target.value)}
            />
          </div>
          <div className="assetTable">
            {rows.map((c) => {
              const Icon = choices.find((r) => r[0] === c.kind)[1]
              return (
                <details className="linkItem" key={c.id}>
                  <summary>
                    <span className="tile">
                      <Icon />
                    </span>
                    <b>
                      {c.name}
                      <small>
                        {c.vendor} · {identity(c)}
                      </small>
                    </b>
                    <span>
                      {c.scopes.length === 1
                        ? scopeName(c.scopes[0])
                        : c.scopes.length + (c.kind === 'DNS' ? ' 个域名' : ' 个项目')}
                      <small>{c.synced ? '已发现 · ' + c.last : '未同步'}</small>
                    </span>
                    <strong
                      className={c.status === '正常' ? 'ok' : c.status === '已断开' ? '' : 'risk'}
                    >
                      {c.status === '正常' ? <CheckCircle weight="fill" /> : <WarningCircle />}
                      {c.status}
                    </strong>
                    <CaretDown />
                  </summary>
                  <section>
                    <Permission connection={c} />
                    <div>范围 · {c.scopes.map(scopeName).join('、')}</div>
                    <small>
                      {c.auto ? '自动发现' : '手动发现'}
                      {usable(c) ? ' · 授权剩余 ' + (c.status === '即将到期' ? 3 : 90) + ' 天' : ''}
                    </small>
                    {!usable(c) && (
                      <p className="risk">
                        同步已暂停，保留历史和独立公网检查。请重新连接以获取最新数据。
                      </p>
                    )}
                    {cut === c.id ? (
                      <div className="line">
                        <p>断开后停止此连接的同步，保留已确认的项目和历史。</p>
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
                        <button className="plain" onClick={() => edit(c)}>
                          {usable(c) ? '更新授权与范围' : '重新授权'}
                        </button>
                        {usable(c) && (
                          <>
                            <button className="plain" onClick={() => scan(c)}>
                              立即同步
                            </button>
                            <button
                              className="plain"
                              onClick={() => update({ ...c, status: '授权失效', synced: false })}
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
            {!rows.length && <p className="box">暂无匹配连接</p>}
          </div>
        </>
      )}
    </>
  )
}

function Discovery({ links, projects, add, scan, apply, draft, revise }) {
  const { skip = [], names = {}, reader = '' } = draft
  const groups = changes(links, projects)
  const host = links.find(
    (c) =>
      c.kind === '服务器' && usable(c) && !c.worker && projects.some((p) => p.refs?.includes(c.id)),
  )
  const agents = links.filter((c) => c.kind === '服务器' && usable(c))
  const accounts = links.filter((c) => choices.some(([kind]) => kind === c.kind) && usable(c))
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
        <h1>发现结果</h1>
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
      {agents.length > 0 && (
        <details className="agentInfo">
          <summary>
            <CheckCircle weight="fill" />{' '}
            {agents.length === 1 ? agents[0].name : agents.length + ' 台服务器'} 已连接 · 只读发现完成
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
          <p>根据域名绑定、代理路由和部署关联归类。展开核对来源或排除资源，确认前只预览。</p>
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
                    .map((c) => (c.worker && q.old?.refs?.includes(c.id) ? '通知 Worker' : c.vendor))
                    .join(' / ')}
                </small>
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
                    <summary>拓扑预览 · {preview.length} 项资源</summary>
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
      {host && (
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
  )
}

export function Connect({ source, pairId, links, setLinks, projects, apply, add, draft, revise }) {
  const [step, to] = useState(source)
  const [existing, edit] = useState(links.find((c) => c.id === pairId))
  const platforms = links.filter((c) => choices.some(([kind]) => kind === c.kind))
  function manage(c) {
    edit(c)
    to(c.kind)
  }
  function update(c) {
    setLinks((old) => old.map((x) => (x.id === c.id ? c : x)))
  }
  const [refreshed, report] = useState(false)
  function scan(one) {
    report(true)
    setLinks((old) =>
      old.map((x) => {
        if ((one && x.id !== one.id) || (!one && step === '外部平台' && !platforms.includes(x)))
          return x
        const c = one || x
        return usable(c) ? { ...c, synced: true, last: '刚刚' } : c
      }),
    )
    if (step !== '发现结果') add('发现结果')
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
    add(now ? '发现结果' : '外部平台')
  }
  const warning = links.filter((c) => ['授权失效', '即将到期'].includes(c.status))
  return (
    <div className={'access ' + (['外部平台', '发现结果'].includes(step) ? '' : 'connect')}>
      {refreshed && step === '发现结果' && (
        <p role="status">刚刚已重新发现，已跳过失效或断开的连接。</p>
      )}
      {warning.length && step === '外部平台' ? (
        <div className="renew">
          <WarningCircle />
          <div>
            <b>授权提醒</b>
            {warning.map((c) => (
              <button className="plain" key={c.id} onClick={() => manage(c)}>
                {c.name} · {c.status === '即将到期' ? '3 天后到期' : '授权失效'}
                <ArrowRight />
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {step === '外部平台' ? (
        <Platforms
          links={platforms}
          create={() => to('添加平台')}
          {...{ edit: manage, scan, update }}
        />
      ) : step === '发现结果' ? (
        <Discovery {...{ links, projects, apply, add, scan, draft, revise }} />
      ) : step === '安装 Agent' ? (
        <>
          <Server existing={existing} links={links} save={save} />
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
      ) : step === '添加平台' ? (
        <>
          <button className="back" onClick={() => to('外部平台')}>
            <ArrowLeft />
            外部平台
          </button>
          <h1>添加平台</h1>
          <p>先选择一个来源。可以连续接入多个账号，再统一发现项目。</p>
          <section className="box">
            {choices.map(([kind, Icon, desc]) => (
              <button key={kind} className="jump" onClick={() => to(kind)}>
                <span className="tile">
                  <Icon />
                </span>
                <b>
                  {kind}
                  <small>{desc}</small>
                </b>
                <CaretRight />
              </button>
            ))}
          </section>
        </>
      ) : (
        <>
          <button
            className="back"
            onClick={() => {
              edit(undefined)
              if (step === '网站') add()
              else to(existing ? '外部平台' : '添加平台')
            }}
          >
            <ArrowLeft />
            返回
          </button>
          {step === '网站' ? (
            <Website save={save} />
          ) : (
            <Authorize
              key={step + (existing?.id || '')}
              kind={step}
              existing={existing}
              links={links}
              save={save}
              manage={manage}
            />
          )}
        </>
      )}
      <small>交互原型 · 仅在本次页面会话中模拟，不连接外部账号，不输入真实凭据。刷新后重置。</small>
    </div>
  )
}
