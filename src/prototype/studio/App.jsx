import React, { useState, useEffect, useRef } from 'react'
import {
  Newspaper,
  Stack,
  Database,
  Bell,
  Plugs,
  Gear,
  Moon,
  Sun,
  Buildings,
  MagnifyingGlass,
  UserCircle,
  CaretDown,
  CaretRight,
  HardDrives,
  Globe,
  Pulse,
  Cube,
  List,
  X,
  SignOut,
  UsersThree,
  Key,
  ListChecks,
  Flask,
} from '@phosphor-icons/react'
import { Context, logo, groups, icons, groupFor, Modal, Select } from './UI'
import { space, tabs, visible, uid } from '../workspace'
import { Dashboard, Project } from './Projects'
import { Resources, Asset, Devices, Probes } from './Resources'
import { demoFindings } from './findings'
import { sampleBridge } from './platforms'
import { Install } from './Install'
import { Events, Notifications, Policy, Admin, Login } from './Manage'
import { assign, restoreExamples, probeRows } from './model'
import './studio.css'
import './monitoring.css'
import './workbench.css'

const pages = {
  brief: ['今日简报', Newspaper, Dashboard],
  projects: ['项目', Stack, Dashboard],
  assets: ['资源', Database, Resources],
  events: ['事件', Bell, Events],
  install: ['安装与集成', Plugs, Install],
  notices: ['通知中心', Gear, Notifications],
  policy: ['监控策略', Pulse, Policy],
  devices: ['服务器与设备', HardDrives, Devices],
  probes: ['外部探针', Globe, Probes],
  asset: ['资源详情', Database, Asset],
  members: ['成员权限', UsersThree, Admin],
  spaces: ['工作空间', Buildings, Admin],
  audit: ['操作记录', ListChecks, Admin],
  password: ['修改密码', Key, Admin],
  login: ['登录', UserCircle, Login],
}
const initial = new URLSearchParams(location.search)
const key =
  'pascal-studio-v1' +
  (initial.has('discover') ? '-discover' : '') +
  (initial.has('find') ? '-find' : '') +
  (initial.has('quick') ? '-quick' : '') +
  (initial.has('linked') ? (initial.has('failure') ? '-failure' : '-linked') : initial.has('bridge') ? '-bridge' : '') +
  (initial.has('envdemo') ? '-envdemo' : '') +
  (initial.has('empty') ? '-new' : initial.has('workbench') ? '-workbench' : initial.has('review') ? '-review' : '')
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (saved?.spaces?.length) {
      saved.spaces.forEach(restoreExamples)
      return saved
    }
  } catch {}
  const sample = initial.has('find')
    ? demoFindings()
    : initial.has('linked')
      ? sampleBridge(initial.has('failure'))
      : space('松果工作室', initial.has('empty') || initial.has('bridge'))
  if (!initial.has('linked') && !initial.has('bridge') && initial.has('envdemo') && !initial.has('empty')) {
    assign(
      sample.nodes.find((n) => n.id === 'cache'),
      ['agency/生产', 'agency/测试', 'thread/生产'],
    )
    sample.edges.push(['preview', 'cache'])
  }
  return { spaces: [sample], index: 0, role: '所有者' }
}
function route() {
  const q = new URLSearchParams(location.hash.slice(1) || location.search)
  const path = q.get('view') || 'brief'
  const view = path === 'overview' ? 'map' : path === 'time' ? 'incidents' : path
  return {
    view: Object.hasOwn(pages, view) || Object.hasOwn(tabs, view) ? view : 'brief',
    id: q.get('id') || q.get('project'),
    env: q.get('env') || '生产',
    cat: q.get('cat') === '服务器' ? '服务器与设备' : Object.hasOwn(groups, q.get('cat')) ? q.get('cat') : '全部资源',
    mode: q.get('mode'),
    focus: q.get('focus'),
    point: q.get('point'),
  }
}
const branchFor = (v) =>
  Object.hasOwn(tabs, v) || v === 'projects'
    ? 'projects'
    : ['assets', 'asset', 'devices', 'probes'].includes(v)
      ? 'assets'
      : v === 'install'
        ? 'install'
        : ''
export function Studio() {
  const [db, set] = useState(load),
    [r, jump] = useState(route),
    [query, search] = useState(''),
    [branch, expand] = useState(() => branchFor(r.view)),
    [mobile, drawer] = useState(false),
    [panel, pop] = useState(''),
    [message, toast] = useState('')
  const [showAll, toggleAll] = useState(false)
  const [night, theme] = useState(() => initial.has('night') || (!initial.has('light') && db.night))
  function toggleTheme() {
    const url = new URL(location.href)
    if (url.searchParams.has('night') || url.searchParams.has('light')) {
      url.searchParams.delete(night ? 'night' : 'light')
      url.searchParams.set(night ? 'light' : 'night', '')
      history.replaceState(history.state, '', url)
    }
    theme(!night)
  }
  const s = db.spaces[db.index],
    owner = db.role === '所有者',
    edit = db.role !== '只读成员',
    v = r.view
  const [title, , Screen] = pages[v] || ['项目', Stack, Project]
  const head = useRef(),
    input = useRef()
  function go(view, id = '', extra = {}) {
    const q = new URLSearchParams({ view, ...(id ? { id } : {}), ...extra })
    history.pushState(null, '', '#' + q)
    jump(route())
    expand(branchFor(view))
    drawer(false)
    pop('')
    search('')
    window.scrollTo(0, 0)
  }
  function change(label, fn) {
    if (!edit) return
    const next = structuredClone(s)
    fn(next)
    next.logs.unshift({ id: uid(), label, at: '09:42', role: db.role })
    set({ ...db, spaces: db.spaces.map((a) => (a.id === s.id ? next : a)) })
    toast(label)
  }
  const node = (id) => s.nodes.find((n) => n.id === id)
  const asset = (n) => {
    if (n.type === '外部探针') return go('probes', n.id)
    if (v === 'map') {
      const q = new URLSearchParams(location.hash.slice(1) || location.search)
      q.set('focus', n.id)
      history.replaceState(history.state, '', '#' + q)
    }
    go('asset', n.id, { cat: groupFor(n), ...(v === 'map' ? { mode: 'map', focus: r.id, env: r.env } : {}) })
  }
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify({ ...db, night }))
    } catch {
      toast('浏览器未允许保存，刷新后将还原示例。')
    }
  }, [db, night])
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => toast(''), 2400)
      return () => clearTimeout(t)
    }
  }, [message])
  useEffect(() => {
    document.querySelector('link[rel=icon]').href = logo
    function back() {
      jump(route())
      expand(branchFor(route().view))
      search('')
      pop('')
      drawer(false)
    }
    function outside(e) {
      if (!head.current?.contains(e.target)) pop('')
    }
    function keys(e) {
      if (e.key === 'Escape') {
        pop('')
        drawer(false)
        search('')
        input.current?.blur()
      }
      if (e.key === '/' && !e.target.closest('input,select,textarea,dialog') && input.current) {
        e.preventDefault()
        input.current.focus()
      }
    }
    window.addEventListener('popstate', back)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('popstate', back)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', keys)
    }
  }, [])
  const entry = (name, I, click, selected = false, end = null, key = name) => (
    <button key={key} title={name} aria-current={selected ? 'page' : undefined} onClick={click}>
      <I />
      <span>{name}</span>
      {end}
    </button>
  )
  const link = (id) => entry(...pages[id].slice(0, 2), () => go(id), v === id)
  const group = (id) => {
    const opened = branch === id
    const selected = branchFor(v) === id
    const [name, I] = pages[id]
    const p = s.projects.find((p) => p.id === r.id)
    const shortcuts =
      showAll || s.projects.length <= 6 ? s.projects : [...new Set([p, ...s.projects].filter(Boolean))].slice(0, 5)
    return (
      <div key={id}>
        <button
          className={selected ? 'parent' : ''}
          title={name}
          aria-label={name}
          aria-expanded={opened}
          onClick={() => (id === 'install' && v !== 'install' ? go('install') : expand(opened ? '' : id))}
        >
          <I />
          <span>{name}</span>
          {opened ? <CaretDown /> : <CaretRight />}
        </button>
        {opened && (
          <div className="leaves">
            {id === 'install' ? (
              <>
                {entry('连接来源', Plugs, () => go('install'), !['connected', 'results', 'scan'].includes(r.mode))}
                {entry(
                  '发现结果',
                  ListChecks,
                  () => go('install', '', { mode: 'results' }),
                  ['results', 'scan'].includes(r.mode),
                )}
                {entry(
                  '已连接来源',
                  HardDrives,
                  () => go('install', '', { mode: 'connected' }),
                  r.mode === 'connected',
                )}
              </>
            ) : id === 'projects' ? (
              <>
                {entry('全部项目', Stack, () => go('projects'), v === 'projects')}

                {shortcuts.map((a) =>
                  entry(a.name, Cube, () => go('map', a.id), Object.hasOwn(tabs, v) && r.id === a.id, null, a.id),
                )}
                {s.projects.length > 6 &&
                  entry(showAll ? '收起项目' : '展开其余 ' + (s.projects.length - 5) + ' 个', List, () =>
                    toggleAll(!showAll),
                  )}
              </>
            ) : (
              <>
                {Object.entries(groups).map(([name, types]) =>
                  entry(
                    name,
                    icons[types[0]] || Database,
                    () =>
                      go(name === '服务器与设备' ? 'devices' : name === '外部探针' ? 'probes' : 'assets', '', {
                        cat: name,
                      }),
                    v === 'devices'
                      ? name === '服务器与设备'
                      : v === 'probes'
                        ? name === '外部探针'
                        : ['asset', 'assets'].includes(v) && r.cat === name,
                    <small>
                      {
                        (name === '全部资源' || name === '外部探针' ? s.nodes.concat(probeRows(s)) : s.nodes).filter(
                          (n) => visible(n) && (!types.length || types.includes(n.type)),
                        ).length
                      }
                    </small>,
                  ),
                )}
              </>
            )}
          </div>
        )}
      </div>
    )
  }
  const profile = ['spaces', 'members', ...(edit ? ['audit'] : []), 'password']
  const matches = (t) => String(t).toLowerCase().includes(query.trim().toLowerCase())
  const results = [
    ...s.projects.filter((p) => matches(p.name)).map((p) => [p.name, '项目', () => go('map', p.id)]),
    ...s.nodes
      .concat(probeRows(s))
      .filter((n) => !n.pairing && matches(n.name + n.type + (n.provider || '')))
      .map((n) => [n.name, n.type, () => asset(n)]),
    ...Object.keys(pages)
      .filter(
        (k) =>
          matches(pages[k][0]) &&
          !['asset', 'login'].includes(k) &&
          (edit || !['install', 'audit', 'notices'].includes(k)),
      )
      .map((k) => [pages[k][0], '页面', () => go(k)]),
  ].slice(0, 8)
  function switchSpace(i) {
    set({ ...db, index: i })
    go('brief')
  }
  function addSpace(name) {
    set({ ...db, spaces: [...db.spaces, space(name, true)], index: db.spaces.length })
    go('brief')
  }
  const login = db.logout || v === 'login'
  const context = {
    s,
    r,
    go,
    asset,
    node,
    db,
    set,
    addSpace,
    switchSpace,
    change,
    toast,
    owner,
    edit,
    query: query.trim().toLowerCase(),
    night,
  }
  return (
    <Context.Provider value={context}>
      <div className={'app studio ' + (night ? 'dark ' : '') + (login ? 'signedOut' : '')}>
        <div className="mast" ref={head}>
          {!login && (
            <button className="drawerBtn" aria-label="打开菜单" onClick={() => drawer(true)}>
              <List />
            </button>
          )}
          <button className="brandLink" onClick={() => go('brief')}>
            <img width="34" height="34" alt="" src={logo} />
            <span>Pascal Monitor</span>
          </button>
          {!login ? (
            <>
              <div className="workspaceSelect">
                <Buildings />
                <select aria-label="切换工作空间" value={db.index} onChange={(e) => switchSpace(+e.target.value)}>
                  {db.spaces.map((a, i) => (
                    <option key={a.id} value={i}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className={'finder ' + (panel === 'search' ? 'open' : '')}>
                <button
                  aria-label="搜索"
                  onClick={() => {
                    pop('search')
                    requestAnimationFrame(() => input.current?.focus())
                  }}
                >
                  <MagnifyingGlass />
                </button>
                <input
                  ref={input}
                  placeholder={'搜索' + title}
                  aria-label="搜索项目、资源和功能"
                  value={query}
                  onChange={(e) => {
                    search(e.target.value)
                    pop('search')
                  }}
                  onFocus={() => pop('search')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') results[0]?.[2]()
                  }}
                />
                {query ? (
                  <button
                    aria-label="清空搜索"
                    onClick={() => {
                      search('')
                      pop('')
                    }}
                  >
                    <X />
                  </button>
                ) : (
                  <kbd>/</kbd>
                )}
                {panel === 'search' && query && (
                  <div className="drop">
                    {results.map(([label, type, click], i) => (
                      <button key={i} onClick={click}>
                        {label}
                        <small>{type}</small>
                      </button>
                    ))}
                    {!results.length && <p>没有匹配项</p>}
                  </div>
                )}
              </div>
              <button
                className="userButton"
                aria-label="账户与工作空间"
                aria-expanded={panel === 'user'}
                onClick={() => pop(panel === 'user' ? '' : 'user')}
              >
                <UserCircle />
                admin <small>{db.role}</small>
                <CaretDown />
              </button>
              {panel === 'user' && (
                <div className="drop accountBox">
                  {profile.map(link)}
                  {entry('原型演练', Flask, () => pop('demo'))}
                  {entry('退出登录', SignOut, () => {
                    set({ ...db, logout: true })
                    go('login')
                  })}
                </div>
              )}
            </>
          ) : (
            <button className="userButton" onClick={toggleTheme}>
              {night ? <Sun /> : <Moon />}
            </button>
          )}
        </div>
        {login ? (
          <Login />
        ) : (
          <>
            {mobile && <button className="veil" aria-label="关闭菜单" onClick={() => drawer(false)} />}
            <aside className={'rail ' + (mobile ? 'show' : '')}>
              <nav aria-label="主菜单">
                {link('brief')}
                {group('projects')}
                {group('assets')}
                {link('events')}
                {edit && group('install')}
              </nav>
              <div>
                {link('policy')}
                {edit && link('notices')}
                {entry(night ? '切换浅色' : '切换深色', night ? Sun : Moon, toggleTheme)}
              </div>
            </aside>
            <main className="room" key={[s.id, v, r.id, r.env, r.cat, r.mode, r.focus, r.point].join('/')}>
              {!edit && ['install', 'notices', 'audit'].includes(v) ? (
                <p>只读成员无法进行此操作。请联系工作空间管理员。</p>
              ) : (
                <Screen />
              )}
            </main>
            {panel === 'demo' && (
              <Modal title="原型演练" close={() => pop('')}>
                <p>所有操作只影响本地示例。可在资源详情模拟异常和恢复，不会连接主机或发送通知。</p>
                <Select
                  label="体验身份"
                  options={['所有者', '管理员', '只读成员']}
                  value={db.role}
                  onChange={(role) => {
                    set({ ...db, role })
                    go('brief')
                  }}
                />
                <div className="actions end">
                  <button className="outline" onClick={() => addSpace('新手体验 ' + db.spaces.length)}>
                    体验空工作空间
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      set({
                        ...db,
                        spaces: [...db.spaces, space('松果工作室 · 示例')],
                        index: db.spaces.length,
                        role: '所有者',
                      })
                      go('brief')
                    }}
                  >
                    新建示例副本
                  </button>
                </div>
              </Modal>
            )}
          </>
        )}
        {message && (
          <div className="toast" role="status">
            {message}
          </div>
        )}
      </div>
    </Context.Provider>
  )
}
