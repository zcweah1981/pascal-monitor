import React, { useEffect, useState } from 'react'
import {
  ClockCounterClockwise,
  Play,
  Pause,
  CaretLeft,
  CaretRight,
  ArrowRight,
  ChartLine,
  FlowArrow,
} from '@phosphor-icons/react'
import { Grid, Status, Select, Empty, useStudio } from './UI'
import { metric, levels, eventComparison } from './model'
import { Plot, wave } from '../Charts'

export function Timeline({ events, event, index, seek, open, details }) {
  const [playing, play] = useState(false)
  const frames = event.frames
  const end = frames.length - 1
  useEffect(() => {
    if (!playing) return
    if (index === end) {
      play(false)
      return
    }
    const timer = setTimeout(() => seek(index + 1), 1550)
    return () => clearTimeout(timer)
  }, [index, playing, end])
  const move = (i) => {
    play(false)
    seek(i)
  }
  return (
    <div className="replayPanel">
      <div className="spread">
        <b>
          <ClockCounterClockwise /> 历史拓扑
        </b>
        <Select
          label="回看事件"
          options={events.filter((e) => e.frames?.length).map((e) => ({ id: e.id, name: e.at + ' · ' + e.title }))}
          value={event.id}
          onChange={(id) => open(events.find((e) => e.id === id))}
        />
      </div>
      <div className="railControls">
        <button disabled={!index} aria-label="上一时刻" onClick={() => move(index - 1)}>
          <CaretLeft />
        </button>
        <button
          disabled={!end}
          aria-label={playing ? '暂停回放' : '播放回放'}
          onClick={() => {
            if (index === end) seek(0)
            play(!playing)
          }}
        >
          {playing ? <Pause weight="fill" /> : <Play weight="fill" />}
        </button>
        <button disabled={index === end} aria-label="下一时刻" onClick={() => move(index + 1)}>
          <CaretRight />
        </button>
        <input
          type="range"
          aria-label="故障时间轴"
          aria-valuetext={frames[index].at + ' ' + frames[index].label}
          min="0"
          max={end}
          disabled={!end}
          value={index}
          onChange={(e) => move(+e.target.value)}
        />
        <strong>
          {frames[index].at} · {frames[index].label}
        </strong>
      </div>
      <div className="milestones">
        {frames.map((f, i) => (
          <button key={i} aria-pressed={i === index} onClick={() => move(i)}>
            <span>{f.at}</span>
            {f.label}
          </button>
        ))}
      </div>
      <div className="spread">
        <small>按存档时刻回看 · 缺失读数保留未知</small>
        <button className="link" onClick={() => details(event)}>
          查看事件详情 <ArrowRight />
        </button>
      </div>
    </div>
  )
}

export function Incidents({ events, open, details, env }) {
  const { query } = useStudio()
  const [status, set] = useState('全部状态')
  const rows = events.filter(
    (e) =>
      (status === '全部状态' || e.phase === status) &&
      (e.title + e.at + e.names.join(' ')).toLowerCase().includes(query),
  )
  return (
    <>
      <div className="spread boardHeading">
        <b>
          {env}环境 · {events.filter((e) => !e.ended).length} 条未恢复
        </b>
        <Select label="事件状态" value={status} options={['全部状态', '待处理', '已确认', '已恢复']} onChange={set} />
      </div>
      <Grid
        rows={rows}
        filter={query + status}
        columns={['事件', '发生时间', '恢复时间', '状态', '故障时间轴']}
        values={(e) => [e.title, e.at, e.ended, e.phase, e.frames?.length || 0]}
        cells={(e) => [
          e.title,
          e.at,
          e.ended || '尚未恢复',
          <Status value={e.ended ? 'ok' : 'late'}>{e.phase}</Status>,
          e.frames?.length ? (
            <button
              className="link"
              onClick={(x) => {
                x.stopPropagation()
                open(e)
              }}
            >
              <ClockCounterClockwise />
              回看拓扑
            </button>
          ) : (
            '未保存拓扑'
          ),
        ]}
        onRow={details}
        empty={events.length ? '没有匹配的事件。' : env + '环境暂无事件。'}
      />
    </>
  )
}

const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
const now = minutes('09:43')
function tick(t) {
  const m = (t + 14400) % 1440
  return (
    (t < 0 ? Math.ceil(-t / 1440) + '天前 ' : '') +
    String(Math.floor(m / 60)).padStart(2, '0') +
    ':' +
    String(m % 60).padStart(2, '0')
  )
}
function nearest(points, t) {
  return points.reduce((best, v, i) => (Math.abs(v - t) < Math.abs(points[best] - t) ? i : best), 0)
}
function Chart({ row, points, index, jump, events }) {
  const { night } = useStudio()
  const start = points[0],
    span = points.at(-1) - start
  const color = row.cpu ? (night ? '#59edc7' : '#1855fc') : '#05b67a'
  return (
    <Plot
      className="syncChart"
      tap={(ratio) => jump(nearest(points, start + ratio * span))}
      make={(width, height) => {
        const x = (i) => ((points[i] - start) * width) / span
        const cursor = Math.max(1, Math.min(width - 1, x(index)))
        const marker = (v, c) => ({
          type: 'line',
          shape: { x1: v, y1: 0, x2: v, y2: height },
          style: { stroke: c, lineWidth: 1.5, lineDash: [3, 2] },
        })
        return {
          grid: { top: 9, bottom: 5, left: 0, right: 0 },
          xAxis: { show: false, type: 'value', min: start, max: points.at(-1) },
          yAxis: { show: false, type: 'value', min: 0, max: row.cpu && row.peak <= 100 ? 100 : undefined },
          graphic: [
            ...events.map((e) => marker(x(points.indexOf(minutes(e.at))), '#ef990e')),
            marker(cursor, night ? '#effbff' : '#273953'),
          ],
          series: [
            {
              type: 'line',
              data: row.data.map((v, i) => [points[i], v]),
              showSymbol: false,
              lineStyle: { color, width: 2 },
              areaStyle: { color, opacity: 0.1 },
            },
          ],
        }
      }}
    />
  )
}
export function Trends({ nodes, events, open, locate, env }) {
  const { r } = useStudio()
  const from = events.find((e) => e.id === r.mode)?.frames?.[Number(r.point)]
  const [hours, range] = useState(from && now - minutes(from.at) > 60 ? '24' : '1'),
    [time, pick] = useState(from ? minutes(from.at) : null),
    [hidden, hide] = useState([]),
    [selectedId, choose] = useState(r.mode)
  const start = now - Number(hours) * 60
  const incidents = events.filter((e) => minutes(e.at) >= start)
  const frames = events
    .flatMap((e) => (e.frames || []).map((f, i) => ({ e, f, i, t: minutes(f.at) })))
    .filter((a) => a.t >= start)
  const gaps = incidents
    .filter((e) => e.frames?.length > 1)
    .map((e) => [minutes(e.frames[0].at), minutes(e.frames.at(-1).at)])
  const points = Array.from(
    new Set([
      ...Array.from({ length: 61 }, (_, i) => start + i * Number(hours)).filter(
        (t) => !gaps.some(([a, b]) => a < t && t < b),
      ),
      ...frames.map((a) => a.t),
      ...incidents.map((e) => minutes(e.at)),
    ]),
  ).sort((a, b) => a - b)
  const focus = incidents.find((e) => e.frames?.length)
  const index = Math.max(0, points.indexOf(time ?? (focus ? minutes(focus.at) : now)))
  const selected =
    frames.find((a) => a.t === points[index] && a.e.id === selectedId) || frames.find((a) => a.t === points[index])
  const rows = nodes
    .filter(
      (n) => metric(n) != null || frames.some(({ f }) => metric(f.nodes.find((a) => a.id === n.id) || {}) != null),
    )
    .map((n, j) => {
      const cpu = ['服务器', '容器'].includes(n.type),
        v = metric(n)
      const data =
        v == null
          ? points.map(() => null)
          : wave(v, j % 3, +hours, points.length).map((x) => (cpu && n.type === '服务器' ? Math.min(100, x) : x))
      data[data.length - 1] = v ?? null
      for (const { f, t } of [...frames].reverse()) {
        if (t === selected?.t && selected.f !== f) continue
        const node = f.nodes.find((a) => a.id === n.id)
        data[points.indexOf(t)] = node ? (metric(node) ?? null) : null
      }
      const peak = Math.max(...data.filter((x) => x != null))
      return { n, cpu, data, peak, unit: cpu ? '%' : ' ms', name: cpu ? 'CPU 使用率' : '响应时间' }
    })
    .sort((a, b) => Number(a.cpu) - Number(b.cpu))
  if (!rows.length) return <Empty>这个环境暂无性能采样。先确认资源已开启检查。</Empty>
  const visible = rows.filter((row) => !hidden.includes(row.n.id))
  const findings = selected
    ? eventComparison(
        selected.e,
        visible.map((row) => row.n),
      )
    : []
  const jump = (i) => {
    pick(points[i])
    choose(null)
  }
  return (
    <>
      <div className="spread boardHeading">
        <div>
          <h2>同一时刻对照</h2>
          <small>点曲线或峰值对齐时间。各行刻度独立，断点表示缺少读数。</small>
        </div>
        <div className="actions">
          <Select
            label="时间范围"
            options={[
              { id: '1', name: '近 1 小时' },
              { id: '24', name: '近 24 小时' },
              { id: '168', name: '近 7 天' },
            ]}
            value={hours}
            onChange={(v) => {
              range(v)
              pick(null)
            }}
          />
        </div>
      </div>
      <details className="compareChoices">
        <summary>
          对比资源　{visible.length} / {rows.length}
        </summary>
        <div className="actions">
          {rows.map(({ n }) => (
            <label key={n.id}>
              <input
                type="checkbox"
                checked={!hidden.includes(n.id)}
                disabled={visible.length === 1 && visible[0].n === n}
                onChange={(e) => hide(e.target.checked ? hidden.filter((id) => id !== n.id) : [...hidden, n.id])}
              />
              {n.name}
            </label>
          ))}
        </div>
      </details>
      {findings.length > 0 && (
        <div className="findings">
          <b>故障前至发生时</b>
          {findings.map((f, i) => (
            <button
              className="link"
              key={i}
              onClick={() => {
                pick(minutes(f.at))
                choose(selected.e.id)
              }}
            >
              <small>{f.at}</small>
              {f.text}
            </button>
          ))}
        </div>
      )}
      <div className="compareBar">
        <strong>{tick(points[index])}</strong>
        <input
          type="range"
          min={start}
          max={now}
          value={points[index]}
          aria-label="性能对照时间"
          onKeyDown={(e) => {
            if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
              e.preventDefault()
              jump(Math.min(points.length - 1, Math.max(0, index + (e.key === 'ArrowLeft' ? -1 : 1))))
            }
          }}
          aria-valuetext={tick(points[index])}
          onChange={(e) => jump(nearest(points, +e.target.value))}
        />
        {selected && (
          <button className="link" onClick={() => open(selected.e, selected.i)}>
            <FlowArrow />
            查看此刻拓扑
          </button>
        )}
        <button className="link" onClick={() => pick(now)}>
          最近采样
        </button>
      </div>
      {visible.map(({ n, cpu, data, peak, unit, name }) => {
        const sample = selected?.f.nodes.find((a) => a.id === n.id)
        return (
          <div className="syncRow" key={n.id}>
            <button className="seriesLabel" onClick={() => locate(n)} title="在实时拓扑中定位">
              <b>{n.name}</b>
              <small>
                {name} · {n.type}
              </small>
            </button>
            <Chart {...{ row: { cpu, data, peak }, index, points, jump, events: incidents }} />
            <div className="seriesValue">
              <b>
                {data[index] != null
                  ? data[index] + unit
                  : sample && sample.state !== 'ok'
                    ? levels[sample.state]
                    : '无采样'}
              </b>
              {Number.isFinite(peak) && (
                <button className="link" onClick={() => jump(data.indexOf(peak))}>
                  峰值 {peak}
                  {unit}
                </button>
              )}
            </div>
          </div>
        )
      })}
      <div className="axisLabels">
        <small>{tick(start)}</small>
        <small>{tick((now + start) / 2)}</small>
        <small>{tick(now)}</small>
      </div>
      {selected && (
        <div className="observation">
          <b>
            {selected.f.at} · {selected.f.label}
          </b>
          <p>
            {selected.e.proof}　{selected.e.ended ? '恢复于 ' + selected.e.ended : '尚未恢复'}
          </p>
        </div>
      )}
      {!!incidents.length && (
        <div className="actions">
          <small>{env}环境事件</small>
          {incidents.map((e) => (
            <button
              key={e.id}
              className="link"
              onClick={() => {
                pick(minutes(e.at))
                choose(e.id)
              }}
            >
              <ChartLine />
              {e.at} · {e.title}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
