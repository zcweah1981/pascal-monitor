import React, { useState, useRef, useLayoutEffect } from 'react'
import {
  ArrowRight,
  ArrowsClockwise,
  CaretRight,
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
  Empty,
  useStudio,
  icons,
  Confirm,
} from './UI'
import { tabs, levels, groupNodes, health, active, visible, describe, project, uid, isIssue, merge } from '../workspace'
import { layoutGraph, metric, relation, roles, reading } from './model'
import { Inventory } from './Resources'
import { Plot } from '../Charts'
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
            <button className="primary" onClick={() => show(true)}>
              <Plus />
              创建项目
            </button>
          )
        )}
      </Header>
      {!projects.length ? (
        <Hint title="还没有项目" action={edit ? '添加监控' : null} click={() => go('install')}>
          {edit ? '输入网址，或安装 Agent 自动发现服务器上的项目。' : '请联系管理员接入第一个项目。'}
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
                click={() => (event ? go('events', event.id) : lead ? go('map', lead.p.id) : go('projects'))}
              >
                {issue?.state === 'late' && node('web')?.state === 'ok'
                  ? lead.p.name + '的网站可以访问，但后台任务已 12 分钟没有上报。'
                  : lead
                    ? lead.p.name + ' · ' + (issue?.name || '监控范围') + ' · ' + (levels[lead.status] || '未接入资源')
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
                  <Status value={x.status} />
                  <CaretRight />
                </span>,
              ]}
              onRow={(x) =>
                go('map', x.p.id, {
                  env: x.p.envs.includes(x.env) ? x.env : x.nodes.find(isIssue)?.env || x.p.envs[0],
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
function Topology({ p, nodes, manage, show }) {
  const { s, r, go, edit, asset, night, change } = useStudio()
  const [picked, pick] = useState(r.focus)
  const [from, setFrom] = useState(nodes[0]?.id),
    [to, setTo] = useState(nodes[1]?.id)
  const byId = (id) => nodes.find((n) => n.id === id)
  const edges = s.edges.filter(([a, b]) => byId(a) && byId(b))
  const chosen = byId(picked) || nodes.find(isIssue) || nodes[0]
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
  if (!chosen)
    return (
      <Hint
        title="还没有可显示的节点"
        action={edit ? '添加监控' : null}
        click={() => go('install', p.id, { env: r.env })}
      >
        确认资源后，可从这里查看各环节的检查结果。
      </Hint>
    )
  const { layout, cols, height } = layoutGraph(nodes, edges)
  const near = edges.filter((edge) => edge.includes(chosen.id)).flat()
  const issue = nodes.find(isIssue)
  const entry = nodes.find((n) => n.type === '网站') || nodes.find((n) => n.type === '接口')
  const probes = s.probes.filter((probe) => byId(probe.target))
  const summary =
    [
      entry && '公网入口' + (entry.state === 'ok' ? '可访问' : ' · ' + levels[entry.state]),
      issue && issue.name + ' · ' + levels[issue.state],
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
  const color = night ? '#59edc7' : '#1855fc'
  function connections(w, h) {
    const point = (id) => {
      const [x, y] = layout[nodes.indexOf(byId(id))]
      return [(x * w) / 100, (y * h) / 100]
    }
    return {
      graphic: edges.flatMap(([a, b]) => {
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
        const dep = relation(byId(a), byId(b)) === '依赖'
        const stroke = [a, b].includes(chosen.id) ? color : night ? '#77909b' : '#8699b6'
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
  const close = () => show(false)
  return (
    <>
      <div className="sectionTitle compact">
        <Status value={health(nodes)}>{summary}</Status>
        <small>
          {nodes.filter((a) => a.state === 'ok').length} / {nodes.length} 项正常
        </small>
      </div>
      <div className="topo">
        <div className="canvasScroll">
          <div className="canvas" style={{ height, minWidth: cols * 186, '--node-width': 79 / cols + '%' }}>
            <Plot className="wires" make={connections} />
            {nodes.map((n, i) => {
              const I = n.name === 'Vercel' ? Triangle : n.name === 'Supabase' ? Lightning : icons[n.type] || Cube
              return (
                <button
                  className={'graphItem ' + (chosen === n ? 'selected ' : '') + n.state}
                  aria-pressed={chosen === n}
                  data-neighbor={near.includes(n.id)}
                  ref={chosen === n ? focus : null}
                  key={n.id}
                  title={n.name}
                  style={{ left: layout[i][0] + '%', top: layout[i][1] + '%' }}
                  onClick={() => selectNode(n.id)}
                >
                  <I />
                  <span>
                    <small>{n.type}</small>
                    <b>{n.name}</b>
                    <small>
                      {n.state !== 'ok'
                        ? levels[n.state]
                        : reading(n, 'days') != null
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
                  {n.state === 'ok' && <CheckCircle weight="fill" />}
                </button>
              )
            })}
          </div>
          <small className="legend">
            <ArrowRight /> 实线为依赖，虚线为承载或关联
          </small>
        </div>
        <aside className="inspector" aria-live="polite">
          <small>
            {chosen.type} · {chosen.env}环境
          </small>
          <h2>{chosen.name}</h2>
          <p>{roles[chosen.type]}</p>
          <Status value={chosen.state}>{chosen.state === 'late' ? '上报中断' : levels[chosen.state]}</Status>
          <p>{chosen.state === 'ok' || chosen.state === 'late' ? chosen.detail : describe(chosen)[0]}</p>
          <small>
            {chosen.provider || chosen.source || (chosen.host || chosen.type === '服务器' ? 'Agent' : '控制台')} ·{' '}
            {chosen.state === 'ok'
              ? '最近检查 09:42'
              : chosen.run?.heartbeat
                ? '最近心跳 ' + chosen.run.heartbeat
                : '暂无有效读数'}
          </small>
          <hr />
          {edges
            .filter((edge) => edge.includes(chosen.id))
            .map(([a, b]) => {
              const peer = byId(a === chosen.id ? b : a)
              const kind = relation(chosen, peer)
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
          {!near.length && <p>未确认上下游关系</p>}
          {chosen.state === 'late' && <p>{describe(chosen)[0]}</p>}
          {chosen.projects.length > 1 && (
            <p>
              共享给{' '}
              {s.projects
                .filter((a) => chosen.projects.includes(a.id))
                .map((a) => a.name)
                .join('、')}
              ，关联不代表已发生故障。
            </p>
          )}
          <h3>下一步</h3>
          <p>{describe(chosen)[1]}</p>
          <button className="primary" onClick={() => asset(chosen)}>
            查看{chosen.type}详情 <ArrowRight />
          </button>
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
      {manage && (
        <Modal title="管理依赖" close={close}>
          <p>箭头由使用方指向依赖项。变更会影响共享这两个节点的项目。</p>
          {edges.map(([a, b]) => (
            <Line key={a + b} title={byId(a).name + ' → ' + byId(b).name}>
              <button
                onClick={() => change('已解除依赖', (d) => (d.edges = d.edges.filter((e) => e[0] !== a || e[1] !== b)))}
              >
                解除
              </button>
            </Line>
          ))}
          <Field label="使用方">
            <Select label="使用方" value={from} options={nodes} onChange={setFrom} />
          </Field>
          <Field label="依赖项">
            <Select label="依赖项" options={nodes} value={to || nodes[0].id} onChange={setTo} />
          </Field>
          <button
            className="primary"
            disabled={!to || from === to || edges.some(([a, b]) => a === from && b === to)}
            onClick={() => change('已确认依赖', (d) => d.edges.push([from, to]))}
          >
            确认关联
          </button>
        </Modal>
      )}
    </>
  )
}

function Performance({ nodes }) {
  const valid = nodes.filter((n) => metric(n) != null)
  const [id, pick] = useState(''),
    [hours, range] = useState('24')
  const n = valid.find((x) => x.id === id) || valid[0]
  if (!n) return <Empty>还没有可绘制的性能读数。请检查采集状态。</Empty>
  const cpu = ['服务器', '容器'].includes(n.type)
  const v = metric(n)
  return (
    <>
      <div className="sectionTitle">
        <Select label="查看指标" options={valid} value={n.id} onChange={pick} />
        <Select
          label="时间范围"
          options={['1', '24', '168'].map((id) => ({ id, name: '近 ' + id + ' 小时' }))}
          value={hours}
          onChange={range}
        />
      </div>
      <h3>{cpu ? 'CPU 使用率 (%)' : '响应时间 (ms)'}</h3>
      <Trend large hours={+hours} value={v} unit={cpu ? '%' : ' ms'} />
      <p>最近读数 · {n.detail}。移动到曲线上查看对应时刻的值。</p>
    </>
  )
}
function Replay({ events }) {
  const [i, set] = useState(0),
    [point, slide] = useState(0)
  const e = events[i]
  if (!e) return <Empty>这个环境尚未发生事件。</Empty>
  return (
    <>
      <div className="sectionTitle">
        <h2>历史回放</h2>
        <Select
          label="选择事件"
          value={String(i)}
          options={events.map((o, j) => ({ id: String(j), name: o.at + ' · ' + o.title }))}
          onChange={(v) => {
            set(+v)
            slide(0)
          }}
        />
      </div>
      <p>拖动时间轴，查看当时的检查结果。资源按发生时的记录展示。</p>
      <div className="scopeBar">
        {['发现异常', '影响范围', ...(e.ended ? ['恢复确认'] : [])].map((stage, j) => (
          <button
            key={stage}
            className={point === j ? 'outline' : 'link'}
            aria-pressed={point === j}
            onClick={() => slide(j)}
          >
            {stage}
          </button>
        ))}
      </div>
      <input
        aria-label="回放时间"
        type="range"
        min="0"
        max={e.ended ? 2 : 1}
        value={point}
        onChange={(ev) => slide(+ev.target.value)}
      />
      <Line
        title={point === 0 ? e.at + ' · ' + e.title : point === 1 ? '影响范围核对' : e.ended + ' · 已恢复'}
        sub={point === 0 ? e.proof : point === 1 ? e.scope : '已通过复测'}
      />
      <Line title="当时的关联资源" sub={e.names.join('、') || '未记录'} />
      {e.ended ? <Line title={e.ended + ' · 已恢复'} sub="复测通过，告警已结束。" /> : <p>尚未收到恢复结果。</p>}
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
  if (!p) return <Hint title="还没有项目" action="返回简报" click={() => go('brief')} />
  const env = p.envs.includes(r.env) ? r.env : p.envs[0],
    nodes = groupNodes(s, p.id, env)
  const events = s.events.filter((e) =>
    e.scopeIds ? e.scopeIds.includes(p.id) && e.env === env : nodes.some((n) => n.id === e.node),
  )
  const close = () => open(''),
    other = s.projects.filter((a) => p !== a)
  const view = (key, environment = env) =>
    go(key, p.id, { env: environment, ...(environment === env && r.focus ? { focus: r.focus } : {}) })
  const issue = nodes.find(isIssue)
  return (
    <>
      <button className="crumb" onClick={() => go('projects')}>
        <ArrowLeft />
        项目　·　{r.view === 'map' ? '依赖与影响' : tabs[r.view]}
      </button>
      <div className="projectTitleLine">
        <h1>{p.name}</h1>
        <Select
          label="切换环境"
          value={env}
          options={p.envs.map((id) => ({ id, name: id + '环境' }))}
          onChange={(v) => view(r.view, v)}
        />
        {edit && r.view === 'map' && (
          <button className="outline" disabled={!nodes.length} onClick={() => show(true)}>
            管理依赖
          </button>
        )}
        {edit && r.view === 'overview' && (
          <button className="outline" onClick={() => open('项目设置')}>
            项目设置
          </button>
        )}
      </div>
      <Tabs options={tabs} value={r.view} change={(v) => view(v)} />
      {r.view === 'overview' && (
        <>
          <Hint
            title={
              issue
                ? issue.name + ' · ' + levels[issue.state]
                : health(nodes) === 'ok'
                  ? '当前检查正常'
                  : levels[health(nodes)] || '还没有监控资源'
            }
            action={nodes.length ? '查看拓扑图' : edit ? '添加监控' : ''}
            click={() => (nodes.length ? view('map') : go('install', p.id, { env }))}
          >
            {issue
              ? describe(issue)[0]
              : nodes.length
                ? nodes.filter(active).length + ' 项已启用检查，共 ' + nodes.length + ' 项资源。'
                : '请先接入一个网址、服务器或托管平台。'}
          </Hint>
          <div className="columns">
            <section>
              <div className="sectionTitle">
                <h2>服务状态</h2>
                <button className="link" onClick={() => view('list')}>
                  全部明细
                  <ArrowRight />
                </button>
              </div>
              {nodes.slice(0, 6).map((n) => (
                <Line key={n.id} title={n.name} sub={n.type} onClick={() => go('map', p.id, { env, focus: n.id })}>
                  <Status value={n.state} />
                </Line>
              ))}
            </section>
            <section>
              <h2>最近事件</h2>
              {events.slice(0, 4).map((e) => (
                <Line key={e.id} title={e.title} sub={e.at + ' · ' + e.phase} onClick={() => go('events', e.id)} />
              ))}
              {!events.length && <p>暂无事件</p>}
              {edit && (
                <div className="actions">
                  <button className="outline" onClick={() => go('install', p.id, { env })}>
                    添加监控
                  </button>
                  <button onClick={() => go('policy', p.id, { env })}>环境策略</button>
                </div>
              )}
            </section>
          </div>
        </>
      )}
      {r.view === 'map' && <Topology {...{ nodes, p, manage, show }} />}
      {r.view === 'list' && <Inventory nodes={nodes} embedded />}
      {r.view === 'perf' && <Performance nodes={nodes} />}
      {r.view === 'time' && <Replay events={events} />}
      {dialog === '项目设置' && (
        <Modal title={dialog} close={close}>
          {['重命名', '添加环境', ...(other.length ? ['合并项目'] : [])].map((t) => (
            <Line
              key={t}
              title={t}
              onClick={() => {
                input(t === '重命名' ? p.name : '')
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
          <Field label={dialog === '重命名' ? '项目名称' : '环境名称'}>
            <input autoFocus value={name} onChange={(e) => input(e.target.value)} />
          </Field>
          <button
            className="primary"
            disabled={
              !name.trim() ||
              (dialog === '重命名' ? s.projects.some((x) => x.name === name.trim()) : p.envs.includes(name.trim()))
            }
            onClick={() => {
              change('已保存项目', (d) => {
                const obj = d.projects.find((x) => x.id === p.id)
                if (dialog === '重命名') obj.name = name.trim()
                else obj.envs.push(name.trim())
              })
              close()
              if (dialog === '添加环境') view('overview', name.trim())
            }}
          >
            保存
          </button>
        </Modal>
      )}
    </>
  )
}
