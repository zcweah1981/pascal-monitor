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
import { NewProject } from './Projects'
import { uid, project, resource, website, visible, candidates, names } from '../workspace'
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
const types = { VPS: '服务器', Docker: '容器', 'TLS 证书': '证书' }
export function Install() {
  const { s, r, go, node, change, asset, owner } = useStudio()
  const mode = Object.hasOwn(methods, r.mode) ? r.mode : 'web'
  const [pid, setId] = useState(s.projects.find((p) => p.id === r.id)?.id || s.projects[0]?.id)
  const p = s.projects.find((x) => x.id === pid)
  const [env, stage] = useState(p?.envs.includes(r.env) ? r.env : '生产'),
    [name, input] = useState(''),
    [url, site] = useState('https://weekly.example.com')
  const [provider, select] = useState('Vercel'),
    [source, job] = useState('Hermes Agent'),
    [cycle, rate] = useState('按需执行')
  const [step, next] = useState(0),
    [rows, set] = useState([]),
    [error, warn] = useState(''),
    [create, show] = useState(false)
  const [limited, limit] = useState('自动检测'),
    [allowed, allow] = useState(false),
    [label, rename] = useState(node(r.focus)?.name || 'Orion-01')
  const [association, associate] = useState(''),
    [platformApp, app] = useState('weekly-web')
  const host = mode === 'host'
  const chosen = rows.filter((n) => n.selected).map((n) => ({ ...n }))
  function pick(id) {
    setId(id)
    stage('生产')
    associate('')
  }
  function preview() {
    warn('')
    associate('')
    let choices = []
    if (host) {
      const existing = s.nodes.find((a) => a.type === '服务器' && a.id === r.focus && (visible(a) || a.pairing))
      const machine = existing?.id || uid()
      if (!existing && s.nodes.some((n) => n.type === '服务器' && n.name === label.trim()))
        return warn('这台服务器已经接入，请到服务器与设备选择重新扫描。')
      if (limited === '连接超时') return warn('尚未收到配对请求。请检查主机网络，或切换模拟连接情况。')
      choices = candidates(limited === '容器权限不足')
        .filter((c) => limited !== '仅主机' || c.id === 'vps')
        .map((c) => {
          const old = s.nodes.find(
            (n) => (n.id === machine && c.id === 'vps') || (n.host === machine && n.discovery === c.key),
          )
          return {
            ...resource(
              old?.id || (c.id === 'vps' ? machine : uid()),
              c.id === 'vps' ? label.trim() : c.name,
              types[c.cat] || c.cat,
              [],
              c.reading,
              {
                env: old?.env || (c.group === 3 ? '测试' : env),
                host: c.id === 'vps' ? undefined : machine,
                discovery: c.key,
                proof: c.proof,
              },
            ),
            selected: c.id === 'vps' || (c.recommended && (!old || visible(old))),
            locked: old?.state === 'removed' && !owner,
            restore: old && !visible(old),
            group: c.group === 3 ? 1 : c.group,
            old: !!old,
          }
        })
    } else if (mode === 'web') {
      choices = website(url.trim(), pid, env)
      if (!choices.length) return warn('请填写完整的公开网址，不包含账号、参数或锚点。')
    } else if (mode === 'cloud') {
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
    if (!host)
      choices = choices.map((n) => {
        const old = s.nodes.find(
          (x) =>
            x.projects.includes(pid) &&
            x.env === env &&
            x.type === n.type &&
            (n.url ? x.url === n.url : x.name === n.name && x.provider === n.provider),
        )
        return { ...n, selected: true, old: !!old, id: old?.id || n.id }
      })
    if (!host && choices.some((c) => node(c.id)?.state === 'archived'))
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
        const groups = [
          ...new Set(
            chosen
              .filter((n) => !n.old || (n.restore && !node(n.id)?.projects.length))
              .map((n) => n.group)
              .filter(Boolean),
          ),
        ]
        const mapped = groups.map((g) => {
          let pr = d.projects.find((x) => x.id === g || x.name === names[g])
          if (!pr) {
            pr = project(uid(), names[g])
            d.projects.push(pr)
          }
          for (const n of chosen.filter((item) => !item.group || item.group === g))
            if (!pr.envs.includes(n.env)) pr.envs.push(n.env)
          return [g, pr.id]
        })
        const projectsFor = (n) => mapped.filter(([g]) => !n.group || n.group === g).map(([, id]) => id)
        for (const n of chosen) {
          if (n.old && !n.group) {
            const existing = d.nodes.find((a) => a.id === n.id)
            existing.projects = [...new Set([...existing.projects, ...projectsFor(n)])]
          }
        }
        for (const n of chosen.filter((n) => !n.old || n.restore)) n.projects = projectsFor(n)
        const key = (id) => chosen.find((x) => x.discovery === id)?.id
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
        h.snapshots = [
          { id: uid(), mode: limited, items: rows.map((n) => ({ name: n.name, type: n.type, included: n.selected })) },
          ...(h.snapshots || []),
        ]
        for (const item of chosen.filter((x) => x.old)) {
          const current = d.nodes.find((n) => n.id === item.id)
          if (current.state === 'archived' || (current.state === 'removed' && owner)) {
            current.state = 'pending'
            if (!current.projects.length) current.projects = item.projects
          }
        }
      }
    })
    next(3)
  }
  const others = s.nodes.filter((n) => visible(n) && n.projects.includes(pid) && n.env === env)
  const selectedProject = p && (
    <>
      <Field label="所属项目">
        <Select label="所属项目" options={s.projects} value={pid || ''} onChange={pick} />
      </Field>
      <Field label="环境" hint="生产服务正式用户，测试用于验证。确认后会在当前项目内建立缺少的环境。">
        <Select label="环境" options={[...new Set([...p.envs, '测试'])]} value={env} onChange={stage} />
      </Field>
    </>
  )
  const samples = chosen.map((n) => node(n.id)).filter(Boolean)
  return (
    <>
      <Header title="安装与集成" sub="先选择要监控的对象，再确认检查范围。">
        {!step && (
          <button className="outline" onClick={() => show(true)}>
            <Plus />
            创建项目
          </button>
        )}
      </Header>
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
      {!step ? (
        <>
          <h2>你想监控什么？</h2>
          <div className="connect">
            <div>
              {Object.entries(methods).map(([key, [I, title, sub]]) => (
                <button
                  key={key}
                  aria-current={key === mode ? 'page' : undefined}
                  onClick={() => go('install', pid, { mode: key, env })}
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
            <section>
              <h2>{methods[mode][3]}</h2>
              <p>{host ? '只读发现，确认后才会启用监控。' : '确认后才会开始检测。'}</p>
              {!host && !p ? (
                <button className="primary" onClick={() => show(true)}>
                  创建第一个项目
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
                        <input required value={url} onChange={(e) => site(e.target.value)} />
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
                      <Field label="服务器名称">
                        <input required disabled={!!r.focus} value={label} onChange={(e) => rename(e.target.value)} />
                      </Field>
                      <Field label="发现范围与模拟连接情况">
                        <Select
                          label="模拟连接情况"
                          options={['自动检测', '仅主机', '容器权限不足', '连接超时']}
                          value={limited}
                          onChange={limit}
                        />
                      </Field>
                      <details>
                        <summary>安装说明与权限</summary>
                        <p>
                          正式接入时，在 Linux 主机上运行一次性配对命令。自动检测 Docker、Caddy 和
                          Nginx，只读取可见的元数据。远程维护需要另外授权。
                        </p>
                      </details>
                      <p>原型仅演示配对过程，不生成真实命令。</p>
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
                        <Field label="授权范围">
                          <Select
                            label="平台项目"
                            options={['weekly-web', 'studio-app', 'preview-service']}
                            value={platformApp}
                            onChange={app}
                          />
                        </Field>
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
                      (host && !label.trim()) || (mode === 'job' && !name.trim()) || (mode === 'cloud' && !allowed)
                    }
                  >
                    {host ? '模拟连接并扫描' : '预览监控项'} <ArrowRight />
                  </button>
                </form>
              )}
            </section>
          </div>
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
          {mode === 'cloud' &&
            s.nodes
              .filter((n) => n.provider)
              .map((n) => <Line key={n.id} title={n.provider} sub={n.name + ' · ' + n.env} onClick={() => asset(n)} />)}
        </>
      ) : step < 3 ? (
        <section className="narrow">
          <button className="crumb" onClick={() => next(step === 2 && host ? 1 : 0)}>
            <ArrowLeft />
            返回修改
          </button>
          <h2>{step === 1 ? '确认发现结果' : '预览监控项'}</h2>
          <p>
            {step === 1
              ? '请逐项确认项目和环境。自动识别仅供参考，取消勾选可排除资源。跨环境关系不在同一张拓扑里展示。'
              : (host ? label : p.name + ' · ' + env + '环境') + ' · 确认前不会添加监控。'}
          </p>
          {limited === '容器权限不足' && <p className="warn">容器权限不足，仅显示可见资源。已有记录会保留。</p>}
          {(step === 1 ? rows : chosen).map((n) => (
            <div className="line" key={n.id}>
              <label>
                {step === 1 && (
                  <input
                    type="checkbox"
                    checked={n.selected}
                    disabled={n.type === '服务器' || n.locked}
                    onChange={(e) => set(rows.map((x) => (x === n ? { ...x, selected: e.target.checked } : x)))}
                  />
                )}{' '}
                {n.name}
                <small>
                  {n.type} · {n.env}环境 · {n.old ? '复用已有记录' : n.proof || '新增检查'}
                </small>
              </label>
              {step === 1 && !n.old && (
                <Select
                  label={n.name + ' 环境'}
                  value={n.env}
                  options={[...new Set(['生产', '测试', env])]}
                  onChange={(v) => set(rows.map((a) => (a === n ? { ...a, env: v } : a)))}
                />
              )}
              {step === 1 && n.group !== 0 && !n.old ? (
                <Select
                  label={n.name + ' 归属'}
                  value={n.group}
                  options={[
                    ...names
                      .map((name, id) => ({ name, id }))
                      .slice(1)
                      .filter((x) => x.id !== 3),
                    ...s.projects.filter((p) => !names.includes(p.name)),
                  ]}
                  onChange={(g) =>
                    set(rows.map((x) => (x === n ? { ...x, group: s.projects.some((p) => p.id === g) ? g : +g } : x)))
                  }
                />
              ) : (
                <span>
                  {n.locked
                    ? '仅所有者可重新纳管'
                    : n.restore
                      ? '选中后恢复检查'
                      : n.old
                        ? '保留原设置'
                        : host
                          ? names[n.group] || s.projects.find((p) => p.id === n.group)?.name
                          : n.type === '证书'
                            ? '每日'
                            : s.policy.interval}
                </span>
              )}
            </div>
          ))}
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
          {chosen.some((n) => n.group === 4) && <p className="warn">请为选中的资源指定项目。</p>}
          <div className="actions end">
            <button onClick={() => next(0)}>取消预览</button>
            <button
              className="primary"
              disabled={!chosen.length || chosen.some((n) => n.group === 4)}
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
                      n.state = 'ok'
                      if (n.type === '服务器') Object.assign(n, { disk: 43, rx: 1.2, tx: 0.4 })
                      if (n.type === '容器') Object.assign(n, { cpu: 7, memory: 13, restarts: 0 })
                      if (n.type === '证书') Object.assign(n, { match: '匹配', chain: '通过' })
                      if (n.type === '域名') n.dns = '正常'
                    }
                  }),
                )
                next(4)
              } else if (samples[0]?.projects.length) go('map', samples[0].projects[0], { env: samples[0].env })
              else go('devices')
            }}
          >
            {step === 3 ? '新增资源在收到首次结果前保持待验证。' : '选择一项查看详情，或前往通知中心试发。'}
          </Hint>
          {samples.map((n) => (
            <Line
              key={n.id}
              title={n.name}
              sub={n.state === 'ok' ? n.detail : n.state === 'pending' ? '待验证' : '保留原有状态'}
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
