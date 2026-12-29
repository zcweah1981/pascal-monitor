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
  ArrowUpRight,
  Stack,
  Bell,
  Buildings,
  Flask,
} from '@phosphor-icons/react'
import { Plot } from '../Charts'
import logo from '../pascal-light.svg?inline'
import { initial, icons, menu, kinds, nodes, affected, tabs } from './model'
import { Connect } from './Connect'
import './focus.css'

function Trend({ p, large = false, test = false }) {
  const ms = p.ms + (test ? 25 : 0)
  const values = Array.from({ length: 49 }, (_, k) =>
    k === 48
      ? ms
      : Math.round(
          ms *
            (1 +
              0.06 * Math.sin(k * 0.51 + p.i) +
              0.04 * Math.cos(k * 3.6 + p.i) +
              (k === (11 + p.i * 5) % 45 ? 0.24 : 0)),
        ),
  )
  return (
    <Plot
      className={large ? 'chart' : 'spark'}
      make={() => ({
        grid: large
          ? { top: 15, right: 25, left: 60, bottom: 30 }
          : { top: 3, right: 2, left: 2, bottom: 1 },
        tooltip: large ? { trigger: 'axis', valueFormatter: (v) => v + ' ms' } : undefined,
        xAxis: {
          type: 'category',
          show: large,
          boundaryGap: false,
          data: values.map((_, i) => (i === 48 ? '现在' : (48 - i) / 2 + ' 小时前')),
          axisLabel: { interval: 11 },
        },
        yAxis: { type: 'value', show: large, min: 'dataMin', axisLabel: { formatter: '{value} ms' } },
        series: [
          {
            type: 'line',
            data: values,
            showSymbol: false,
            smooth: 0.24,
            lineStyle: { width: 2 },
            color: '#17b58d',
            areaStyle: { opacity: 0.09 },
          },
        ],
      })}
    />
  )
}
function Dialog({ children, close, title }) {
  const ref = useRef()
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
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
  const [mode, scenario] = useState(query.get('demo') || 'issue')
  const [projects, save] = useState(mode === 'new' ? [] : initial)
  const [page, show] = useState(query.get('page') === 'install' ? '安装与集成' : '今日简报')
  const [group, expand] = useState('')
  const [mobile, drawer] = useState(false)
  const [modal, pop] = useState('')
  const [search, find] = useState('')
  const [id, select] = useState(0)
  const [test, env] = useState(false)
  const [tab, switchTab] = useState(0)
  const [key, pick] = useState(0)
  const [category, filter] = useState('')
  const [ack, confirm] = useState(false)
  const [pending, wait] = useState([])
  const [origin, from] = useState('今日简报')
  const [restore, restorePoint] = useState(null)
  const [install, start] = useState('')
  const [step, restart] = useState(0)
  const p = projects[id],
    list = p ? nodes(p, test) : [],
    selected = list[key] || list[0]
  const bad = (q) => affected(q, mode)
  const issues = projects.filter(bad)
  const owners = projects.filter((q) => q.i < 2 && q.sources.includes('服务器'))
  const warning = issues.length > 0,
    active = p && bad(p) && !test
  const problem = (n) => active && n.type === '数据库'
  const fresh = (q) => pending.includes(q.name)
  const historic = mode === 'restored'
  const title = warning ? '共享数据库连接失败' : historic ? '共享数据库已恢复' : '所有项目运行正常'
  const matches = (...fields) => fields.join(' ').toLowerCase().includes(search.trim().toLowerCase())
  const close = () => {
    pop('')
    find('')
  }
  function go(target, section = '') {
    close()
    show(target)
    drawer(false)
    expand(section)
    window.scrollTo(0, 0)
  }
  function add(source = '') {
    start(source)
    restart((x) => x + 1)
    go('安装与集成')
  }
  function open(q, node, testing = false) {
    if (page !== '工作台') {
      from(page === '安装与集成' ? '今日简报' : page)
      restorePoint(null)
    } else if (q !== p) restorePoint({ p, key, test, tab })
    select(projects.indexOf(q))
    env(testing)
    switchTab(0)
    const all = nodes(q, testing)
    pick(
      Math.max(
        0,
        all.findIndex((n) =>
          node && typeof node === 'object'
            ? n.type === node.type && n.name === node.name
            : n.type === (node || (bad(q) && !testing ? '数据库' : '网站')),
        ),
      ),
    )
    go('工作台', '项目')
  }
  function back() {
    if (!restore) return go(origin, origin === '资源' || origin === '项目' ? origin : '')
    select(projects.indexOf(restore.p))
    pick(restore.key)
    env(restore.test)
    switchTab(restore.tab)
    restorePoint(null)
  }
  function reset(m) {
    scenario(m)
    save(m === 'new' ? [] : initial)
    confirm(false)
    wait([])
    select(0)
    filter('')
    go('今日简报')
  }
  function apply(batch) {
    const next = projects.slice()
    for (const q of batch) {
      const index = next.findIndex((r) => r.name === q.name)
      if (index === -1) next.push({ ...q, ms: 86, added: true })
      else
        next[index] = {
          ...next[index],
          ...(q.domain ? { domain: q.domain, http: q.http, path: q.path } : {}),
          reader: q.reader || next[index].reader,
          sources: [...new Set([...next[index].sources, ...q.sources])],
        }
    }
    save(next)
    wait(batch.filter((q) => !projects.some((r) => q.name === r.name)).map((q) => q.name))
    select(next.findIndex((r) => r.name === batch[0].name))
    restorePoint(null)
    from('今日简报')
    pick(Math.max(0, nodes(batch[0]).findIndex(n => n.type === '网站')))
    switchTab(0)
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
    fresh(q) ? (
      <span>首次检查中</span>
    ) : (
      <strong className={bad(q) ? 'risk' : 'ok'}>
        {bad(q) ? <WarningCircle weight="fill" /> : <CheckCircle weight="fill" />}
        {bad(q) ? '需关注' : '正常'}
      </strong>
    )
  const choose = (q) => (
    <button key={q.name} className={page === '工作台' && q === p ? 'on' : ''} onClick={() => open(q)}>
      <span className="cut">{q.name}</span>
      {bad(q) && <WarningCircle className="risk" />}
    </button>
  )
  const projectsView = (rows) => (
    <div className="sheets">
      {rows.map((q) => (
        <button className="projectRow" key={q.name} onClick={() => open(q)}>
          {icon(q)}
          <b>
            {q.name}
            <small>{q.sources.join(' · ')}</small>
          </b>
          {fresh(q) || !nodes(q).some((n) => n.type === '网站') ? <span /> : <Trend p={q} />}
          <span className="time">
            {fresh(q) ? '等待结果' : nodes(q).some((n) => n.type === '网站') ? q.ms + ' ms' : '已连接'}
          </span>
          {status(q)}
          <CaretRight />
        </button>
      ))}
      {!rows.length && <p>没有匹配的项目</p>}
    </div>
  )
  const issueBox = (
    <section className={'hero row ' + (warning ? 'amber' : 'mint')}>
      <div className="line">
        {warning ? <WarningCircle weight="duotone" /> : <CheckCircle weight="duotone" />}
        <div>
          <h2>{pending.length ? '正在进行首次检查' : title}</h2>
          <p>
            {warning
              ? issues.map((q) => q.name).join('、') + ' 的网站仍可访问，部分读写可能受影响。'
              : pending.length
                ? '收到结果后自动更新。'
                : projects.length + ' 个项目均正常，当前无待处理事件。'}
          </p>
        </div>
      </div>
      {warning ? (
        <button className="primary" onClick={() => open(issues[0])}>
          查看影响 <ArrowRight />
        </button>
      ) : (
        <button className="plain" onClick={() => go('事件')}>
          查看事件
          <CaretRight />
        </button>
      )}
    </section>
  )
  const timeline = (
    <section className="box">
      {warning || historic ? (
        <>
          {historic && <p className="ok">09:42　查询恢复，已发送恢复通知</p>}
          {ack && <p>09:39　已确认收到告警，等待检查恢复</p>}
          <p>09:38　连续 3 次连接失败，已发送告警</p>
          <p>09:36　PostgreSQL 首次连接超时</p>
          <div className="line">
            {owners.map((q) => (
              <button key={q.name} className="plain" onClick={() => open(q, '数据库')}>
                {q.name}
                <ArrowUpRight />
              </button>
            ))}
          </div>
          {warning && (
            <div className="line">
              {!ack && (
                <button className="outline" onClick={() => confirm(true)}>
                  确认收到
                </button>
              )}
              <button
                className="primary"
                onClick={() => {
                  scenario('restored')
                  close()
                }}
              >
                模拟检查恢复
              </button>
            </div>
          )}
        </>
      ) : (
        <p>暂无事件</p>
      )}
    </section>
  )

  function nodeButton(n) {
    const Icon = kinds[n.type][0]
    return (
      <button
        key={n.name + n.type}
        className={'node ' + (selected === n ? 'chosen ' : '') + (problem(n) ? 'failed' : '')}
        onClick={() => {
          pick(list.indexOf(n))
          if (matchMedia('(max-width:1190px)').matches) pop('资源详情')
        }}
      >
        <Icon weight="duotone" />
        <small>{n.type}</small>
        <b>{n.name}</b>
        {fresh(p) ? (
          <small>等待首次检查</small>
        ) : problem(n) ? (
          <strong className="risk">
            <WarningCircle weight="fill" />
            连接超时
          </strong>
        ) : (
          <strong className="ok">
            <CheckCircle weight="fill" />
            {n.value}
          </strong>
        )}
      </button>
    )
  }
  const levels = [0, 1, 2, 3].filter((i) => list.some((n) => n.level === i))
  const details = (n) => (
    <>
      <small>
        {n.type} · {test ? '测试' : '生产'}环境
      </small>
      <h2>{n.name}</h2>
      <p>{kinds[n.type][1]}</p>
      <h3 className={problem(n) ? 'risk' : 'ok'}>
        {fresh(p) ? '等待首次检查' : problem(n) ? '连续 3 次连接超时' : n.value}
      </h3>
      {n.type === '数据库' && (
        <>
          <p>
            {warning
              ? '先检查数据库连接和服务状态。首页仍然可访问，不能判定整站中断。'
              : '与以下项目共享，检查结果只计一次。'}
          </p>
          {owners.map((q) => (
            <button
              className="jump"
              key={q.name}
              onClick={() => {
                close()
                open(q, '数据库')
              }}
            >
              {q.name}
              <CaretRight />
            </button>
          ))}
        </>
      )}
      {modal === '资源详情' ? (
        <>
          <p>
            检查来源 ·{' '}
            {[0, 6].includes(n.level) ? '公网探测' : n.level === 5 ? '已连接来源' : '只读 Agent'}
          </p>
          <p>
            {fresh(p)
              ? '尚无历史结果'
              : problem(n)
                ? '09:38　超时 · 09:37　超时 · 09:36　超时'
                : '最近一次检查 · 09:42'}
          </p>
          {problem(n) && timeline}
        </>
      ) : (
        <button className="outline full" onClick={() => pop('资源详情')}>
          查看资源详情 <ArrowRight />
        </button>
      )}
    </>
  )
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
      <p>先连接一个来源，自动发现项目。确认后才开始监控。</p>
      <button className="primary" onClick={() => add()}>
        开始自动发现
        <ArrowRight />
      </button>
      <button className="plain" onClick={() => add('网站')}>
        只想检查网站？输入网址
      </button>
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
        <button onClick={() => go('事件')} aria-label="通知">
          <Bell weight={warning ? 'duotone' : 'regular'} />
        </button>
      </header>
      {mobile && <button className="scrim" aria-label="关闭菜单" onClick={() => drawer(false)} />}
      <aside className={mobile ? 'reveal' : ''}>
        {Object.entries(menu).map(([label, Icon]) => {
          const sub = ['资源', '项目'].includes(label)
          return (
            <React.Fragment key={label}>
              <button
                className={page === label || (page === '工作台' && label === '项目') ? 'on' : ''}
                onClick={() =>
                  sub
                    ? expand(group === label ? '' : label)
                    : label === '安装与集成'
                      ? add()
                      : go(label)
                }
              >
                <Icon />
                {label}
                {sub ? (
                  group === label ? (
                    <CaretDown />
                  ) : (
                    <CaretRight />
                  )
                ) : label === '事件' && warning ? (
                  <em>1</em>
                ) : null}
              </button>
              {group === label && (
                <div className="sub">
                  {label === '项目' ? (
                    <>
                      <button onClick={() => go('项目', '项目')}>全部项目</button>
                      {projects.map(choose)}
                    </>
                  ) : (
                    ['全部资源', ...Object.keys(kinds)].map((t) => (
                      <button
                        className={page === '资源' && category === t ? 'on' : ''}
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
        {page === '安装与集成' ? (
          <Connect
            key={step}
            source={install}
            projects={projects}
            apply={apply}
            leave={() => go('今日简报')}
          />
        ) : !projects.length ? (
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
            {issueBox}
            <div className="row">
              <h2>
                项目状态 <small>最近 24 小时</small>
              </h2>
              <button className="plain" onClick={() => go('项目', '项目')}>
                全部项目 ({projects.length}) <ArrowRight />
              </button>
            </div>
            {projectsView(projects.slice(0, 5))}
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
        ) : page === '事件' ? (
          <>
            <h1>事件</h1>
            {(warning || historic) && <h2>{title}</h2>}
            {timeline}
          </>
        ) : page === '资源' ? (
          <>
            <h1>{category}</h1>
            <input placeholder="搜索资源或项目" value={search} onChange={(e) => find(e.target.value)} />
            {projects.map((q) => {
              const rows = nodes(q).filter(
                (n) => (category === '全部资源' || category === n.type) && matches(q.name, n.name),
              )
              return rows.length ? (
                <section key={q.name}>
                  <h3>{q.name}</h3>
                  {rows.map((n) => (
                    <button key={n.type + n.name} className="jump" onClick={() => open(q, n)}>
                      {n.type} · {n.name}
                      <span>
                        {fresh(q) ? '检查中' : bad(q) && n.type === '数据库' ? '超时' : n.value}
                      </span>
                      <CaretRight />
                    </button>
                  ))}
                </section>
              ) : null
            })}
            {!projects.some((q) =>
              nodes(q).some(
                (n) => (category === '全部资源' || category === n.type) && matches(q.name, n.name),
              ),
            ) && <p>暂无匹配的资源</p>}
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
                    onChange={(e) => open(p, null, e.target.value === '1')}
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
                <button key={t} className={i === tab ? 'chosen' : ''} onClick={() => switchTab(i)}>
                  {t}
                </button>
              ))}
            </nav>
            {tab === 0 ? (
              <>
                <div className="row">
                  <h3>
                    {fresh(p)
                      ? '正在获取第一次检查结果'
                      : active
                        ? '首页可访问，数据库读写可能受影响'
                        : test
                          ? '测试环境独立检查'
                          : '已检查的资源均正常'}
                  </h3>
                  {active && (
                    <button className="plain" onClick={() => switchTab(3)}>
                      查看事件
                      <ArrowRight />
                    </button>
                  )}
                </div>
                <div className="topology">
                  <section className="map">
                    {levels.length > 0 && (
                      <div className="path">
                        {levels.map((l, i) => (
                          <React.Fragment key={l}>
                            {i > 0 && <ArrowRight className="connector" />}
                            <div className="column">
                              <small>{['公网入口', '请求转发', '应用服务', '数据依赖'][l]}</small>
                              {list.filter((n) => n.level === l).map(nodeButton)}
                            </div>
                          </React.Fragment>
                        ))}
                      </div>
                    )}
                    {[6, 4, 5].map(
                      (l) =>
                        list.some((n) => n.level === l) && (
                          <section key={l}>
                            <small>
                              {l === 6
                                ? '入口检查'
                                : l === 4
                                  ? '承载应用的主机'
                                  : '已关联资源 · 后台调用关系待核实'}
                            </small>
                            <div className="line">
                              {list.filter((n) => n.level === l).map(nodeButton)}
                            </div>
                          </section>
                        ),
                    )}
                  </section>
                  <section className="box detail">{details(selected)}</section>
                </div>
              </>
            ) : tab === 1 ? (
              <section>
                {list.map((n) => (
                  <button
                    key={n.type + n.name}
                    className="jump"
                    onClick={() => {
                      pick(list.indexOf(n))
                      pop('资源详情')
                    }}
                  >
                    {n.type} · {n.name}
                    <span>{fresh(p) ? '检查中' : problem(n) ? '超时' : n.value}</span>
                    <CaretRight />
                  </button>
                ))}
              </section>
            ) : tab === 2 ? (
              <section className="box">
                {!fresh(p) && list.some((n) => n.type === '网站') && !p.added ? (
                  <>
                    <h2>网站响应时间 · 近 24 小时</h2>
                    <Trend p={p} large test={test} />
                  </>
                ) : (
                  <p>暂无足够的网站响应历史</p>
                )}
              </section>
            ) : !test && owners.includes(p) ? (
              timeline
            ) : (
              <p>此环境暂无事件</p>
            )}
          </>
        )}
      </main>
      {modal && (
        <Dialog title={modal} close={close}>
          {modal === '资源详情' ? (
            details(selected)
          ) : modal === '切换场景' ? (
            <>
              <p>仅在原型内演示。切换场景会重置本次模拟操作。</p>
              {[
                ['new', '首次使用', '从空白工作空间开始'],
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
                projects.flatMap((q) =>
                  nodes(q)
                    .filter((n) => matches(n.name, n.type))
                    .map((n) => (
                      <button
                        className="jump"
                        key={q.name + n.name + n.type}
                        onClick={() => open(q, n)}
                      >
                        {q.name} · {n.type} · {n.name}
                        <CaretRight />
                      </button>
                    )),
                )}
              {!projects.some(
                (q) => matches(q.name) || nodes(q).some((n) => matches(n.name, n.type)),
              ) && <p>未找到项目或资源</p>}
            </>
          )}
        </Dialog>
      )}
    </div>
  )
}
