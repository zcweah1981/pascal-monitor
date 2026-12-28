import { Findings } from './Findings.jsx'
import React, { useState } from 'react'
import { ArrowLeft, ArrowRight, ShieldCheck, Globe, Plus } from '@phosphor-icons/react'
import { Header, Select, Field, Line, Modal, Confirm, useStudio } from './UI'
import { uid, scopeName } from './model'
import { vendors, zones, accounts, addChecks, candidates } from './dns'

function Connect({ vendor, close, connected }) {
  const { s, change } = useStudio()
  const [name, method, permissions] = vendor
  const [account, pick] = useState(accounts[0]),
    [zone, scope] = useState(zones[0]),
    [denied, fail] = useState(false)
  const existing = s.dnsAccounts?.some((x) => x.name === name && x.zone === zone && x.account === account)
  return (
    <Modal title={name + ' · 只读发现'} close={close}>
      <p>只读访问选定的公网区域，不改解析，不读取 TXT 内容。使用演示账号，无需填写密钥。</p>
      <Line title={method} sub={permissions} />
      <Field label="演示账号">
        <Select label="演示账号" value={account} onChange={pick} options={accounts} />
      </Field>
      <Field label="授权区域">
        <Select label="授权区域" value={zone} onChange={scope} options={zones} />
      </Field>
      <label>
        <input type="checkbox" checked={denied} onChange={(e) => fail(e.target.checked)} /> 模拟缺少记录读取权限
      </label>
      {denied ? (
        <p className="warn" role="alert">
          无法读取记录，请检查只读权限。已接入的监控保持运行。
        </p>
      ) : existing ? (
        <p>此账号和区域已连接，可直接查看发现结果。</p>
      ) : null}
      <div className="actions end">
        <button className="outline" onClick={close}>
          取消
        </button>
        <button
          className="primary"
          disabled={denied}
          onClick={() => {
            if (!existing)
              change('已模拟连接 ' + name, (d) => {
                d.dnsAccounts = [...(d.dnsAccounts || []), { id: uid(), name, zone, account }]
              })
            connected()
          }}
        >
          {existing ? '查看发现结果' : '授权并发现'}
        </button>
      </div>
    </Modal>
  )
}

export function DnsInstall() {
  const { s, change, go, r } = useStudio()
  const sources = s.dnsAccounts || []
  const [vendor, open] = useState(null),
    [drop, disconnect] = useState(null),
    [review, show] = useState(!!sources.length && r.mode !== 'dns-add'),
    [done, finish] = useState([])
  const [fresh] = useState(() => zones.map((zone, i) => ({ id: uid(), name: i ? '星桥海外' : '星桥商城', zone })))
  const [edits, modify] = useState({}),
    [excluded, exclude] = useState([])
  const projects = [...s.projects, ...fresh]
  const rows = candidates(s).map((n) => {
    const scope =
      edits[n.host] ||
      n.suggested ||
      (s.projects.find((p) => p.id === r.id) || fresh.find((x) => x.zone === n.zone)).id + '/' + n.env
    return { ...n, scope }
  })
  const selected = rows.filter((n) => !n.duplicate && !excluded.includes(n.host))
  const needed = fresh.filter((p) => selected.some((n) => n.scope.startsWith(p.id + '/')))
  const [names, rename] = useState({})
  const planned = projects.map((p) => ({ ...p, name: (names[p.id] ?? p.name).trim() }))
  const invalid = needed.some((p) => {
    const label = planned.find((x) => x.id === p.id).name
    return !label || planned.some((x) => x.id !== p.id && x.name === label)
  })
  const next = (v) => {
    open(null)
    show(v)
    finish([])
    window.scrollTo(0, 0)
  }
  const [advanced, detail] = useState(false)
  if (review && sources.length && !done.length && !advanced) return <Findings scanning advanced={() => detail(true)} />
  const back = () => go('install')
  return (
    <>
      <Header title="从 DNS 发现网站" sub="连接一个或多个账号，统一核对网站、解析和证书。">
        <button className="outline" onClick={back}>
          <ArrowLeft />
          连接来源
        </button>
      </Header>
      <section className="bridge dnsPane">
        {done.length ? (
          <>
            <h2>已完成模拟首次检查</h2>
            <p>检查结果已更新到项目。已有资源保留原状态和历史。</p>
            {done.map((k) => (
              <Line
                key={k}
                title={scopeName(s, k)}
                sub="查看项目拓扑"
                onClick={() => go('map', k.split('/')[0], { env: k.split('/')[1] })}
              />
            ))}
            <div className="actions end">
              <button className="outline" onClick={() => next(false)}>
                管理 DNS 账号
              </button>
              <button className="primary" onClick={() => go('assets', '', { cat: '域名' })}>
                查看域名
              </button>
            </div>
          </>
        ) : review && sources.length ? (
          <>
            <div className="spread">
              <h2>发现 {rows.length} 个网站候选</h2>
              <button className="link" onClick={() => next(false)}>
                <Plus />
                连接其他账号
              </button>
            </div>
            <p>已合并同名记录。域名只能提示归属，确认前请核对项目和环境。邮件、验证和泛域名记录已跳过。</p>
            {needed.map((p) => (
              <Field key={p.id} label={p.zone + ' · 新项目名称'}>
                <input
                  maxLength={40}
                  value={names[p.id] ?? p.name}
                  onChange={(e) => rename({ ...names, [p.id]: e.target.value })}
                />
              </Field>
            ))}
            {invalid && (
              <p role="alert" className="warn">
                请填写不同的项目名称，或在下方选择已有项目。
              </p>
            )}
            {rows.map((n) => (
              <div key={n.host} className="platformItem">
                <label>
                  <input
                    type="checkbox"
                    aria-label={'选择 ' + n.host}
                    disabled={n.duplicate}
                    checked={selected.includes(n)}
                    onChange={(e) =>
                      exclude(e.target.checked ? excluded.filter((h) => h !== n.host) : [...excluded, n.host])
                    }
                  />
                  <span>
                    <b>{n.host}</b>
                    <small>
                      {n.types.join(' / ')} ·{' '}
                      {n.duplicate
                        ? '需核对已有资源'
                        : n.resources.length
                          ? '复用 ' + n.resources.length + ' 项检查'
                          : n.suggested
                            ? '匹配已有部署'
                            : '建议归属'}
                    </small>
                  </span>
                </label>
                <small>{n.sources.map((x) => x.name + ' · ' + x.account).join('、')}</small>
                {n.duplicate ? (
                  <button className="link" onClick={() => go('assets', '', { cat: '域名' })}>
                    查看已有资源
                  </button>
                ) : n.resources.length ? (
                  <span>{scopeName(s, n.scope)}</span>
                ) : (
                  <Select
                    label={n.host + ' 归属'}
                    value={n.scope}
                    disabled={!selected.includes(n)}
                    onChange={(v) => modify({ ...edits, [n.host]: v })}
                    options={planned.flatMap((p) =>
                      ['生产', '测试'].map((e) => ({ id: p.id + '/' + e, name: (p.name || '新项目') + ' · ' + e })),
                    )}
                  />
                )}
              </div>
            ))}
            <p>将为所选网址检查 DNS、HTTPS 和证书，不会自动建立业务调用关系。</p>
            <div className="bridgeFooter">
              <button onClick={() => next(false)}>管理账号</button>
              <button
                className="primary"
                disabled={!selected.length || invalid}
                onClick={() => {
                  let keys
                  change('已确认 DNS 发现并模拟首次检查', (d) => {
                    keys = addChecks(d, selected, planned)
                  })
                  finish(keys)
                  window.scrollTo(0, 0)
                }}
              >
                确认并模拟检查（{selected.length}）<ArrowRight />
              </button>
            </div>
          </>
        ) : (
          <>
            {!!sources.length && (
              <>
                <div className="spread">
                  <h2>已连接的区域</h2>
                  <button className="primary" onClick={() => next(true)}>
                    核对发现（{rows.length}）<ArrowRight />
                  </button>
                </div>
                {sources.map((x) => (
                  <Line key={x.id} title={x.zone} sub={x.name + ' · ' + x.account}>
                    <button className="link" onClick={() => disconnect(x)}>
                      断开
                    </button>
                  </Line>
                ))}
              </>
            )}
            <h2>选择 DNS 服务商</h2>
            <p>选择管理域名解析的平台。可在同一工作空间连接多个服务商和账号。</p>
            <div className="dnsVendors">
              {vendors.map((v) => (
                <button key={v[0]} onClick={() => open(v)}>
                  <Globe />
                  <span>
                    {v[0]}
                    <small>{v[1]}</small>
                  </span>
                  <ArrowRight />
                </button>
              ))}
            </div>
            <p className="bridgeTip">
              <ShieldCheck />
              仅模拟读取公开区域的 A、AAAA 和 CNAME 记录，不连接真实账号。
            </p>
            <button className="link" onClick={() => go('install', '', { mode: 'address' })}>
              没有找到服务商？直接输入网址 <ArrowRight />
            </button>
          </>
        )}
        {vendor && (
          <Connect
            vendor={vendor}
            close={() => open(null)}
            connected={() => (r.mode === 'dns-add' ? go('install', '', { mode: 'scan' }) : next(true))}
          />
        )}
        {drop && (
          <Confirm
            title="断开 DNS 账号"
            action="确认断开"
            close={() => disconnect(null)}
            onYes={() => {
              change('已断开 DNS 区域', (d) => {
                d.dnsAccounts = d.dnsAccounts.filter((x) => x.id !== drop.id)
              })
              modify({})
              exclude([])
            }}
          >
            <p>
              停止从 {drop.name} 的 {drop.account} 同步 {drop.zone}。已经确认的网站、解析和证书检查继续运行。
            </p>
          </Confirm>
        )}
      </section>
    </>
  )
}
