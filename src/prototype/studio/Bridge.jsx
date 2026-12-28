import React, { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  ShieldCheck,
  Cloud,
  Database,
  HardDrives,
  Triangle,
  Train,
  Globe,
  Plugs,
} from '@phosphor-icons/react'
import { useStudio, Header, Modal, Select, Field, Confirm, Line } from './UI'
import { assign, check, scopes, scopeName, visible, uid, ruleSummary, policyFor, splitScope } from './model'
import { providers, sources, discover, allowed, recommend, authorize, propose, commitPlan, usable } from './platforms'
import './bridge.css'

const icons = { Vercel: Triangle, Railway: Train, Cloudflare: Cloud, Supabase: Database, VPS: HardDrives }
export function Brand({ name }) {
  const I = icons[name] || Globe
  return (
    <span className="sourceMark">
      <I />
      <b>{name || '公网探测'}</b>
    </span>
  )
}

export function Grant({ name, close, connected = close }) {
  const { s, change } = useStudio()
  const [method, scope, reads, tip] = sources[name]
  const [result, set] = useState('正常')
  const [range, limit] = useState(s.access?.[name] || '生产与测试')
  const [verified, verify] = useState(false)
  const [revoke, ask] = useState(false)
  const active = s.grants?.[name]
  const count = s.nodes.filter((n) => n.provider === name && n.upstream && visible(n)).length
  if (revoke)
    return (
      <Confirm
        title="撤销模拟授权"
        action="确认撤销"
        close={() => ask(false)}
        onYes={() => {
          change('已撤销 ' + name + ' 授权', (d) => authorize(d, name, false))
          close()
        }}
      >
        <p>
          此工作空间中 {count} 个 {name}{' '}
          节点会停止同步。保留已确认的依赖和历史，过期数据不参与新建议。公网检查继续独立运行。
        </p>
      </Confirm>
    )
  return (
    <Modal title={name + ' · 只读接入'} close={close}>
      <p>使用内置演示凭据，不输入真实密钥，也不会连接外部服务。</p>
      <Line title={method} sub={scope} />
      <Line title="允许读取" sub={reads} />
      <p>{tip}</p>
      {active === false && <p>重新接入后，原有节点需通过新检查才会恢复正常。</p>}
      <div className="bridgeFields">
        <Field label="演示读取范围">
          <Select
            label="演示读取范围"
            value={range}
            options={['生产与测试', '生产', '测试']}
            onChange={(v) => {
              limit(v)
              verify(false)
            }}
          />
        </Field>
        <Field label="模拟验证结果">
          <Select
            label="模拟验证结果"
            value={result}
            options={['正常', '权限不足', '授权过期']}
            onChange={(v) => {
              set(v)
              verify(false)
            }}
          />
        </Field>
      </div>
      {active && s.access?.[name] !== range && <p className="warn">范围外的已有节点会标为授权失效，原有历史保留。</p>}
      {verified &&
        (result === '正常' ? (
          <p className="signal ok">
            <CheckCircle /> 已验证 · {scope}
          </p>
        ) : (
          <p role="alert" className="warn">
            {result}。{result === '权限不足' ? '缺少读取权限，请核对授权范围。' : '请更换演示凭据后重试。'}
            原连接保持不变。
          </p>
        ))}
      <div className="actions end">
        {active && (
          <button className="link" onClick={() => ask(true)}>
            撤销授权
          </button>
        )}
        {verified && result === '正常' ? (
          <button
            className="primary"
            onClick={() => {
              change('已验证 ' + name + ' 只读接入', (d) => authorize(d, name, true, range))
              connected()
            }}
          >
            确认只读接入
          </button>
        ) : (
          <button className="primary" onClick={() => verify(true)}>
            验证演示授权
          </button>
        )}
      </div>
    </Modal>
  )
}

export function Bridge() {
  const { s, r, go, change } = useStudio()
  const [step, setStep] = useState(0),
    [grant, open] = useState(''),
    [env, stage] = useState(r.env === '测试' ? '测试' : '生产')
  const [fresh, refresh] = useState(uid)
  const [name, rename] = useState('星桥商城')
  const [preferred, pick] = useState(s.projects.find((p) => p.id === r.id)?.id)
  const projects = [...s.projects, { id: fresh, name: name.trim() || '新项目' }]
  const [overrides, adjust] = useState({}),
    [choices, decide] = useState({}),
    [selected, choose] = useState(null)
  const [saved, save] = useState([])
  const connected = providers.filter((v) => s.grants?.[v])
  const permitted = connected.filter((k) => allowed(s, k, env))
  const inputs = discover(s, env)
  const ambiguous = inputs.filter(
    (n) => n.url && inputs.some((x) => x !== n && x.url && new URL(x.url).href === new URL(n.url).href),
  )
  const suggestions = recommend(s, inputs)
  const pid = preferred || (suggestions.length === 1 ? suggestions[0] : fresh)
  const rows = inputs.map((n) => {
    const existing = s.nodes.find((x) => x.id === n.id)
    return existing || assign(n, [overrides[n.id] || pid + '/' + env])
  })
  const included = rows.filter((n) => visible(n) && (!selected || selected.includes(n.id)))
  const links = propose(s, included).map((x) => ({ ...x, ...choices[x.key] }))
  const accepted = links.filter((x) => x.action === 'accept')
  const get = (id) => included.find((n) => n.id === id)

  const scopesUsed = [...new Set(included.flatMap(scopes))]
  const newProject = scopesUsed.some((k) => splitScope(k)[0] === fresh)
  const badName = newProject && (!name.trim() || s.projects.some((p) => p.name === name.trim()))
  const next = (i) => {
    setStep(i)
    window.scrollTo(0, 0)
  }
  const reset = () => {
    adjust({})
    decide({})
    choose(null)
  }
  const setLink = (key, value) => decide({ ...choices, [key]: value })
  const home = () => go('install')
  const commit = () => {
    change('已确认跨平台接入', (d) => commitPlan(d, projects, included, links))
    save(included.map((n) => n.id))
    next(4)
  }
  const ready = s.nodes.filter((n) => saved.includes(n.id))
  const pending = ready.some((n) => n.upstream && n.state === 'pending')
  return (
    <>
      <Header title="跨平台关联" sub="按业务核对不同平台的部署，确认后再加入项目拓扑。">
        <button className="outline" onClick={home}>
          <ArrowLeft />
          安装与集成
        </button>
      </Header>
      <ol className="steps" aria-label="跨平台接入进度">
        {['只读接入', '项目归属', '核对依赖', '确认预览', '查看拓扑'].map((v, i) => (
          <li key={v} aria-current={step === i ? 'step' : undefined} className={step > i ? 'done' : ''}>
            <span>{step > i ? '✓' : i + 1}</span>
            {v}
          </li>
        ))}
      </ol>
      <section className="bridge">
        {step === 0 && (
          <>
            <div className="spread">
              <h2>连接平台</h2>
              {connected.length > 0 && (
                <button className="link" onClick={() => go('install', '', { mode: 'results' })}>
                  按项目查看发现结果
                  <ArrowRight />
                </button>
              )}
              <small>已接入 {connected.length} / 5</small>
            </div>
            <p>仅模拟读取授权范围内的健康信息。可先接入一个平台，其他平台稍后补充。</p>
            <div className="providerList">
              {providers.map((key) => {
                const active = s.grants?.[key]
                return (
                  <div key={key} className="providerRow">
                    <Brand name={key} />
                    <div>
                      <b>{sources[key][1]}</b>
                      <small>
                        {sources[key][2]}
                        {active && ' · ' + s.access?.[key]}
                      </small>
                    </div>
                    <span className={active ? 'signal ok' : 'muted'}>
                      {active ? (
                        <>
                          <CheckCircle />
                          已验证
                        </>
                      ) : active === false ? (
                        '已撤销'
                      ) : (
                        '未接入'
                      )}
                    </span>
                    <button
                      className="outline"
                      aria-label={key + (active ? ' 管理授权' : ' 只读接入')}
                      onClick={() => open(key)}
                    >
                      {active ? '管理授权' : active === false ? '重新授权' : '只读接入'}
                    </button>
                  </div>
                )
              })}
            </div>
            <p className="bridgeTip">
              <ShieldCheck /> 演示使用内置样例，不访问真实账户。授权不会自动创建监控。
            </p>
            {grant && grant !== 'all' && (
              <Grant
                name={grant}
                close={() => {
                  open('')
                  reset()
                }}
              />
            )}
          </>
        )}
        {step === 1 && (
          <>
            <h2>这些资源属于哪个项目？</h2>
            <p>按平台环境、完整域名和部署标签分组。已确认的归属会保留，名称相似的资源需要手动核对。</p>
            <div className="bridgeFields">
              <Field label="目标项目">
                <Select
                  label="目标项目"
                  value={pid}
                  options={[...s.projects, { id: fresh, name: '创建新项目' }]}
                  onChange={(v) => {
                    pick(v)
                    reset()
                  }}
                />
              </Field>
              {pid === fresh && (
                <Field label="新项目名称">
                  <input aria-label="新项目名称" maxLength={40} value={name} onChange={(e) => rename(e.target.value)} />
                </Field>
              )}
              <Field label="发现范围">
                <Select
                  label="发现范围"
                  value={env}
                  options={['生产', '测试']}
                  onChange={(v) => {
                    stage(v)
                    reset()
                  }}
                />
              </Field>
            </div>
            {!inputs.length ? (
              <p className="warn">当前环境没有可读资源，请切换发现范围或调整平台授权。</p>
            ) : (
              <p>
                {suggestions.length === 1
                  ? '根据平台项目标识、已有部署或完整域名，建议归入 ' +
                    s.projects.find((p) => p.id === suggestions[0]).name +
                    '。'
                  : suggestions.length
                    ? '多个项目使用这些资源，请逐项核对归属。'
                    : '未匹配到唯一的已有项目，请确认建议名称或选择已有项目。'}
                {permitted.length !== connected.length && ' 未获此环境授权的平台已排除。'}
              </p>
            )}
            {ambiguous.length > 0 && (
              <p className="warn">同一网址有多条检查。仅勾选要关联的那一条，否则跳过该域名绑定。</p>
            )}
            {badName && (
              <p role="alert" className="warn">
                请填写唯一的项目名，或选择已存在的项目。
              </p>
            )}
            <div className="spread">
              <h3>
                已选 {included.length} / {rows.length} 项
              </h3>
              <small>可逐项纠正归属</small>
            </div>
            {rows.map((n) => {
              const old = s.nodes.some((x) => x.id === n.id)
              const on = included.includes(n)
              return (
                <div className="platformItem" key={n.id}>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={'接入 ' + n.name}
                      checked={on}
                      disabled={!visible(n)}
                      onChange={() => {
                        choose(
                          on ? included.filter((x) => x !== n).map((x) => x.id) : [...included, n].map((x) => x.id),
                        )
                        decide({})
                      }}
                    />
                    <span>
                      <b>{n.name}</b>
                      <small>
                        {n.provider || '公网探测'} · {n.signal || '独立公网检查'}
                      </small>
                    </span>
                  </label>
                  <small>{!visible(n) ? '已归档或移除' : old ? '沿用已有记录' : n.domain || n.type}</small>
                  {old ? (
                    <small>
                      {scopes(n)
                        .map((k) => scopeName(s, k))
                        .join('、')}
                    </small>
                  ) : (
                    <Select
                      label={n.name + ' 目标归属'}
                      value={scopes(n)[0]}
                      disabled={!on}
                      options={projects
                        .filter((p) => pid === fresh || p.id !== fresh)
                        .flatMap((p) =>
                          ['生产', '测试'].map((e) => ({ id: p.id + '/' + e, name: p.name + ' · ' + e })),
                        )}
                      onChange={(v) => {
                        adjust({ ...overrides, [n.id]: v })
                        decide({})
                      }}
                    />
                  )}
                </div>
              )
            })}
            {Object.keys(overrides).length > 0 && (
              <p className="warn">已手动更改归属。只有同一项目、同一环境内的资源会生成关联建议。</p>
            )}
          </>
        )}
        {step === 2 && (
          <>
            <div className="spread">
              <h2>核对依赖关系</h2>
              <small>
                已确认 {accepted.length} / {links.length} 条
              </small>
            </div>
            <p>箭头从使用方指向依赖项。绑定仅供定位，调用需要你确认。跳过的关系不会画入拓扑。</p>
            {!links.length && (
              <div className="bindingNote">没有新的关联建议。可以回到上一步核对环境，或在项目拓扑中手动添加依赖。</div>
            )}
            {links.map((x) => {
              const choices = included.filter((n) => n.id !== x.from && scopes(n).includes(x.scope) && usable(n))
              return (
                <div className="suggestion" key={x.key}>
                  <div>
                    <small>
                      {scopeName({ projects }, x.scope)} ·{' '}
                      {x.kind === '关联'
                        ? '域名绑定'
                        : x.kind === '承载'
                          ? '主机承载'
                          : x.action === 'accept'
                            ? '已核实调用'
                            : '待核实调用'}
                    </small>
                    <strong>
                      {get(x.from).name} <ArrowRight /> {get(x.target || x.to).name}
                    </strong>
                    <small>{x.target ? '已改为手动指定的依赖，原建议不再推荐。' : x.proof}</small>
                    {x.action === 'edit' && (
                      <Select
                        label={'纠正 ' + get(x.from).name + ' 的依赖'}
                        value={x.target || x.to}
                        options={choices.filter(
                          (n) =>
                            n.id === x.to ||
                            (!s.edges.some((e) => e[0] === x.from && e[1] === n.id) &&
                              !links.some((l) => l !== x && l.from === x.from && (l.target || l.to) === n.id)),
                        )}
                        onChange={(v) => setLink(x.key, { action: 'edit', target: v === x.to ? null : v })}
                      />
                    )}
                  </div>
                  <div className="actions">
                    {x.action === 'accept' || x.action === 'ignore' || (!x.action && x.ignored) ? (
                      <>
                        <span className={x.action === 'accept' ? 'signal ok' : 'muted'}>
                          {x.action === 'accept' ? '已确认' : '已忽略'}
                        </span>
                        <button className="link" onClick={() => setLink(x.key, { action: 'review' })}>
                          重新核对
                        </button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => setLink(x.key, { action: 'ignore' })}>忽略</button>
                        {x.kind === '依赖' && x.action !== 'edit' && (
                          <button className="link" onClick={() => setLink(x.key, { action: 'edit' })}>
                            纠正
                          </button>
                        )}
                        <button
                          className="outline"
                          onClick={() => setLink(x.key, { action: 'accept', target: x.target })}
                        >
                          确认
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
            {links.some((x) => x.action === 'edit') && <p className="warn">请确认纠正结果或忽略此建议。</p>}
          </>
        )}
        {step === 3 && (
          <>
            <h2>确认接入范围</h2>
            <div className="bindingNote">
              新增 {included.filter((n) => !s.nodes.some((a) => a.id === n.id)).length} 项资源 · 确认 {accepted.length}{' '}
              条关系 · 跳过 {links.length - accepted.length} 条建议
            </div>
            {scopesUsed.map((k) => (
              <section key={k}>
                <h3>{scopeName({ projects }, k)}环境</h3>
                {included
                  .filter((n) => scopes(n).includes(k))
                  .map((n) => (
                    <Line key={n.id} title={n.name} sub={n.provider || '独立公网检查'}>
                      {ruleSummary(policyFor(s, n))}
                    </Line>
                  ))}
                {accepted
                  .filter((x) => x.scope === k)
                  .map((x) => (
                    <Line
                      key={x.key}
                      title={get(x.from).name + ' → ' + get(x.target || x.to).name}
                      sub={x.target ? '手动纠正' : x.kind}
                    />
                  ))}
              </section>
            ))}
            <p>保留已有监控和历史。忽略的建议会在下次核对时标记，仍可重新确认。</p>
          </>
        )}
        {step === 4 && (
          <>
            <h2>{pending ? '已接入，等待首次检查' : '项目拓扑已更新'}</h2>
            {pending ? (
              <button
                className="primary"
                onClick={() =>
                  change('已模拟首次检查', (d) => {
                    for (const n of d.nodes)
                      if (n.upstream && saved.includes(n.id) && n.state === 'pending') check(d, n, true)
                  })
                }
              >
                模拟首次检查
              </button>
            ) : (
              [...new Set(ready.flatMap(scopes))].map((k) => (
                <Line
                  key={k}
                  title={scopeName(s, k) + '环境'}
                  sub="查看项目拓扑与影响路径"
                  onClick={() => go('map', splitScope(k)[0], { env: splitScope(k)[1] })}
                />
              ))
            )}
            <p>已确认的依赖可在拓扑图中调整。查看节点详情，或模拟异常后查看受影响的使用方。</p>
            <button
              className="outline"
              onClick={() => {
                refresh(uid())
                pick(undefined)
                reset()
                next(0)
              }}
            >
              继续接入
            </button>
          </>
        )}
        {step < 4 && (
          <div className="bridgeFooter">
            {step === 0 ? (
              connected.length < providers.length && (
                <button className="link" onClick={() => open('all')}>
                  <Plugs />
                  体验全部平台
                </button>
              )
            ) : (
              <button onClick={() => next(step - 1)}>上一步</button>
            )}
            <button
              className="primary"
              disabled={
                step === 0
                  ? !connected.length
                  : step === 1
                    ? !included.length || badName
                    : links.some((x) => x.action === 'edit')
              }
              onClick={() => (step === 3 ? commit() : next(step + 1))}
            >
              {['识别项目与环境', '核对依赖', '预览接入', '确认接入'][step]}
              <ArrowRight />
            </button>
          </div>
        )}
        {grant === 'all' && (
          <Confirm
            title="使用五组演示凭据"
            action="确认模拟授权"
            close={() => open('')}
            onYes={() => {
              change('已模拟授权五个平台', (d) =>
                providers.filter((k) => !d.grants?.[k]).forEach((k) => authorize(d, k, true)),
              )
              reset()
              open('')
            }}
          >
            <p>
              演示读取上方列出的部署、域名、服务健康与主机元数据。将补齐未接入或已撤销的平台，已验证的平台保留所选范围。不会访问真实账户。
            </p>
          </Confirm>
        )}
      </section>
    </>
  )
}
