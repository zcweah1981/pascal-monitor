import React, { useState } from 'react'
import {
  CaretDown,
  CheckCircle,
  WarningCircle,
  Database,
  Globe,
  ArrowRight,
  ClockCounterClockwise,
  TreeStructure,
  ChartLineUp,
  Play,
  Pause,
} from '@phosphor-icons/react'
import { Plot } from '../Charts'
import './events.css'

function Replay({ event: e, initial }) {
  const [index, seek] = useState(initial)
  const [playing, play] = useState(false)
  const last = e.frames.length - 1
  React.useEffect(() => {
    if (!playing) return
    if (index === last) {
      play(false)
      return
    }
    const next = setTimeout(() => seek(index + 1), 1600)
    return () => clearTimeout(next)
  }, [playing, index, last])
  const [time, label, value, ...sites] = e.frames[index]
  const pg = e.id === 'pg'
  const tone =
    value === null || value >= (pg ? 200 : 1000) ? 'critical' : value >= (pg ? 50 : 500) ? 'risk' : 'ok'
  const Icon = pg ? Database : Globe
  return (
    <div className="past">
      <div className="row">
        <b>
          {time} · {label}
        </b>
        <button
          className="plain"
          onClick={() => {
            if (index === last) seek(0)
            play(!playing)
          }}
        >
          {playing ? <Pause /> : <Play />}
          {playing ? '暂停' : index === last ? '重新播放' : '播放过程'}
        </button>
      </div>
      <div className="frames">
        {e.frames.map(([t], i) => (
          <button
            key={t}
            aria-pressed={index === i}
            onClick={() => {
              play(false)
              seek(i)
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="pastGraph">
        <div className={tone}>
          <Icon weight="duotone" />
          <b>{e.resource}</b>
          <strong>{value === null ? '连接超时' : value + ' ms'}</strong>
        </div>
        <svg className="eventLinks" viewBox="0 0 80 100" preserveAspectRatio="none" aria-hidden="true">
          {(pg ? [24, 76] : [50]).map((y) => (
            <path
              key={y}
              d={`M0 50 C45 50 35 ${y} 78 ${y} m-7 -3 l7 3 -7 3`}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <div className="pastBranches">
          {e.owners.map((q, i) => (
            <div key={q.name}>
              <b>{q.name}</b>
              <small className={pg ? 'ok' : tone}>
                {pg ? '首页正常 · ' + sites[i] + ' ms' : 'HTTP 200 · ' + label}
              </small>
              {pg && (
                <small className={value === null ? 'risk' : ''}>
                  {value === null ? '读写可能受影响' : '数据库检查正常'}
                </small>
              )}
            </div>
          ))}
        </div>
      </div>
      <small>历史检查快照 · 箭头表示可能的影响方向。{!e.done && '尚无恢复记录。'}</small>
    </div>
  )
}

function Comparison({ event: e }) {
  const [shown, set] = useState('')
  return (
    <div className="comparison">
      <div>
        <b>检查项</b>
        <b>异常前</b>
        <b>异常时</b>
        <b>恢复后</b>
      </div>
      {e.measures.map((label, i) => {
        const data = e.frames.map((f) => f[i + 2])
        const threshold = e.id === 'pg' && !i ? 50 : 500
        const severity = threshold === 50 ? 200 : 1000
        return (
          <React.Fragment key={label}>
            <button aria-expanded={shown === label} onClick={() => set(shown === label ? '' : label)}>
              <span>
                {label} <CaretDown />
              </span>
              {[data[0], data[2], e.done ? data.at(-1) : undefined].map((v, k) => (
                <span
                  key={k}
                  className={
                    v === undefined
                      ? ''
                      : v === null || v >= severity
                        ? 'critical'
                        : v >= threshold
                          ? 'risk'
                          : 'ok'
                  }
                >
                  {v === undefined ? '待恢复' : v === null ? '超时' : v + ' ms'}
                </span>
              ))}
            </button>
            {shown === label && (
              <section>
                <small>
                  正常 &lt; {threshold} ms · 严重 ≥ {severity} ms · 阴影为异常时段
                </small>
                {data.includes(null) && <p>连接超时期间没有耗时读数，图中留空。</p>}
                <Plot
                  className="eventChart"
                  make={() => ({
                    grid: { top: 14, left: 52, bottom: 30, right: 28 },
                    tooltip: { trigger: 'axis' },
                    xAxis: {
                      type: 'category',
                      data: e.frames.map((f) => f[0]),
                      axisLabel: { color: '#8594a8' },
                    },
                    yAxis: {
                      type: 'value',
                      name: '',
                      axisLabel: { color: '#8594a8', formatter: '{value} ms' },
                    },
                    series: [
                      {
                        type: 'line',
                        data,
                        symbolSize: 8,
                        color: '#467aff',
                        markArea: {
                          silent: true,
                          itemStyle: { color: '#e5536319' },
                          data: [[{ xAxis: 1 }, { xAxis: data.length - 1 }]],
                        },
                      },
                    ],
                  })}
                />
              </section>
            )}
          </React.Fragment>
        )
      })}
      <small>异常时取 {e.frames[2][0]} 告警时的读数。点击检查项查看曲线。</small>
    </div>
  )
}

function Record({ event: e, ack, confirm, recover, open, resource, expanded }) {
  const [panel, show] = useState(0)
  const [frame, selectFrame] = useState(0)
  const [start] = e.frames[1],
    [end] = e.frames.at(-1)
  const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
  const Status = e.done ? CheckCircle : WarningCircle
  return (
    <details
      className="incident"
      open={expanded}
      onToggle={(ev) => {
        if (!ev.currentTarget.open) show(0)
      }}
    >
      <summary>
        <Status weight="fill" className={e.done ? 'ok' : 'critical'} />
        <span>
          <b>{e.title}</b>
          <small>
            {e.day} {start} — {e.done ? end : '至今'} · {minutes(end) - minutes(start)} 分钟 ·{' '}
            {e.owners.map((q) => q.name).join('、')}
          </small>
        </span>
        <strong className={e.done ? 'ok' : 'critical'}>
          {e.done ? '已恢复' : ack ? '已知晓 · 未恢复' : '异常中'}
        </strong>
        <CaretDown />
      </summary>
      <section>
        <p>{e.summary}</p>
        <div className="eventPanels">
          {[
            ['时间树', ClockCounterClockwise],
            ['拓扑回放', TreeStructure],
            ['性能变化', ChartLineUp],
          ].map(([title, Icon], i) => (
            <button
              key={title}
              aria-pressed={panel === i}
              onClick={() => {
                selectFrame(0)
                show(i)
              }}
            >
              <Icon />
              {title}
            </button>
          ))}
        </div>
        {panel === 0 ? (
          <ol className="eventTree">
            {e.timeline.map(([time, title, desc, branch], i) => (
              <li
                key={time}
                className={i === 0 ? 'start' : e.done && i === e.timeline.length - 1 ? 'finish' : ''}
              >
                <button
                  aria-label={'回放 ' + time}
                  title="查看此时的拓扑"
                  onClick={() => {
                    selectFrame(e.frames.findIndex((f) => f[0] === time))
                    show(1)
                  }}
                >
                  <time>{time}</time>
                </button>
                <div>
                  <b>{title}</b>
                  <small>{desc}</small>
                  {branch && (
                    <div className="impactBranches">
                      {e.owners.map((q) => (
                        <div key={q.name}>
                          <b>{q.name}</b>
                          <small>{e.id === 'pg' ? '首页可访问 · 读写待核实' : '首页访问变慢'}</small>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        ) : panel === 1 ? (
          <Replay event={e} initial={frame} />
        ) : (
          <Comparison event={e} />
        )}
        <div className="impactNote">
          <b>影响分析</b>
          <p>{e.cause}</p>
          <p>{e.advice}</p>
          {open && (
            <div className="line">
              {e.owners.map((q) => (
                <button key={q.name} className="plain" onClick={() => open(q)}>
                  {q.name}
                  <ArrowRight />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="row">
          {resource && (
            <button className="plain" onClick={() => resource(e)}>
              查看{e.type}详情
              <ArrowRight />
            </button>
          )}
          {!e.done && (
            <div className="line">
              {!ack && (
                <button className="outline" onClick={() => confirm(true)}>
                  确认收到
                </button>
              )}
              <button className="primary" onClick={recover}>
                模拟检查恢复
              </button>
            </div>
          )}
        </div>
      </section>
    </details>
  )
}
export function Events({ items, focus, ...actions }) {
  if (!items.length) return <p>暂无相关事件</p>
  return (
    <div className="eventList">
      {items.map((e) => (
        <Record key={e.id} event={e} expanded={focus === e.id} {...actions} />
      ))}
    </div>
  )
}
