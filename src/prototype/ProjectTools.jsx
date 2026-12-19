import React, { useState } from 'react'
import { Sparkle, ArrowRight, ArrowSquareOut, PaperPlaneTilt, CheckCircle } from '@phosphor-icons/react'
import { heading } from './WorkspacePages'

export function Assistant({ all, m, risk, owners, chat, history, go, project, Proj }) {
  const pid = m.id
  const [ask, input] = useState('')
  const [agent, connect] = useState('Codex')
  function send(q) {
    q = q.trim()
    if (!q) return
    const p = all.find((a) => q.toLowerCase().includes(a.name.split(' ')[0].toLowerCase())) || m
    const answer = /优先|先处理|所有项目/.test(q)
      ? risk.map((a) => a.name + ' · ' + a.priority + ' · ' + a.title).join('；') || '暂无风险'
      : /修复|解决|建议|下一步/.test(q)
        ? p.fix
        : /重启|暂停|维护/.test(q)
          ? p.agent
            ? '共享主机维护可能影响 ' +
              owners(p.nodes.find((r) => r.cat === 'VPS') || p.nodes[0]) +
              '。关联资源 · ' +
              p.nodes.map((r) => r.name).join('、')
            : '操作前请先确认 ' + p.h + ' 的备用路径。' + p.a + ' 可能中断，恢复后需验证完整业务流程。'
          : /证据|原因|为什么/.test(q)
            ? p.proof
            : p.impact + ' ' + p.proof + ' ' + p.fix
    history([{ q, answer, agent, id: p.id, name: p.name, time: p.time }, ...chat])
    if (p.id !== pid) project(p.id, 'ai')
    input('')
  }
  return (
    <main>
      {heading(
        'AI 助手',
        '本地模拟回答 · MCP 只读 · 不执行操作',
        <div className="row">
          {Proj}
          <select aria-label="AI 客户端" value={agent} onChange={(e) => connect(e.target.value)}>
            {['Codex', 'Hermes Agent', 'Claude'].map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </div>,
      )}
      <div className="split">
        <section>
          <h2>
            <Sparkle />
            {m.title}
          </h2>
          <p>{m.impact}</p>
          <h3>证据</h3>
          <p>{m.proof}</p>
          <h3>建议</h3>
          <p>{m.fix}</p>
          <div className="row">
            <button className="border" onClick={() => go('time')}>
              查看回放
            </button>
            <button className="primary" onClick={() => project(pid, 'map')}>
              查看影响路径
            </button>
          </div>
        </section>
        <section>
          <h2>向 {agent} 提问</h2>
          <div className="chips">
            {['所有项目先处理什么？', '为什么出现异常？', '建议下一步做什么？', '维护主机会影响什么？'].map((q) => (
              <button key={q} onClick={() => send(q)}>
                {q}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              send(ask)
            }}
            className="row"
          >
            <input className="grow" placeholder="输入问题，按场景模拟回答" value={ask} onChange={(e) => input(e.target.value)} />
            <button className="primary" aria-label="发送问题">
              <PaperPlaneTilt />
            </button>
          </form>
        </section>
      </div>
      {chat
        .filter((a) => a.id === pid)
        .map((a, j) => (
          <section className="event" key={j}>
            <small>
              {a.agent} · {a.name} · {a.time} 的模拟快照
            </small>
            <h3>{a.q}</h3>
            <p>{a.answer}</p>
            <button onClick={() => project(a.id, 'time')}>
              当前项目记录
              <ArrowSquareOut />
            </button>
          </section>
        ))}
    </main>
  )
}
export function Notices({ m, Proj, account, channels, enable }) {
  const [test, preview] = useState('')
  return (
    <main>
      {heading('通知中心', '仅在当前页面模拟启用和测试，不向外部发送消息', Proj)}
      {!account.edit && <p>只读成员仅可查看通知配置。</p>}
      <div className="chips">
        {[
          'Telegram',
          '邮件 SMTP',
          '企业微信',
          '钉钉',
          '飞书',
          'Slack',
          'Teams',
          'Discord',
          'Webhook',
          '短信',
          'PagerDuty',
          '浏览器推送',
        ].map((c) => (
          <button
            className={channels.includes(c) ? 'active' : ''}
            key={c}
            disabled={!account.edit}
            onClick={() => {
              preview('')
              enable(channels.includes(c) ? channels.filter((a) => a !== c) : channels.concat(c))
            }}
          >
            {channels.includes(c) && <CheckCircle />}
            {c}
          </button>
        ))}
      </div>
      <section className="event">
        <h2>通知预览</h2>
        <p>
          {m.name} · {m.title}　{m.impact}
        </p>
        <button
          className="primary"
          disabled={!account.edit || !channels.length}
          onClick={() => preview('已模拟投递至 ' + channels.join('、'))}
        >
          模拟测试
        </button>
        <p>{test}</p>
      </section>
    </main>
  )
}
