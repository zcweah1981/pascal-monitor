import React from 'react'
import { CheckCircle, Warning, CaretRight, Stack, ArrowRight } from '@phosphor-icons/react'
import { Spark } from './Charts'
import { labels } from './workspace.js'
import { clock } from './data.js'

export function Tag({ level, children }) {
  return (
    <span className={'tag ' + level}>
      {level === 'good' ? <CheckCircle /> : <Warning />}
      {children}
    </span>
  )
}
export function heading(t, sub, action) {
  return (
    <div className="between heading">
      <div>
        <h1>{t}</h1>
        <p>{sub}</p>
      </div>
      {action}
    </div>
  )
}
export function ProjectsPage({ all, listQuery, searchProjects, project }) {
  const matches = all.filter((p) =>
    [p.name, p.domain, ...p.nodes.map((r) => r.name)].join(' ').toLowerCase().includes(listQuery.trim().toLowerCase()),
  )
  return (
    <main>
      {heading(
        '项目',
        '按业务查看访问、依赖和近期变化',
        <input
          aria-label="搜索项目"
          value={listQuery}
          placeholder="搜索项目或域名"
          onChange={(e) => searchProjects(e.target.value)}
        />,
      )}
      <div className="portfolio">
        {matches.map((p) => (
          <button className="projectCard" key={p.id} onClick={() => project(p.id, 'overview')}>
            <div className="projectTitle">
              <Stack />
              <span>
                <b>{p.name}</b>
                <small>{p.domain}</small>
              </span>
              <CaretRight />
            </div>
            <div className="between">
              <Tag level={p.level}>{p.title}</Tag>
              <small>{p.nodes.length} 项资源</small>
            </div>
            <p>{p.impact}</p>
            <div className="statline">
              {p.agent ? (
                <span>Agent 自动发现 · 含共享资源</span>
              ) : (
                <>
                  <span>
                    {p.a}　{p.nodes[4].value}
                  </span>
                  <span>
                    {p.b}　{p.nodes[5].value}
                  </span>
                </>
              )}
            </div>
          </button>
        ))}
      </div>
      {!matches.length && (
        <p>
          未找到项目。<button onClick={() => searchProjects('')}>清除搜索</button>
        </p>
      )}
    </main>
  )
}
export function Brief({ all, nodes, risk, m, go, open, project }) {
  return (
    <main>
      {heading(
        '今日简报',
        all.length + ' 个项目 · ' + nodes.length + ' 个资源 · 12 月 20 日',
        <button className="border" onClick={() => go('projects')}>
          全部项目
          <ArrowRight />
        </button>,
      )}
      <div className="briefing">
        <div>
          <small>今天先处理</small>
          <h2>{risk.length ? risk[0].name + ' · ' + risk[0].title : '暂无待处理告警'}</h2>
          <p>{risk[0]?.impact || '没有需要立即处理的事件。'}</p>
        </div>
        <button className="primary" onClick={() => project(risk[0]?.id ?? m.id, 'map')}>
          查看影响路径
          <ArrowRight />
        </button>
      </div>
      <div className="split">
        <section>
          <h2>项目状态</h2>
          {all.map((p) => (
            <button className="item" key={p.id} onClick={() => project(p.id, 'overview')}>
              <div>
                <b>{p.name}</b>
                <small>{p.agent ? p.impact : p.a + ' / ' + p.b}</small>
              </div>
              {!p.agent && <Spark v={p.y} j={p.id} />}
              <Tag level={p.level}>
                {p.level === 'paused'
                  ? p.title
                  : p.agent
                    ? labels[p.level]
                    : p.fault
                      ? '中断'
                      : p.slow
                        ? '延迟'
                        : p.active
                          ? '可用 · 有风险'
                          : '正常'}
              </Tag>
            </button>
          ))}
        </section>
        <section>
          <h2>待办 · {risk.length}</h2>
          {risk.map((p) => (
            <button key={p.id} className="item" onClick={() => project(p.id, 'ai')}>
              <div>
                <b>{p.title}</b>
                <small>
                  {p.name} · {p.time}
                </small>
              </div>
              <b className={p.level}>{p.priority}</b>
            </button>
          ))}
        </section>
      </div>
      <h2>未来 180 天</h2>
      <div className="chips">
        {nodes
          .filter(
            (r) =>
              ['VPS', '域名', 'TLS 证书'].includes(r.cat) &&
              parseInt((r.fields['租期剩余'] || r.fields['剩余天数'] || r.value).replace(/[^0-9]/g, '')) <= 180 &&
              r.status !== 'paused',
          )
          .map((r) => (
            <button className="border" key={r.key} onClick={() => open(r)}>
              {r.name}　{r.fields['租期剩余'] || r.fields['剩余天数'] || r.value}
            </button>
          ))}
      </div>
    </main>
  )
}
export function Events({ all, go, project }) {
  return (
    <main>
      {heading(
        '事件记录',
        '按影响合并同一项目的信号',
        <button className="border" onClick={() => go('notices')}>
          通知渠道
        </button>,
      )}
      {all
        .slice()
        .sort((a, b) => clock(b.time) - clock(a.time))
        .map((p) => (
          <section key={p.id} className="event">
            <div className="between">
              <h3>
                {p.time}　{p.name} · {p.title}
              </h3>
              <Tag level={p.level}>{p.priority}</Tag>
            </div>
            <p>{p.impact}</p>
            <div className="row">
              <button onClick={() => project(p.id, 'time')}>回放</button>
              <button onClick={() => project(p.id, 'map')}>影响路径</button>
              <button onClick={() => project(p.id, 'ai')}>AI 分析</button>
            </div>
          </section>
        ))}
    </main>
  )
}
