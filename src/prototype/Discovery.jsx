import { JobEntry } from '../Jobs'
import { Hosted } from '../Hosted'
import React, { useState, useEffect } from 'react'
import {
  HardDrives,
  Cube,
  Globe,
  Pulse,
  Database,
  LockKey,
  CheckCircle,
  ArrowRight,
  ArrowLeft,
  ArrowDown,
  TreeStructure,
  Copy,
  ShieldCheck,
  TerminalWindow,
  Plugs,
  ArrowsClockwise,
} from '@phosphor-icons/react'
import { candidates, groups, names, projectId, confirmRows } from './workspace.js'
import { Spark } from './Charts'
import './discovery.css'

const symbols = { 域名: Globe, 'TLS 证书': LockKey, Docker: Cube, VPS: HardDrives, 网站: Pulse, 数据库: Database }
const steps = ['安装 Agent', '发现资源', '确认归类', '初始化预览', '项目拓扑']
const modes = ['Linux', 'Docker', 'Docker Compose']
const examples = [
  'pascal-agent pair --token <一次性配对码>',
  'docker run --name pascal-agent <已验证镜像>',
  'services:\n  agent:\n    image: <已验证镜像>',
]
function Chip({ r }) {
  const Icon = symbols[r.cat]
  return (
    <span className="device">
      <Icon />
      <span>
        <b>{r.name}</b>
        <small>{r.proof}</small>
      </span>
    </span>
  )
}
function HostedDemo({ projects }) {
  const [apps, update] = useState([])
  async function request(op, args) {
    if (op === 'hosted-revoke') {
      update(apps.filter(a => a.ID !== args.target))
      return {}
    }
    const provider = args.access.Provider
    const envs = provider === 'supabase_public' ? ['public'] : provider === 'supabase' ? ['services'] : provider === 'database' ? ['postgres','mysql','redis'] : provider === 'dns' ? ['dns'] : provider === 'workers' ? ['production'] : ['production','preview']
    const Choices = envs.map(Env => ({ID: 'pine', Name: provider === 'dns' ? 'pine.example' : 'pine-web', Env, Label: ['postgres','mysql','redis','services','public'].includes(Env) ? Env : Env === 'dns' ? 'DNS 记录' : Env === 'production' ? '生产' : '预览'}))
    if (op === 'hosted-list') return { Hosted: { Choices } }
    const preview = args.operation === 'preview'
    const Snapshot = { ...Choices.find(c => c.Env === args.operation), State: provider === 'dns' ? 'DNS' : preview ? 'FAILED' : 'READY',
      Deployment: provider === 'dns' ? '' : 'demo-42', Created: new Date(Date.now() - 300000).toISOString(), Domains: [preview ? 'preview.pine.example' : 'pine.example'] }
    if (provider === 'supabase_public') {
      Snapshot.Label = 'Auth + REST · public_status'
      Snapshot.Health = {AuthCode:200,RestCode:200}
      Snapshot.State = 'HEALTHY'
    }
    if (provider === 'database' || provider === 'supabase') {
      Snapshot.Health = provider === 'supabase' ? { API:'ACTIVE_HEALTHY', Database:'UNHEALTHY' } : { Connection:'OK', Query:'OK', ConnectMS:23, QueryMS:4, Clients:6 }
      Snapshot.State = provider === 'supabase' ? 'DEGRADED' : 'HEALTHY'
    }
    if (op === 'hosted-preview') return { Hosted: { Snapshot } }
    const ID = provider + args.operation
    if (apps.some(a => a.ID === ID)) throw {status:409}
    update([...apps, { ID, Provider: provider, Project: args.name, Snapshot, Checked: Date.now()/1000 }])
    return {}
  }
  return <Hosted demo data={{Role:'owner'}} catalog={{ projects: projects.map(p => ({id:p.id,title:p.name})), resources: ['pine.example', 'preview.pine.example'].map(name => ({
      key:name, name, kind:'site', projects:projects.map(p => p.name), latest:{Text:'HTTP 200 · 86 ms'}
    })), hosted:apps }}
    request={request} reload={() => {}} />
}

export function Setup({ rows, denied, commit, show, views, go, role, projects, open, allowExtra }) {
  const [step, set] = useState(0),
    [mode, switchMode] = useState(0),
    [limited, limit] = useState(false),
    [scan, tick] = useState(0)
  const [copied, copy] = useState(''),
    [assigned, assign] = useState({}),
    [chosen, select] = useState([]),
    [freq, rate] = useState('5'),
    [connection, connect] = useState('正常')
  const next = (n) => {
    set(n)
    window.scrollTo(0, 0)
  }
  const source = candidates(limited)
  const known = (r) => rows.some((a) => a.key === r.key)
  const pending = source.filter((r) => !known(r))
  const recommended = pending.filter((r) => r.recommended).map((r) => r.id)
  const selected = pending
    .filter((r) => chosen.includes(r.id))
    .map((r) => ({ ...r, group: assigned[r.id] ?? r.group, frequency: freq }))
  const unresolved = selected.some((r) => r.group === 4)
  const all = confirmRows(rows, selected, role)
  const [result, finish] = useState('')
  const permissionChanged = rows.length > 0 && (denied !== limited || (!limited && rows.some((r) => r.limited)))
  const activeProject = projects.find((p) => p.id === result)
  const [error, fail] = useState('')
  function confirm() {
    const resolved = all.map((r) =>
      !limited && r.limited ? { ...source.find((v) => v.key === r.key), group: r.group, frequency: r.frequency } : r,
    )
    if (!commit(resolved, limited)) {
      fail('无法保存演示数据，请检查浏览器存储权限。')
      return
    }
    finish(projectId(groups(selected)[0] || groups(all)[0]))
    next(4)
  }
  function start() {
    limit(connection === '容器权限不足')
    tick(0)
    assign({})
    next(1)
  }
  useEffect(() => {
    if (step !== 1 || scan >= 4 || connection === '连接超时') return
    const t = setTimeout(() => tick(scan + 1), 320)
    return () => clearTimeout(t)
  }, [step, scan, connection])
  function toggle(ids, on) {
    select(on ? [...new Set([...chosen, ...ids])] : chosen.filter((x) => !ids.includes(x)))
  }
  const fixed = (r) => r.id === 'vps'
  const eligible = pending.filter((r) => !fixed(r) && !r.excluded).map((r) => r.id)
  const fresh = groups(all).filter((g) => !groups(rows).includes(g))
  const band = (
    <div className="scanSteps">
      {steps.map((t, i) => (
        <span className={i === step ? 'current' : i < step ? 'done' : ''} key={t}>
          <b>{i < step ? <CheckCircle /> : i + 1}</b>
          {t}
        </span>
      ))}
    </div>
  )
  return (
    <main className="setup">
      <div className="between">
        <h1>{['安装与集成', '发现资源', '确认归类', '初始化预览', '已完成初始化'][step]}</h1>
        <span className="demoLabel">模拟环境 · 不连接真实主机</span>
      </div>
      {step === 0 && <HostedDemo projects={projects} />}
      {step === 0 && <JobEntry demo data={{}} catalog={{ projects: projects.map(p => ({id:p.id,title:p.name})) }} />}
      {band}
      {step === 0 && (
        <>
          {rows.length > 0 && (
            <button className="item" onClick={() => show(projectId(groups(rows)[0]))}>
              <HardDrives />
              Orion-01 已接入 · {rows.length} 项资源 <b>{groups(rows).length ? '查看拓扑 →' : '查看主机 →'}</b>
            </button>
          )}
          <div className="installGrid">
            <div>
              <h2>
                <TerminalWindow />
                {rows.length ? '重新发现主机资源' : '接入第一台 Linux 主机'}
              </h2>
              <p>一次配对，自动识别容器、反向代理和网站。确认后才会创建监控。</p>
              <div className="row">
                {modes.map((t, i) => (
                  <button
                    key={t}
                    className={mode === i ? 'active' : 'border'}
                    onClick={() => {
                      switchMode(i)
                      copy('')
                    }}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="terminal">
                <div className="between">
                  <small>{modes[mode]} · 示例模板，无法执行</small>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(examples[mode])
                        copy('已复制')
                      } catch {
                        copy('请选中文本复制')
                      }
                    }}
                  >
                    <Copy />
                    {copied || '复制示例'}
                  </button>
                </div>
                <code>{examples[mode]}</code>
              </div>
              <div className="permission">
                <ShieldCheck />
                <div>
                  <b>出站连接 · 只读采集</b>
                  <p>只上传主机指标、容器标签摘要与代理路由。密码、私钥及环境变量留在本机。</p>
                </div>
              </div>
              <div className="between">
                <select aria-label="模拟连接情况" value={connection} onChange={(e) => connect(e.target.value)}>
                  {['正常', '容器权限不足', '连接超时'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                {!allowExtra && <p className="warn">当前主机配额已满，请先恢复订阅。</p>}
                <button className="primary" disabled={!allowExtra} onClick={start}>
                  {rows.length ? '重新扫描' : '模拟连接并扫描'}
                  <ArrowRight />
                </button>
              </div>
            </div>
            <div className="hostArt">
              <div className="network">
                <div>
                  <Globe />
                  <LockKey />
                  <Pulse />
                </div>
                <ArrowDown />
                <div>
                  <Cube />
                  <Database />
                </div>
                <ArrowDown />
                <HardDrives />
              </div>
              <h3>Orion-01</h3>
              <small>Ubuntu 24.04　·　4 核　·　8 GB</small>
            </div>
          </div>
          <div className="integrationLinks">
            {rows.length > 0 && (
              <button
                onClick={() => {
                  commit([])
                  next(0)
                }}
              >
                重置本机演示
              </button>
            )}
            <button onClick={() => go('assets')}>
              <Plugs />
              已有资源 <ArrowRight />
            </button>
            <button onClick={() => go('notices')}>
              通知渠道 <ArrowRight />
            </button>
          </div>
        </>
      )}
      {step === 1 && (
        <div className="scanResult" aria-live="polite">
          <h2>
            <HardDrives />
            Orion-01
          </h2>
          {connection === '连接超时' ? (
            <>
              <p>未收到心跳。请检查出站网络与配对码有效期。</p>
              <button
                className="primary"
                onClick={() => {
                  connect('正常')
                  tick(0)
                }}
              >
                模拟重新配对
              </button>
            </>
          ) : (
            <>
              <p>
                {scan === 4
                  ? '扫描完成 · ' + source.length + ' 项可见资源，其中 ' + pending.length + ' 项待确认'
                  : '正在收集已授权的资源元数据…'}
              </p>
              <progress value={scan} max="4" />
              {['系统与硬件', '容器与数据库', '域名与证书', '网站与项目关联'].map((t, i) => (
                <div className="between scanLine" key={t}>
                  {t}
                  {scan <= i ? (
                    <small>检测中</small>
                  ) : i === 1 && limited ? (
                    <b className="warn">未授权 · 已跳过</b>
                  ) : (
                    <CheckCircle className="good" />
                  )}
                </div>
              ))}
              {limited && (
                <button
                  onClick={() => {
                    connect('正常')
                    limit(false)
                    tick(0)
                  }}
                >
                  <ArrowsClockwise />
                  模拟授予元数据权限并复扫
                </button>
              )}
              <div className="endRow">
                <button
                  className="primary"
                  disabled={scan !== 4}
                  onClick={() => {
                    if (!pending.length && permissionChanged) return confirm()
                    if (!pending.length) return show(projectId(groups(rows)[0]))
                    select(recommended)
                    next(2)
                  }}
                >
                  {pending.length ? '选择资源' : permissionChanged ? '更新权限状态' : '无新增，查看资源'}
                  <ArrowRight />
                </button>
              </div>
            </>
          )}
          <button onClick={() => next(0)}>
            <ArrowLeft />
            返回安装
          </button>
        </div>
      )}
      {step === 2 && (
        <div className="pickGrid">
          <div>
            <div className="between">
              <h3>
                Orion-01 <small>· {pending.length} 项待确认</small>
              </h3>
              <div className="row">
                <button onClick={() => select(recommended)}>推荐选择</button>
                <button onClick={() => toggle(eligible, true)}>全选</button>
                <button onClick={() => select(pending.filter(fixed).map((r) => r.id))}>清空可选</button>
              </div>
            </div>
            <p>
              {limited
                ? '容器未授权，网站与域名归属待确认。可先接入主机，授权后补扫。'
                : '全选仅包含可监控项。已停止的服务和一次性任务需单独勾选登记。'}
            </p>
            {names.map((name, g) => {
              const items = pending.filter((r) => r.group === g)
              if (!items.length) return null
              const ids = items.filter((r) => !fixed(r)).map((r) => r.id)
              return (
                <div className="resourceGroup" key={g}>
                  <div className="between">
                    <label>
                      <input
                        type="checkbox"
                        disabled={!ids.length}
                        ref={(el) => {
                          if (el)
                            el.indeterminate =
                              items.some((r) => chosen.includes(r.id)) && !items.every((r) => chosen.includes(r.id))
                        }}
                        checked={items.every((r) => chosen.includes(r.id))}
                        onChange={(e) => toggle(ids, e.target.checked)}
                      />
                      <b>{name}</b>
                    </label>
                    <small>
                      {['跨项目复用', '高可信 · 路由与 Compose', '高可信 · 路由与 Compose', '默认排除', '需人工确认'][g]}
                    </small>
                  </div>
                  {items.map((r) => (
                    <div key={r.id} className="pickItem">
                      <label>
                        <input
                          type="checkbox"
                          checked={chosen.includes(r.id)}
                          disabled={fixed(r)}
                          onChange={(e) => toggle([r.id], e.target.checked)}
                        />
                        <Chip r={r} />
                      </label>
                      {g > 0 ? (
                        <select
                          aria-label={r.name + ' 归属'}
                          value={assigned[r.id] ?? g}
                          onChange={(e) => assign({ ...assigned, [r.id]: +e.target.value })}
                        >
                          {names.map(
                            (t, k) =>
                              k > 0 && (
                                <option key={k} value={k}>
                                  {t}
                                </option>
                              ),
                          )}
                        </select>
                      ) : (
                        <small>{fixed(r) ? '主机必选' : '共享代理'}</small>
                      )}
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
          <div className="summaryBox">
            <h3>
              <TreeStructure />
              本次将添加
            </h3>
            <div className="figures">
              <div>
                <b>{fresh.length}</b>新项目
              </div>
              <div>
                <b>{selected.length}</b>新资源
              </div>
              <div>
                <b>{pending.length - selected.length}</b>跳过
              </div>
            </div>
            {groups(all).map((g) => (
              <div className="between tally" key={g}>
                {names[g]}
                <b>{all.filter((r) => r.group === g).length} 项</b>
              </div>
            ))}
            <p>共享资源只记录一次。已接入的 {rows.length} 项不重复创建。</p>
            {unresolved && <p className="warn">请为待归类的资源指定项目，或取消勾选。</p>}
            {!groups(all).length && !unresolved && <p>仅登记共享资源，稍后可补扫关联项目。</p>}
            <button className="primary" disabled={(!selected.length && !permissionChanged) || unresolved} onClick={() => next(3)}>
              预览初始化
              <ArrowRight />
            </button>
            <button onClick={() => next(0)}>取消并返回</button>
          </div>
        </div>
      )}
      {step === 3 && (
        <div className="scanResult">
          <h2>
            新增 {selected.length} 项资源 · 保留 {rows.length} 项
          </h2>
          <p>确认后更新当前浏览器中的模拟工作空间。</p>
          {names.map(
            (t, g) =>
              selected.some((r) => r.group === g) && (
                <div className="scanLine" key={t}>
                  <b>{t}</b>
                  <div>
                    {selected
                      .filter((r) => r.group === g)
                      .map((r) => r.name)
                      .join(' · ')}
                  </div>
                </div>
              ),
          )}
          {selected.some((r) => r.cat === '网站') && (
            <label className="between scanLine">
              新增网站探测频率
              <select value={freq} onChange={(e) => rate(e.target.value)}>
                {[1, 3, 5, 10].map((n) => (
                  <option key={n} value={n}>
                    {n} 分钟
                  </option>
                ))}
              </select>
            </label>
          )}
          <p>Agent 每 60 秒汇总一次。域名和证书每日检查。停止及一次性任务只登记。其余资源等待首次采样。</p>
          <div className="between">
            <button onClick={() => next(2)}>
              <ArrowLeft />
              修改选择
            </button>
            <button className="primary" onClick={confirm}>
              {!selected.length ? '更新权限状态' : groups(all).length ? '确认并生成拓扑' : '确认接入主机'}
              <ArrowRight />
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {step === 4 && (
        <>
          <p className="good">
            Orion-01 · 已登记 {rows.length} 项资源，归入 {groups(rows).length} 个项目。
          </p>
          {activeProject ? (
            <div className="imported">
              <div className="between">
                <div className="row">
                  <select aria-label="已接入项目" value={result} onChange={(e) => finish(e.target.value)}>
                    {projects.filter((p) => p.agent).map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <small>{activeProject.nodes.length} 项资源 · 模拟数据</small>
                </div>
                <button onClick={() => show(result, 'notices')}>
                  配置通知 <ArrowRight />
                </button>
              </div>
              <div className="viewTabs" aria-label="项目视图">
                {Object.entries(views).map(([key, [title]]) => (
                  <button key={key} aria-current={key === 'map' ? 'page' : undefined} onClick={() => show(result, key)}>
                    {title}
                  </button>
                ))}
              </div>
              <AgentMap key={result} project={activeProject} open={open} onList={() => show(result, 'list')} />
            </div>
          ) : (
            <p>已接入主机，等待首次采样。可返回安装补扫。</p>
          )}
          <div className="endRow">
            <button onClick={() => next(0)}>返回安装</button>
            <button onClick={() => go('assets')}>资源中心</button>
            <button className="primary" onClick={() => go('projects')}>查看全部项目</button>
          </div>
        </>
      )}
    </main>
  )
}

export function AgentMap({ project, selected, choose, open, onList }) {
  const [focus, pick] = useState(null)
  const list = project.nodes
  const r = list.find((n) => n.key === (selected ?? focus)) || list.find((n) => n.cat === '网站') || list[0]
  const host = list.find((n) => n.id === 'vps')
  const edges = project.edges
    .filter(
      (e) =>
        !(e.evidence === 'route-domain' && project.edges.some((other) => other.from === e.from && other.evidence === 'tls-domain')),
    )
    .map((e) => [e.from, e.to].map((k) => list.find((n) => n.key === k).id))
  function paths(n) {
    const links = edges.filter(([from]) => from === n.id)
    if (!links.length) return [[n]]
    return links.flatMap(([, to]) => paths(list.find((r) => r.id === to)).map((rest) => [n, ...rest]))
  }
  const routes = list.filter((n) => n.id !== 'vps' && !edges.some(([, to]) => to === n.id)).flatMap(paths)
  function node(n) {
    const Icon = symbols[n.cat]
    return (
      <button
        key={n.id}
        title={n.name}
        aria-label={n.name}
        className={'graphNode ' + (r.id === n.id ? 'marked' : '')}
        onClick={() => {
          if (choose) choose(list.indexOf(n))
          else pick(n.key)
          if (innerWidth < 1000) document.querySelector('.diagramLayout .summaryBox')?.scrollIntoView({ block: 'nearest' })
        }}
      >
        <Icon />
        <b className="fullName">{n.name}</b>
        <b className="compactName">
          {{ docs: '域名', photo: '域名', tls: 'TLS 证书', http: '文档首页', album: '相册首页', db: 'Postgres', task: '迁移任务' }[
            n.id
          ] || n.name}
        </b>
        <small className={n.status}>{n.value}</small>
      </button>
    )
  }

  return (
    <div className="diagramLayout">
      <div className="graph">
        {host && (
          <>
            <small>宿主机 · 已关联 {host.projectIds.length} 个项目</small>
            {node(host)}
          </>
        )}
        <div className="graphPaths">
          {routes.map((chain) => (
            <div className="chain" key={chain.map((n) => n.id).join('/')}>
              {chain.map((n, i) => (
                <React.Fragment key={n.id}>
                  {i > 0 && <ArrowRight />}
                  {node(n)}
                </React.Fragment>
              ))}
            </div>
          ))}
        </div>
        <small>箭头仅表示有证据的依赖，其他资源单独列出。</small>
      </div>
      <div className="summaryBox">
        <small>节点详情　/　{r.cat}</small>
        <h3>{r.name}</h3>
        <b className={r.status}>{r.value}</b>
        <p>{r.proof}</p>
        <div className="scanLine">归属 · {r.projectIds.map((id) => names.find((_, g) => projectId(g) === id)).join('、')}</div>
        {r.fields.探测周期 && <div className="scanLine">每 {r.fields.探测周期}探测</div>}
        {r.metric.length > 0 && <Spark v={r.metric[0][1]} />}
        {onList ? (
          <button className="border" onClick={onList}>查看明细表</button>
        ) : (
          <button className="border" onClick={() => open(r, project.id)}>完整资源详情</button>
        )}
      </div>
    </div>
  )
}
