import React, { useState } from 'react'
import { Copy, ArrowRight, CheckCircle, TerminalWindow } from '@phosphor-icons/react'
import { vendors } from '../studio/dns'
import { identities, available, targets } from './connections'

const providers = {
  云平台: [
    ['Vercel', 'API Token', '团队、项目、部署和绑定域名'],
    ['Railway', 'API Token', '项目、环境和服务部署'],
    ['Supabase', 'API Token', '项目和服务健康，不读取业务数据'],
    ['Cloudflare', 'API Token', 'Pages 和 Workers 部署'],
  ],
  DNS: vendors.map(([name, auth, scope]) => [
    name === 'Cloudflare' ? 'Cloudflare DNS' : name,
    auth,
    scope,
  ]),
}
export function Permission({ connection: c }) {
  const info = providers[c.kind]?.find(([v]) => v === c.vendor)
  return (
    <p>
      {info
        ? info[1] + ' · 仅读取' + (c.kind === 'DNS' ? '域名和解析记录（' + info[2] + '）' : info[2])
        : c.kind === '服务器'
          ? '本机配对 · 只读采集主机、容器与代理信息'
          : '公网检测 · 不需要账号授权'}
    </p>
  )
}
export function Authorize({ kind, existing, links, save, manage }) {
  const [account, setAccount] = useState(existing?.account ?? 0)
  const [vendor, change] = useState(existing?.vendor ?? providers[kind]?.[0][0] ?? kind)
  const [name, rename] = useState(existing?.name || '')
  const [verified, verify] = useState(false)
  const [scopes, scope] = useState(existing?.scopes || [])
  const [auto, toggle] = useState(existing?.auto ?? true)
  const [denied, deny] = useState(false)
  const duplicate = links.find((c) => !existing && c.vendor === vendor && c.account === account)
  const c = {
    ...existing,
    kind,
    vendor,
    account,
    scopes,
    auto,
    name: name.trim() || vendor + ' · ' + identities[account].split(' ')[0],
  }
  const valid = scopes.length > 0 && !duplicate
  return (
    <>
      <h1>{existing ? '管理授权' : '连接' + kind}</h1>
      <section className="box">
        <label>
          服务商
          <select
            disabled={!!existing}
            value={vendor}
            onChange={(e) => {
              change(e.target.value)
              verify(false)
              scope([])
              deny(false)
            }}
          >
            {providers[kind].map(([v]) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label>
          示例账号
          <select
            disabled={!!existing}
            value={account}
            onChange={(e) => {
              setAccount(+e.target.value)
              verify(false)
              scope([])
              deny(false)
            }}
          >
            {identities.map((a, i) => (
              <option value={i} key={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label>
          连接别名
          <input
            maxLength={42}
            placeholder={c.name}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
        </label>
        <Permission connection={c} />
        {duplicate ? (
          <>
            <p className="risk">该账号已连接为「{duplicate.name}」。可调整范围，或切换另一个账号。</p>
            <button className="outline" onClick={() => manage(duplicate)}>
              管理已有连接
            </button>
          </>
        ) : !verified ? (
          <>
            <small>使用示例只读身份验证。无需填写令牌，验证不会创建监控。</small>
            {denied && <p className="risk">缺少读取权限，未保存连接。请核对上述权限后重新验证。</p>}
            <div className="row">
              <button className="plain" onClick={() => deny(true)}>
                模拟权限不足
              </button>
              <button className="primary" onClick={() => verify(true)}>
                {existing ? '模拟更新并验证' : '验证示例授权'}
                <ArrowRight />
              </button>
            </div>
          </>
        ) : (
          <>
            <b className="ok">验证通过 · 选择允许发现的{kind === 'DNS' ? '域名' : '项目'}</b>
            {available(account).map((t) => (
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
            <div className="row">
              <button className="outline" disabled={!valid} onClick={() => save(c, false)}>
                仅保存连接
              </button>
              <button className="primary" disabled={!valid} onClick={() => save(c, true)}>
                保存并统一发现
                <ArrowRight />
              </button>
            </div>
          </>
        )}
      </section>
    </>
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
      <div>
        <h1>安装轻量 Agent</h1>
        <p>连接 Linux 服务器，自动发现网站、容器和服务。无需预先创建项目。</p>
      </div>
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
