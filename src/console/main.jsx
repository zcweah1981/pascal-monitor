import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  ArrowsClockwise,
  Buildings,
  Copy,
  DesktopTower,
  Eye,
  EyeSlash,
  Stack,
  Database,
  HardDrives,
  CaretRight,
  Cube,
  CaretDown,
  Plugs,
  Key,
  List,
  ListChecks,
  MagnifyingGlass,
  Moon,
  Plus,
  ShieldCheck,
  SignOut,
  Sun,
  UsersThree,
  X,
  UserCircle,
  Pulse,
  Newspaper,
  Bell,
  WarningCircle,
  Gear,
  Globe,
} from '@phosphor-icons/react'
import { useTable } from '../prototype/Table.jsx'
import light from '../prototype/pascal-light.svg?inline'
import '../prototype/monitor.css'
import '../prototype/shell.css'
import './console.css'
import './focus.css'
import { CatalogPage, projectMenu } from './Catalog.jsx'
import { kinds, scanStatus } from './discovery.js'
import { remoteOrigin } from './install.js'
import { Install } from './Install.jsx'
import { BatchInstall, HostBatch } from './Fleet.jsx'
import { Device } from './Device.jsx'

const roles = { owner: '所有者', admin: '管理员', viewer: '只读成员' }
const states = { online: '在线', offline: '离线', paired: '等待心跳', pending: '待配对', revoked: '已撤销' }
const pages = {
  daily: ['今日简报', Newspaper],
  projects: ['项目', Stack],
  resources: ['资源', Database],
  events: ['事件', Bell],
  devices: ['设备管理', HardDrives],
  probes: ['外部探针', Globe],
  discovery: ['接入管理', Plugs],
  policy: ['监控策略', Pulse],
  notifications: ['通知中心', Gear],
  members: ['成员权限', UsersThree],
  spaces: ['工作空间', Buildings],
  audit: ['操作记录', ListChecks],
}
const actions = {
  ack: '确认告警',
  'project-create': '创建项目',
  'web-confirm': '接入网址',
  protocol: '修改网站协议',
  'job-create': '接入任务',
  'container-probes': '调整容器健康检查',
  'hosted-bind': '关联托管应用',
  'hosted-renew': '更新托管授权',
  'hosted-revoke': '断开托管应用',
  assertion: '修改网站断言',
  'scope-policy': '调整分级监控策略',
  'save-policy': '保存监控策略',
  'save-destination': '配置通知渠道',
  'remove-destination': '移除通知配置',
  mute: '设置告警静默',
  channel: '设置通知渠道',
  'test-channel': '试发通知',
  'task-preview': '申请维护预览',
  'task-confirm': '确认维护',
  'task-cancel': '取消维护',
  'task-checking': '读取影响',
  'task-previewed': '已预览',
  'task-approved': '已确认',
  'task-running': '开始执行',
  'task-completed': '维护完成',
  'task-uncertain': '待核对',
  'task-unchanged': '无需变更',
  'task-failed': '维护失败',
  'task-rejected': '主机拒绝',
  disconnect: 'Agent 卸载',
  confirm: '确认入库',
  'environment-pair': '关联测试环境',
  'environment-unpair': '解除环境关联',
  rescan: '请求只读复扫',
  'resource-archive': '归档资源',
  'resource-remove': '移除资源',
  'resource-reactivate': '重新纳管资源',
  'project-rename': '项目改名',
  'project-merge': '合并项目',
  'project-release-hosts': '转为独立主机',
  create: '创建工作空间',
  rename: '重命名',
  invite: '邀请成员',
  cancel: '取消邀请',
  remove: '移除成员',
  role: '修改角色',
  pair: '添加设备',
  'pair-hosts': '批量添加设备',
  'profile-hosts': '设置分组和标签',
  'probe-invite': '添加外部探针',
  'probe-revoke': '撤销外部探针',
  share: '共享资源',
  unshare: '解除共享',
  link: '添加项目依赖',
  unlink: '移除项目依赖',
  rotate: '重新配对',
  revoke: '撤销设备',
  'clear-discovery': '清除发现历史',
  'delete-device': '永久删除设备',
  'cancel-pair': '取消配对',
  password: '修改密码',
  'owner-code': '签发所有者激活码',
  login: '接受邀请',
}
const errors = {
  400: '请检查账号、密码或名称格式。',
  401: '请核对账号、密码及激活码或邀请码是否正确且有效。',
  403: '你没有此操作的权限。',
  409: '记录已存在或状态已变化，请刷新后重试。',
  429: '尝试次数过多，请稍后再试。',
}
const date = (n) => (n ? new Date(n * 1000).toLocaleString('zh-CN', { hour12: false }) : '—')

async function request(action, body = {}) {
  const r = await fetch('/api/console/v1/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Pascal': 'console' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw Object.assign(new Error(errors[r.status] || '服务暂时不可用，请重试。'), { status: r.status })
  return r.json()
}

function Network({ mark }) {
  return (
    <div className="network" aria-hidden="true">
      <svg viewBox="0 0 440 230" fill="none">
        <g stroke="currentColor" strokeWidth="1.5">
          <path d="M50 50H108Q128 50 128 70V95Q128 115 148 115H292Q312 115 312 95V70Q312 50 332 50H390" />
          <path d="M50 180H108Q128 180 128 160V135Q128 115 148 115M292 115Q312 115 312 135V160Q312 180 332 180H390" />
          <circle cx="220" cy="115" r="72" strokeDasharray="3 6" />
        </g>
        {[
          [128, 84],
          [312, 144],
          [155, 115],
          [284, 115],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="4" fill="var(--accent)" />
        ))}
      </svg>
      {[HardDrives, UsersThree, ShieldCheck, Pulse].map((Icon, i) => (
        <span key={i}>
          <Icon />
        </span>
      ))}
      <b>
        <img src={mark} alt="" />
      </b>
    </div>
  )
}

function Password({ label = '密码', name = 'password', fresh = false }) {
  const [show, set] = useState(false)
  return (
    <label>
      {label}
      <span className="pass">
        <input
          type={show ? 'text' : 'password'}
          name={name}
          required
          minLength={12}
          maxLength={256}
          autoComplete={fresh ? 'new-password' : 'current-password'}
          placeholder={fresh ? '至少 12 个字符' : '请输入密码'}
        />
        <button type="button" onClick={() => set(!show)} aria-label={show ? '隐藏密码' : '显示密码'}>
          {show ? <EyeSlash /> : <Eye />}
        </button>
      </span>
    </label>
  )
}

function AccountName() {
  return (
    <label>
      账号
      <input
        required
        autoComplete="username"
        placeholder="请输入账号"
        name="name"
        pattern="[a-z0-9][a-z0-9_.\-]{2,39}"
        title="3 至 40 位小写字母、数字、点、下划线或短横线，以字母或数字开头"
      />
    </label>
  )
}

function Login({ mark, run, busy, error }) {
  const [join, set] = useState(false)
  return (
    <main className="loginPage">
      <div className="loginGrid">
        <section className="art">
          <Network mark={mark} />
          <h2>看清每个项目是否正常</h2>
          <p>从一个网址或一台服务器开始，发现故障、查看影响、接收恢复通知。</p>
        </section>
        <form
          className="fields"
          onSubmit={(e) => {
            e.preventDefault()
            run('login', Object.fromEntries(new FormData(e.currentTarget)))
          }}
        >
          <h1>{join ? '激活账号或加入空间' : '登录控制台'}</h1>
          <div className="tabs">
            {['密码登录', '首次激活或加入空间'].map((label, i) => (
              <button type="button" key={label} className={join === !!i ? 'chosen' : ''} onClick={() => set(!!i)}>
                {label}
              </button>
            ))}
          </div>
          <AccountName />
          {join && (
            <label>
              邀请码或激活码
              <input
                name="code"
                type="password"
                autoComplete="off"
                required
                minLength={64}
                maxLength={64}
                placeholder="请输入一次性代码"
              />
            </label>
          )}
          <Password fresh={join} label={join ? '新账号设置密码，已有账号输入原密码' : '密码'} />
          {error && (
            <div role="alert" className="red">
              {error}
            </div>
          )}
          <button className="primary" disabled={busy}>
            {join ? '激活或加入' : '登录'} <ArrowRight />
          </button>
          <small>
            <ShieldCheck /> {join ? '自行部署请使用首次激活码。受邀成员请填写管理员提供的邀请码。' : '仅限已授权的工作空间成员登录'}
          </small>
        </form>
      </div>
    </main>
  )
}

function Modal({ close, children, side }) {
  const ref = useRef()
  useEffect(() => {
    ref.current.showModal()
  }, [])
  return (
    <dialog className={side ? "box accessDrawer" : "box"} ref={ref} onCancel={close}>
      <button className="dismiss" type="button" aria-label="关闭" onClick={close}>
        <X />
      </button>
      {children}
    </dialog>
  )
}

function Form({ item, data, close, run, busy, error, discover }) {
  const { action, name, host, role, code } = item
  const [copied, set] = useState('')
  if (item.pairs)
    return <Modal close={close}><BatchInstall pairs={item.pairs} {...{ data, close, error }} /></Modal>
  if (action === 'pair-hosts' || action === 'profile-hosts')
    return <Modal close={close}><HostBatch {...{ item, data, close, busy, error, run }} /></Modal>
  if (action === 'device')
    return (
      <Modal close={close}>
        <Device host={host} space={data.Space} request={request} date={date} />
      </Modal>
    )
  if (host && (code || action === 'maintenance'))
    return (
      <Modal side close={close}>
        <Install assistant={item.assistant} host={host} code={code} discovery={discover} />
      </Modal>
    )
  if (code)
    return (
      <Modal close={close}>
        <div className="fields">
          <h2>成员邀请码</h2>
          <div>{name} · 24 小时内有效，仅可使用一次。</div>
          <code>{code}</code>
          <small>请将账号和邀请码私下交给受邀成员，在登录页选择「首次激活或加入空间」。关闭后无法再次查看。</small>
          <button
            className="primary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code)
                set('已复制')
              } catch {
                set('请手动复制')
              }
            }}
          >
            <Copy />
            {copied || '复制代码'}
          </button>
        </div>
      </Modal>
    )
  const confirm = {
    remove: '移除后，该成员将失去本空间的访问权限。',
    revoke: '撤销后立即停止接收心跳和采集数据，配对码失效。设备自动归档至「已撤销」，正式资源和历史记录保留。',
    'clear-discovery': '永久清除全部发现快照和复扫记录，保留已撤销设备及操作记录。',
    'delete-device': '永久删除设备、分组标签及全部发现快照，保留操作记录。',
    rotate: '旧配对码将失效。新设备配对成功后，原凭据停止工作。',
    cancel: '此邀请码将立即失效。',
    'cancel-pair': '未使用的配对码将失效，已连接设备不受影响。',
  }
  return (
    <Modal side={action === 'pair' || action === 'rotate'} close={close}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          run(action, { space: data.Space, name, host, revision: item.history?.Revision, target: item.history?.HistoryKey, ...Object.fromEntries(new FormData(e.currentTarget)) })
        }}
      >
        <h2>{actions[action]}</h2>
        {(name || host) && <strong>{name || host}</strong>}
        {confirm[action] && <p>{confirm[action]}</p>}
        {item.history && <p>涉及 {item.history.Revision} 版快照。仅允许清理未纳管且无任务历史的设备，操作不可撤销。</p>}
        {['rename', 'create'].includes(action) && (
          <label>
            工作空间名称
            <input required name="title" maxLength={48} defaultValue={item.title} />
          </label>
        )}
        {action === 'invite' && (
          <>
            <AccountName />
            <small>3 至 40 位小写字母、数字、点、下划线或短横线。</small>
          </>
        )}
        {['invite', 'role'].includes(action) && (
          <label>
            角色
            <select name="role" defaultValue={role || 'viewer'}>
              <option value="viewer">只读成员</option>
              {data.Role === 'owner' && <option value="admin">管理员</option>}
            </select>
          </label>
        )}
        {action === 'pair' && (
          <>
            <label>
              {item.assistant ? '为智能体生成说明 · 主机标识' : '生成手动安装命令 · 主机标识'}
              <input
                name="host"
                placeholder="例如 orion-01"
                required
                pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]{0,127}"
              />
            </label>
            <small>{remoteOrigin(location.origin) ? '需与 Agent 配对时使用的主机标识一致。' : '当前地址仅支持手动配对。跨主机安装请先从目标主机可访问且证书受信任的 HTTPS 地址登录。'}</small>
          </>
        )}
        {action === 'password' && (
          <>
            <Password label="当前密码" />
            <Password label="新密码" name="newPassword" fresh />
            <small>修改后，其他设备上的登录会话将失效。</small>
          </>
        )}
        {error && (
          <div className="red" role="alert">
            {error}
          </div>
        )}
        <div className="row">
          <button type="button" onClick={close}>
            取消
          </button>
          <button disabled={busy} className="primary">
            {confirm[action] ? '确认' + actions[action] : '确定'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function Records({ data, page, query, open, switchTo, mark, discover, go, rescan, busy }) {
  const [filter, set] = useState('')
  const [secondary, setSecondary] = useState('')
  const [group, setGroup] = useState('')
  const [tag, setTag] = useState('')
  const [result, setResult] = useState('')
  const [checked, check] = useState([])
  const fleet = page === 'devices'
  const owner = data.Role === 'owner',
    edit = owner || data.Role === 'admin'
  const act = (action, item, text = actions[action]) => (
    <button onClick={() => open({ action, ...item })}>{text}</button>
  )
  const history = filter === states.revoked
  const archived = (d) => d.State === 'revoked' && !d.Expires
  const list = {
    devices: {
      columns: ['设备', '状态', '分组与标签', '监控 / 资源', '最后心跳', '最近快照'],
      rows: (data.Devices || []).filter((d) => history === archived(d)),
      values: (d) => [d.Host, states[d.State === 'revoked' && d.Expires ? 'pending' : d.State], [d.Group || '未分组', ...d.Tags].join(' · '),
        d.Monitored + ' / ' + d.Resources, date(d.Heartbeat), date(d.Received)],
      buttons: (d) =>
        edit && (
          <>
            {owner && archived(d) && !d.HistoryKey && <small>有关联资源或历史任务，保留记录</small>}
            {owner && d.HistoryKey && !d.Resources && <>
              {!!d.Revision && act('clear-discovery', { host: d.Host, history: d })}
              {act('delete-device', { host: d.Host, history: d })}
            </>}
            {!['pending','revoked'].includes(d.State) && act('maintenance', { host: d.Host }, '管理 Agent')}
            <details key={d.Host}>
              <summary>配对与撤销</summary>
              {act('rotate', { host: d.Host }, '重新配对')}
              {!!d.Expires && act('cancel-pair', { host: d.Host })}
              {!['pending', 'revoked'].includes(d.State) && act('revoke', { host: d.Host }, '撤销')}
            </details>
          </>
        ),
    },
    members: {
      columns: ['成员账号', '角色', '状态', '邀请到期'],
      rows: data.Members,
      values: (m) => [m.Name, roles[m.Role], m.Expires ? '待加入' : '已加入', date(m.Expires)],
      buttons: (m) =>
        edit &&
        m.Name !== data.User &&
        m.Role !== 'owner' &&
        (owner || m.Role === 'viewer') &&
        (m.Expires ? (
          act('cancel', { name: m.Name })
        ) : (
          <>
            {owner && act('role', { name: m.Name, role: m.Role })}
            {act('remove', { name: m.Name }, '移除')}
          </>
        )),
    },
    spaces: {
      columns: ['工作空间', '我的角色', '空间状态'],
      rows: data.Spaces,
      values: (w) => [w.Title, roles[w.Role], w.ID === data.Space ? '当前空间' : '可切换'],
      buttons: (w) =>
        w.ID === data.Space ? (
          owner && act('rename', { title: w.Title })
        ) : (
          <button onClick={() => switchTo(w.ID)}>切换</button>
        ),
    },
    audit: {
      columns: ['操作时间', '操作类型', '操作人', '对象'],
      rows: data.Audit,
      values: (a) => [
        date(a.At),
        actions[a.Action] || a.Action,
        a.Actor,
        a.Target.replace(/ · (admin|viewer)$/, (_, r) => ' · ' + roles[r]),
      ],
    },
  }[page]
  const rows = list.rows || []
  const choices = fleet ? Object.values(states) : [...new Set(rows.map((x) => list.values(x)[1]))]
  const shown = rows.filter(
    (x) =>
      (!group || (x.Group || '-') === group) &&
      (!tag || x.Tags.includes(tag)) &&
      (!result || scanStatus(x) === result) &&
      (!filter || list.values(x)[1] === filter) &&
      (!secondary || list.values(x)[2] === secondary) &&
      [...list.values(x), fleet ? scanStatus(x) : ''].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const table = useTable(shown, list.columns, list.values, [filter, secondary, group, tag, result, query].join('|'))
  const selected = shown.filter((d) => checked.includes(d.Host))
  const online = selected.filter((d) => d.State === 'online' && d.Rescan !== 'pending')
  const ops = list.buttons && (edit || page === 'spaces' || page === 'devices')
  return (
    <>
      {page === 'devices' && (
        <section className="metrics">
          {[
            ['当前设备', null, HardDrives],
            ['在线', 'online', Pulse],
            ['离线', 'offline', DesktopTower],
            ['待配对', 'pending', Key],
          ].map(([label, state, Icon]) => (
            <button
              key={label}
              className={state && filter === states[state] ? 'on' : ''}
              onClick={() => set(states[state] || '')}
            >
              <Icon />
              <span>{label}</span>
              <b>{(data.Devices || []).filter(d => !archived(d) && (!state || d.State === state || (state === 'pending' && d.State === 'revoked'))).length}</b>
            </button>
          ))}
        </section>
      )}
      <div className="between recordTools">
        {fleet && (data.Devices || []).some(archived) && <button className="border" onClick={() => {
          set(history ? '' : states.revoked)
          setGroup(''); setTag(''); setResult(''); check([])
        }}>{history ? '返回当前设备' : '已撤销 · ' + data.Devices.filter(archived).length}</button>}
        <div className="row">
          <select aria-label="筛选" value={filter} onChange={(e) => set(e.target.value)}>
            <option value="">{fleet ? '当前设备' : '全部' + list.columns[1]}</option>
            {[...new Set([...choices, ...(filter ? [filter] : [])])].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          {!fleet && (
            <select aria-label={'筛选' + list.columns[2]} value={secondary} onChange={(e) => setSecondary(e.target.value)}>
              <option value="">全部{list.columns[2]}</option>
              {[...new Set(rows.map((x) => list.values(x)[2]).concat(secondary))].filter(Boolean).map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          )}
          {fleet && (
            <>
              <select aria-label="筛选分组" value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">全部分组</option>
                <option value="-">未分组</option>
                {[...new Set(rows.map((d) => d.Group).concat(group))].filter((g) => g && g !== '-').sort().map((g) => <option key={g}>{g}</option>)}
              </select>
              <select aria-label="筛选标签" value={tag} onChange={(e) => setTag(e.target.value)}>
                <option value="">全部标签</option>
                {[...new Set(rows.flatMap((d) => d.Tags).concat(tag))].filter(Boolean).sort().map((v) => <option key={v}>{v}</option>)}
              </select>
              <select aria-label="筛选复扫状态" value={result} onChange={(e) => setResult(e.target.value)}>
                <option value="">全部复扫状态</option>
                {[...new Set(rows.map(scanStatus).concat(result))].filter(Boolean).map((v) => <option key={v}>{v}</option>)}
              </select>
              {edit && selected.length > 0 && (
                <>
                  <button className="border" onClick={() => open({ action: 'profile-hosts', selected })}>设置分组和标签 · {selected.length}</button>
                  <button className="border" disabled={busy || !online.length} onClick={() => rescan(online.map((d) => d.Host))}>
                    复扫在线设备 · {online.length}
                  </button>
                  <button onClick={() => check([])}>清除选择</button>
                </>
              )}
            </>
          )}
          <small>{shown.length} 条记录</small>
        </div>
        {table.sortMenu}
      </div>
      {shown.length ? (
        <>
          <div className={'records' + (fleet ? ' fleetRecords' : '')}>
            <table>
              <thead>
                <tr>
                  {table.headers}
                  {ops && <th>操作</th>}
                </tr>
              </thead>
              <tbody>
                {table.items.map((x, i) => (
                  <tr key={i}>
                    {list.values(x).map((v, j) => (
                      <td key={j} data-field={list.columns[j]}>
                        {fleet && j === 0 && edit ? (
                          <label className="row">
                            <input type="checkbox" aria-label={'选择 ' + x.Host} checked={checked.includes(x.Host)}
                              disabled={selected.length >= 20 && !checked.includes(x.Host)}
                              onChange={(e) => check(e.target.checked ? [...selected.map((d) => d.Host), x.Host] : checked.filter((h) => h !== x.Host))} />
                            {v}
                          </label>
                        ) : fleet && j === 2 ? (
                          <div>{x.Group || '未分组'}<small>{x.Tags.join(' · ')}</small></div>
                        ) : fleet && j === 3 && x.Resources ? (
                          <button aria-label={'查看 ' + x.Host + ' 的资源'} onClick={() => go('resources', x.Host)}>{v}</button>
                        ) : j === 1 && x.State ? (
                          <span
                            className={
                              'tag ' + (x.State === 'online' ? 'good' : x.State === 'offline' ? 'red' : 'unknown')
                            }
                          >
                            {v}
                          </span>
                        ) : (
                          v
                        )}
                        {!j && x.Expires && x.Host ? <small>配对码有效至 {date(x.Expires)}</small> : null}
                        {fleet && j === 5 && x.Revision > 0 && <small>第 {x.Revision} 版</small>}
                        {fleet && j === 5 && x.State !== 'revoked' && scanStatus(x) && <small>{scanStatus(x)}</small>}
                      </td>
                    ))}
                    {ops && (
                      <td>
                        <div className="row">
                          {page === 'devices' &&
                            x.State !== 'pending' &&
                            act('device', { host: x.Host }, '设备详情')}
                          {fleet && !!x.Revision && !x.Expires && <button onClick={() => go('discovery', x.Host)}>{archived(x) ? '查看历史快照' : '查看发现'}</button>}
                          {list.buttons(x)}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {table.pager}
        </>
      ) : (
        <div className="empty">
          {!rows.length && page === 'devices' && <Network mark={mark} />}
          <h3>{query || filter || secondary || group || tag || result ? '没有匹配的记录' : page === 'devices' ? '还没有接入设备' : '暂无记录'}</h3>
          {!rows.length && fleet && !history && (
            <p>
              {edit
                ? '添加设备并生成配对码，Agent 连接后可在这里查看心跳和快照。'
                : '管理员接入设备后，你可以在这里查看设备状态。'}
            </p>
          )}
        </div>
      )}
    </>
  )
}

import { currentCatalog } from './projectHealth.js'
import { resourceGroups } from './resourceGroups.js'
import { consoleLink } from './briefing.js'

function QuickFind({space,request,open,notifications,manage}) {
  const [q,set]=useState('')
  const [result,load]=useState()
  useEffect(()=>{
    let current=true
    request('catalog',{space,operation:notifications?'':'daily'}).then(r=>{if(current)load(currentCatalog(r.Catalog))}).catch(()=>{if(current)load(null)})
    return ()=>{current=false}
  },[space,request,notifications])
  const [receipts,record]=useState({})
  useEffect(()=>{
    if (!notifications || !manage || !result) return
    let live=true
    const recent=[...(result.events || [])].sort((a,b)=>(b.Ended||b.Opened)-(a.Ended||a.Opened)).slice(0,5)
    async function delivery() {
      for(const e of recent) {
        if(!live) return
        const r=await request('notifications',{space,operation:'incident',target:e.ID}).catch(()=>null)
        const last=r?.Notify.Log?.[0]
        if(live && last) record(old=>({...old,[e.ID]:last.Receipt?'接收端已回执':({sent:'渠道已接受',pending:'等待投递',failed:'投递失败',sending:'投递中'})[last.Status] || '待核对'}))
      }
    }
    delivery()
    return ()=>{live=false}
  },[notifications,manage,space,result,request])
  if (notifications) {
    const events=(result?.events || []).slice().sort((a,b)=>(b.Ended||b.Opened)-(a.Ended||a.Opened))
    const platforms=manage ? (result?.hosted || []).filter(a=>a.Issue) : []
    const notices=events.filter(e=>!e.Ended).concat(events.filter(e=>e.Ended).slice(0,5))
    return <div className="fields"><h2>通知</h2>
      {!result ? <p>{result===null?'通知读取失败':'正在读取通知…'}</p> : !notices.length && !platforms.length && <p>暂无通知</p>}
      {platforms.map(a=><button key={a.ID} className="between item" onClick={()=>open('discovery','@sources')}>
        <b>{a.Snapshot.Alias || a.Snapshot.Name}</b><span className="warn">授权需核对 <CaretRight/></span>
      </button>)}
      {notices.map(e=><button key={e.ID} className="between item" onClick={()=>open('events',e.ID)}>
        <span><b>{e.Message}</b><small>{result.resources.find(n=>n.key===e.Key)?.name} · {new Date((e.Ended || e.Opened)*1000).toLocaleString()}{manage && receipts[e.ID] && ' · 同组通知'+receipts[e.ID]}</small></span>
        <span>{e.Phase==='resolved'?'已恢复':e.Phase==='disabled'?'已停用':e.Phase==='ack'?'已确认':'处理中'} <CaretRight/></span>
      </button>)}
      <button onClick={()=>open('events','')}>查看全部事件</button>
    </div>
  }
  const term=q.toLowerCase().trim()
  const projects=result?.projects.filter(p=>p.title.toLowerCase().includes(term)) || []
  const assets=result?.resources.filter(n=>[n.name,n.host,...n.projects].join(' ').toLowerCase().includes(term)) || []
  return <div className="fields">
    <input autoFocus type="text" aria-label="搜索项目或资源" placeholder="搜索项目或资源" value={q} onChange={e=>set(e.target.value)}/>
    {!result?<small>{result===null?'目录读取失败':'正在搜索…'}</small>:!projects.length && !assets.length && <p>没有匹配的项目或资源</p>}
    {!!projects.length && <h3>项目</h3>}
    {projects.map(p=><button className="between" key={p.id} onClick={()=>open('projects',p.id)}>{p.title}<CaretRight/></button>)}
    {!!assets.length && <h3>资源</h3>}
    {assets.map(n=><button className="between" key={n.key} onClick={()=>open('resources',n.key)}>{n.name} <small>{kinds[n.kind]} · {n.host || n.projects.join('、')}</small></button>)}
  </div>
}

function App() {
  const [night, toggle] = useState(() => localStorage.getItem('pm-theme') === 'dark')
  const [data, set] = useState()
  const [page, navigate] = useState('daily')
  const [query, search] = useState('')
  const [finding,find] = useState(false)
  const [modal, open] = useState(null)
  const [drawer, expand] = useState(false)
  const [branch, unfold] = useState('')
  const workbench = useRef({})
  useEffect(()=>{
    function focusSearch(e) {
      if (e.key!=='/' || e.ctrlKey || e.altKey || e.metaKey || e.target.closest('input,textarea,select,dialog,[contenteditable]')) return
      e.preventDefault()
      if (document.querySelector('.globalSearch')) find(true)
    }
    window.addEventListener('keydown',focusSearch)
    return ()=>window.removeEventListener('keydown',focusSearch)
  },[])
  const profile = useRef(null)
  const [counts,setPending] = useState(null)
  const pending=counts && counts.space===data?.Space && data?.Role!=='viewer' ? counts : null
  const [shortcuts, setShortcuts] = useState([])
  useEffect(() => {
    if (branch !== 'projects' || page === 'projects' || !data?.Space) return
    let active = true
    request('catalog', { space: data.Space, operation: 'daily' })
      .then(({ Catalog }) => { if (active) setShortcuts(projectMenu(Catalog)) })
      .catch(() => { if (active) setShortcuts([]) })
    return () => { active = false }
  }, [branch, page, data?.Space])
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const epoch = useRef(0)
  const mark = light
  const [target, focusHost] = useState('')
  function discover(host) {
    go('discovery', '@agent/' + host)
    refresh(data.Space)
  }
  const [sourceNotice, setSourceNotice] = useState('')
  function go(p, focus = '', record = true, notice = '', space = data?.Space) {
    const returning = p==='daily' && page==='projects' && workbench.current.space===space && workbench.current.fromDaily
    const returnEpisode = returning ? workbench.current.originEvent : ''
    const dailyStage = returning || (page==='daily' && p==='projects' && data?.Space===space) ? workbench.current.dailyStage : null
    if (p!=='projects' || !focus || /^@(impact|metric)\//.test(focus) || workbench.current.space!==data?.Space)
      workbench.current={space:data?.Space,episode:record?.episode,returnEpisode,dailyStage}
    if (!record && p==='projects' && space && history.state?.workbench?.space===space)
      workbench.current={...history.state.workbench}
    if (record && p==='projects' && focus && page!=='projects') Object.assign(workbench.current,{fromDaily:page==='daily',originEvent:page==='daily'?record?.episode:undefined})
    setSourceNotice(notice)
    if (record) {
      const hash = data?.Space && focus && ['projects', 'resources', 'events', 'notifications', 'discovery'].includes(p)
        ? '#' + new URLSearchParams({ space: data.Space, page: p, id: focus })
        : data?.Space && p !== 'daily' && !focus
          ? '#' + new URLSearchParams({ space: data.Space, page: p, view: 'list' }) : ''
      if (location.hash !== hash) history.pushState(null, '', location.pathname + location.search + hash)
    }
    profile.current?.hidePopover()
    if (p !== 'projects') setShortcuts([])
    unfold(window.matchMedia('(min-width: 1101px)').matches ? (['projects','discovery','resources'].includes(p) ? p : '') : '')
    focusHost(focus)
    navigate(p)
    search('')
    expand(false)
    warn('')
    open(null)
  }
  function reset() {
    epoch.current++
    set(null)
    history.replaceState(null, '', location.pathname)
    go('daily', '', false)
    sessionStorage.removeItem('pm-space')
  }
  async function refresh(space, quiet = false, restore = false) {
    const n = ++epoch.current
    try {
      const o = await request('overview', { space })
      if (n !== epoch.current) return
      if (o.Space) sessionStorage.setItem('pm-space', o.Space)
      if (restore) {
        const route = consoleLink(location.hash, o.Space, o.Role)
        go(route.page, route.focus, false, '', o.Space)
        if (route.page === 'daily' && location.hash) history.replaceState(null, '', location.pathname)
      }
      set(o)
      warn('')
      if (o.Role === 'viewer') open((m) => m?.pairs || m?.code || m?.action === 'pair-hosts' || m?.action === 'profile-hosts' ? null : m)
      if (o.Role === 'viewer' && ['audit', 'policy', 'notifications'].includes(page)) go('daily')
    } catch (e) {
      if (n !== epoch.current) return
      if (e.status === 403 && space) {
        open(null)
        go('daily')
        return refresh('')
      }
      if (e.status === 401) {
        reset()
        return
      }
      if (!quiet || data) warn(e.status ? e.message : '连接失败，请刷新重试。')
    }
  }
  useEffect(() => {
    if (document.documentElement.hasAttribute('data-guest')) reset()
    else refresh(sessionStorage.getItem('pm-space') || '', false, true)
  }, [])
  useEffect(() => {
    function restore() {
      const route = consoleLink(location.hash, data?.Space, data?.Role)
      go(route.page, route.focus, false)
      if (route.page === 'daily' && location.hash) history.replaceState(null, '', location.pathname)
    }
    window.addEventListener('hashchange', restore)
    return () => window.removeEventListener('hashchange', restore)
  }, [data?.Space, data?.Role])
  useEffect(() => {
    const pairing = modal?.code && modal.host
    if (!data || (modal && !pairing && !modal.pairs) || busy) return
    if (pairing) {
      const device = data.Devices?.find((d) => d.Host === pairing)
      if (device?.State === 'online' && !device.Expires && device.Received > modal.previous) {
        discover(pairing)
        return
      }
    }
    const t = setInterval(() => refresh(data.Space, true), pairing || modal?.pairs ? 4000 : 15000)
    return () => clearInterval(t)
  }, [data, modal, busy, page])
  async function run(action, body) {
    if (busy) return
    lock(true)
    warn('')
    epoch.current++
    try {
      const o = await request(action, body)
      if (action === 'logout') {
        reset()
        return
      }
      if (action === 'login') {
        go('daily')
        if (o.User) {
          if (o.Space) sessionStorage.setItem('pm-space', o.Space)
          open(null)
          set(o)
          return
        }
      }
      open(
        o.Pairs ? { pairs: o.Pairs } : o.Code
          ? {
              code: o.Code, assistant: modal?.assistant,
              host: body.host,
              name: body.name,
              previous: data?.Devices?.find((d) => d.Host === body.host)?.Received || 0,
            }
          : null,
      )
      await refresh(o.Space || data?.Space || '')
    } catch (e) {
      if (e.status === 401 && action !== 'login' && action !== 'password') reset()
      warn(action === 'rescan' && e.status === 409
        ? '设备状态已变化，本批次未提交。请刷新后选择在线设备。'
        : e.status ? e.message : '请求未完成，请核对最新状态。')
    } finally {
      lock(false)
    }
  }
  const rescan = (hosts) => run('rescan', { space: data.Space, hosts })
  const theme = (
    <button
      aria-label={night ? '切换浅色' : '切换深色'}
      onClick={() => {
        localStorage.setItem('pm-theme', night ? 'light' : 'dark')
        toggle(!night)
      }}
    >
      {night ? <Sun /> : <Moon />}
      <span>{night ? '切换浅色' : '切换深色'}</span>
    </button>
  )
  const change = (id) => {
    go('daily')
    refresh(id)
  }
  const show = (item) => {
    warn('')
    open(item)
    expand(false)
  }
  const ready = !!data?.Role
  const manage = data?.Role !== 'viewer'
  function link(id, label = pages[id][0], focus = '', Icon = pages[id][1]) {
    const section = target === '@website' ? '@manual' : ['@sources', '@manual'].includes(target) ? target : ''
    const selected = page === 'devices' && focus === '@group/host' ||
      page === id && (id === 'discovery' ? section === focus :
        id === 'projects' ? !target : id !== 'resources' || (focus ? target === focus : !target.startsWith('@group/')))
    return (
      <button key={id + focus} title={label} aria-label={label} aria-current={selected ? 'page' : undefined}
        className={selected ? 'on' : ''} onClick={() => go(id, id==='discovery' && manage && !focus ? '@pending' : focus)}>
        <Icon /><span>{label}</span>
        {id==='discovery' && !!(focus==='@sources'?pending?.cloud:!focus && pending?.agent) && <b className="pendingDot">{focus==='@sources'?pending.cloud:pending.agent}</b>}
      </button>
    )
  }
  function group(id, children) {
    const [label, Icon] = pages[id]
    const opened = branch === id
    return (
      <div className="navBranch">
        <button title={label} aria-label={label} aria-expanded={opened}
          className={children.includes(page) ? 'branchActive' : ''}
          onClick={() => unfold(opened ? '' : id)}>
          <Icon /><span>{label}</span><CaretRight className="navArrow" />
        </button>
        {opened && <div className="navLeaves">
          {id === 'discovery' ? <>
            {link(id, manage ? 'Agent 接入' : '发现结果')}
            {manage && link(id, '外部平台', '@sources', Stack)}
            {manage && link(id, '手动接入', '@manual', Globe)}
          </> : link(id, '全部' + label)}
          {id === 'resources' && Object.entries(resourceGroups).map(([key, [name]]) =>
            link('resources', name, '@group/' + key, {
              domain: Globe, certificate: ShieldCheck, site: Pulse, host: DesktopTower,
              proxy: Stack, service: Pulse, cache: Database, container: Cube, platform: Stack, database: Database, job: ListChecks,
            }[key]))}
          {children.slice(1).filter(child => child !== 'devices').map(child => link(child))}
          {id === 'projects' && shortcuts.map(p => (
            <button key={p.id} className={page === 'projects' && target === p.id ? 'on' : ''} title={p.title} aria-label={'打开项目 ' + p.title} onClick={() => go('projects', p.id)}>
              <Cube /><span>{p.title}</span>
              {p.state!=='正常' && <span className={['异常','外部异常'].includes(p.state)?'red':'warn'} title={p.state}><WarningCircle/></span>}
            </button>
          ))}
        </div>}
      </div>
    )
  }
  const nav = (
    <aside className={'sidebar' + (branch ? ' floating' : '')}
      onKeyDown={e => { if (e.key === 'Escape') unfold('') }}>
      <nav aria-label="主菜单">
        {link('daily')}
        {group('projects', ['projects'])}
        {group('resources', ['resources', 'devices', 'probes'])}
        {group('discovery', ['discovery'])}
      </nav>
      <div className="sideActions">
        {manage && link('policy')}
        {manage && link('notifications')}
        {theme}
      </div>
    </aside>
  )
  const add = { devices: 'pair', members: 'invite', spaces: 'create' }[page]
  const space = data?.Spaces?.find((w) => w.ID === data.Space)
  return (
    <div className={'app live' + (night ? ' dark' : '') + (!ready ? ' platformOnly' : '')}>
      <header className="globalBar">
        {ready && (
          <button aria-label="打开菜单" className="drawerTrigger" onClick={() => expand(true)}>
            <List />
          </button>
        )}
        <button className="homeLink" onClick={() => go('daily')}>
          <img src={mark} width="35" height="35" alt="" />
          <span>Pascal Monitor</span>
        </button>
        {ready && (
          <>
            <div className="spaceName">
              <Buildings />
              <select aria-label="当前工作空间" value={data.Space} onChange={(e) => change(e.target.value)}>
                {data.Spaces.map((w) => (
                  <option key={w.ID} value={w.ID}>
                    {w.Title}
                  </option>
                ))}
              </select>
            </div>
            {finding && <Modal close={()=>find(false)}><QuickFind manage={manage} notifications={finding==='notifications'} key={data.Space} space={data.Space} request={request} open={(page,key)=>{find(false);go(page,key)}}/></Modal>}
            <label className="globalSearch">
              <MagnifyingGlass />
              <input
                aria-label="搜索"
                placeholder="搜索项目或资源"
                onClick={()=>find(true)}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            <kbd>/</kbd></label>
          </>
        )}
        <div className="barLinks">
          {data ? (
            <>
              {ready && <button aria-label="事件通知" onClick={()=>find('notifications')}><Bell/></button>}
              <button className="profile" aria-label="账户与工作空间" popoverTarget="account-panel">
                <UserCircle />
                <span>{data.User}</span>
                <small>{roles[data.Role]}</small>
                <CaretDown />
              </button>
              <div id="account-panel" popover="auto" ref={profile} className="barPanel profileMenu">
                <b>{data.User} · {roles[data.Role]}</b>
                {ready && link('spaces')}
                {ready && link('members')}
                {ready && manage && link('audit')}
                <button onClick={() => { profile.current.hidePopover(); show({ action: 'password' }) }}>
                  <Key />修改密码
                </button>
                <button onClick={() => { profile.current.hidePopover(); run('logout') }}>
                  <SignOut />退出登录
                </button>
              </div>
            </>
          ) : (
            theme
          )}
        </div>
      </header>
      {data === undefined ? (
        <div className="empty">
          {error || '正在连接…'}
          {error && <button onClick={() => refresh('')}>重试</button>}
        </div>
      ) : !data ? (
        <Login mark={mark} run={run} busy={busy} error={error} />
      ) : !ready ? (
        <div className="empty">
          <h2>暂未加入工作空间</h2>
          <p>请联系所有者获取邀请，退出后使用邀请码加入。</p>
        </div>
      ) : (
        <>
          {branch && <button className="railShade" aria-label="收起二级菜单" onClick={() => unfold('')} />}
          {nav}
          {drawer && <Modal close={() => expand(false)}>{nav}</Modal>}
          <main className="content adminPage" data-view={page}>
            <section className="between heading" hidden={page==='projects' && !!target || page==='resources' && !!target && !target.startsWith('@')}>
              <div>
                <h1 hidden={page==='projects' && !!target}>{page === 'discovery' ? (!manage ? '发现结果' : target === '@sources' ? '外部平台' : target === '@website' ? '监控网址' : target === '@manual' ? '手动接入' : target && !target.startsWith('@') ? '发现快照' : 'Agent 接入') : page === 'resources' && target.startsWith('@group/') ? resourceGroups[target.slice(7)]?.[0] || '资源' : page==='resources'?'全部资源':page==='projects'?'全部项目':pages[page][0]}</h1>
                {!['daily','discovery','projects','resources'].includes(page) && <p>
                  {space.Title} ·{' '}
                  {
                    {
                      daily: '项目状态、近期采样与待处理告警',
                      events: '当前告警与最近 7 天的事件，确认后仍持续检查',
                      policy: '设置采集频率、触发条件、维护窗口和历史保留范围',
                      notifications: '管理告警和恢复通知，查看最近 100 条投递记录',
                      projects: '查看已确认的项目、共享资源和拓扑关系',
                      resources: '查看已入库资源、历史与监控范围',
                      discovery: '从服务器、DNS、云平台或公开网址发现资源',
                      devices: '每 15 秒刷新，连续 90 秒未收到心跳记为离线',
                      probes: '独立网络探测与控制台检查对照',
                      members: '所有者管理空间和角色，管理员管理设备及只读成员',
                      spaces: '仅显示你已加入的工作空间',
                      audit: '最近 100 条工作空间管理操作',
                    }[page]
                  }
                </p>}
              </div>
              <div className="row">
                {['daily','projects'].includes(page) && manage && <button className={page==='projects'?'primary':'border'} onClick={()=>go('discovery')}><Plus/>添加监控</button>}
                <button className="border" aria-label="刷新"  onClick={() => refresh(data.Space)}>
                  <ArrowsClockwise />
                </button>
                {page === 'devices' && <button onClick={() => go('resources','@group/host')}>服务器健康</button>}
                {page === 'devices' && data.Role !== 'viewer' && (
                  <button className="border" onClick={() => show({ action: 'pair-hosts' })}>批量添加设备</button>
                )}
                {add && data.Role !== 'viewer' && (page !== 'spaces' || data.Role === 'owner') && (
                  <button className="primary" onClick={() => show({ action: add })}>
                    <Plus />
                    {actions[add]}
                  </button>
                )}
              </div>
            </section>
            {error && !modal && (
              <p className="red" role="alert">
                {error}
              </p>
            )}
            {['daily', 'events', 'policy', 'notifications', 'discovery', 'projects', 'resources', 'probes'].includes(
              page,
            ) ? (
              <CatalogPage workbench={workbench.current}
                setShortcuts={setShortcuts} pendingCounts={pending} setPending={setPending}
                reloadDevices={() => refresh(data.Space)}
                rescan={rescan}
                busy={busy}
                Modal={Modal}
                page={page}
                go={go}
                key={data.Space + page + target}
                data={data}
                initial={target}
                sourceNotice={sourceNotice}
                request={request}
                states={states}
                query={query} search={search}
                add={(action = 'pair', host, assistant) => show({ action, host, assistant })}
              />
            ) : (
              <Records
                rescan={rescan}
                busy={busy}
                go={go}
                discover={discover}
                key={data.Space + page}
                data={data}
                page={page}
                query={query}
                open={show}
                switchTo={change}
                mark={mark}
              />
            )}
          </main>
        </>
      )}
      {modal && (
        <Form
          key={modal.code ? 'result' : modal.action}
          item={modal}
          discover={discover}
          data={data}
          run={run}
          close={() => {
            open(null)
            warn('')
          }}
          error={error}
          busy={busy}
        />
      )}
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
