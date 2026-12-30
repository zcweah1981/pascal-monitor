import React, { useState } from 'react'
import { ArrowRight, CheckCircle, CaretDown, ClockCounterClockwise } from '@phosphor-icons/react'
import { Site } from './Site'
import { metrics, grade } from './Performance'

export const same = (a, b) => !!a && a.type === b?.type && a.name === b.name
export const entrances = (list) =>
  list.filter((n) => n.type === '网站').sort((a, b) => metrics(b)[0]?.value - metrics(a)[0]?.value)

export function JumpIncident({ node, open }) {
  return (
    <button className="row jumpEvent" onClick={open}>
      <span>
        <CheckCircle className="ok" weight="fill" /> 网站跳转后访问失败{' '}
        <small>{node.name} · 今日 00:31 · 持续 56 秒</small>
      </span>
      <span className="ok">
        已恢复 <ArrowRight />
      </span>
    </button>
  )
}

const frames = [
  ['故障发生', '00:31:00', '跳转目标未返回成功状态，访问失败'],
  ['确认恢复', '00:31:56', '跳转目标恢复访问，响应仍然偏慢'],
  ['当前状态', '现在', '可访问，响应仍然偏慢'],
]
function Replay({ props, node, frame, set, panel }) {
  const [label, time, text] = frames[frame]
  const historical = frame !== 2

  return (
    <section className="replay" ref={panel}>
      <div className="row">
        <h3>
          <ClockCounterClockwise /> 故障回放
        </h3>
        <button className="plain" onClick={() => props.inspect(0, node)}>
          回到当前入口 <ArrowRight />
        </button>
      </div>
      <div className="moments">
        {frames.map(([title, at], i) => (
          <button key={title} aria-pressed={i === frame} onClick={() => set(i)}>
            {title}
            <small>{at}</small>
          </button>
        ))}
      </div>
      <p aria-live="polite">
        <b>
          {label} · {time}
        </b>
        {' · '}{node.name} · {text}
      </p>
      <div className="route" aria-label="入口跳转路径">
        <div>
          <small>访问入口</small>
          <b>{node.name}</b>
          <strong className="ok">收到跳转指令</strong>
        </div>
        <span>
          HTTP 301
          <ArrowRight />
        </span>
        <div>
          <small>跳转目标</small>
          <b>{node.redirect}</b>
          <strong className={frame === 0 ? 'critical' : 'ok'}>
            {frame === 0 ? '未返回成功状态' : '访问成功'}
          </strong>
        </div>
      </div>
      <small>
        {historical
          ? '仅显示当时有检查证据的路径。'
          : '当前入口耗时 ' + node.value + '，未触发访问告警。'}
      </small>
      <details>
        <summary>检查依据</summary>
        <p>
          {frame === 0
            ? '00:30:51 · HTTP 301 后目标未返回 2xx，耗时 8,918 ms'
            : frame === 1
              ? '00:31:54 · HTTP 301 后目标返回 2xx'
              : 'HTTP 301 后目标返回 2xx · ' + node.value}
          。检查结果与告警判定时间分别记录。
        </p>
      </details>
    </section>
  )
}

function Packet({ node, props, direct }) {
  const [frame, set] = useState(0)
  const panel = React.useRef(null)
  function jump(index) {
    set(index)
    panel.current?.scrollIntoView({ block: 'center' })
    panel.current?.querySelectorAll('.moments button')[index].focus({ preventScroll: true })
  }
  return (
    <details className="packet" open={direct}>
      <summary>
        <span>
          网站跳转后访问失败<small>{node.name} · 今日 00:31 · 持续 56 秒</small>
        </span>
        <span className="ok">
          已恢复 <CaretDown />
        </span>
      </summary>
      <section>
        <div className="row">
          <div>
            <h3>访问已恢复，响应仍然偏慢</h3>
            <p>
              当前 {node.value} · {grade(node)} · 无活动告警
            </p>
          </div>
          <button className="outline" onClick={() => props.inspect(2, node)}>
            查看当前性能 <ArrowRight />
          </button>
        </div>
        <p>
          涉及 {props.p.name} 生产环境的 {node.name}
          。仅确认跳转后访问失败，不能据此判定数据库或其他入口故障。
        </p>
        <ol className="chronology">
          {[
            ['00:29:51', '首次失败', '跳转目标没有返回成功状态。'],
            ['00:30:51', '连续两次失败', '本次检查耗时 8,918 ms。'],
            ['00:31:00', '触发访问告警', 'Webhook、异地接收端均已回执。', 0],
            ['00:31:54', '访问成功', '跳转目标重新返回成功状态。'],
            ['00:31:56', '确认恢复', '两处均已回执恢复通知。', 1],
          ].map(([at, title, note, index]) => (
            <li key={at}>
              <time>{at}</time>
              <div>
                <div className="row">
                  <b>{title}</b>
                  {index != null && (
                    <button className="plain" onClick={() => jump(index)}>
                      {index ? '回放恢复时刻' : '回放故障时刻'} <ArrowRight />
                    </button>
                  )}
                </div>
                <p>{note}</p>
              </div>
            </li>
          ))}
        </ol>
        <small>接收端回执只说明系统收到了通知，无法确认有人阅读。</small>
        <details className="scopeNote">
          <summary>事发时的性能变化</summary>
          <p>
            00:17:19 出现 8,981 ms 峰值，随后恢复访问。00:29:51 起连续失败两次，00:31:54 起连续 28
            次成功。峰值和告警分别记录。
          </p>
        </details>
        <Replay {...{ props, node, frame, set, panel }} />
      </section>
    </details>
  )
}

export function Journey({ tab, children, incident, events, hasEvents, ...props }) {
  const { list, target, inspect, entry } = props
  const [all, setAll] = useState(false)
  React.useEffect(() => setAll(false), [tab, target?.type, target?.name])
  const related = same(target, incident)
  const active = entrances(list)
  if (!incident && (!target || tab !== 3)) return children
  return (
    <>
      {incident && (
        <select
          className="compactPath"
          aria-label="当前站点入口"
          value={entry.name}
          onChange={(e) => {
            setAll(false)
            inspect(
              tab,
              active.find((n) => n.name === e.target.value),
            )
          }}
        >
          {active.map((n) => (
            <option key={n.name} value={n.name}>
              {n.name} · {n.value}
            </option>
          ))}
        </select>
      )}
      {incident && (
        <div className="paths" aria-label="站点入口">
          {active.map((n) => (
            <button
              key={n.name}
              aria-pressed={entry === n}
              onClick={() => {
                setAll(false)
                inspect(tab, n)
              }}
            >
              <b>{n.name}</b>
              <small>
                {n.value} · {grade(n)}
              </small>
            </button>
          ))}
        </div>
      )}
      {tab === 0 ? (
        <>
          <div className="row explanation">
            <div>
              <h3>3 个入口均可访问，响应严重偏慢</h3>
              <p>
                两个入口跳转至 {active.find((n) => !n.redirect)?.name}
                。内部检查正常，尚不能确定延迟发生在哪一段。
              </p>
              <small>
                {entry.name}
                {entry.redirect ? ' → ' + entry.redirect : ' · 直接访问'} · {entry.value} ·
                未启用耗时告警
              </small>
            </div>
            <button className="primary" onClick={() => inspect(2, entry)}>
              查看入口性能 <ArrowRight />
            </button>
          </div>
          <Site {...props} />
        </>
      ) : tab === 3 ? (
        <>
          <div className="row">
            <h2>事件记录</h2>
            <button className="plain" onClick={() => setAll(!all)}>
              {all ? '只看当前资源' : '查看项目全部事件'}
            </button>
          </div>
          {!all && !related && !hasEvents(target) && (
            <div className="explanation">
              <h3>{target?.name} · 近 24 小时无相关事件</h3>
              <p>
                {target?.peak
                  ? '响应时间超过参考范围，但未启用耗时告警。'
                  : '当前没有匹配的事件记录。'}
              </p>
            </div>
          )}
          {hasEvents(all ? null : target)
            ? events(all ? null : target)
            : all && !incident && <p>本项目近 24 小时没有事件。</p>}
          {incident && (
            <>
              {!related && !all && <h3>同项目其他入口 · 与当前偏慢的关联尚未证实</h3>}
              {related ? (
                <Packet node={incident} props={props} direct />
              ) : (
                <JumpIncident node={incident} open={() => inspect(3, incident)} />
              )}
            </>
          )}
        </>
      ) : (
        children
      )}
    </>
  )
}
