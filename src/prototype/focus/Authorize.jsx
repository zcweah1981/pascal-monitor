import React, { useState } from 'react'
import { Copy, ArrowRight, CheckCircle, TerminalWindow } from '@phosphor-icons/react'
import { vendorName } from './providers'
import { identities, available, targets } from './connections'

export function Authorize({ provider, existing, links, save }) {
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
export function Command({ text, action }) {
  const [copied, label] = useState('')
  return (
    <div className="agentCommand">
      <code>{text}</code>
      <button
        className="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            label('已复制示例')
          } catch {
            label('请手动复制')
          }
        }}
      >
        <Copy />
        {copied || action}
      </button>
    </div>
  )
}

export function Server({ links, save }) {
  const hosts = links.filter((c) => c.kind === '服务器')
  const free = targets.filter((t) => !hosts.some((c) => c.scopes.includes(t.id)))
  const [site, route] = useState(free[0]?.id)
  const alias = 'vps-' + site
  if (!site) return <p>示例主机已全部连接。可在各服务器的「Agent 管理」中重新配对。</p>
  return (
    <>
      <p>在 Linux 服务器上任选一种方式安装，连接后自动发现网站、容器和服务。</p>
      <section className="box">
        <div>
          <h3>手动命令</h3>
          <small>在目标服务器的终端用 sudo 执行，安装后 Agent 以低权限运行。</small>
        </div>
        <Command text="# 演示 · sudo pascal-agent install --read-only" action="复制示例命令" />
        <div>
          <h3>智能体安装</h3>
          <small>复制说明，交给已有服务器访问权限的智能体。</small>
        </div>
        <Command
          text="仅演示，不执行。请先核对目标 VPS，再通过本机配对流程安装 Pascal Agent，仅采集健康信息。"
          action="复制智能体说明"
        />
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
              save({ kind: '服务器', vendor: '服务器', name: alias, auto: true, scopes: [site] }, true)
            }
          >
            模拟连接成功
            <ArrowRight />
          </button>
        </div>
        {free.length > 1 && (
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
      </section>
    </>
  )
}
