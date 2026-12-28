import React, { useState, useRef, useLayoutEffect } from 'react'
import {
  ArrowRight,
  ArrowsClockwise,
  CaretRight,
  ClockCounterClockwise,
  GearSix,
  CheckCircle,
  Cube,
  Triangle,
  Lightning,
  CaretDown,
  Plus,
  ArrowLeft,
} from '@phosphor-icons/react'
import {
  Header,
  Grid,
  Trend,
  Line,
  Tabs,
  Hint,
  Mark,
  Status,
  Select,
  Field,
  Modal,
  useStudio,
  icons,
  Confirm,
} from './UI'
import { tabs, levels, groupNodes, health, active, visible, describe, project, uid, isIssue, merge } from '../workspace'
import { Impact } from './Impact'
import { edgeType, edgeIn, impact } from './model'
import { forget, usable, edgeKey } from './platforms'
import { Timeline, Incidents, Trends } from './Workbench'
import {
  ruleSummary,
  environmentPolicy,
  scopes,
  belongs,
  scopeName,
  layoutGraph,
  projectEvents,
  snapshot,
  metric,
  roles,
  reading,
} from './model'
import { Inventory } from './Resources'
import { Plot } from '../Charts'
import { findings } from './findings'
import { use } from 'echarts/core'
import { GraphicComponent } from 'echarts/components'
use([GraphicComponent])

export function NewProject({ close, after }) {
  const { s, go, change } = useStudio(),
    [name, input] = useState('')
  return (
    <Modal title="创建项目" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const id = uid()
          change('已创建项目', (d) => d.projects.push(project(id, name.trim())))
          close()
          after ? after(id) : go('install', id)
        }}
      >
        <Field label="项目名称" hint="按业务命名。服务器和数据库可以由多个项目共用。">
          <input
            required
            autoFocus
            placeholder="例如 团队周报"
            maxLength={40}
            value={name}
            onChange={(e) => input(e.target.value)}
          />
        </Field>
        <button className="primary" disabled={!name.trim() || s.projects.some((p) => p.name === name.trim())}>
          创建并接入资源
        </button>
      </form>
    </Modal>
  )
}
export function Dashboard() {
  const { s, r, go, query, edit, toast, node } = useStudio(),
    daily = r.view === 'brief'
  const [create, show] = useState(false),
    [state, filter] = useState('全部状态')
  const rows = s.projects.flatMap((p) =>
    p.envs.map((env) => {
      const nodes = groupNodes(s, p.id, env)
      return { id: p.id + env, p, env, nodes, status: health(nodes) }
    }),
  )
  const projects = s.projects.map((p) => ({
    id: p.id,
    p,
    env: p.envs.join(' / '),
    nodes: groupNodes(s, p.id),
    status: health(groupNodes(s, p.id)),
  }))
  const issueEnv = (x) => x.p.envs.find((e) => x.nodes.some((n) => isIssue(n) && belongs(n, x.p.id, e))) || x.p.envs[0]
  const issues = projects.filter((x) => x.nodes.some(isIssue))
  const attention = projects.filter((x) => x.status !== 'ok')
  const lead = issues[0] || attention[0],
    issue = lead?.nodes.find(isIssue)
  const event = s.events.find((e) => !e.ended && e.node === issue?.id)
  const displayed = (daily ? projects : rows).filter(
    (x) =>
      (x.p.name + x.env).toLowerCase().includes(query) &&
      (state === '全部状态' || (state === '正常' ? x.status === 'ok' : x.status !== 'ok')),
  )
  const series = (x) =>
    x.nodes.find((a) => ['网站', '接口'].includes(a.type) && metric(a) != null) ||
    x.nodes.find((a) => metric(a) != null)
  const enabled = s.channels.filter((c) => c.enabled).length
  const candidates = edit ? findings(s) : null
  const actionable = candidates?.list.filter((g) => ['可直接监控', '需确认'].includes(g.state)).length
  return (
    <>
      <Header
        title={daily ? '今日简报' : '全部项目'}
        sub={daily ? '12 月 28 日 星期一' : '同一项目的生产和测试环境可以分别查看。'}
      >
        {daily ? (
          <>
            <button className="outline square" aria-label="刷新" onClick={() => toast('已刷新本地示例数据')}>
              <ArrowsClockwise />
            </button>
            <span className="muted">09:42 更新</span>
          </>
        ) : (
          edit && (
            <div className="actions">
              <button className="link" onClick={() => show(true)}>
                手动创建项目
              </button>
              <button className="primary" onClick={() => go('install')}>
                <Plus />
                发现项目
              </button>
            </div>
          )
        )}
      </Header>
      {edit && (actionable > 0 || candidates.loose.length > 0) && (
        <Line
          title={actionable ? '有 ' + actionable + ' 组项目建议待核对' : '有未归类的资源'}
          sub="先查看候选拓扑，确认后才会增加监控。"
          onClick={() => go('install', '', { mode: 'results' })}
        >
          查看发现结果
        </Line>
      )}
      {!projects.length ? (
        <Hint title="还没有监控中的项目" action={edit ? '连接来源' : null} click={() => go('install')}>
          {edit
            ? '从 VPS、DNS、云平台或网址开始。Pascal 会先发现资源，再帮你整理项目。'
            : '请联系管理员接入第一个项目。'}
        </Hint>
      ) : (
        <>
          {daily ? (
            <>
              <Hint
                title={
                  lead
                    ? projects.length + ' 个项目中，' + attention.length + ' 个需要关注'
                    : projects.length + ' 个项目当前正常'
                }
                action={event ? '查看事件' : lead ? '查看项目' : '全部项目'}
                click={() =>
                  event ? go('events', event.id) : lead ? go('map', lead.p.id, { env: issueEnv(lead) }) : go('projects')
                }
              >
                {issue?.state === 'late' && node('web')?.state === 'ok'
                  ? lead.p.name + '的网站可以访问，但后台任务已 12 分钟没有上报。'
                  : lead
                    ? lead.p.name +
                      (issue ? ' · ' + issueEnv(lead) + '环境' : '') +
                      ' · ' +
                      (issue?.name || '监控范围') +
                      ' · ' +
                      (levels[lead.status] || '未接入资源')
                    : '近期检查均已通过，没有需要处理的异常。'}
              </Hint>
              <div className="sectionTitle">
                <h2>项目状态</h2>
                <button className="link" onClick={() => go('projects')}>
                  全部项目 <ArrowRight />
                </button>
              </div>
            </>
          ) : (
            <Select label="筛选项目" options={['全部状态', '需关注', '正常']} value={state} onChange={filter} />
          )}
          <div className="portfolioList">
            <Grid
              columns={['项目', '环境', daily ? '近 24 小时' : '监控资源', '当前状态']}
              rows={displayed}
              filter={query + state}
              values={(x) => [x.p.name, x.env, x.nodes.filter(active).length, x.status]}
              cells={(x) => [
                <>
                  <Mark id={x.p.id} />
                  {x.p.name}
                </>,
                x.env,
                daily ? (
                  series(x) ? (
                    <span className="briefMetric">
                      <Trend
                        index={s.projects.indexOf(x.p)}
                        value={metric(series(x))}
                        unit={reading(series(x), 'cpu') != null ? '%' : ' ms'}
                      />
                      <small title={series(x).name}>
                        {series(x).type} · {metric(series(x))}
                        {reading(series(x), 'cpu') != null ? '%' : '\u00a0ms'}
                      </small>
                    </span>
                  ) : (
                    <small>暂无趋势</small>
                  )
                ) : (
                  x.nodes.filter(active).length + ' / ' + x.nodes.length
                ),
                <span className="spread">
                  <Status value={x.status}>
                    {daily && x.p.envs.length > 1 && x.nodes.some(isIssue)
                      ? issueEnv(x) + ' · ' + levels[x.status]
                      : null}
                  </Status>
                  <CaretRight />
                </span>,
              ]}
              onRow={(x) =>
                go('map', x.p.id, {
                  env: x.p.envs.includes(x.env) ? x.env : issueEnv(x),
                })
              }
            />
          </div>
          {daily && (
            <details className="coverage">
              <summary>
                <CaretDown />
                监控覆盖与通知 <small>{enabled} 个通知渠道已启用</small>
              </summary>
              <Line
                title="在管资源"
                sub={s.nodes.filter(active).length + ' 项已启用检查，共 ' + s.nodes.filter(visible).length + ' 项资源'}
                onClick={() => go('assets')}
              />
              {edit && (
                <Line title="检查通知渠道" sub="通过试发确认是否能收到告警和恢复通知" onClick={() => go('notices')} />
              )}
              <Line
                title="查看所有事件"
                sub={s.events.filter((e) => !e.ended).length + ' 起还未恢复'}
                onClick={() => go('events')}
              />
            </details>
          )}
        </>
      )}
      {create && <NewProject close={() => show(false)} />}
    </>
  )
}
export function Diagram({ nodes, edges, chosen, selectNode, affected = [], frame, preview = false }) {
  const { night, r } = useStudio()
  const byId = (id) => nodes.find((n) => n.id === id)
  const bridge = preview || nodes.some((n) => n.upstream)
  const focus = useRef()
  useLayoutEffect(() => {
    const el = focus.current,
      scroll = el?.parentElement.parentElement
    if (el && scroll) {
      if (r.focus === chosen?.id) el.focus({ preventScroll: true })
      scroll.scrollLeft = el.offsetLeft - scroll.clientWidth / 2
      scroll.scrollTop = el.offsetTop - scroll.clientHeight / 2
    }
  }, [chosen?.id])
  const { layout, cols, height } = layoutGraph(nodes, edges)
  const near = edges.filter((edge) => edge.slice(0, 2).includes(chosen.id)).flat()
  const color = night ? '#59edc7' : '#1855fc'
  function connections(w, h) {
    const point = (id) => {
      const [x, y] = layout[nodes.indexOf(byId(id))]
      return [(x * w) / 100, (y * h) / 100]
    }
    return {
      graphic: edges.flatMap((edge) => {
        const [a, b] = edge
        const [x, y] = point(a),
          [u, v] = point(b),
          dx = Math.sign(u - x) || 1
        const half = Math.min(115, (w / cols) * 0.395)
        const end = [u - dx * half, v]
        const lane = x + (dx * w) / cols / 2
        const points =
          Math.abs(u - x) > (w / cols) * 1.1
            ? [[x, y], [lane, y], [lane, y + 58], [u - (dx * w) / cols / 2, y + 58], [u - (dx * w) / cols / 2, v], end]
            : [[x, y], [lane, y], [lane, v], end]
        const dep = edgeType(edge, byId(a), byId(b)) === '依赖'
        const stroke = affected.some((path) => path[0] === a && path[1] === b)
          ? night
            ? '#ffc45b'
            : '#ad6100'
          : [a, b].includes(chosen.id)
            ? color
            : night
              ? '#77909b'
              : '#8699b6'
        const [ex, ey] = end
        return [
          {
            type: 'polyline',
            shape: { points },
            style: { stroke, lineDash: dep ? null : [5, 4], lineWidth: 1.6, fill: null },
          },
          ...(dep
            ? [
                {
                  type: 'polyline',
                  shape: { points: [[ex - dx * 6, ey - 4], end, [ex - dx * 6, ey + 4]] },
                  style: { stroke, lineWidth: 1.6, fill: null },
                },
              ]
            : []),
        ]
      }),
    }
  }
  return (
    <div className="canvasScroll">
      <div
        className={bridge ? 'canvas platformMap' : 'canvas'}
        style={{
          height: frame && height <= 370 ? 315 : height,
          minWidth: cols * (bridge ? 154 : 186),
          '--node-width': 79 / cols + '%',
        }}
      >
        <Plot className="wires" make={connections} />
        {nodes.map((n, i) => {
          const I = n.name === 'Vercel' ? Triangle : n.name === 'Supabase' ? Lightning : icons[n.type] || Cube
          return (
            <button
              className={'graphItem ' + (chosen === n ? 'selected ' : '') + n.state}
              aria-pressed={chosen === n}
              data-neighbor={near.includes(n.id)}
              data-impact={affected.some((path) => path[0] === n.id)}
              ref={chosen === n ? focus : null}
              key={n.id}
              title={n.name}
              style={{ left: layout[i][0] + '%', top: layout[i][1] + '%' }}
              onClick={() => selectNode(n.id)}
            >
              <I />
              <span>
                <small>{n.upstream ? n.provider || n.source : n.type}</small>
                <b>{n.name}</b>
                <small>
                  {preview
                    ? n.badge
                    : n.state !== 'ok'
                      ? levels[n.state]
                      : ['证书', '域名'].includes(n.type) && reading(n, 'days') != null
                        ? '剩余 ' + reading(n, 'days') + ' 天'
                        : reading(n, 'cpu') != null
                          ? 'CPU ' + reading(n, 'cpu') + '%'
                          : reading(n, 'ms') != null
                            ? (n.detail.match(/^HTTP (\d{3})/)?.[1] ? n.detail.slice(5, 8) + ' · ' : '') +
                              reading(n, 'ms') +
                              ' ms'
                            : n.detail}
                </small>
              </span>
              {!preview && n.state === 'ok' && <CheckCircle weight="fill" />}
            </button>
          )
        })}
      </div>
      <small className="legend">
        <ArrowRight />{' '}
        {preview ? '实线为路由依赖，虚线为承载或绑定。只展示有依据的连线。' : '实线为依赖，虚线为承载或关联'}
        {affected.length > 0 ? ' · 橙线为潜在影响' : ''}
      </small>
    </div>
  )
}

function Topology({ p, env, nodes, manage, show, graph, frame, events, open, live, index, seek, details, event }) {
  const { s, r, go, edit, asset, change } = useStudio()
  const [analysis, analyze] = useState(false)
  const [editing, correct] = useState(null)
  const [kind, setKind] = useState('依赖')
  const [picked, pick] = useState(r.focus)
  const [from, setFrom] = useState(nodes[0]?.id),
    [to, setTo] = useState(nodes[1]?.id)
  const byId = (id) => nodes.find((n) => n.id === id)
  const scope = p.id + '/' + env
  const edges = graph.edges.filter((e) => byId(e[0]) && byId(e[1]) && edgeIn(e, scope))
  const bridge = nodes.some((n) => n.upstream)
  const chosen = byId(picked) || byId(event?.node) || nodes.find(isIssue) || nodes[0]
  if (!chosen)
    return (
      <Hint
        title={frame ? '此时没有可回看的节点' : '还没有可显示的节点'}
        action={frame ? '返回实时' : edit ? '添加监控' : null}
        click={frame ? live : () => go('install', p.id, { env })}
      >
        确认资源后，可从这里查看各环节的检查结果。
      </Hint>
    )
  const issue = isIssue(chosen) ? chosen : nodes.find(isIssue)
  const affected = bridge && issue ? impact(nodes, edges, issue.id) : []
  const entry = nodes.find((n) => n.type === '网站') || nodes.find((n) => n.type === '接口')
  const probes = frame ? [] : s.probes.filter((probe) => byId(probe.target))
  const historyEvents = events.filter((e) => e.frames?.length)
  const summary =
    [
      entry &&
        '公网入口' +
          (entry.state === 'ok'
            ? '可访问'
            : ' · ' + (entry.state === 'down' && frame ? entry.detail : levels[entry.state])),
      issue && issue !== entry && issue.name + ' · ' + levels[issue.state],
      !issue && nodes.filter((n) => n.state !== 'ok').length > 0 ? '部分检查未就绪' : null,
    ]
      .filter(Boolean)
      .join('，') || '已监控的节点运行正常'
  function selectNode(id) {
    pick(id)
    const q = new URLSearchParams(location.hash.slice(1) || location.search)
    q.set('focus', id)
    history.replaceState(history.state, '', '#' + q)
  }
  const close = () => {
    correct(null)
    show(false)
  }
  return (
    <>
      <div className="statusStrip">
        <b className="boardMode">{frame ? '历史' : '实时'}</b>
        <Status value={health(nodes)}>
          {frame ? frame.at + ' · ' : ''}
          {summary}
        </Status>
        <span>
          {nodes.filter((a) => a.state === 'ok').length} / {nodes.length} 项正常
        </span>
        {reading(entry, 'ms') != null && (
          <span>
            响应 <b>{reading(entry, 'ms')} ms</b>
          </span>
        )}
        {frame ? (
          <button className="outline" onClick={live}>
            返回实时
          </button>
        ) : (
          <button className="link" onClick={() => go('incidents', p.id, { env })}>
            {events.filter((e) => !e.ended).length} 条未恢复 <CaretRight />
          </button>
        )}
      </div>
      <div className="topo boardMap">
        <div className="scopeGraph">
          <Diagram {...{ nodes, edges, chosen, selectNode, affected, frame }} />
          {event ? (
            <Timeline {...{ events, event, index, seek, open, details }} />
          ) : (
            <div className="recentStrip">
              <ClockCounterClockwise />
              <b>故障时间轴</b>
              {historyEvents.length ? (
                <>
                  <span>
                    {historyEvents[0].at} · {historyEvents[0].title}
                  </span>
                  <Status value={historyEvents[0].ended ? 'ok' : 'late'}>{historyEvents[0].phase}</Status>
                  <button className="link" onClick={() => open(historyEvents[0])}>
                    回看拓扑 <ArrowRight />
                  </button>
                </>
              ) : (
                <small>{events.length ? '历史事件未保存拓扑' : '当前环境暂无故障记录'}</small>
              )}
            </div>
          )}
        </div>
        <aside className="inspector" aria-live="polite">
          <small>
            {frame ? frame.at + ' · 历史记录 · ' : ''}
            {chosen.type} · {env}环境
          </small>
          <h2>{chosen.name}</h2>
          <p>{roles[chosen.type]}</p>
          <Status value={chosen.state}>{chosen.state === 'late' ? '上报中断' : levels[chosen.state]}</Status>
          <p>{frame || chosen.state === 'ok' || chosen.state === 'late' ? chosen.detail : describe(chosen)[0]}</p>
          <small>
            {chosen.provider || chosen.source || (chosen.host || chosen.type === '服务器' ? 'Agent' : '控制台')} ·{' '}
            {frame
              ? '存档于 ' + frame.at
              : chosen.state === 'ok'
                ? '最近检查 09:42'
                : chosen.run?.heartbeat
                  ? '最近心跳 ' + chosen.run.heartbeat
                  : '暂无有效读数'}
          </small>
          {bridge && (
            <button
              className="outline impactButton"
              onClick={() => {
                selectNode(chosen.id)
                analyze(true)
              }}
            >
              影响分析 <ArrowRight />
            </button>
          )}
          <hr />
          {edges
            .filter((edge) => edge.slice(0, 2).includes(chosen.id))
            .map((edge) => {
              const [a, b] = edge
              const peer = byId(a === chosen.id ? b : a)
              const kind = edgeType(edge, chosen, peer)
              return (
                <Line
                  key={a + b}
                  title={peer.name}
                  sub={
                    kind === '依赖'
                      ? a === chosen.id
                        ? '下游依赖'
                        : '上游使用方'
                      : kind === '承载'
                        ? chosen.type === '服务器'
                          ? '承载服务'
                          : '所在主机'
                        : '关联' + peer.type
                  }
                  onClick={() => selectNode(peer.id)}
                >
                  <Status value={peer.state} />
                </Line>
              )
            })}
          {!edges.some((e) => e[0] === chosen.id || e[1] === chosen.id) && <p>未确认上下游关系</p>}
          {chosen.state === 'late' && <p>{describe(chosen)[0]}</p>}
          {scopes(chosen).length > 1 && (
            <p>
              共享给{' '}
              {scopes(chosen)
                .map((k) => scopeName(s, k))
                .join('、')}
              ，关联不代表已发生故障。
            </p>
          )}
          {frame ? (
            <>
              <h3>当时的记录</h3>
              <p>{frame.label} · 仅显示此刻已保存的节点和关系。</p>
              <button className="primary" onClick={() => details(event)}>
                查看事件详情 <ArrowRight />
              </button>
            </>
          ) : (
            <>
              <h3>下一步</h3>
              <p>{describe(chosen)[1]}</p>
              <button className="primary" onClick={() => asset(chosen)}>
                查看{chosen.type}详情 <ArrowRight />
              </button>
            </>
          )}
        </aside>
      </div>
      {probes.map((probe) => (
        <Line
          key={probe.id}
          title={'外部观测 · ' + probe.name}
          sub={byId(probe.target).name}
          onClick={() => go('probes', probe.id)}
        >
          {probe.offline
            ? '探针失联'
            : !active(byId(probe.target))
              ? '已暂停'
              : probe.failed
                ? '该地区失败'
                : probe.ms + ' ms'}
        </Line>
      ))}
      {analysis && <Impact {...{ nodes, edges, chosen, frame, env, selectNode }} close={() => analyze(false)} />}
      {manage && !frame && (
        <Modal title="管理依赖" close={close}>
          <section className="bridgeDetail">
            <p>
              {p.name} · {env}环境。箭头由使用方指向依赖项，调整仅影响当前范围，历史快照保留。
            </p>
            <button className="link" onClick={() => go('install', p.id, { mode: 'links', env })}>
              核对跨平台建议 <ArrowRight />
            </button>
            {edges.map((edge) => {
              const [a, b] = edge
              return (
                <Line
                  key={a + b}
                  title={byId(a).name + ' → ' + byId(b).name}
                  sub={edgeType(edge, byId(a), byId(b)) + ' · ' + (edge[4] || '已有关系')}
                >
                  <button
                    className="link"
                    onClick={() => {
                      correct(edge)
                      setFrom(a)
                      setTo(b)
                      setKind(edgeType(edge, byId(a), byId(b)))
                    }}
                  >
                    纠正
                  </button>
                  <button
                    onClick={() => {
                      change('已解除当前环境依赖', (d) => forget(d, d.edges[s.edges.indexOf(edge)], scope))
                      correct(null)
                    }}
                  >
                    解除
                  </button>
                </Line>
              )
            })}
            <h3>{editing ? '纠正依赖' : '手动添加依赖'}</h3>
            <Field label="关系类型">
              <Select label="关系类型" value={kind} options={['依赖', '承载', '关联']} onChange={setKind} />
            </Field>
            <Field label="使用方">
              <Select label="使用方" value={from} options={nodes} onChange={setFrom} />
            </Field>
            <Field label="依赖项">
              <Select label="依赖项" options={nodes} value={to || nodes[0].id} onChange={setTo} />
            </Field>
            <button
              className="primary"
              disabled={
                !to ||
                !usable(byId(from)) ||
                !usable(byId(to)) ||
                from === to ||
                edges.some(
                  (e) => e[0] === from && e[1] === to && (e !== editing || kind === edgeType(e, byId(from), byId(to))),
                )
              }
              onClick={() => {
                change('已确认依赖', (d) => {
                  if (editing) forget(d, d.edges[s.edges.indexOf(editing)], scope)
                  d.edges.push([from, to, scope, kind, '用户手动确认'])
                  if (d.dismissed) delete d.dismissed[edgeKey(scope, from, to)]
                })
                correct(null)
              }}
            >
              {editing ? '保存纠正' : '确认关联'}
            </button>
            {editing && <button onClick={() => correct(null)}>取消纠正</button>}
          </section>
        </Modal>
      )}
    </>
  )
}

export function Project() {
  const { s, r, go, change, edit } = useStudio()
  const [manage, show] = useState(false)
  const p = s.projects.find((x) => x.id === r.id) || s.projects[0]
  const [dialog, open] = useState(''),
    [name, input] = useState(''),
    [to, target] = useState('')
  const [step, setStep] = useState(r.point == null ? null : Number(r.point))
  if (!p) return <Hint title="还没有项目" action="返回简报" click={() => go('brief')} />
  const env = p.envs.includes(r.env) ? r.env : p.envs[0],
    nodes = groupNodes(s, p.id, env)
  const events = projectEvents(s, p.id, env)
  const event = r.view === 'map' && events.find((e) => e.id === r.mode && e.frames?.length)
  const index = event
    ? Math.min(
        event.frames.length - 1,
        Math.max(0, Number.isInteger(step) ? step : event.frames.findIndex((f) => f.at === event.at)),
      )
    : 0
  const frame = event?.frames?.[index]
  const graph = frame ? snapshot(frame, p.id, env) : { nodes, edges: s.edges }
  const seek = (i) => {
    setStep(i)
    const q = new URLSearchParams(location.hash.slice(1) || location.search)
    q.set('point', String(i))
    window.history.replaceState(window.history.state, '', '#' + q)
  }
  const history = (e, i) =>
    go('map', p.id, { env, mode: e.id, focus: e.node, ...(Number.isInteger(i) ? { point: i } : {}) })
  const details = (e) => go('events', e.id, { mode: 'project', focus: p.id, env })
  const live = () => go('map', p.id, { env, ...(event ? { focus: event.node } : {}) })
  const close = () => open(''),
    other = s.projects.filter((a) => a.id !== p.id)
  const view = (key, environment = env) => {
    if (key === r.view && environment === env) return
    go(key, p.id, {
      env: environment,
      ...(environment === env && r.focus ? { focus: r.focus } : {}),
      ...(environment === env && frame && key === 'perf' ? { mode: event.id, point: index } : {}),
    })
  }
  return (
    <>
      <button className="crumb" onClick={() => go('projects')}>
        <ArrowLeft />
        全部项目
      </button>
      <div className="projectTitleLine boardTitle">
        <h1>{p.name}</h1>
        {p.envs.length > 3 ? (
          <Select
            label="切换环境"
            value={env}
            options={p.envs.map((id) => ({ id, name: id + '环境' }))}
            onChange={(v) => view(r.view, v)}
          />
        ) : (
          <div className="envSwitch" role="group" aria-label="切换环境">
            {p.envs.map((a) => (
              <button
                key={a}
                aria-pressed={a === env}
                title={a === '生产' ? '正式用户正在使用的服务' : a === '测试' ? '上线前验证与预览使用的服务' : a}
                onClick={() => a !== env && view(r.view, a)}
              >
                {a}环境
              </button>
            ))}
          </div>
        )}
        {edit && !frame && (
          <div className="actions">
            {r.view === 'map' && nodes.length > 0 && (
              <button className="outline manageLinks" onClick={() => show(true)}>
                管理依赖
              </button>
            )}
            <button className="outline square" title="项目设置" aria-label="项目设置" onClick={() => open('项目设置')}>
              <GearSix />
            </button>
          </div>
        )}
      </div>
      <Tabs options={tabs} value={r.view} change={(v) => view(v)} />
      {r.view === 'map' && (
        <Topology
          {...{
            nodes: graph.nodes,
            env,
            graph,
            p,
            manage,
            show,
            event,
            index,
            frame,
            seek,
            live,
            details,
            events,
            open: history,
          }}
        />
      )}
      {r.view === 'list' && (
        <>
          <div className="spread boardHeading">
            <b>
              {env}环境 · {nodes.length} 项资源
            </b>
            {edit && (
              <button className="outline" onClick={() => go('install', p.id, { env })}>
                <Plus />
                添加监控
              </button>
            )}
          </div>
          <Inventory nodes={nodes} embedded />
        </>
      )}
      {r.view === 'perf' && (
        <Trends {...{ nodes, events, env, open: history, locate: (n) => go('map', p.id, { env, focus: n.id }) }} />
      )}
      {r.view === 'incidents' && <Incidents {...{ events, env, open: history, details }} />}
      {dialog === '项目设置' && (
        <Modal title={dialog} close={close}>
          <p>{env}环境 · 切换环境会一起切换拓扑、资源、趋势和事件。生产用于对外服务，测试用于预览或验证。</p>
          <Line title="添加监控" sub={'接入到' + env + '环境'} onClick={() => go('install', p.id, { env })} />
          <Line
            title="环境策略"
            sub={ruleSummary({ ...environmentPolicy(s, env), ...s.overrides?.[p.id + '/' + env] })}
            onClick={() => go('policy', p.id, { env })}
          />
          {['重命名', '添加环境', ...(other.length ? ['合并项目'] : [])].map((t) => (
            <Line
              key={t}
              title={t}
              onClick={() => {
                input(t === '重命名' ? p.name : t === '添加环境' && !p.envs.includes('测试') ? '测试' : '')
                target(other[0]?.id)
                open(t)
              }}
            />
          ))}
        </Modal>
      )}
      {dialog === '合并项目' && (
        <Confirm
          title="合并预览"
          close={close}
          action="确认合并"
          onYes={() => {
            change('已合并项目', (d) => merge(d, p.id, to))
            go('map', to)
          }}
        >
          <Field label={'将 ' + p.name + ' 合并到'}>
            <Select label="目标项目" options={other} value={to} onChange={target} />
          </Field>
          <p>将迁移 {groupNodes(s, p.id).length} 项资源，保留同名环境和共享关系。合并后原项目不再单独列出。</p>
        </Confirm>
      )}
      {['重命名', '添加环境'].includes(dialog) && (
        <Modal title={dialog} close={close}>
          <Field
            label={dialog === '重命名' ? '项目名称' : '环境名称'}
            hint={dialog === '添加环境' ? '例如「测试」，名称中不含斜杠。新环境独立接入资源，初始沿用全局策略。' : null}
          >
            <input autoFocus value={name} onChange={(e) => input(e.target.value)} />
          </Field>
          <button
            className="primary"
            disabled={
              !name.trim() ||
              (dialog === '添加环境' && name.includes('/')) ||
              (dialog === '重命名' ? s.projects.some((x) => x.name === name.trim()) : p.envs.includes(name.trim()))
            }
            onClick={() => {
              change('已保存项目', (d) => {
                const obj = d.projects.find((x) => x.id === p.id)
                if (dialog === '重命名') obj.name = name.trim()
                else obj.envs.push(name.trim())
              })
              close()
              if (dialog === '添加环境') view('map', name.trim())
            }}
          >
            保存
          </button>
        </Modal>
      )}
    </>
  )
}
