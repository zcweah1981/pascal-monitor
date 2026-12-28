import React, { useState } from 'react'
import {
  Plus,
  ArrowRight,
  ArrowLeft,
  Browser,
  Globe,
  TreeStructure,
  ShieldCheck,
  HardDrives,
  Cloud,
  CalendarCheck,
  Question,
  CaretDown,
} from '@phosphor-icons/react'
import { Header, Field, Select, Line, Hint, useStudio } from './UI'
import { QuickAgent } from './QuickAgent'
import { DnsInstall } from './DnsInstall'
import './quick.css'
import { hostRows, saveScan } from './findings'
import { Findings } from './Findings.jsx'
import { Bridge } from './Bridge'
import { Sources } from './Sources'
import { NewProject } from './Projects'
import { uid, resource, website, visible, names } from '../workspace'
import { splitScope, assign, scopes, belongs, envLabel } from './model'
import { suggestion, planDiscovery } from './discovery'
import { Preview, Review, unresolved } from './Review'
import previews from '../orion.json'

const methods = {
  web: [Globe, '网站与域名', '无需安装软件', '添加网站'],
  host: [HardDrives, '服务器', '自动发现容器和网站', '安装轻量 Agent'],
  cloud: [Cloud, '云平台与数据库', '只读授权', '连接云平台与数据库'],
  job: [CalendarCheck, '任务与 AI 助手', '检查任务有没有按时完成', '监控任务'],
}
const services = {
  Vercel: '托管应用',
  Railway: '托管应用',
  Cloudflare: '托管应用',
  Supabase: '数据库',
  PostgreSQL: '数据库',
  MySQL: '数据库',
  Redis: '缓存',
}

export function Install() {
  const { r } = useStudio()
  if ((!r.mode && !r.id) || ['providers', 'connected', 'address'].includes(r.mode)) return <Sources />
  if (r.mode === 'results' || r.mode === 'scan') return <Findings scanning={r.mode === 'scan'} />
  if (r.mode === 'dns' || r.mode === 'dns-add') return <DnsInstall />
  return r.mode === 'links' ? <Bridge /> : <SingleInstall />
}
function SingleInstall() {
  const { s, r, go, node, change, asset, owner } = useStudio()
  const agent = r.mode === 'agent'
  const mode = agent ? 'host' : Object.hasOwn(methods, r.mode) ? r.mode : 'web'
  const [advanced, detail] = useState(false)
  const [pid, setId] = useState(s.projects.find((p) => p.id === r.id)?.id || s.projects[0]?.id)
  const p = s.projects.find((x) => x.id === pid)
  const [manual, stage] = useState(''),
    [name, input] = useState(''),
    [url, site] = useState('https://weekly.example.com')
  const [provider, select] = useState('Vercel'),
    [source, job] = useState('Hermes Agent'),
    [cycle, rate] = useState('按需执行')
  const [step, setStep] = useState(0),
    [rows, set] = useState([]),
    [error, warn] = useState(''),
    [create, show] = useState(false)
  const [limited, limit] = useState(
      new URLSearchParams(location.search).has('conflict') && !r.focus ? '环境线索冲突' : '自动检测',
    ),
    [allowed, allow] = useState(false),
    [label, rename] = useState(() => {
      if (node(r.focus)) return node(r.focus).name
      const used = new Set(s.nodes.filter((n) => n.type === '服务器').map((n) => n.name))
      let i = 1
      while (used.has('Orion-' + String(i).padStart(2, '0'))) i++
      return 'Orion-' + String(i).padStart(2, '0')
    })
  const [association, associate] = useState(''),
    [platformApp, app] = useState('weekly-web')
  const next = (step) => {
    setStep(step)
    window.scrollTo(0, 0)
  }
  const host = mode === 'host'
  const [draftIds] = useState(() => names.map(() => uid()))
  const groups = [
    ...[1, 2, 4].map((id) => ({
      id,
      name: names[id],
      pid: s.projects.find((a) => a.name === names[id])?.id || draftIds[id],
    })),
    ...s.projects.filter((p) => ![names[1], names[2]].includes(p.name)).map((p) => ({ ...p, pid: p.id })),
  ]
  const [marker, mark] = useState('自动')
  const hint =
    mode === 'web'
      ? suggestion(url.replace(/^https?:\/\//i, '').split('/')[0])
      : mode === 'cloud' && allowed
        ? suggestion(platformApp, marker === '自动' ? '' : marker)
        : mode === 'job'
          ? suggestion(name)
          : {}
  const matchedDomain =
    mode === 'web'
      ? url
          .replace(/^https?:\/\//i, '')
          .split('/')[0]
          .toLowerCase()
      : mode === 'cloud' && allowed && provider === 'Vercel' && platformApp === 'weekly-web'
        ? 'weekly.example.com'
        : ''
  const matches = matchedDomain
    ? [...new Set(s.nodes.filter((n) => visible(n) && n.type === '域名' && n.name === matchedDomain).flatMap(scopes))]
    : []
  const suggested = matches.length === 1 ? s.projects.find((a) => a.id === matches[0].split('/')[0]) : null
  const remembered =
    mode === 'cloud' && allowed
      ? s.nodes.find((n) => visible(n) && n.provider === provider && n.name === platformApp && n.marker === marker)
      : null
  const prior = remembered && scopes(remembered).find((k) => splitScope(k)[0] === pid)
  const env =
    manual ||
    (prior && splitScope(prior)[1]) ||
    (hint.conflict ? '' : hint.env || (p?.envs.includes(r.env) ? r.env : '生产'))
  const selected = rows.filter((n) => n.selected)
  const plan = host ? planDiscovery(s, selected, groups) : { projects: s.projects, rows: selected }
  const chosen = plan.rows
  const conflict = chosen.some(unresolved)

  function pick(id) {
    setId(id)
    stage('')
    associate('')
  }
  function preview() {
    warn('')
    associate('')
    let choices = []
    if (host) {
      const existing = s.nodes.find((a) => a.type === '服务器' && a.id === r.focus && (visible(a) || a.pairing))
      const machine =
        existing?.id ||
        Object.values(s.findHosts || {}).find(
          (x) => x.label === label.trim() && !s.nodes.some((n) => n.id === x.machine),
        )?.machine ||
        uid()
      if (!existing && s.nodes.some((n) => n.type === '服务器' && n.name === label.trim()))
        return warn('这台服务器已经接入，请到服务器与设备选择重新扫描。')
      if (limited === '连接超时') return warn('尚未收到配对请求。请检查主机网络，或切换模拟连接情况。')
      choices = hostRows(s, existing, machine, label, limited, groups, owner)
      detail(limited === '仅主机' || limited === '容器权限不足')
      change('完成只读发现', (d) => saveScan(d, machine, label.trim(), limited, choices))
      if (agent && !['仅主机', '容器权限不足'].includes(limited)) return go('install', '', { mode: 'scan' })
    } else if (mode === 'web') {
      choices = website(url.trim(), pid, env)
      if (!choices.length) return warn('请填写完整的公开网址，不包含账号、参数或锚点。')
      if (!p) {
        change('已识别网址', (d) => {
          d.entries = [...new Set([...(d.entries || []), choices[1].url])]
        })
        return go('install', '', { mode: 'scan' })
      }
    } else if (mode === 'cloud') {
      if (remembered && !belongs(remembered, pid, env))
        return warn('此部署已有监控。请在已有资源详情中调整归属，避免重复。')
      const kind = services[provider]
      choices = [
        resource(
          uid(),
          platformApp,
          kind,
          pid,
          kind === '数据库' ? '只读查询正常 · 16 ms' : kind === '缓存' ? '连接正常 · 3 ms' : '部署就绪',
          {
            provider,
            marker,
            env,
            ...(kind === '托管应用' ? { released: '09:42' } : {}),
            proof: '已选择平台项目 ' + platformApp + '，归属由你确认。',
          },
        ),
      ]
    } else
      choices = [
        resource(uid(), name.trim(), '任务', pid, '已收到任务回执和收件确认', {
          source,
          frequency: cycle,
          env,
          run: { start: '09:42', duration: 18, result: '任务已完成', receipt: '接收端已确认' },
        }),
      ]
    if (!host && !env) return warn('请先确认环境。')
    if (!host)
      choices = choices.map((n) => {
        const old = s.nodes.find(
          (x) =>
            belongs(x, pid, env) &&
            (mode !== 'cloud' || x.marker === marker) &&
            x.type === n.type &&
            (n.url ? x.url === n.url : x.name === n.name && x.provider === n.provider && x.source === n.source),
        )
        return { ...(old || n), selected: true, old: !!old }
      })
    if (!host && choices.some((c) => ['archived', 'removed'].includes(node(c.id)?.state)))
      return warn('此资源已归档，请先在资源的已归档列表中恢复。')
    set(choices)
    next(host ? 1 : 2)
  }
  function submit() {
    change('已确认接入 · ' + methods[mode][1], (d) => {
      if (!host && !p.envs.includes(env)) d.projects.find((a) => a.id === pid).envs.push(env)
      const addEdge = (a, b) => {
        if (a && b && a !== b && !d.edges.some((e) => e[0] === a && e[1] === b)) d.edges.push([a, b])
      }
      if (host) {
        d.projects = plan.projects
        for (const item of chosen.filter((n) => n.old)) {
          const current = d.nodes.find((a) => a.id === item.id)
          assign(current, scopes(item))
        }
        const key = (id) => chosen.find((x) => x.discovery === id)?.id
        for (const n of chosen) if (['容器', '数据库'].includes(n.type)) addEdge(n.id, n.host)
        for (const e of (limited === '容器权限不足' ? previews.limited : previews.normal).edges)
          addEdge(key(e.from), key(e.to))
      } else if (mode === 'web') {
        const find = (t) => chosen.find((n) => n.type === t)?.id
        addEdge(find('域名'), find('网站'))
        addEdge(find('网站'), find('证书'))
      } else if (association) addEdge(association, chosen[0].id)
      for (const { old, group, selected, locked, restore, ...item } of chosen) {
        if (!old) d.nodes.push({ ...item, state: 'pending' })
        else if (host && item.type === '服务器') {
          const h = d.nodes.find((n) => n.id === item.id)

          h.pairing = false
          if (h.revoked) {
            h.revoked = false
            h.state = 'pending'
            for (const a of d.nodes) if (a.host === h.id && a.state === 'unknown') a.state = 'pending'
          }
        }
      }
      if (host) {
        const h = d.nodes.find((a) => a.id === chosen.find((n) => n.type === '服务器').id)
        const scanned = new Set(rows.map((x) => x.discovery))
        h.excluded = [
          ...(h.excluded || []).filter((k) => !scanned.has(k)),
          ...rows.filter((x) => !x.selected).map((x) => x.discovery),
        ]
        h.snapshots = [
          { id: uid(), mode: limited, items: rows.map((n) => ({ name: n.name, type: n.type, included: n.selected })) },
          ...(h.snapshots || []),
        ]
        for (const item of chosen.filter((x) => x.old)) {
          const current = d.nodes.find((n) => n.id === item.id)
          if (current.state === 'archived' || (current.state === 'removed' && owner)) {
            current.state = 'pending'
          }
        }
      }
    })
    next(3)
  }
  const others = s.nodes.filter((n) => visible(n) && belongs(n, pid, env))
  const selectedProject = p && (
    <>
      <Field label="所属项目">
        <Select label="所属项目" options={s.projects} value={pid || ''} onChange={pick} />
      </Field>
      {remembered && !prior && (
        <button type="button" className="link" onClick={() => asset(remembered)}>
          此部署已接入其他项目，查看或共享已有资源
        </button>
      )}
      {!remembered && suggested && (
        <small>
          已登记的域名 {matchedDomain} 属于 {suggested.name}。
          {suggested !== p && (
            <button type="button" className="link" onClick={() => pick(suggested.id)}>
              改用此项目
            </button>
          )}
        </small>
      )}
      <Field
        label="环境"
        hint={
          manual
            ? '已手动指定，确认后会记住归属。'
            : prior
              ? '沿用此部署上次确认的环境。'
              : hint.reason || '生产用于正式服务，测试用于预览。'
        }
      >
        <Select
          label="环境"
          options={[{ id: '', name: '请选择环境' }, ...new Set(['生产', '测试', ...p.envs])]}
          value={env}
          onChange={stage}
        />
      </Field>
      {manual && (
        <button type="button" className="link" onClick={() => stage('')}>
          恢复自动建议
        </button>
      )}
    </>
  )
  if (host && step === 1 && !advanced)
    return (
      <Findings
        scanning
        advanced={() => {
          set(
            hostRows(
              s,
              s.nodes.find((n) => n.id === rows[0].id),
              rows[0].id,
              label,
              limited,
              groups,
              owner,
            ),
          )
          detail(true)
        }}
      />
    )
  const samples = chosen.map((n) => node(n.id)).filter(Boolean)
  return (
    <>
      {agent && !step && (
        <button className="crumb" onClick={() => go('install')}>
          <ArrowLeft />
          返回连接来源
        </button>
      )}
      <Header
        title={agent ? '连接 VPS 服务器' : '安装与集成'}
        sub={host ? '连接服务器后自动发现网站和容器，无需先建项目。' : '先选择要监控的对象，再确认检查范围。'}
      >
        {!step && (s.findHosts || s.dnsAccounts?.length > 0 || Object.values(s.grants || {}).some(Boolean)) && (
          <button className="outline" onClick={() => go('install', '', { mode: 'results' })}>
            发现结果
          </button>
        )}
        {!step && !host && (
          <button className="primary" onClick={() => go('install', r.id || '', { mode: 'links', env: r.env })}>
            <TreeStructure />
            跨平台关联
          </button>
        )}
        {!step && !host && (
          <button className="outline" onClick={() => show(true)}>
            <Plus />
            创建项目
          </button>
        )}
      </Header>
      {step > 0 && (
        <ol className="steps" aria-label="接入进度">
          {['选择接入方式', ...(host ? ['核对发现'] : []), '预览范围', '首次检查', '查看结果'].map((item, i) => {
            const current = host || !step ? step : step - 1
            return (
              <li aria-current={current === i ? 'step' : undefined} className={i < current ? 'done' : ''} key={item}>
                <span>{i < current ? '✓' : i + 1}</span>
                {item}
              </li>
            )
          })}
        </ol>
      )}
      {!step ? (
        <>
          {!agent && <h2>你想监控什么？</h2>}
          <div className={agent ? 'connect singleAgent' : 'connect'}>
            {!agent && (
              <div>
                {Object.entries(methods).map(([key, [I, title, sub]]) => (
                  <button
                    key={key}
                    aria-current={key === mode ? 'page' : undefined}
                    onClick={() => go('install', pid, { mode: key, env: r.env })}
                  >
                    <I />
                    <span>
                      {title}
                      <small>{sub}</small>
                    </span>
                    <ArrowRight />
                  </button>
                ))}
              </div>
            )}
            <section>
              <h2>{methods[mode][3]}</h2>
              {!host && <p>确认后才会开始检测。</p>}
              {mode === 'web' && (
                <button className="link dnsOpen" onClick={() => go('install', r.id || '', { mode: 'dns' })}>
                  <Globe />从 DNS 服务商批量发现
                  <ArrowRight />
                </button>
              )}
              {!host && !p && mode !== 'web' ? (
                <button
                  className="primary"
                  onClick={() => go('install', '', { mode: mode === 'cloud' ? 'providers' : undefined })}
                >
                  {mode === 'cloud' ? '连接云平台' : '先发现任务所属的项目'}
                </button>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    preview()
                  }}
                >
                  {!host && selectedProject}
                  {mode === 'web' && (
                    <>
                      <Field label="公开网址">
                        <input
                          required
                          value={url}
                          onChange={(e) => {
                            site(e.target.value)
                            stage('')
                          }}
                        />
                      </Field>
                      <div className="checks">
                        <span>
                          <Browser />
                          网页访问
                        </span>
                        <span>
                          <TreeStructure />
                          域名解析
                        </span>
                        {!url.startsWith('http:') && (
                          <span>
                            <ShieldCheck />
                            证书有效期
                          </span>
                        )}
                      </div>
                    </>
                  )}
                  {host && (
                    <>
                      {!r.focus && <QuickAgent />}
                      <details className="agentOptions" open={!!r.focus || limited !== '自动检测'}>
                        <summary>服务器名称与模拟选项</summary>
                        <Field label="服务器名称">
                          <input required disabled={!!r.focus} value={label} onChange={(e) => rename(e.target.value)} />
                        </Field>
                        <Field label="发现范围与模拟连接情况">
                          <Select
                            label="模拟连接情况"
                            options={['自动检测', '环境线索冲突', '仅主机', '容器权限不足', '连接超时']}
                            value={limited}
                            onChange={limit}
                          />
                        </Field>
                      </details>
                    </>
                  )}
                  {mode === 'cloud' && (
                    <>
                      <Field label="平台或服务">
                        <Select
                          label="选择平台"
                          options={Object.keys(services)}
                          value={provider}
                          onChange={(v) => {
                            select(v)
                            mark('自动')
                            stage('')
                            allow(false)
                            app('weekly-web')
                          }}
                        />
                      </Field>
                      <p>
                        {['MySQL', 'Redis', 'PostgreSQL'].includes(provider)
                          ? '选择服务端已登记的只读连接。仅检查连接、查询与容量。'
                          : provider === 'Supabase'
                            ? '模拟只读健康检查。管理接口、公开接口和直连查询的授权互相独立。'
                            : '仅读取所选项目、部署状态和绑定域名。不会修改部署。'}
                      </p>
                      <label>
                        <input type="checkbox" checked={allowed} onChange={(e) => allow(e.target.checked)} />{' '}
                        使用模拟只读授权，无需填写令牌
                      </label>
                      {allowed && (
                        <>
                          <Field label="授权范围">
                            <Select
                              label="平台项目"
                              options={['weekly-web', 'studio-app', 'preview-service']}
                              value={platformApp}
                              onChange={(v) => {
                                app(v)
                                stage('')
                              }}
                            />
                          </Field>
                          <Field label="平台环境标记" hint="演示只读授权后平台返回的环境。归属冲突时需要你决定。">
                            <Select
                              label="平台环境标记"
                              options={['自动', 'Production', 'Preview', 'Staging', 'Test']}
                              value={marker}
                              onChange={(v) => {
                                mark(v)
                                stage('')
                              }}
                            />
                          </Field>
                        </>
                      )}
                    </>
                  )}
                  {mode === 'job' && (
                    <>
                      <Field label="任务来源">
                        <Select
                          label="任务来源"
                          value={source}
                          options={['Hermes Agent', 'OpenClaw', 'n8n', '定时任务', 'HTTP 健康探针', '自定义心跳']}
                          onChange={job}
                        />
                      </Field>
                      <Field label="任务名称">
                        <input
                          value={name}
                          required
                          placeholder="例如 每日简报"
                          onChange={(e) => input(e.target.value)}
                        />
                      </Field>
                      <Field
                        label="预计运行频率"
                        hint="按需任务没有执行记录时保持待验证。只记录健康状态，不读取输出正文。"
                      >
                        <Select
                          label="任务频率"
                          options={['按需执行', '每 5 分钟', '每小时', '每天', '每周']}
                          value={cycle}
                          onChange={rate}
                        />
                      </Field>
                    </>
                  )}
                  {error && (
                    <p className="red" role="alert">
                      {error}
                    </p>
                  )}
                  <button
                    className="primary"
                    disabled={
                      (!host && !env) ||
                      (host && !label.trim()) ||
                      (mode === 'job' && !name.trim()) ||
                      (mode === 'cloud' && !allowed)
                    }
                  >
                    {host ? '模拟连接并扫描' : '预览监控项'} <ArrowRight />
                  </button>
                </form>
              )}
            </section>
          </div>
          {!agent && (
            <details>
              <summary>
                <Question />
                如何选择接入方式？
                <CaretDown />
              </summary>
              <p>
                只关心访问和到期时间，直接添加网站。查看主机和容器，请安装
                Agent。了解托管部署状态，选择云平台。核对执行结果和收件，请接入任务。
              </p>
            </details>
          )}
          {mode === 'cloud' &&
            s.nodes
              .filter((n) => n.provider)
              .map((n) => (
                <Line key={n.id} title={n.provider} sub={n.name + ' · ' + envLabel(n)} onClick={() => asset(n)} />
              ))}
        </>
      ) : step < 3 ? (
        <section className="envReview">
          <button className="crumb" onClick={() => next(step === 2 && host ? 1 : 0)}>
            <ArrowLeft />
            返回修改
          </button>
          <h2>{step === 1 ? '确认发现结果' : '预览监控项'}</h2>
          <p>
            {step === 1
              ? '按部署标签、域名和代理路由建议归属。未标记的常驻服务默认建议生产，取消勾选可排除。'
              : (host ? label : p.name + ' · ' + env + '环境') + ' · 确认前不会添加监控。'}
          </p>
          {limited === '容器权限不足' && <p className="warn">容器权限不足，仅显示可见资源。已有记录会保留。</p>}
          {step === 1 ? <Review {...{ rows, set, groups, plan }} /> : <Preview {...{ s, plan }} />}
          {step === 2 && ['cloud', 'job'].includes(mode) && (
            <Field label="关联已有使用方" hint="只在你确认存在实际调用时选择。同名不能证明依赖。">
              <Select
                label="使用方"
                value={association}
                options={[{ id: '', name: '暂不关联' }, ...others.filter((n) => n.id !== chosen[0].id)]}
                onChange={associate}
              />
            </Field>
          )}

          <div className="actions end">
            <button onClick={() => next(0)}>取消预览</button>
            <button
              className="primary"
              disabled={!chosen.length || conflict}
              onClick={step === 1 ? () => next(2) : submit}
            >
              {step === 1 ? '预览监控项' : '确认接入'}
            </button>
          </div>
        </section>
      ) : (
        <>
          <Hint
            title={step === 3 ? '已确认监控范围' : '首次检查完成'}
            action={step === 3 ? '模拟首次检查' : samples[0]?.projects.length ? '查看项目' : '查看设备'}
            click={() => {
              if (step === 3) {
                change('已模拟首检', (d) =>
                  d.nodes.forEach((n) => {
                    if (chosen.some((x) => x.id === n.id) && n.state === 'pending') {
                      if (n.type === '容器' && /已停止|已退出/.test(n.detail)) {
                        n.state = 'registered'
                        return
                      }
                      n.state = 'ok'
                      if (n.type === '服务器') Object.assign(n, { disk: 43, rx: 1.2, tx: 0.4 })
                      if (n.type === '容器') Object.assign(n, { cpu: 7, memory: 13, restarts: 0 })
                      if (n.type === '证书') Object.assign(n, { match: '匹配', chain: '通过' })
                      if (n.type === '域名') n.dns = '正常'
                    }
                  }),
                )
                next(4)
              } else if (!host) go('map', pid, { env })
              else if (samples[0]?.projects.length) go('map', samples[0].projects[0], { env: samples[0].env })
              else go('devices')
            }}
          >
            {step === 3 ? '新增资源在收到首次结果前保持待验证。' : '选择一项查看详情，或前往通知中心试发。'}
          </Hint>
          {step === 4 && (
            <div className="actions">
              {[...new Set(samples.flatMap(scopes))].map((k) => {
                const [id, e] = splitScope(k)
                return (
                  <button className="outline" key={k} onClick={() => go('map', id, { env: e })}>
                    {s.projects.find((a) => a.id === id)?.name} · {e}环境 <ArrowRight />
                  </button>
                )
              })}
            </div>
          )}
          {samples.map((n) => (
            <Line
              key={n.id}
              title={n.name}
              sub={
                n.state === 'ok'
                  ? n.detail
                  : n.state === 'pending'
                    ? '待验证'
                    : n.state === 'registered'
                      ? '仅登记 · ' + n.detail
                      : '保留原有状态'
              }
              onClick={() => asset(n)}
            />
          ))}
          <div className="actions end">
            <button onClick={() => next(0)}>继续添加</button>
            <button className="outline" onClick={() => go('notices')}>
              设置并试发通知
            </button>
          </div>
        </>
      )}
      {create && <NewProject close={() => show(false)} after={pick} />}
    </>
  )
}
