import React, { useState, useEffect, useRef } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  CaretDown,
  CaretRight,
  CheckCircle,
  WarningCircle,
  Moon,
  Sun,
  Plus,
  MagnifyingGlass,
  List,
  X,
  Stack,
  Bell,
  Buildings,
  Flask,
} from '@phosphor-icons/react'

import logo from '../pascal-light.svg?inline'
import { initial, icons, menu, kinds, nodes, affected, tabs } from './model'
import { Connect, sections } from './Connect'
import { seed, suspended, changes } from './connections'
import './focus.css'
import './site.css'
import { Journey, JumpIncident, entrances, same } from './Journey'
import './journey.css'

import { Events } from './Events'
import { incidents, inScope } from './incidents'
import { Site, Asset, State } from './Site'
import { Performance, Trend, Scale, metrics, grade } from './Performance'

function Dialog({ children, close, title, className }) {
  const ref = useRef()
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={className}
      aria-label={title}
      onKeyDown={(e) => e.stopPropagation()}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <div className="row">
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  )
}
const query = new URLSearchParams(location.search)
export function App() {
  const [dark, theme] = useState(query.has('dark'))
  const [mode, scenario] = useState(query.get('demo') || 'slow')
  const [catalog, save] = useState(mode === 'new' ? [] : initial)
  const projects = catalog.filter((p) => !p.standalone)
  const [page, show] = useState(
    ['install', 'connections', 'discover', 'website', 'manual'].includes(query.get('page'))
      ? '接入管理'
      : query.get('demo') !== 'new' &&
          ['map', 'assets', 'metrics', 'events'].includes(query.get('page'))
        ? '工作台'
        : '今日简报',
  )
  const [group, expand] = useState(
    page === '工作台' ? '项目' : page === '接入管理' ? '接入管理' : '',
  )
  const [mobile, drawer] = useState(false)
  const [modal, pop] = useState('')
  const [search, find] = useState('')
  const [id, select] = useState(mode === 'slow' && page === '工作台' ? 1 : 0)
  const [test, env] = useState(false)
  const [tab, switchTab] = useState(
    Math.max(0, ['map', 'assets', 'metrics', 'events'].indexOf(query.get('page'))),
  )
  const [target, setTarget] = useState(null)
  const [branch, setBranch] = useState(() =>
    mode === 'slow' && tab === 3
      ? entrances(nodes({ ...initial[1], slow: true })).find((n) => n.name.startsWith('www.'))?.name
      : '',
  )
  function inspect(index, node = target) {
    if (['网站', '域名', '证书'].includes(node?.type)) setBranch(node.name)
    setTarget(node)
    if (index !== tab) window.scrollTo(0, 0)
    switchTab(index)
  }
  const [asset, setAsset] = useState(null)
  const [category, filter] = useState('')
  const [focus, focusEvent] = useState('')
  const [ack, confirm] = useState(false)
  const [pending, wait] = useState([])
  const [origin, from] = useState('今日简报')
  const [restore, restorePoint] = useState(null)
  const [links, setLinks] = useState(() => seed(mode))
  const [draft, revise] = useState({})
  const pendingGroups = changes(links, projects, draft.ignored)
  const pendingChanges = pendingGroups.length
  const agentChanges = pendingGroups.filter((q) =>
    q.bindings.some((c) => c.kind === '服务器'),
  ).length
  function reviewPending() {
    const c = pendingGroups[0]?.bindings[0]
    add(c && c.kind !== '服务器' ? '外部平台' : 'Agent 接入', c?.id)
  }
  const notices = links.filter((c) => ['授权失效', '即将到期'].includes(c.status))
  const [install, start] = useState(
    { connections: '外部平台', website: '网站', manual: '手动接入' }[query.get('page')] ||
      'Agent 接入',
  )
  const [step, restart] = useState(0)
  const paused = (q) => suspended(q, links)
  function projectNodes(q, ...args) {
    const before = pending.find((item) => item.name === q.name)?.before
    return nodes(
      { ...q, slow: mode === 'slow' && q.i === 1, before, offline: paused(q).map((c) => c.vendor) },
      ...args,
    )
  }
  const p = catalog[id],
    list = p ? projectNodes(p, test, mode === 'issue') : [],
    selected = list.find((n) => n.name === asset?.name && n.type === asset?.type)

  const sites = entrances(list)
  const entry = sites.find((n) => n.name === branch) || sites[0]
  const current = list.find((n) => same(n, target)) || (sites.length > 1 ? entry : null)
  const slowProject = mode === 'slow' && projects.find((q) => q.i === 1)
  const slowSites = slowProject ? entrances(projectNodes(slowProject)) : []
  const incidentSite = slowSites.find((n) => n.name.startsWith('www.'))
  const bad = (q) => affected(q, mode)

  const owners = projects.filter((q) => q.i < 2 && q.sources.includes('服务器'))
  const warning = projects.some(bad),
    active = p && bad(p) && !test
  const unread = notices.length + Number(warning && !ack)
  const problem = (n) => active && n.shared && n.type === '数据库'
  const fresh = (q) => pending.some((item) => item.name === q.name && !item.before)
  const historic = mode === 'restored'

  const matches = (...fields) =>
    fields.join(' ').toLowerCase().includes(search.trim().toLowerCase())
  const resourceGroups = []
  if (page === '资源') {
    const independent = []
    for (const q of catalog) {
      const rows = projectNodes(q, false, mode === 'issue')
        .filter((n) => (category === '全部资源' || category === n.type) && matches(q.name, n.name))
        .map((n) => ({ q, n }))
      if (q.standalone) independent.push(...rows)
      else if (rows.length) resourceGroups.push([q.name, rows])
    }
    if (independent.length) resourceGroups.push(['未关联项目', independent])
  }
  const close = () => {
    pop('')
    find('')
  }
  function go(target, section = '') {
    close()
    focusEvent('')
    show(target)
    drawer(false)
    expand(section)
    window.scrollTo(0, 0)
  }
  const [pairId, pair] = useState(query.get('page') === 'install' ? 'install' : '')
  function add(source = 'Agent 接入', device = '') {
    pair(device)
    start(source)
    restart((x) => x + 1)
    go('接入管理', '接入管理')
  }
  function open(q, testing = false, node = null) {
    if (page !== '工作台') {
      from(page === '接入管理' ? '今日简报' : page)
      restorePoint(null)
    } else if (q !== p) restorePoint({ p, test, tab, target, branch })
    select(catalog.indexOf(q))
    env(testing)
    setBranch('')
    inspect(
      0,
      node ||
        (bad(q) && !testing ? projectNodes(q).find((n) => n.shared && n.type === '数据库') : null),
    )
    go('工作台', '项目')
  }
  function back() {
    if (!restore) return go(origin, origin === '资源' || origin === '项目' ? origin : '')
    select(catalog.indexOf(restore.p))

    env(restore.test)
    setBranch(restore.branch)
    setTarget(restore.target)
    switchTab(restore.tab)
    restorePoint(null)
  }
  function reset(m) {
    revise({})
    scenario(m)
    setLinks(seed(m))
    save(m === 'new' ? [] : initial)
    confirm(false)
    wait([])
    select(0)
    setBranch('')
    setTarget(null)
    filter('')
    go('今日简报')
  }
  function apply(batch) {
    const next = catalog.slice()
    for (const q of batch) {
      const index = next.findIndex((r) => !q.standalone && !r.standalone && r.name === q.name)
      if (index === -1) next.push({ ...q, ms: 86, added: true })
      else
        next[index] = {
          ...next[index],
          ...q,
          ...(q.domain ? { domain: q.domain, http: q.http, path: q.path } : {}),
          reader: q.reader || next[index].reader,
          sources: [...new Set([...next[index].sources, ...q.sources])],
        }
    }
    revise({ ignored: draft.ignored })
    save(next)
    wait(batch.map((q) => ({ name: q.name, before: projects.find((r) => r.name === q.name) })))
    const first = batch[0].standalone
      ? next.length - 1
      : next.findIndex((r) => !r.standalone && r.name === batch[0].name)
    select(first)
    if (batch[0].standalone) {
      const n = nodes(next[first])[0]
      setAsset(n)
      filter(n.type)
      env(false)
      return go('具体资源', '资源')
    }
    restorePoint(null)
    from('今日简报')

    setBranch('')
    inspect(0, null)
    env(false)
    go('工作台', '项目')
  }
  useEffect(() => {
    if (pending.length) {
      const t = setTimeout(() => wait([]), 1800)
      return () => clearTimeout(t)
    }
  }, [pending])
  useEffect(() => {
    function hot(e) {
      if (e.key === 'Escape') drawer(false)
      if (e.key === '/' && !modal && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) {
        e.preventDefault()
        pop('搜索项目')
      }
    }
    window.addEventListener('keydown', hot)
    return () => window.removeEventListener('keydown', hot)
  }, [modal])
  const icon = (q) => {
    const Icon = icons[q.i] || Stack
    return (
      <span className={'tile tone' + (q.i % 4)}>
        <Icon weight="duotone" />
      </span>
    )
  }
  const status = (q) =>
    q === slowProject && slowSites.length && !pending.some((item) => item.name === q.name) ? (
      <strong className="critical">
        <WarningCircle weight="fill" />
        {grade(slowSites[0])}
      </strong>
    ) : pending.some((item) => item.name === q.name) ? (
      <span>首次检查中</span>
    ) : (
      <strong className={bad(q) || paused(q).length ? 'risk' : 'ok'}>
        {bad(q) || paused(q).length ? (
          <WarningCircle weight="fill" />
        ) : (
          <CheckCircle weight="fill" />
        )}
        {bad(q) ? '需关注' : paused(q).length ? '同步受限' : '正常'}
      </strong>
    )
  const choose = (q) => (
    <button
      key={q.name}
      className={page === '工作台' && q === p ? 'on' : ''}
      onClick={() => open(q)}
    >
      <span className="cut">{q.name}</span>
      {(bad(q) || q === slowProject) && <WarningCircle className="risk" />}
    </button>
  )
  const projectsView = (rows) => (
    <div className="sheets">
      {rows.map((q) => {
        const website = entrances(projectNodes(q))[0]
        return (
          <button className="projectRow" key={q.name} onClick={() => open(q)}>
            {icon(q)}
            <b>
              {q.name}
              <small>{q === slowProject ? '3 个入口 · 生产环境' : q.sources.join(' · ')}</small>
            </b>
            {fresh(q) || q.added || !website ? <span /> : <Trend p={q} site={website} />}
            <span className="time">
              {website ? <Scale compact m={metrics(website, fresh(q), false)[0]} /> : '已连接'}
            </span>
            {status(q)}
            <CaretRight />
          </button>
        )
      })}
      {!rows.length && <p>没有匹配的项目</p>}
    </div>
  )
  const items = incidents(mode, ack, projects)
  const recent = items.filter((e) => e.id !== 'pg')
  const actions = {
    ack,
    confirm,
    recover: () => scenario('restored'),
    open,
    resource: (e) => {
      const q = page === '工作台' && e.owners.includes(p) ? p : e.owners[0]
      enter(
        q,
        projectNodes(q).find((n) => inScope(e, q, false, n)),
      )
    },
  }
  const records = (scope, extra = {}) => <Events items={scope} {...actions} {...extra} />
  const limited = projects.filter((q) => paused(q).length).length
  const issueBox =
    warning || historic ? (
      records(items.slice(0, 1), { focus })
    ) : limited ? (
      <button className="renew" onClick={() => add('外部平台')}>
        {limited} 个项目同步受限，查看外部平台授权 <ArrowRight />
      </button>
    ) : (
      <section className="hero row mint">
        <div className="line">
          <CheckCircle weight="duotone" />
          <div>
            <h2>{pending.length ? '正在进行首次检查' : '所有项目运行正常'}</h2>
            <p>
              {pending.length
                ? '收到结果后自动更新。'
                : projects.length + ' 个项目均正常，当前无待处理事件。'}
            </p>
          </div>
        </div>
      </section>
    )

  function enter(q, n, testing = false) {
    select(catalog.indexOf(q))
    env(testing)
    setAsset(n)
    filter(n.type)
    go('具体资源', '资源')
  }
  const siteProps = {
    list,
    inspect,
    target: current && target?.metricId ? { ...current, metricId: target.metricId } : current,

    entry,
    waiting: p && fresh(p),
    problem,
    owners,
    enter: (n) => enter(p, n, test),
  }
  const projectSelector = (
    <button aria-label="切换项目" onClick={() => pop('切换项目')}>
      <h1>{p?.name}</h1>
      <CaretDown />
    </button>
  )
  const empty = (
    <section className="welcome">
      <img src={logo} alt="" width="54" />
      <h1>欢迎使用 Pascal Monitor</h1>
      <p>
        {pendingChanges
          ? '已有待确认的项目，核对归属和拓扑后开始监控。'
          : '安装轻量 Agent，自动发现服务器上的网站、容器和服务。'}
      </p>
      <button className="primary" onClick={reviewPending}>
        {pendingChanges ? '查看发现结果' : '安装 Agent'} <ArrowRight />
      </button>
      <div className="line">
        {pendingChanges > 0 && (
          <button className="plain" onClick={() => add('Agent 接入', 'install')}>
            继续安装 Agent
          </button>
        )}
        <button className="plain" onClick={() => add('外部平台')}>
          接入外部平台
        </button>
        <button className="plain" onClick={() => add('网站')}>
          直接监控网址
        </button>
      </div>
    </section>
  )
  return (
    <div className={'focus ' + (dark ? 'dark' : '')}>
      <header>
        <button className="hamb" aria-label="打开菜单" onClick={() => drawer(true)}>
          <List />
        </button>
        <button className="brand" onClick={() => go('今日简报')}>
          <img src={logo} width="33" alt="" />
          Pascal Monitor
        </button>
        <button className="space" onClick={() => pop('切换场景')}>
          <Buildings />
          {mode === 'new' ? '我的工作空间' : 'Pascal 自用监控'}
          <CaretDown />
        </button>
        <button aria-label="搜索项目或资源" className="search" onClick={() => pop('搜索项目')}>
          <MagnifyingGlass />
          <span>搜索项目或资源</span>
          <kbd>/</kbd>
        </button>
        <button className="demo" onClick={() => pop('切换场景')}>
          <Flask />
          交互原型
          <CaretDown />
        </button>
        <button onClick={() => pop('通知')} aria-label="通知">
          <Bell weight={warning ? 'duotone' : 'regular'} />
          {unread > 0 && <em>{unread}</em>}
        </button>
      </header>
      {mobile && <button className="scrim" aria-label="关闭菜单" onClick={() => drawer(false)} />}
      <aside className={mobile ? 'reveal' : ''}>
        {Object.entries(menu).map(([label, Icon]) => {
          const sub = ['资源', '项目', '接入管理'].includes(label)
          return (
            <React.Fragment key={label}>
              <button
                className={
                  page === label ||
                  (page === '具体资源' && label === '资源') ||
                  (page === '工作台' && label === '项目')
                    ? 'on'
                    : ''
                }
                onClick={() => (sub ? expand(group === label ? '' : label) : go(label))}
              >
                <Icon />
                {label}
                {sub ? group === label ? <CaretDown /> : <CaretRight /> : null}
              </button>
              {group === label && (
                <div className="sub">
                  {label === '接入管理' ? (
                    sections.map((t) => (
                      <button
                        className={
                          page === '接入管理' && (install === '网站' ? '手动接入' : install) === t
                            ? 'on'
                            : ''
                        }
                        key={t}
                        onClick={() => add(t)}
                      >
                        {t}
                        {t === 'Agent 接入' && agentChanges > 0 && <em>{agentChanges}</em>}
                        {t === '外部平台' && notices.length > 0 && <em>{notices.length}</em>}
                      </button>
                    ))
                  ) : label === '项目' ? (
                    <>
                      <button onClick={() => go('项目', '项目')}>全部项目</button>
                      {projects.map(choose)}
                    </>
                  ) : (
                    ['全部资源', ...Object.keys(kinds)].map((t) => (
                      <button
                        className={
                          ['具体资源', '资源'].includes(page) && category === t ? 'on' : ''
                        }
                        key={t}
                        onClick={() => {
                          filter(t)
                          go('资源', '资源')
                        }}
                      >
                        {t}
                      </button>
                    ))
                  )}
                </div>
              )}
            </React.Fragment>
          )
        })}
        <footer>
          <button onClick={() => pop('切换场景')}>
            <Flask />
            切换场景
          </button>
          <button onClick={() => theme(!dark)}>
            {dark ? <Sun /> : <Moon />}切换{dark ? '浅' : '深'}色
          </button>
        </footer>
      </aside>
      <main>
        {page === '接入管理' ? (
          <Connect
            key={step}
            Dialog={Dialog}
            source={install}
            pairId={pairId}
            projects={projects}
            catalog={catalog}
            apply={apply}
            {...{ links, setLinks, add, draft, revise }}
          />
        ) : !catalog.length && !['资源', '具体资源'].includes(page) ? (
          empty
        ) : page === '今日简报' ? (
          <>
            <div className="row">
              <h1>今日简报</h1>
              <button className="outline" onClick={() => add()}>
                <Plus />
                添加监控
              </button>
            </div>
            {slowProject && incidentSite && (
              <>
                <section className="hero row slowHero">
                  <div>
                    <small>生产环境 · {projects.length} 个项目 · 当前无活动告警</small>
                    <h2>{slowProject.name} 可访问，3 个入口偏慢</h2>
                    <p>
                      最慢入口 {slowSites[0].name} · {slowSites[0].value}，正常参考低于 500 ms。
                    </p>
                  </div>
                  <button className="primary" onClick={() => open(slowProject)}>
                    查看最慢入口 <ArrowRight />
                  </button>
                </section>
                <details className="scopeNote">
                  <summary>监控覆盖 · {slowSites.length} 个入口均已检查</summary>
                  <p>
                    {slowProject.name}{' '}
                    每分钟检查一次访问结果，连续两次访问失败会告警。响应时间未设告警，耗时颜色只作健康参考。容量预警提示资源使用风险，和访问故障分开判断。
                  </p>
                </details>
              </>
            )}
            {pendingChanges > 0 && (
              <button className="plain" onClick={reviewPending}>
                发现 {pendingChanges} 个项目有待确认的资源 <ArrowRight />
              </button>
            )}
            {catalog.length > projects.length && (
              <button
                className="jump"
                onClick={() => {
                  filter('全部资源')
                  go('资源', '资源')
                }}
              >
                未关联项目的资源 · {catalog.length - projects.length}
                <ArrowRight />
              </button>
            )}
            {projects.length > 0 &&
              (!incidentSite || limited > 0 || pending.length > 0) &&
              issueBox}
            {recent.length > 0 && (
              <details className="recent" key={focus} open={focus === 'web'}>
                <summary>
                  近期恢复 · {recent.length + Number(!!incidentSite)}
                  <CaretDown />
                </summary>
                {incidentSite && (
                  <JumpIncident
                    node={incidentSite}
                    open={() => {
                      open(slowProject, false, incidentSite)
                      switchTab(3)
                    }}
                  />
                )}
                {records(recent, { focus })}
              </details>
            )}
            <div className="row">
              <h2>
                项目状态 <small>最近 24 小时</small>
              </h2>
              <button className="plain" onClick={() => go('项目', '项目')}>
                全部项目 ({projects.length}) <ArrowRight />
              </button>
            </div>
            {projectsView(
              (slowProject
                ? [slowProject, ...projects.filter((q) => q !== slowProject)]
                : projects
              ).slice(0, 5),
            )}
          </>
        ) : page === '项目' ? (
          <>
            <div className="row">
              <h1>全部项目</h1>
              <button className="primary" onClick={() => add()}>
                <Plus />
                添加监控
              </button>
            </div>
            <input
              placeholder="按项目名或来源查找"
              value={search}
              onChange={(e) => find(e.target.value)}
            />
            {projectsView(projects.filter((q) => matches(q.name, ...q.sources)))}
          </>
        ) : page === '具体资源' && selected ? (
          <>
            {selected.type === '服务器' &&
              links
                .filter((c) => c.kind === '服务器' && p.refs?.includes(c.id))
                .map((c) => (
                  <button key={c.id} className="plain" onClick={() => add('Agent 接入', c.id)}>
                    Agent 管理 · {c.name}
                    <ArrowRight />
                  </button>
                ))}
            <Asset {...siteProps} n={selected} p={p} test={test} historic={historic} />
            <h2>事件记录</h2>
            {same(selected, incidentSite) && !test && p === slowProject && (
              <JumpIncident
                node={incidentSite}
                open={() => {
                  open(p, false, selected)
                  switchTab(3)
                }}
              />
            )}
            {!same(selected, incidentSite) &&
              records(
                items.filter((e) => inScope(e, p, test, selected)),
                { open: null, resource: null },
              )}
          </>
        ) : page === '资源' ? (
          <>
            <h1>{category}</h1>
            <input
              placeholder="搜索资源或项目"
              value={search}
              onChange={(e) => find(e.target.value)}
            />
            {resourceGroups.map(([title, rows]) => (
              <section key={title}>
                <h3>{title}</h3>
                {rows.map(({ q, n }) => (
                  <button
                    key={(q.siteKey || q.name) + n.type + n.name}
                    className="jump"
                    onClick={() => enter(q, n)}
                  >
                    {n.type} · {n.name}
                    <State
                      n={n}
                      waiting={fresh(q)}
                      problem={(item) => bad(q) && item.shared && item.type === '数据库'}
                    />
                    <CaretRight />
                  </button>
                ))}
              </section>
            ))}
            {!resourceGroups.length && <p>暂无匹配的资源</p>}
          </>
        ) : (
          <>
            <button className="back" onClick={back}>
              <ArrowLeft />
              {restore?.p.name || origin}
            </button>
            <div className="row">
              <div className="line">
                {projectSelector}
                {p.i < 2 && p.sources.includes('服务器') && (
                  <select
                    aria-label="项目环境"
                    value={+test}
                    onChange={(e) => open(p, e.target.value === '1')}
                  >
                    <option value="0">生产环境</option>
                    <option value="1">测试环境</option>
                  </select>
                )}
              </div>
              {test ? <strong className="ok">测试正常</strong> : status(p)}
            </div>
            <nav>
              {tabs.map((t, i) => (
                <button
                  key={t}
                  className={i === tab ? 'chosen' : ''}
                  onClick={() => {
                    focusEvent('')
                    inspect(i, target || current)
                  }}
                >
                  {t}
                </button>
              ))}
            </nav>
            {paused(p).length > 0 && (
              <button className="renew" onClick={() => add('外部平台')}>
                {paused(p)
                  .map((c) => c.name)
                  .join('、')}{' '}
                同步暂停 · 已保留历史，独立公网检查继续。管理连接
                <ArrowRight />
              </button>
            )}
            <Journey
              key={p.name + test}
              {...siteProps}
              p={p}
              test={test}
              tab={tab}
              incident={test ? null : incidentSite && p === slowProject ? incidentSite : null}
              events={(n) =>
                records(
                  items.filter((e) => inScope(e, p, test, n)),
                  { focus },
                )
              }
              hasEvents={(n) => items.some((e) => inScope(e, p, test, n))}
            >
              {tab === 0 ? (
                <>
                  <div className="row">
                    <h3>
                      {paused(p).length
                        ? '部分来源无法获取最新状态'
                        : list.some((n) => n.checking)
                          ? '正在检查新增资源'
                          : fresh(p)
                            ? '正在获取第一次检查结果'
                            : active
                              ? '首页可访问，数据库读写可能受影响'
                              : test
                                ? '测试环境独立检查'
                                : '已检查的资源均正常'}
                    </h3>
                    {active && (
                      <button
                        className="plain"
                        onClick={() => {
                          focusEvent('pg')
                          switchTab(3)
                        }}
                      >
                        查看事件
                        <ArrowRight />
                      </button>
                    )}
                  </div>
                  <Site key={p.name + test} {...siteProps} />
                </>
              ) : tab === 1 ? (
                <Site key={'table' + p.name + test} {...siteProps} table />
              ) : tab === 2 ? (
                <Performance
                  key={p.name + test + current?.name + current?.type + target?.metricId}
                  {...siteProps}
                  p={p}
                  test={test}
                />
              ) : (
                records(
                  items.filter((e) => inScope(e, p, test)),
                  { focus },
                )
              )}
            </Journey>
          </>
        )}
      </main>
      {modal && (
        <Dialog title={modal} close={close}>
          {modal === '通知' ? (
            <>
              {!items.length && !notices.length && <p>暂无通知</p>}
              {notices.map((c) => (
                <button className="jump" key={c.id} onClick={() => add('外部平台')}>
                  {c.name} · {c.status}
                  <CaretRight />
                </button>
              ))}
              {items.map((e) => (
                <button
                  className="jump"
                  key={e.id}
                  onClick={() => {
                    go('今日简报')
                    focusEvent(e.id)
                  }}
                >
                  <b>
                    {e.title}
                    <small>
                      {e.day} {e.frames[e.done ? e.frames.length - 1 : 2][0]} ·{' '}
                      {e.done ? '已发送恢复通知' : '已发送告警'}
                    </small>
                  </b>
                  <CaretRight />
                </button>
              ))}
            </>
          ) : modal === '切换场景' ? (
            <>
              <p>仅在原型内演示。切换场景会重置本次模拟操作。</p>
              {[
                ['new', '首次使用', '从空白工作空间开始'],
                ['slow', '自用空间 · 入口偏慢', '比较三条入口，追溯已恢复的访问故障'],
                ['issue', '自用空间 · 发生异常', '查看共享数据库的影响'],
                ['ok', '自用空间 · 一切正常', '日常检查与项目切换'],
              ].map(([m, label, desc]) => (
                <button key={m} className="jump" onClick={() => reset(m)}>
                  <b>
                    {label}
                    <small>{desc}</small>
                  </b>
                  <CaretRight />
                </button>
              ))}
            </>
          ) : (
            <>
              <input
                autoFocus
                placeholder="输入项目或资源名称"
                value={search}
                onChange={(e) => find(e.target.value)}
              />
              {projects.filter((q) => matches(q.name)).map(choose)}
              {search.trim() &&
                catalog.flatMap((q) =>
                  projectNodes(q, false, mode === 'issue')
                    .filter((n) => matches(n.name, n.type))
                    .map((n) => (
                      <button
                        className="jump"
                        key={q.name + n.name + n.type}
                        onClick={() => enter(q, n)}
                      >
                        {q.name} · {n.type} · {n.name}
                        <CaretRight />
                      </button>
                    )),
                )}
              {!projects.some(
                (q) =>
                  matches(q.name) ||
                  projectNodes(q, false, mode === 'issue').some((n) => matches(n.name, n.type)),
              ) && <p>未找到项目或资源</p>}
            </>
          )}
        </Dialog>
      )}
    </div>
  )
}
