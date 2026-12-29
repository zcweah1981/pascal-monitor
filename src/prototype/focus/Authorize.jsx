import React, { useState } from 'react'
import { Copy, ArrowRight, CheckCircle, TerminalWindow } from '@phosphor-icons/react'
import { vendorName } from './providers'
import { identities, available, targets } from './connections'

export function Authorize({ provider, existing, links, save, cancel }) {
  const [method, change] = useState(
    existing?.mode ||
      provider.modes.find(([m]) => vendorName(provider, m) === existing?.vendor)?.[0] ||
      provider.modes[0][0],
  )
  const [, ids, secret, permission] = provider.modes.find(([m]) => m === method)
  const vendor = vendorName(provider, method)
  const kind = method === 'DNS' ? 'DNS' : '云平台'
  const taken = (i) =>
    links.some((c) => c.vendor === vendor && c.account === i && (c.mode || method) === method)
  const [account, setAccount] = useState(
    existing?.account ??
      Math.max(
        0,
        identities.findIndex((_, i) => !taken(i)),
      ),
  )
  const [name, rename] = useState(existing?.name || '')
  const [phase, setPhase] = useState('empty')
  const [scopes, scope] = useState(existing?.scopes || [])
  const [auto, toggle] = useState(existing?.auto ?? true)
  const duplicate = !existing && taken(account)
  const narrow =
    (provider.name === 'Cloudflare' && method === 'DNS') ||
    provider.name === 'DigitalOcean DNS' ||
    method === '单环境'
  const options = available(account).slice(0, narrow ? 1 : 2)
  const c = {
    ...existing,
    kind,
    vendor,
    account,
    mode: method,
    scopes,
    auto,
    name: name.trim() || vendor + ' · ' + identities[account].split(' ')[0],
  }
  const valid = scopes.length > 0 && !duplicate
  function reset() {
    setPhase('empty')
    scope([])
  }
  return (
    <section className="grant">
      <div className="row">
        <h3>
          {existing ? '更新授权' : '连接账号'} · {provider.name}
        </h3>
        <button className="back" onClick={cancel}>
          取消
        </button>
      </div>
      {provider.modes.length > 1 && (
        <nav>
          {provider.modes.map(([mode]) => (
            <button
              key={mode}
              disabled={!!existing && mode !== method}
              className={method === mode ? 'chosen' : ''}
              onClick={() => {
                if (mode !== method) {
                  change(mode)
                  reset()
                }
              }}
            >
              {mode}
            </button>
          ))}
        </nav>
      )}
      <div className="grantFields">
        <label>
          示例账号
          <select
            disabled={!!existing}
            value={account}
            onChange={(e) => {
              setAccount(Number(e.target.value))
              reset()
            }}
          >
            {identities.map((id, i) => (
              <option key={id} value={i}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label>
          账号备注
          <input
            maxLength={44}
            placeholder={c.name}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
        </label>
      </div>
      <small>只读范围 · {permission}</small>
      <details className="how">
        <summary>如何获取{secret || '授权信息'}？</summary>
        <p>{provider.guide}</p>
        <a target="_blank" rel="noreferrer" href={provider.url}>
          查看官方说明 ↗
        </a>
      </details>
      {duplicate ? (
        <p className="risk">该账号已连接，请切换示例账号或在原账号更新授权。</p>
      ) : (
        <>
          <div className="grantFields">
            {ids &&
              ids.split('|').map((id) => (
                <label key={id}>
                  {id}
                  <input
                    readOnly
                    value={
                      phase === 'empty'
                        ? ''
                        : id.includes('域名')
                          ? options[0].domain
                          : id.includes('邮箱')
                            ? 'reader@example.com'
                            : id.includes('可选')
                              ? ''
                              : 'demo-' + (account + 1) + '-example'
                    }
                    placeholder={id.includes('可选') ? '留空读取全部可见项目' : '使用下方示例填充'}
                  />
                </label>
              ))}
            {secret && (
              <label>
                {secret}
                <input
                  readOnly
                  autoComplete="off"
                  value={phase === 'empty' ? '' : '••••••••  示例凭据'}
                  placeholder="仅限示例，禁止输入真实密钥"
                />
              </label>
            )}
          </div>
          <small>原型仅使用示例。正式接入请按最小范围授权，令牌本身可能拥有写权限。</small>
          {phase === 'denied' && (
            <p role="alert" className="risk">
              权限不足，未保存。请对照上方只读范围，检查账号和所选资源后重新验证。
            </p>
          )}
          {phase === 'verified' ? (
            <>
              <b className="ok">模拟验证通过 · 选择允许发现的{kind === 'DNS' ? '域名' : '项目'}</b>
              {options.map((t) => (
                <label key={t.id}>
                  <input
                    type="checkbox"
                    checked={scopes.includes(t.id)}
                    onChange={(e) =>
                      scope(e.target.checked ? [...scopes, t.id] : scopes.filter((id) => id !== t.id))
                    }
                  />
                  {kind === 'DNS' ? t.domain : t.team + ' / ' + t.name + ' · 生产环境'}
                </label>
              ))}
              <label>
                <input type="checkbox" checked={auto} onChange={(e) => toggle(e.target.checked)} />
                自动发现范围内的新增资源
              </label>
              <div className="line">
                <button className="primary" disabled={!valid} onClick={() => save(c, true)}>
                  保存并自动发现 <ArrowRight />
                </button>
                <button className="plain" disabled={!valid} onClick={() => save(c, false)}>
                  仅保存授权
                </button>
              </div>
            </>
          ) : phase === 'empty' ? (
            <button className="outline" onClick={() => setPhase('filled')}>
              填入示例{secret ? '凭据' : '配置'}
            </button>
          ) : (
            <div className="line">
              <button className="primary" onClick={() => setPhase('verified')}>
                验证连接
              </button>
              <button className="plain" onClick={() => setPhase('denied')}>
                模拟权限不足
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
export function Server({ existing, links, save }) {
  const hosts = links.filter((c) => c.kind === '服务器')
  const [method, choose] = useState(existing ? 2 : 0)
  const [hostId, select] = useState(existing?.id || hosts[0]?.id || '')
  const [copied, label] = useState('')
  const repairing = method === 2
  const host = hosts.find((c) => c.id === hostId)
  const free = targets.filter((t) => !hosts.some((c) => c.scopes.includes(t.id)))
  const [site, route] = useState(free[0]?.id)
  const alias = 'vps-' + site
  const info = [
    '在自己的服务器终端用 sudo 执行。安装后 Agent 以低权限运行。',
    '将说明交给已有服务器访问权限的智能体，安装前核对目标主机。',
    '在原设备上重新配对，替换原设备凭据，保留历史和关联。',
  ][method]
  const command =
    method === 1
      ? '仅演示，不执行。请在已授权的目标 VPS 核对主机身份，通过本机安全配对流程安装 Pascal Agent，仅采集健康信息，不改业务配置。'
      : repairing
        ? '# 演示 · pascal-agent pair --host <原设备>'
        : '# 演示 · sudo pascal-agent install --read-only'
  return (
    <>
      <p>在 Linux 服务器上安装，自动识别网站、容器和服务。无需预建项目。</p>
      <section className="box">
        <nav>
          {['一条命令', '智能体安装', '重新配对'].map((m, i) => (
            <button
              className={method === i ? 'chosen' : ''}
              key={m}
              onClick={() => {
                choose(i)
                label('')
              }}
            >
              {m}
            </button>
          ))}
        </nav>
        {repairing &&
          (host ? (
            <label>
              原设备
              <select value={hostId} onChange={(e) => select(e.target.value)}>
                {hosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} · {h.id}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>还没有已配对设备，请先安装 Agent。</p>
          ))}
        {!repairing && !free.length && <p>示例主机已全部连接，可重新配对。</p>}
        <p>{info}</p>

        {(repairing ? host : site) && (
          <>
            <div className="agentCommand">
              <code>{command}</code>
              <button
                className="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(command)
                    label('已复制示例')
                  } catch {
                    label('请手动复制上方说明')
                  }
                }}
              >
                <Copy />
                {copied || (method === 1 ? '复制智能体说明' : '复制示例命令')}
              </button>
            </div>
            <div className="agentTrust">
              <span>
                <CheckCircle />
                无需提交 SSH 私钥或 root 密码
              </span>
              <span>
                <CheckCircle />
                只读发现，不修改业务配置
              </span>
            </div>
            <div className="row agentWait">
              <div>
                <b>
                  <TerminalWindow /> 等待服务器连接
                </b>
                <small>配对码仅供一次使用。演示命令不可执行。</small>
              </div>
              <button
                className="primary"
                onClick={() =>
                  save(
                    repairing
                      ? host
                      : { kind: '服务器', vendor: '服务器', name: alias, auto: true, scopes: [site] },
                    true,
                  )
                }
              >
                {repairing ? '模拟重新配对' : '模拟连接成功'}
                <ArrowRight />
              </button>
            </div>
            {!repairing && free.length > 1 && (
              <details>
                <summary>切换演示主机 · {alias}</summary>
                <label>
                  模拟目标主机
                  <select value={site} onChange={(e) => route(e.target.value)}>
                    {free.map((t) => (
                      <option key={t.id} value={t.id}>
                        vps-{t.id} · Linux
                      </option>
                    ))}
                  </select>
                </label>
              </details>
            )}
          </>
        )}
      </section>
    </>
  )
}
export function Website({ save }) {
  const [url, input] = useState('')
  const [error, fail] = useState('')
  return (
    <>
      <h1>监控网站</h1>
      <form
        className="box"
        onSubmit={(e) => {
          e.preventDefault()
          try {
            const u = new URL(url.includes('://') ? url : 'https://' + url)
            if (
              !['http:', 'https:'].includes(u.protocol) ||
              !u.hostname.includes('.') ||
              u.username ||
              u.password ||
              u.search ||
              u.hash ||
              u.port
            )
              throw Error()
            const match = targets.find((t) => t.domain === u.hostname && u.pathname === '/')
            save(
              {
                name: match?.name || u.hostname + (u.pathname === '/' ? '' : u.pathname),
                domain: u.hostname,
                path: u.pathname,
                http: u.protocol === 'http:',
                scopes: [match?.id || u.href],
                vendor: '网站',
                kind: '网站',
                auto: true,
              },
              true,
            )
          } catch {
            fail('请填写公开网址，不含账号、端口、查询参数或密钥。')
          }
        }}
      >
        <p>无需安装 Agent。检查页面、域名解析和 HTTPS 证书。</p>
        <input
          aria-label="网址"
          placeholder="https://example.com"
          value={url}
          onChange={(e) => input(e.target.value)}
        />
        {error && <p className="risk">{error}</p>}
        <button className="primary">
          预览监控
          <ArrowRight />
        </button>
      </form>
    </>
  )
}
