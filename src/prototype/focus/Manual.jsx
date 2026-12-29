import React, { useState } from 'react'
import {
  Globe,
  Planet,
  Code,
  LockKey,
  Plugs,
  Database,
  Clock,
  Robot,
  ArrowRight,
  ArrowLeft,
} from '@phosphor-icons/react'
import { manualPlan, changes, usable } from './connections'
import { nodes } from './model'
import { Site } from './Site'

const kinds = [
  ['网站', Planet, '访问、响应和证书', '网址', 'https://pine.example'],
  ['API 接口', Code, '状态码与响应时间', '接口地址', 'https://pine.example/health', ['GET', 'HEAD']],
  ['域名与 DNS', Globe, '解析结果与注册到期', '域名', 'pine.example', ['A', 'AAAA', 'CNAME']],
  ['SSL 证书', LockKey, '有效期与证书链', '域名', 'pine.example'],
  ['主机与端口', Plugs, '网络连通与服务响应', '主机名或 IP', 'edge.example', ['TCP', 'UDP']],
  [
    '数据库与缓存',
    Database,
    '只读查询或缓存响应',
    '实例地址',
    'db.example',
    ['PostgreSQL', 'MySQL', 'Redis'],
  ],
  ['定时任务', Clock, '按时执行与超时提醒', '任务名称', '每日备份', ['每天', '每小时', '每周']],
  [
    'AI 助手与工作流',
    Robot,
    '执行结果与送达回执',
    '工作流名称',
    '每日简报',
    ['Hermes', 'OpenClaw', 'n8n', '通用'],
  ],
]
const ports = { PostgreSQL: 5432, MySQL: 3306, Redis: 6379, TCP: 443, UDP: 53 }
function Configure({ index, initial, links, preview }) {
  const [label, , help, title, hint, options] = kinds[index]
  const [method, setMethod] = useState(initial?.method || options?.[0] || '')
  const [error, fail] = useState('')
  const port = index >= 3 && index <= 5
  const callback = index >= 6
  const hosts = links.filter((c) => c.kind === '服务器' && usable(c))
  function submit(e) {
    e.preventDefault()
    const { target, number, via, expected } = Object.fromEntries(new FormData(e.currentTarget))
    const text = target.trim()
    if (!text) return fail('请填写' + title)
    const fields = { 检查项目: help }
    let domain,
      path,
      http,
      name = text,
      type = '服务',
      value
    if (callback) {
      name = method + ' · ' + text
      fields.示例回执地址 = 'https://receipt.example/' + index + '/' + encodeURIComponent(text)
      fields[index === 6 ? '预期周期' : '执行平台'] = method
      fields.验证方式 = index === 6 ? '完成回执' : '执行与最终送达回执'
      value = index === 6 ? '按时完成（示例）' : '执行并送达（示例）'
    } else if (index < 2) {
      let u
      try {
        u = new URL(text.includes('://') ? text : 'https://' + text)
      } catch {}
      if (
        !u ||
        !['http:', 'https:'].includes(u.protocol) ||
        !u.hostname.includes('.') ||
        u.username ||
        u.password ||
        u.search ||
        u.hash ||
        u.port
      )
        return fail('请填写完整网址，不含凭据、端口、查询参数或片段。')
      domain = u.hostname
      path = u.pathname
      http = u.protocol === 'http:'
      name = (method ? method + ' ' : '') + u.href
      if (!index) type = '网站'
      fields.检查地址 = u.href
      fields.请求方式 = method || 'GET'
      fields.预期状态 = expected || '200'
      if (index === 1) fields.认证 = e.currentTarget.elements.auth.value
      value = fields.预期状态 + ' · 86 ms'
    } else {
      const host = text.toLowerCase().replace(/\.$/, '')
      if (
        !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(host) ||
        (index < 4 && (!host.includes('.') || /^[\d.]+$/.test(host))) ||
        (/^[\d.]+$/.test(host) &&
          (host.split('.').length !== 4 || host.split('.').some((n) => +n > 255)))
      )
        return fail('请检查' + title + '，无需填写协议、路径或密码。')
      domain = index < 4 ? host : undefined
      type = ['域名', '证书', '服务', method === 'Redis' ? '缓存' : '数据库'][index - 2]
      name = (method ? method + ' · ' : '') + host + (port ? ':' + number : '')
      fields.目标 = host
      if (method) fields[index === 2 ? '记录类型' : '协议'] = method
      if (port) fields.端口 = number
      if (via) fields.检查来源 = via
      if (index === 4) value = method === 'UDP' ? '收到响应（示例）' : '连接成功（示例）'
    }
    preview({
      index,
      type,
      label,
      name,
      domain,
      path,
      http,
      port: number,
      method,
      fields,
      value,
      key: JSON.stringify([index, name, via]),
      target: text,
    })
  }
  return (
    <form className="manualForm" onSubmit={submit}>
      <p>{help}。仅供演示，请勿输入密钥或业务数据。</p>
      {options && (
        <label>
          {['', '请求方式', '记录类型', '', '协议', '数据库类型', '执行周期', '执行平台'][index]}
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {options.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        {title}
        <input
          name="target"
          placeholder={hint}
          defaultValue={initial?.target}
          required
          maxLength={160}
        />
      </label>
      {index === 1 && (
        <label>
          认证方式
          <select name="auth" defaultValue={initial?.fields.认证}>
            <option>无需认证</option>
            <option>已授权的 Bearer Token（示例）</option>
          </select>
        </label>
      )}
      {index === 1 && (
        <label>
          预期 HTTP 状态码
          <input
            type="number"
            name="expected"
            min="100"
            max="599"
            defaultValue={initial?.fields.预期状态 || 200}
          />
        </label>
      )}
      {port && (
        <label>
          端口
          <input
            key={method}
            type="number"
            required
            min="1"
            max="65535"
            name="number"
            defaultValue={initial?.method === method ? initial.port : ports[method] || 443}
          />
        </label>
      )}
      {(index === 4 || index === 5) && (
        <label>
          检查来源
          <select name="via" defaultValue={initial?.fields.检查来源}>
            {hosts.map((h) => (
              <option key={h.id}>{h.name}</option>
            ))}
            <option>{index === 5 ? '已授权只读连接（示例）' : '公网探针'}</option>
          </select>
        </label>
      )}
      {index === 5 && <small>仅使用已授权的健康检查连接，无需开放数据库公网端口。</small>}
      {callback && (
        <small>确认后在资源明细查看示例回执地址。这里只模拟健康状态，不读取任务正文。</small>
      )}
      {error && <p className="risk">{error}</p>}
      <button className="primary">
        检查并预览 <ArrowRight />
      </button>
    </form>
  )
}
export function Manual({ Dialog, links, projects, catalog, apply, draft, website }) {
  const [index, edit] = useState(website ? 0 : null)
  const [check, set] = useState(null)
  const [owner, assign] = useState('')
  const [name, rename] = useState('')
  const groups = changes(links, projects, draft.ignored)
    .map((q) => ({ ...q, bindings: q.bindings.filter((c) => !draft.skip?.includes(q.siteKey + c.id)) }))
    .filter((q) => q.bindings.length)
  function preview(c) {
    const match = manualPlan(c, projects, groups)
    set(c)
    assign(match.old?.name || (c.domain ? '' : '@standalone'))
    rename((c.domain ? match.project.name : '').slice(0, 80))
    edit(null)
    window.scrollTo(0, 0)
  }
  const standalone = owner === '@standalone'
  const plan = check && manualPlan(check, catalog, groups, standalone ? undefined : owner)
  const conflict = !owner && projects.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())
  const menu = (start, end) => (
    <div className="manualGrid">
      {kinds.slice(start, end).map(([label, Icon, help], i) => (
        <button className="box" key={label} onClick={() => edit(i + start)}>
          <span className="tile">
            <Icon />
          </span>
          <b>{label}</b>
          <small>{help}</small>
        </button>
      ))}
    </div>
  )
  return (
    <>
      {check ? (
        <>
          <button className="back" onClick={() => set(null)}>
            <ArrowLeft />
            手动接入
          </button>
          <div className="row">
            <h1>确认监控</h1>
            <button className="plain" onClick={() => edit(check.index)}>
              修改配置
            </button>
          </div>
          <section className="box">
            <h2>
              {check.label} · {check.name}
            </h2>
            <small>
              {Object.entries(check.fields)
                .map(([k, v]) => k + ' · ' + v)
                .join('　')}
            </small>
            {plan.duplicate ? (
              <p>
                {plan.duplicate.standalone
                  ? '该资源已在监控中'
                  : '已由「' + plan.duplicate.name + '」监控'}
                ，无需重复添加。
              </p>
            ) : (
              <>
                {plan.group && (
                  <p>
                    匹配到同一站点，以下来源将一起纳入监控：
                    {plan.group.bindings.map((c) => c.name).join('、')}。
                  </p>
                )}
                {plan.old && check.domain ? (
                  <p>已匹配项目 · {plan.old.name}</p>
                ) : (
                  <>
                    {(!check.domain || (check.index === 1 && !plan.group)) && (
                      <label>
                        归属项目
                        <select value={owner} onChange={(e) => assign(e.target.value)}>
                          {!check.domain && <option value="@standalone">暂不关联项目</option>}
                          <option value="">创建新项目</option>
                          {projects.map((p) => (
                            <option key={p.name}>{p.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    {!owner && (
                      <label>
                        项目名称
                        <input
                          placeholder="输入业务项目名称"
                          value={name}
                          onChange={(e) => rename(e.target.value)}
                          maxLength={80}
                        />
                      </label>
                    )}
                  </>
                )}
                {plan.covered && <small>相同检查已包含在关联来源中，将直接复用。</small>}
              </>
            )}
          </section>
          <Site
            list={nodes({ ...(plan.duplicate || plan.project), before: plan.duplicate || plan.old })}
            preview
            waiting
            problem={() => false}
            owners={[]}
          />
          {!plan.duplicate && (
            <div className="row">
              <small>
                {conflict ? '项目名重复，请修改名称。' : '确认后开始模拟检查，不修改服务。'}
              </small>
              <button
                className="primary"
                disabled={!owner && (!name.trim() || conflict)}
                onClick={() =>
                  apply([
                    {
                      ...plan.project,
                      standalone,
                      name: standalone ? check.name : owner || name.trim(),
                    },
                  ])
                }
              >
                确认并开始监控 <ArrowRight />
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <h1>手动接入</h1>
          <p>选择要检查的对象，先预览项目归属和监控范围。</p>
          <h2>网站与域名</h2>
          {menu(0, 4)}
          <h2>服务与任务</h2>
          {menu(4, 8)}
        </>
      )}
      {index !== null && (
        <Dialog className="grantDrawer" title={'添加' + kinds[index][0]} close={() => edit(null)}>
          <Configure {...{ index, links, preview }} initial={check} />
        </Dialog>
      )}
    </>
  )
}
