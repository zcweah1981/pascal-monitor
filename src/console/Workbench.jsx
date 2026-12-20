import React, { useState, useEffect } from 'react'
import { ArrowRight } from '@phosphor-icons/react'
import { Table, Topology } from './Discovery.jsx'
import { describe, kinds, routes } from './discovery.js'
import { Trend, summary, when } from './Monitor.jsx'
import { groups, Impact } from './Center.jsx'

const tabs = ['概览', '拓扑图', '明细表', '性能', '回放']
const rules = { offline: '设备离线', expiry: '注册到期', check: '监控检查' }
function ResourcePicker({ nodes, value, choose }) {
  return (
    <select aria-label="选择监控资源" value={value} onChange={(e) => choose(e.target.value)}>
      {nodes.map((n) => (
        <option key={n.key} value={n.key}>
          {n.name} · {kinds[n.kind]} · {n.host}
        </option>
      ))}
    </select>
  )
}

function Strategy({ board, project, list, data, request, reload }) {
  const [target, pick] = useState('')
  const [draft, set] = useState(null)
  const [notice, say] = useState('')
  const [saving, lock] = useState(false)
  const n = list.find((r) => r.key === target)
  const inherited = target ? board.Inherited[target] : board.Workspace
  const stored = (target ? board.Resources[target] : board.Project) || {}
  const patch = draft?.changes || stored
  const editable = data.Role !== 'viewer' && !saving
  function change(k, v) {
    const changes = { ...patch }
    if (v === '') delete changes[k]
    else changes[k] = Number(v)
    set({ changes, generation: draft?.generation ?? board.Generation })
    say('')
  }
  async function save(e) {
    e.preventDefault()
    if (!editable || !draft) return
    lock(true)
    try {
      await request('scope-policy', {
        space: data.Space,
        operation: target ? 'resource' : 'project',
        target,
        name: project.id,
        generation: draft.generation,
        overrides: patch,
      })
      set(null)
      reload()
      say('分级策略已保存')
    } catch (e) {
      say(e.status === 409 ? '策略或项目已变更，请取消修改并刷新后重试。' : e.message)
    } finally {
      lock(false)
    }
  }
  return (
    <form className="event policyPage" onSubmit={save}>
      <div className="between">
        <h2>分级监控策略</h2>
        <select
          aria-label="策略作用范围"
          disabled={!!draft || saving}
          value={target}
          onChange={(e) => {
            pick(e.target.value)
            say('')
          }}
        >
          <option value="">项目 · {project.title}</option>
          {list.map((r) => (
            <option key={r.key} value={r.key}>
              {r.name} · {r.host}
            </option>
          ))}
        </select>
      </div>
      <p>工作空间 → 项目 → 资源。留空继承上级，资源设置对所有归属项目生效。</p>
      <small>共享资源按各项目生效值取更短间隔、更早提醒、更少触发次数和更多恢复次数。响应阈值优先取非零值。</small>
      {n && (
        <p>
          归属 · {n.projects.join('、')}
          {!n.checks.length ? ' · 仅登记，设置不会启动采集' : ''}
        </p>
      )}
      {inherited && (
        <div className="fields policyFields">
          {groups
            .slice(0, 3)
            .flatMap(([, fields]) => fields)
            .filter(([k]) => k !== 'Repeat')
            .map(([k, label, min, max]) => {
              const attrs = {
                name: k,
                value: patch[k] ?? '',
                disabled: !editable,
                onChange: (e) => change(k, e.target.value),
              }
              const active = target ? board.Effective[target][k] : (stored[k] ?? inherited[k])
              return (
                <label key={k}>
                  {label}
                  {k === 'Interval' ? (
                    <select {...attrs}>
                      <option value="">继承 {inherited[k]}</option>
                      {[15, 30, 60, 120, 300].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  ) : (
                    <input {...attrs} type="number" min={min} max={max} placeholder={'继承 ' + inherited[k]} />
                  )}
                  <small>
                    生效 {active} · {stored[k] != null ? (target ? '资源' : '项目') : '继承'}
                  </small>
                </label>
              )
            })}
        </div>
      )}
      <div className="row">
        {editable && (
          <>
            <button
              type="button"
              onClick={() => {
                set({ changes: {}, generation: draft?.generation ?? board.Generation })
                say('保存后将清除本级设置')
              }}
            >
              恢复继承
            </button>
            {draft && (
              <button
                type="button"
                onClick={() => {
                  set(null)
                  say('')
                }}
              >
                取消修改
              </button>
            )}
            <button className="primary" disabled={!draft}>
              保存分级策略
            </button>
          </>
        )}
        <span role="status">{saving ? '正在保存…' : notice}</span>
      </div>
    </form>
  )
}

function Timeline({ board, list, query, jump }) {
  const names = new Map(list.map((n) => [n.key, n.name]))
  const values = (t) => [when(t.At), t.Action, names.get(t.Key), rules[t.Rule], t.Message || '—']
  const rows = (board.Timeline || []).filter((t) =>
    values(t).join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <section className="scanPage">
      <h2>故障时间线</h2>
      <small>点击时间回放该时刻。{board.Truncated ? '仅显示最近 500 条变化，请缩短时间范围。' : ''}</small>
      <Table items={rows} values={values} columns={['时间', '动作', '资源', '来源', '触发原因']} select={jump} />
    </section>
  )
}

function Replay({ board, list, catalog, request, space, project, hours, query, openView, initial }) {
  const [cursor, seek] = useState(initial?.At || board.To)
  const [selected, pick] = useState(initial?.Key || list[0]?.key)
  const [frame, set] = useState(null)
  const [failed, warn] = useState(false)
  const [play, run] = useState(false)
  const node = list.find((n) => n.key === selected) || list[0]
  const stamps = [...new Set([board.From, ...(board.Timeline || []).map((t) => t.At), board.To])].sort(
    (a, b) => a - b,
  )
  const before = stamps.findLast((t) => t < cursor)
  const after = stamps.find((t) => t > cursor)
  function move(t, k) {
    run(false)
    seek(t)
    if (k) pick(k)
  }
  useEffect(() => {
    let alive = true
    warn(false)
    const timer = setTimeout(
      () =>
        request('workbench', { space, target: project.id, revision: hours, cursor })
          .then((r) => {
            if (alive) set({ cursor, points: r.Board.Frame })
          })
          .catch(() => {
            if (alive) {
              warn(true)
              run(false)
            }
          }),
      100,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [cursor, space, project.id, hours])
  useEffect(() => {
    if (!play || frame?.cursor !== cursor) return
    if (cursor >= board.To) {
      run(false)
      return
    }
    const timer = setTimeout(
      () => seek(Math.min(cursor + Math.ceil((hours * 3600) / 120), after ?? board.To)),
      1200,
    )
    return () => clearTimeout(timer)
  }, [cursor, play, board.To, after, hours, frame])
  const points = frame?.cursor === cursor ? frame.points : null
  const graph = {
    candidates: list
      .filter((n) => n.host === node?.host)
      .map((n) => ({ ...n, instance: '', latest: points?.[n.key], registration: null })),
    edges: catalog.edges,
  }
  const model = routes(graph, '')
  const active = model.nodes.find((n) => n.key === node?.key)
  return (
    <>
      <div className="event policyPage">
        <div className="between">
          <h2>{when(cursor)}</h2>
          <ResourcePicker nodes={list} value={node?.key} choose={pick} />
        </div>
        <input
          className="replayRange"
          type="range"
          aria-label="回放时间"
          min={board.From}
          max={board.To}
          value={cursor}
          onChange={(e) => move(+e.target.value)}
        />
        <div className="between">
          <small>{when(board.From)}</small>
          <small>{when(board.To)}</small>
        </div>
        <div className="row scanGroups">
          <button className="border" disabled={!before} onClick={() => move(before)}>
            上一时刻
          </button>
          <button
            className="primary"
            onClick={() => {
              if (!play && cursor >= board.To) seek(board.From)
              run(!play)
            }}
          >
            {play ? '暂停' : '播放'}
          </button>
          <button className="border" disabled={!after} onClick={() => move(after)}>
            下一时刻
          </button>
          <small>当前拓扑 · 历史读数，仅使用当时已收到的原始采样。缺失或过期显示未知。</small>
        </div>
        {(board.Timeline || [])
          .filter((t) => t.At === cursor)
          .map((t) => (
            <button key={t.ID + t.Action} onClick={() => pick(t.Key)}>
              {t.Action} · {list.find((n) => n.key === t.Key)?.name} {t.Message}
            </button>
          ))}
      </div>
      {failed ? (
        <p role="alert">回放读取失败，请调整时间后重试。</p>
      ) : !points ? (
        <p>读取历史采样…</p>
      ) : (
        active && (
          <Topology
            scan={{ graph }}
            model={model}
            query={query}
            node={active}
            set={pick}
            detail={() => openView('明细表', node)}
          >
            <small>历史采样 · {when(active.latest?.At)}</small>
            {active.latest?.Instance && <small>当时实例 · {active.latest.Instance.slice(0, 12)}</small>}
          </Topology>
        )
      )}
      <Timeline {...{ board, list, query }} jump={(t) => move(t.At, t.Key)} />
    </>
  )
}

export function Workbench({ project, list, catalog, data, query, view, openView, request, go, reload, focus }) {
  const [hours, range] = useState(24)
  const [board, set] = useState(null)
  const [failed, warn] = useState(false)
  const [policy, edit] = useState(false)
  const [initial, jump] = useState(null)
  const [fault, inspect] = useState('')
  const [metric, pick] = useState('')
  const space = data.Space
  const replay = view === '回放'
  const gen = catalog.generation
  const refresh = replay ? null : catalog
  useEffect(() => {
    let live = true
    request('workbench', { space, target: project.id, revision: hours })
      .then((r) => {
        if (live) {
          set(r.Board)
          warn(false)
        }
      })
      .catch(() => {
        if (live) warn(true)
      })
    return () => {
      live = false
    }
  }, [space, project.id, hours, gen, refresh])
  const monitored = list.filter((n) => n.checks.length)
  const recent = monitored.filter((n) => n.latest?.At)
  const services = monitored.filter((n) => n.kind === 'site')
  const inside = monitored.filter((n) => ['container', 'database', 'host'].includes(n.kind))
  const index = new Map(list.map((n) => [n.key, n]))
  const incidents = (catalog.events || []).filter((e) => index.has(e.Key) && !e.Ended)
  const event = incidents.find((e) => e.ID === fault) || incidents[0]
  const resource = monitored.find((n) => n.key === (metric || focus)) || services[0] || monitored[0]
  const valid = board != null
  return (
    <>
      <div className="scanTabs">
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={t === view}
            onClick={() => {
              jump(null)
              pick('')
              openView(t)
            }}
          >
            {t}
          </button>
        ))}
        <button className="scopeButton" aria-expanded={policy} onClick={() => edit(!policy)}>
          {policy ? '收起策略' : '分级策略'}
        </button>
      </div>
      {failed ? (
        <p role="alert">工作台数据读取失败，请刷新重试。</p>
      ) : !valid ? (
        <p>正在读取项目监控…</p>
      ) : (
        <>
          {policy && <Strategy {...{ board, project, list, data, request, reload }} />}
          {(view === '概览' || replay) && (
            <div className="between scanGroups">
              <h2>{replay ? '故障回放' : '监控概览'}</h2>
              <select
                aria-label="故障时间范围"
                value={hours}
                onChange={(e) => {
                  range(+e.target.value)
                  jump(null)
                  set(null)
                }}
              >
                <option value={1}>近 1 小时</option>
                <option value={24}>近 24 小时</option>
                <option value={168}>近 7 天</option>
              </select>
            </div>
          )}
          {view === '概览' && (
            <div className="dailyMonitor">
              <section className="briefing">
                <div>
                  <small>
                    当前状态 · {summary(list)} · {recent.length} / {monitored.length} 项有近期读数
                  </small>
                  <h2>
                    {event
                      ? index.get(event.Key).name + ' · ' + event.Message
                      : monitored.length
                        ? '当前没有活动告警'
                        : '尚未启用监控'}
                  </h2>
                  <p>
                    公网入口 · {services.length ? summary(services) : '未配置'}　内部运行 ·{' '}
                    {inside.length ? summary(inside) : '未配置'}　共享资源 ·{' '}
                    {list.filter((n) => n.projects.length > 1).length}
                  </p>
                </div>
                <button className="primary" onClick={() => openView('拓扑图', index.get(event?.Key))}>
                  查看拓扑图 <ArrowRight />
                </button>
              </section>
              <div className="split">
                <section>
                  <div className="between">
                    <h2>监控资源 · {monitored.length}</h2>
                    <button onClick={() => openView('明细表')}>
                      全部明细 <ArrowRight />
                    </button>
                  </div>
                  {monitored
                    .slice()
                    .sort((a, b) => Number(a.latest?.State === 'ok') - Number(b.latest?.State === 'ok'))
                    .slice(0, 6)
                    .map((n) => (
                      <button key={n.key} className="item between" onClick={() => openView('性能', n)}>
                        <span>
                          <b>{n.name}</b>
                          <small>
                            {kinds[n.kind]} · {when(n.latest?.At)}
                          </small>
                        </span>
                        <span className={'signal-' + n.latest?.State}>{describe(n)}</span>
                      </button>
                    ))}
                  {!monitored.length && <small>仅登记资源不产生读数</small>}
                </section>
                <section>
                  <div className="between">
                    <h2>活动告警 · {incidents.length}</h2>
                    <button onClick={() => go('events')}>
                      全部事件 <ArrowRight />
                    </button>
                  </div>
                  {incidents.slice(0, 6).map((e) => (
                    <button key={e.ID} className="item between" onClick={() => inspect(e.ID)}>
                      <span>
                        <b>{e.Message}</b>
                        <small>
                          {index.get(e.Key).name} · {when(e.Opened)}
                        </small>
                      </span>
                      <span className={e.Actor ? 'warn' : 'red'}>{e.Actor ? '已确认' : '待处理'}</span>
                    </button>
                  ))}
                  {!incidents.length && <small>无活动告警</small>}
                </section>
              </div>
              {event && (
                <Impact
                  event={event}
                  catalog={catalog}
                  go={(page, key) => (page === 'projects' ? openView('拓扑图', index.get(key)) : go(page, key))}
                />
              )}
              <Timeline
                {...{ board, list, query }}
                jump={(t) => {
                  jump(t)
                  openView('回放')
                }}
              />
            </div>
          )}
          {view === '性能' &&
            (resource ? (
              <section className="event">
                <div className="between">
                  <h2>资源性能</h2>
                  <ResourcePicker nodes={monitored} value={resource.key} choose={pick} />
                </div>
                <p>
                  {kinds[resource.kind]} · {describe(resource)} · 每 {resource.checks[0].seconds} 秒
                </p>
                <Trend key={resource.key} {...{ resource, space, request }} expanded />
              </section>
            ) : (
              <div className="empty">项目尚无监控资源</div>
            ))}
          {replay && (
            <Replay
              key={hours}
              {...{ board, list, catalog, request, space, project, hours, query, openView, initial }}
            />
          )}
        </>
      )}
    </>
  )
}
