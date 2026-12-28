import { Tag, heading, ProjectsPage, Brief, Events } from './WorkspacePages'
import { Assistant, Notices } from './ProjectTools'
import { TopBar, CloudPage, useAccount } from './Shell'
import { Setup, AgentMap } from './Discovery'
import { useTable } from './Table'
import { workspace, labels, restoreRows } from './workspace.js'
import React, { useState as use, useEffect } from 'react'
import {
  Plugs,
  TreeStructure,
  Database,
  Bell,
  Sparkle,
  Stack,
  CalendarBlank,
  ChartLine,
  Sun,
  Moon,
  Globe,
  Cloud,
  HardDrives,
  LockKey,
  Pulse,
  Cube,
  ArrowRight,
  ArrowSquareOut,
  Play,
  Pause,
  X,
  CheckCircle,
  Warning,
  Gear,
  Clock,
  Flask,
  ArrowLeft,
  CloudArrowUp,
  Timer,
  Newspaper,
  CaretRight,
} from '@phosphor-icons/react'
import { projects as examples, model, scenes, clock, hh } from './data'
import { Tracks, Replay, Spark } from './Charts'
const icons = {
  域名: Globe,
  DNS: TreeStructure,
  VPS: HardDrives,
  网站: Pulse,
  Docker: Cube,
  数据库: Database,
  备份: CloudArrowUp,
  Worker: Timer,
  云平台: Cloud,
  'TLS 证书': LockKey,
  SEO: ChartLine,
}
const cats = ['VPS', 'Docker', '网站', '域名', 'TLS 证书', 'DNS', '数据库', 'Worker', '云平台', '备份', 'SEO']
const pages = {
  install: ['安装与集成', Plugs],
  brief: ['今日简报', Newspaper],
  projects: ['项目', Stack],
  assets: ['资源', Database],
  events: ['事件', Bell],
  ai: ['AI 助手', Sparkle],
  notices: ['通知', Gear],
}
const views = {
  overview: ['概览', Stack],
  map: ['拓扑图', TreeStructure],
  list: ['明细表', Database],
  perf: ['性能', ChartLine],
  time: ['回放', Clock],
}
const params = new URLSearchParams(location.search)
function initDark() {
  if (params.has('night')) return true
  if (params.has('light')) return false
  try {
    return localStorage.getItem('pascal-look') === 'dark'
  } catch {
    return false
  }
}
const themes = ['light', 'dark']
const storageKey = 'pascal-demo-orion-v1'
function readDemo() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey))
    const rows = restoreRows(Array.isArray(stored) ? stored : stored?.rows)
    return {
      rows,
      sampled: rows.filter((r) => stored?.sampled?.includes(r.key)).map((r) => r.key),
      denied: stored?.denied === true,
    }
  } catch {
    return { rows: [], sampled: [], denied: false }
  }
}
function currentRoute() {
  const url = new URLSearchParams(location.protocol === 'file:' && location.hash ? location.hash.slice(1) : location.search)
  const view = url.get('view')
  return {
    page: Object.hasOwn(views, view) || Object.hasOwn(pages, view) || ['cloud', 'users'].includes(view) ? view : 'brief',
    pid: url.get('project'),
    cat: cats.includes(url.get('category')) ? url.get('category') : 'VPS',
    resource: url.get('resource'),
    empty: url.has('empty'),
  }
}
export function App() {
  const account = useAccount()
  const [route, navigate] = use(currentRoute),
    [installKey, restart] = use(0)
  const [demo, save] = use(readDemo),
    [modes, setModes] = use({}),
    [storageError, warn] = use('')
  const { rows: saved, sampled, denied } = demo
  const {
    projects: all,
    resources: nodes,
    hosts,
    priority,
  } = workspace({ ...demo, modes, empty: route.empty, free: account.cycle === 3, keep: account.keep })
  const byId = (id) => all.find((p) => String(p.id) === String(id))
  const m = byId(route.pid) || all[0],
    pid = m?.id
  const page = account.workspace ? (route.page === 'platform' ? 'brief' : route.page) : 'platform'
  const cat = route.cat,
    detail = nodes.find((n) => page === 'assets' && n.key === route.resource)
  const [dark, theme] = use(initDark),
    [dialog, popup] = use(''),
    [minute, seek] = use(() => clock(m?.time || '00:00')),
    [span, period] = use(24),
    [query, search] = use(''),
    [only, filter] = use(false),
    [play, run] = use(false),
    [chat, history] = use([]),
    [subscriptions, subscribe] = use({})
  const channels = subscriptions[pid] || []
  function enable(next) {
    if (account.edit) subscribe({ ...subscriptions, [pid]: next })
  }
  const risk = all
    .filter((p) => p.active)
    .sort((a, b) => ['立即', '今日', '本周'].indexOf(a.priority) - ['立即', '今日', '本周'].indexOf(b.priority))
  const n = m?.nodes.find((r) => r.key === route.resource) || m?.nodes[m.focus]
  const sel = m?.nodes.indexOf(n),
    Icon = icons[n?.cat],
    important = sel === m?.focus
  const Proj = (
    <select aria-label="切换项目" value={pid} onChange={(e) => project(byId(e.target.value).id, page)}>
      {all.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  )
  function commit(rows, limited = false, nextSamples = sampled) {
    if (!account.edit) return false
    const retained = limited
      ? nextSamples.filter((key) => !rows.some((r) => r.key === key && ['Docker', '数据库'].includes(r.cat)))
      : nextSamples
    const next = { rows, sampled: rows.length ? retained : [], denied: limited }
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ ...next, rows: rows.map(({ key, group, frequency, limited }) => ({ key, group, frequency, limited })) }),
      )
    } catch {
      warn('无法保存演示数据，原有记录已保留。')
      return false
    }
    if (!rows.length) {
      subscribe(Object.fromEntries(Object.entries(subscriptions).filter(([id]) => !byId(id)?.agent)))
      history(chat.filter((a) => !byId(a.id)?.agent))
    }
    save(next)
    warn('')
    return true
  }
  function sectionFor(dest) {
    if (dest === 'assets') return 'assets'
    return dest === 'projects' || Object.hasOwn(views, dest) ? 'projects' : null
  }
  const [branch, expandMenu] = use(() => sectionFor(page))
  const [floating, floatMenu] = use(false)
  function visit(next, replace = false) {
    const params = new URLSearchParams()
    if (new URLSearchParams(location.search).has('classic')) params.set('classic', '1')
    params.set('view', next.page)
    if (next.empty) params.set('empty', '1')
    if (next.pid != null && (Object.hasOwn(views, next.page) || ['ai', 'notices', 'assets'].includes(next.page)))
      params.set('project', next.pid)
    if (next.page === 'assets') params.set('category', next.cat)
    if (next.resource) params.set('resource', next.resource)
    const address = (location.protocol === 'file:' ? '#' : '?') + params
    if (address !== (location.protocol === 'file:' ? location.hash : location.search)) {
      try {
        window.history[replace ? 'replaceState' : 'pushState'](null, '', address)
      } catch {
        if (location.protocol === 'file:') location.hash = params.toString()
      }
    }
    navigate(next)
  }
  function choose(i) {
    visit({ ...route, pid, resource: m?.nodes[i]?.key }, true)
  }
  function go(dest, patch = {}) {
    expandMenu(sectionFor(dest))
    floatMenu(false)
    menu.current?.close()
    if (dest !== 'assets') setOrigin(null)
    if (dest === 'install') restart((i) => i + 1)
    if (dest === 'time' && minute < 1440 - span * 60) period(24)
    if (dest === 'map' && minute < 0) seek(clock(m.time))
    expand(null)
    run(false)
    popup('')
    scrollTo(0, 0)
    visit({ page: dest, pid, cat, empty: route.empty, resource: Object.hasOwn(views, dest) && inProject ? n?.key : null, ...patch })
  }
  function project(id, dest, index) {
    const p = byId(id)
    if (!p) return
    resetFilters()
    seek(clock(p.time))
    go(dest, { pid: p.id, resource: Object.hasOwn(views, dest) ? p.nodes[index ?? p.focus]?.key : null })
  }
  function show(id, view = 'map') {
    if (id) project(id, view)
    else table('VPS')
  }
  const [origin, setOrigin] = use(null)
  const [keyword, find] = use(''),
    [kind, selectKind] = use(''),
    [abnormal, problems] = use(false),
    [target, watch] = use(-1),
    [drawer, expand] = use(null),
    [listQuery, searchProjects] = use('')
  const inProject = Object.hasOwn(views, page)
  const picked = drawer === null ? null : m?.nodes[drawer]
  function resetFilters() {
    find('')
    selectKind('')
    problems(false)
    watch(-1)
  }
  function switchMode() {
    theme(!dark)
    try {
      localStorage.setItem('pascal-look', dark ? 'light' : 'dark')
    } catch {}
  }
  useEffect(() => {
    function back() {
      const next = currentRoute()
      navigate(next)
      expandMenu(sectionFor(next.page))
      popup('')
      expand(null)
      run(false)
      setOrigin(null)
      resetFilters()
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  function projectShell() {
    return (
      <div className="project">
        <div className="projectBar">
          <div className="between">
            <div className="row identity">
              <button onClick={() => go('projects')}>
                <ArrowLeft />
                全部项目
              </button>
              <strong>{m.name}</strong>
              <small>{m.domain}</small>
              {status()}
            </div>
            <div className="row">
              <button onClick={() => go('notices')}>{account.edit ? '配置通知' : '查看通知'}</button>
              <button className="border" onClick={() => go('ai')}>
                <Sparkle />
                分析此项目
              </button>
            </div>
          </div>
          <div className="viewTabs" aria-label="项目视图">
            {Object.entries(views).map(([k, [t, I]]) => (
              <button key={k} aria-current={k === page ? 'page' : undefined} onClick={() => go(k)}>
                <I />
                {t}
              </button>
            ))}
          </div>
        </div>
        {{ overview, map, list: inventory, perf: performanceView, time }[page]()}
        {picked && (
          <div className="overlay" onClick={() => expand(null)}>
            <section className="nodeDetails" role="dialog" aria-label="节点详情" onClick={(e) => e.stopPropagation()}>
              <div className="between">
                <h2>{picked.name}</h2>
                <button aria-label="关闭详情" onClick={() => expand(null)}>
                  <X />
                </button>
              </div>
              <div className="row">
                <Tag level={picked.status}>{labels[picked.status]}</Tag>
                {picked.cat} · {m.name}
              </div>
              {fields(picked)}
              {drawer === m.focus && (
                <p>
                  {m.impact} {m.fix}
                </p>
              )}
              <div className="row">
                <button
                  className="border"
                  onClick={() => {
                    go('map', { resource: picked.key })
                  }}
                >
                  拓扑定位
                </button>
                {picked.metric?.length > 0 && (
                  <button
                    className="border"
                    onClick={() => {
                      watch(drawer)
                      go('perf')
                    }}
                  >
                    性能趋势
                  </button>
                )}
                <button className="primary" onClick={() => open(picked)}>
                  完整资源详情
                  <ArrowSquareOut />
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    )
  }
  function overview() {
    return (
      <main>
        <div className="briefing">
          <div>
            <small>
              {m.agent ? '最近变化' : '最近检查'} · {m.time}
            </small>
            <h2>{m.title}</h2>
            <p>{m.impact}</p>
          </div>
          <button
            className="primary"
            onClick={() => {
              go('map', { resource: m.nodes[m.focus].key })
            }}
          >
            查看影响路径
            <ArrowRight />
          </button>
        </div>
        <div className="split">
          <section>
            <h2>项目状态</h2>
            {m.nodes
              .map((r, i) => ({ r, i }))
              .filter(({ r, i }) => (m.agent ? r.cat === '网站' || r.cat === 'VPS' : i === 4 || i === 5))
              .map(({ r, i }) => (
                <button className="item" key={r.key} onClick={() => expand(i)}>
                  <div>
                    <b>{r.name}</b>
                    <small>{m.agent ? r.cat : i === 4 ? m.h : m.k}</small>
                  </div>
                  {r.metric.length > 0 && <Spark v={r.metric[0][1]} />}
                  <Tag level={r.status}>{r.value}</Tag>
                </button>
              ))}
            <button className="item" onClick={() => go('list')}>
              <b>项目资源 · {m.nodes.length}</b>
              <span>{m.nodes.filter((r) => r.status !== 'good').length} 项需关注</span>
              <CaretRight />
            </button>
          </section>
          <section>
            <h2>近期变化</h2>
            {timeline()}
          </section>
        </div>
        <div className="between">
          <h2>依赖与资源</h2>
          <button onClick={() => go('list')}>
            查看明细表
            <CaretRight />
          </button>
        </div>
        <div className="dep">
          {m.nodes.map((r, i) => {
            let I = icons[r.cat]
            return (
              <button key={i} onClick={() => expand(i)}>
                <I />
                <span>
                  {r.name}
                  <small>{r.cat}</small>
                </span>
                <b className={r.status}>{r.value}</b>
              </button>
            )
          })}
        </div>
      </main>
    )
  }
  const filtered = (m?.nodes || []).filter(
    (r) =>
      (!abnormal || r.status !== 'good') &&
      (!kind || kind === r.cat) &&
      [r.name, r.cat, r.value, labels[r.status]].join(' ').toLowerCase().includes(keyword.trim().toLowerCase()),
  )
  const info = (r) =>
    Object.entries(r.fields)
      .slice(0, 2)
      .map(([k, v]) => k + ' ' + v)
      .join(' · ')
  const listing = useTable(
    filtered,
    ['资源', '类型', '状态', '当前读数', '检查信息'],
    (r) => [r.name, r.cat, labels[r.status], r.value, info(r)],
    JSON.stringify([pid, kind, keyword, abnormal]),
  )
  function inventory() {
    const rows = filtered
    return (
      <main>
        <div className="between heading">
          <h2>
            资源明细{' '}
            <small>
              {rows.length} / {m.nodes.length}
            </small>
          </h2>
          <div className="row">
            <input value={keyword} onChange={(e) => find(e.target.value)} placeholder="搜索节点或指标" aria-label="搜索项目资源" />
            <select value={kind} aria-label="项目资源分类" onChange={(e) => selectKind(e.target.value)}>
              <option value="">全部类型</option>
              {[...new Set(m.nodes.map((r) => r.cat))].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button className={abnormal ? 'active' : 'border'} aria-pressed={abnormal} onClick={() => problems(!abnormal)}>
              仅看异常
            </button>
          </div>
        </div>
        {listing.sortMenu}
        <div className="scroll detailList">
          <table>
            <thead>
              <tr>
                {listing.headers}
                <th>查看</th>
              </tr>
            </thead>
            <tbody>
              {listing.items.map((r) => {
                let I = icons[r.cat]
                return (
                  <tr key={r.key} onClick={() => expand(m.nodes.indexOf(r))}>
                    <td>
                      <button>
                        <I />
                        {r.name}
                      </button>
                    </td>
                    <td>{r.cat}</td>
                    <td>
                      <Tag level={r.status}>{labels[r.status]}</Tag>
                    </td>
                    <td>{r.value}</td>
                    <td>{info(r)}</td>
                    <td>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          go('map', { resource: r.key })
                        }}
                      >
                        <TreeStructure />
                        定位
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {listing.pager}
        {!rows.length && (
          <p>
            当前筛选没有结果。<button onClick={resetFilters}>重置筛选</button>
          </p>
        )}
      </main>
    )
  }
  function performanceView() {
    const measured = m.nodes.filter((r) => r.metric?.length)
    return (
      <main>
        <div className="between heading">
          <h2>性能趋势</h2>
          <div className="row">
            <select aria-label="性能监控对象" value={target} onChange={(e) => watch(+e.target.value)}>
              <option value={-1}>所有可用指标</option>
              {measured.map((r) => (
                <option key={m.nodes.indexOf(r)} value={m.nodes.indexOf(r)}>
                  {r.name}
                </option>
              ))}
            </select>
            <div className="segments">
              {[6, 24, 168, 720].map((v, i) => (
                <button key={v} className={span === v ? 'active' : ''} onClick={() => period(v)}>
                  {['6 小时', '24 小时', '7 天', '30 天'][i]}
                </button>
              ))}
            </div>
          </div>
        </div>
        {!measured.length && <p>暂无有效样本 · {m.impact}</p>}
        {m.fault && <p className="red">{m.h} 心跳中断，缺失的性能读数不计为零。</p>}
        {measured
          .filter((r) => !measured.includes(m.nodes[target]) || target === m.nodes.indexOf(r))
          .map((r) => (
            <div key={m.nodes.indexOf(r)}>
              <button onClick={() => expand(m.nodes.indexOf(r))}>
                <b>{r.name}</b>
                <small>{r.cat}</small>
                <CaretRight />
              </button>
              <div className="plots">
                {r.metric.map(([t, v, u], i) => (
                  <section key={t}>
                    <div className="between">
                      <small>{t}</small>
                      <b>
                        {v}
                        {u}
                      </b>
                    </div>
                    <Spark large v={v} j={i} span={span} />
                    <div className="between">
                      <small>{span < 24 ? span + ' 小时' : span / 24 + ' 天'}前</small>
                      <small>现在</small>
                    </div>
                  </section>
                ))}
              </div>
            </div>
          ))}
      </main>
    )
  }
  function open(r, context) {
    if (inProject) setOrigin({ pid, page, resource: r.key })
    else if (page !== 'assets') setOrigin(null)
    if (r.cat !== cat) {
      search('')
      filter(false)
    }
    go('assets', { pid: context ?? (r.projectIds.includes(pid) ? pid : r.projectIds[0]), cat: r.cat, resource: r.key })
  }
  function table(t) {
    search('')
    filter(false)
    go('assets', { cat: t, resource: null })
  }
  function move(v) {
    seek(v)
    run(false)
    choose(v >= clock(m.time) ? m.focus : v >= 677 ? 3 : 1)
  }
  useEffect(() => {
    if (!play) return
    let id = setInterval(() => {
      let v = minute + 18
      if (v > 1439) {
        run(false)
        seek(1439)
      } else {
        seek(v)
        choose(v >= clock(m.time) ? m.focus : v >= 677 ? 3 : 1)
      }
    }, 350)
    return () => clearInterval(id)
  }, [play, minute, pid])
  useEffect(() => {
    let f = (e) => {
      if (e.key === 'Escape') {
        popup('')
        expand(null)
      }
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [])
  function nav(k) {
    const [title, Icon] = pages[k]
    const current = sectionFor(page)
    if (k !== 'projects' && k !== 'assets') {
      const active = page === k
      return (
        <button
          key={k}
          aria-current={active ? 'page' : undefined}
          title={title}
          className={active ? 'on' : ''}
          onClick={() => {
            setOrigin(null)
            go(k)
          }}
          aria-label={title}
        >
          <Icon />
          <span>{title}</span>
          {k === 'events' && risk.length > 0 && <em>{risk.length}</em>}
        </button>
      )
    }
    const expanded = branch === k
    function toggle() {
      const rail = matchMedia('(min-width:761px) and (max-width:1100px)').matches
      const opening = !expanded || (rail && !floating)
      expandMenu(opening ? k : null)
      floatMenu(rail && opening)
    }
    function leaf(name, Symbol, selected, action, count) {
      return (
        <button
          key={name}
          aria-current={selected ? 'page' : undefined}
          className={selected ? 'on' : ''}
          onClick={() => {
            setOrigin(null)
            action()
          }}
        >
          <Symbol />
          <span>{name}</span>
          {count != null && <small>{count}</small>}
        </button>
      )
    }
    return (
      <div className="navBranch" key={k}>
        <button
          title={title}
          aria-label={title}
          aria-expanded={expanded}
          aria-controls={k + '-links'}
          className={current === k ? 'branchActive' : ''}
          onClick={toggle}
        >
          <Icon />
          <span>{title}</span>
          <CaretRight className="navArrow" />
        </button>
        <div className="navLeaves" id={k + '-links'} hidden={!expanded}>
          {k === 'projects' ? (
            <>
              {leaf(
                '全部项目',
                Stack,
                page === 'projects',
                () => {
                  searchProjects('')
                  go('projects')
                },
                all.length,
              )}
              {all.map((p) => leaf(p.name, Cube, inProject && p.id === pid, () => project(p.id, inProject ? page : 'overview')))}
            </>
          ) : (
            cats.map((t) =>
              leaf(t, icons[t], page === 'assets' && cat === t, () => table(t), nodes.filter((r) => r.cat === t).length),
            )
          )}
        </div>
      </div>
    )
  }
  function status() {
    return (
      <Tag level={m.level}>{m.fault ? '部分中断' : m.slow ? '访问延迟' : m.level === 'paused' ? m.title : labels[m.level]}</Tag>
    )
  }
  function timeline() {
    return (
      <div className="timeline">
        {m.events.map(([time, title, text], i) => (
          <button
            key={time}
            onClick={() => {
              go('time')
              period(24)
              seek(clock(time))
            }}
          >
            <b>{time}</b>
            <span>{title}</span>
            <small>{text}</small>
          </button>
        ))}
      </div>
    )
  }
  function map() {
    if (m.agent)
      return (
        <main className="imported">
          <AgentMap project={m} selected={n.key} choose={choose} open={open} />
        </main>
      )
    return (
      <div className="workspace">
        <div className="routepage">
          <div className="row meta">
            <b>访问路径</b>
            <small>
              {m.a} · {m.h}
            </small>
            <small>
              {m.b} · {m.k}
            </small>
          </div>
          <Tracks
            m={m}
            dark={dark}
            sel={sel}
            choose={(i) => {
              choose(i)
              if (innerWidth < 900) expand(i)
            }}
            icons={icons}
          />
          <div className="row related">
            {m.nodes.slice(7).map((r) => (
              <button
                className={sel === r.i ? 'active' : 'border'}
                key={r.key}
                onClick={() => {
                  choose(r.i)
                  if (innerWidth < 900) expand(r.i)
                }}
              >
                {r.name}
              </button>
            ))}
          </div>
          <div className="tools">
            <button
              onClick={() => {
                if (minute >= 1439) seek(0)
                run(!play)
              }}
              aria-label={play ? '暂停' : '播放'}
            >
              {play ? <Pause /> : <Play />}
            </button>
            <div className="grow">
              <div className="between">
                <b>
                  运行回放　<small>近 24 小时</small>
                </b>
                <button
                  onClick={() => {
                    period(24)
                    go('time')
                  }}
                >
                  {hh(minute)}　{minute >= clock(m.time) ? m.title : minute >= 677 ? '部署完成' : '例行检查'}
                  <ArrowSquareOut />
                </button>
              </div>
              <input
                aria-label="运行回放时间"
                type="range"
                min="0"
                max="1439"
                value={minute}
                onChange={(e) => move(+e.target.value)}
              />
              <div className="between">
                {['00:00', '06:00', '12:00', '18:00', '24:00'].map((t) => (
                  <small key={t}>{t}</small>
                ))}
              </div>
            </div>
          </div>
        </div>
        <section className="inspector">
          <div className="between">
            <h2>
              <Icon />
              {n.name}
            </h2>
            <Tag level={n.status}>{labels[n.status]}</Tag>
          </div>
          <small>
            {m.name}　/　{n.cat}
          </small>
          <div className={'note ' + n.status}>
            <h3>
              {n.status === 'good' ? <CheckCircle /> : <Warning />}
              {important ? m.title : n.value}
            </h3>
            <p>
              {important
                ? m.impact
                : n.status === 'unknown'
                  ? '等待主机恢复上报。'
                  : Object.values(n.fields).slice(0, 2).join(' · ')}
            </p>
            {important && <b>{m.fault ? '部分路径中断' : m.slow ? '访问延迟' : labels[m.level]}</b>}
          </div>
          {fields(n)}
          <h3>证据时间线</h3>
          {timeline()}

          <button className="primary" onClick={() => (important ? popup('检查依据') : open(n))}>
            {important && pid === 0 && m.s === 0 ? '查看配置差异' : important ? '查看检查依据' : '查看资源详情'}
            <ArrowSquareOut />
          </button>
        </section>
      </div>
    )
  }
  function fields(n) {
    return (
      <div className="fields">
        {Object.entries(n.fields).map(([k, v]) => (
          <div key={k} className="between">
            <span>{k}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
    )
  }
  function time() {
    if (m.agent)
      return (
        <main className="playback">
          <h2>运行回放</h2>
          <p>仅展示已发生的接入与采样记录。</p>
          {m.events.map(([t, title, proof]) => (
            <button className={'item ' + (minute === clock(t) ? 'on' : '')} key={t} onClick={() => seek(clock(t))}>
              <b>{t}</b>
              {title}
              <small>{proof}</small>
            </button>
          ))}
          <button className="primary" onClick={() => go('map')}>
            查看影响路径
          </button>
        </main>
      )
    return (
      <main className="playback">
        <div className="between">
          <h2>运行回放</h2>
          <div className="row">
            <div className="row border">
              <CalendarBlank />
              2026-12-20
            </div>
            <div className="segments">
              {[6, 24, 168, 720].map((v, i) => (
                <button
                  key={i}
                  className={span === v ? 'active' : ''}
                  onClick={() => {
                    period(v)
                    seek(clock(m.time))
                  }}
                >
                  {['6 小时', '24 小时', '7 天', '30 天'][i]}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="strip">
          {[4, 5, 6, 1].map((i) => {
            let r = m.nodes[i],
              I = i === 2 && !pid ? Cloud : icons[r.cat]
            return (
              <button key={i} onClick={() => open(r)}>
                <I />
                {i === 4 ? m.a + ' · ' + m.h : i === 5 ? m.b + ' · ' + m.k : r.name}
                <b className={r.status}>{r.value}</b>
              </button>
            )
          })}
        </div>
        <Replay {...{ m, dark, span, minute, setMinute: seek }} />
        <div className="between rec">
          <h2>
            重要变更　<small>模拟记录</small>
          </h2>
        </div>
        <div className="history">
          {timeline()}
          <button className="primary" onClick={() => project(pid, 'map')}>
            查看影响路径
            <ArrowRight />
          </button>
        </div>
      </main>
    )
  }
  const source = nodes.filter((r) => r.cat === cat)
  const keys = [...new Set(source.flatMap((r) => Object.keys(r.fields)))]
    .filter((k) => !['数据', '心跳', '所属项目', '读数', '状态'].includes(k))
    .slice(0, 4)
  const owners = (r) => r.projectIds.map((id) => byId(id)?.name).join('、') || '共享基础设施'
  const cell = (r) => [r.name, owners(r), labels[r.status], r.value, ...keys.map((k) => r.fields[k] ?? '—')]
  const rows = source.filter(
    (r) => (!only || r.status !== 'good') && cell(r).join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const assetsTable = useTable(rows, ['名称', '所属项目', '状态', '当前读数', ...keys], cell, JSON.stringify([cat, query, only]))
  function assets() {
    if (detail) {
      const r = detail
      const related = nodes.filter((a) => a !== r && a.projectIds.some((id) => r.projectIds.includes(id)))
      return (
        <main>
          <div className="row">
            {origin && byId(origin.pid) && (
              <button
                onClick={() => {
                  go(origin.page, origin)
                  setOrigin(null)
                }}
              >
                <ArrowLeft />
                返回项目{views[origin.page][0]}
              </button>
            )}
            <button onClick={() => go('assets', { resource: null })}>
              <ArrowLeft />
              返回{cat}总表
            </button>
          </div>
          {heading(r.name, owners(r) + ' / ' + r.cat, <Tag level={r.status}>{labels[r.status]}</Tag>)}
          <div className="split">
            <section>{fields(r)}</section>
            <section>
              <h2>维护影响预览</h2>
              <p>关联项目 · {owners(r)}。当前仅按模拟依赖推演。</p>
              {r.projectIds.map((id) => (
                <div className="row" key={id}>
                  <b>{byId(id).name}</b>
                  <button className="primary" onClick={() => project(id, 'map', byId(id).nodes.indexOf(r))}>
                    在拓扑定位
                  </button>
                  <button onClick={() => project(id, 'ai')}>询问 AI</button>
                </div>
              ))}
            </section>
          </div>
          {r.metric?.length > 0 && (
            <>
              <div className="between">
                <h2>性能趋势</h2>
                <div className="segments">
                  {[6, 24, 168].map((t) => (
                    <button key={t} className={span === t ? 'active' : ''} onClick={() => period(t)}>
                      {t === 168 ? '7 天' : t + ' 小时'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="plots">
                {r.metric.map(([label, v, u], j) => (
                  <section key={label}>
                    <div className="between">
                      {label}
                      <b>
                        {v}
                        {u}
                      </b>
                    </div>
                    <Spark {...{ v, j, span }} large />
                  </section>
                ))}
              </div>
            </>
          )}
          <h2>同项目资源</h2>
          {related.map((a) => (
            <button key={a.key} className="item" onClick={() => open(a)}>
              {a.name}
              <small>{a.cat}</small>
              <b className={a.status}>{a.value}</b>
            </button>
          ))}
        </main>
      )
    }
    return (
      <main>
        {heading(
          '资源中心',
          '跨项目查看 · ' + nodes.length + ' 项资源',
          account.edit && (
            <button className="border" onClick={() => go('install')}>
              添加监控
            </button>
          ),
        )}
        <div className="between heading">
          <h2>
            {cat} · {rows.length}
          </h2>
          <div className="row">
            <input placeholder="搜索资源或项目" value={query} onChange={(e) => search(e.target.value)} />
            <button className={only ? 'active' : 'border'} onClick={() => filter(!only)}>
              仅看异常
            </button>
          </div>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>{assetsTable.headers}</tr>
            </thead>
            <tbody>
              {assetsTable.items.map((r) => (
                <tr key={r.key} onClick={() => open(r)}>
                  {cell(r).map((v, i) => (
                    <td key={i}>{i === 2 ? <Tag level={r.status}>{v}</Tag> : i === 0 ? <button>{v}</button> : v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {assetsTable.pager}
        {!rows.length && (
          <p>
            没有匹配资源。<button onClick={() => table(cat)}>重置筛选</button>
          </p>
        )}
      </main>
    )
  }
  const menu = React.useRef(null)
  const [mobile, setMobile] = use(() => matchMedia('(max-width: 760px)').matches)
  useEffect(() => {
    const screen = matchMedia('(max-width: 760px)')
    const change = () => {
      setMobile(screen.matches)
      floatMenu(false)
    }
    screen.addEventListener('change', change)
    return () => screen.removeEventListener('change', change)
  }, [])
  const options = [
    ['费用中心', '订阅账单', () => go('cloud')],
    ['用户管理', '成员权限', () => go('users')],
    ...['brief', 'events', 'ai', 'install', 'notices']
      .filter((k) => k !== 'install' || account.edit)
      .map((k) => [pages[k][0], '功能', () => go(k)]),
    ...all.map((p) => [p.name, '项目', () => project(p.id, 'overview')]),
    ...cats.map((t) => [t, '分类', () => table(t)]),
    ...nodes.map((r) => [
      r.name,
      r.cat + ' · ' + owners(r),
      () => {
        const p = byId(r.projectIds.includes(pid) ? pid : r.projectIds[0])
        if (p) project(p.id, 'map', p.nodes.indexOf(r))
        else open(r)
      },
    ]),
  ]
  const sidebar = (
    <aside
      className={'sidebar' + (floating ? ' floating' : '')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') floatMenu(false)
      }}
    >
      <nav aria-label="主菜单">
        {['brief', 'projects', 'assets', 'events', 'ai', 'install'].filter((k) => k !== 'install' || account.edit).map(nav)}
      </nav>
      <div className="sideActions">
        {account.edit && (
          <button
            title="模拟场景"
            aria-label="模拟场景"
            onClick={() => {
              menu.current?.close()
              popup('模拟场景')
            }}
          >
            <Flask />
            <span>模拟场景</span>
          </button>
        )}
        <button className={page === 'notices' ? 'on' : ''} aria-label="通知设置" title="通知设置" onClick={() => go('notices')}>
          <Gear />
          <span>通知设置</span>
        </button>
        <button aria-label={dark ? '切换浅色' : '切换深色'} title={dark ? '切换浅色' : '切换深色'} onClick={switchMode}>
          {dark ? <Sun /> : <Moon />}
          <span>{dark ? '切换浅色' : '切换深色'}</span>
        </button>
      </div>
    </aside>
  )
  function content() {
    if (!account.workspace || page === 'cloud' || page === 'users')
      return <CloudPage key={page} page={page} account={account} hosts={hosts} priority={priority} />
    if (page === 'install')
      return account.edit ? (
        <Setup
          key={installKey}
          {...{
            rows: saved,
            denied,
            commit,
            show,
            views,
            go,
            role: account.role,
            projects: all,
            open,
            allowExtra: account.cycle !== 3 || !hosts.length || !!saved.length,
          }}
        />
      ) : (
        <main>
          <h1>只读成员无法接入主机</h1>
        </main>
      )
    if (page === 'assets') return assets()
    if (route.pid != null && !byId(route.pid) && m && (inProject || page === 'ai' || page === 'notices'))
      return (
        <main>
          <h1>当前工作空间中找不到这个项目</h1>
          <button className="border" onClick={() => go('projects', { pid: null })}>
            返回全部项目
          </button>
        </main>
      )
    if (!m)
      return (
        <main>
          {heading('欢迎使用 Pascal Monitor', '还没有项目 · ' + nodes.length + ' 项资源')}
          <section className="briefing">
            <div>
              <h2>{nodes.length ? '主机已接入' : '接入第一台 Linux 主机'}</h2>
              <p>发现资源，确认归属后开始监控。也可以先浏览示例项目。</p>
            </div>
            {account.edit && (
              <button className="primary" onClick={() => go('install')}>
                安装与集成
              </button>
            )}
            <button className="border" onClick={() => go('brief', { empty: false })}>
              查看示例项目
            </button>
          </section>
        </main>
      )
    if (inProject) return projectShell()
    if (page === 'projects') return <ProjectsPage {...{ all, listQuery, searchProjects, project }} />
    if (page === 'events') return <Events {...{ all, go, project }} />
    if (page === 'ai') return <Assistant {...{ all, m, risk, owners, chat, history, go, project, Proj }} />
    if (page === 'notices') return <Notices key={pid} {...{ m, Proj, account, channels, enable }} />
    return <Brief {...{ all, nodes, risk, m, go, open, project }} />
  }
  return (
    <div className={'app ' + themes[+dark] + (account.workspace ? '' : ' platformOnly')}>
      <TopBar {...{ page, go, account, menu, options, risk: risk.length, dark, switchMode }} />
      {account.workspace && (
        <>
          {floating && <button aria-label="收起侧栏" className="railShade" onClick={() => floatMenu(false)} />}
          {mobile ? (
            <>
              <dialog
                ref={menu}
                aria-label="导航"
                onClick={(e) => {
                  if (e.target === menu.current) menu.current.close()
                }}
              >
                {sidebar}
                <button className="closeNav" aria-label="关闭菜单" onClick={() => menu.current.close()}>
                  <X />
                </button>
              </dialog>
            </>
          ) : (
            sidebar
          )}
        </>
      )}
      <div className="content">
        {storageError && <p role="alert">{storageError}</p>}
        {content()}
      </div>
      {account.workspace && (
        <>
          {dialog && (
            <div className="overlay" onClick={() => popup('')}>
              <section role="dialog" aria-label={dialog} onClick={(e) => e.stopPropagation()}>
                <div className="between">
                  <h2>{dialog}</h2>
                  <button onClick={() => popup('')} aria-label="关闭">
                    <X />
                  </button>
                </div>
                {dialog === '模拟场景' && account.edit ? (
                  <>
                    <p>仅改变当前浏览器中的模拟状态。</p>
                    <button
                      className="border"
                      onClick={() => {
                        setModes({})
                        go('brief', { empty: !route.empty, pid: null })
                      }}
                    >
                      {route.empty ? '显示内置示例' : '隐藏内置示例，体验首次接入'}
                    </button>
                    {saved.length > 0 && (
                      <section>
                        <h3>Orion-01</h3>
                        <button
                          className="border"
                          onClick={() => {
                            commit(
                              saved,
                              denied,
                              saved
                                .filter(
                                  (r) => !r.excluded && ['good', 'pending'].includes(nodes.find((n) => n.key === r.key)?.status),
                                )
                                .map((r) => r.key),
                            )
                            popup('')
                          }}
                        >
                          模拟首次采样
                        </button>
                        <button
                          className="border"
                          onClick={() => {
                            commit(saved, !denied)
                            popup('')
                          }}
                        >
                          {denied ? '恢复容器权限' : '模拟容器权限丢失'}
                        </button>
                      </section>
                    )}
                    {all
                      .filter((p) => !p.agent)
                      .map((p) => (
                        <label className="between" key={p.id}>
                          {p.name}
                          <select
                            value={p.s}
                            onChange={(e) => {
                              let j = +e.target.value
                              setModes({ ...modes, [p.id]: j })
                              if (pid === p.id) {
                                watch(-1)
                                let q = model(
                                  examples.find((p) => p.id === pid),
                                  j,
                                )
                                seek(clock(q.time))
                                visit({ ...route, resource: null }, true)
                              }
                              run(false)
                            }}
                          >
                            {scenes.map((s, i) => (
                              <option key={i} value={i}>
                                {i ? s : examples.find((item) => item.id === p.id).title}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    <div className="between">
                      <button
                        onClick={() => {
                          watch(-1)
                          setModes({})
                          seek(clock(m?.time || '00:00'))
                          visit({ ...route, resource: null }, true)
                        }}
                      >
                        恢复示例
                      </button>
                      <button className="primary" onClick={() => go('brief')}>
                        查看今日简报
                      </button>
                    </div>
                  </>
                ) : (
                  m && (
                    <>
                      <h3>{m.title}</h3>
                      <p>{m.proof}</p>
                      {!pid && !m.s && (
                        <pre>
                          上次校验　Caddy 配置 v18
                          <br />
                          当前配置　Caddy 配置 v19
                          <br />
                          差异　　　移除旧站点路由
                        </pre>
                      )}
                      <p>{m.fix}</p>
                      <button className="primary" onClick={() => go('ai')}>
                        交给 AI 分析
                      </button>
                    </>
                  )
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  )
}
