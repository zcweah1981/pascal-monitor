import React, { useState } from 'react'
import { Info, CaretDown, ArrowRight } from '@phosphor-icons/react'
import { use } from 'echarts/core'
import { MarkAreaComponent } from 'echarts/components'
import { Plot } from '../Charts'
use([MarkAreaComponent])

// Illustrative thresholds only. Bounds belong to the more urgent band.
const definitions = {
  网站: [
    '网站响应时间',
    'ms',
    500,
    1000,
    1500,
    '从发出请求到收到页面响应的时间。数值越低越快。变慢时先对照其他地区的探测结果。',
  ],
  服务器: [
    'CPU 使用率',
    '%',
    75,
    90,
    100,
    '处理器正在工作的比例。短暂峰值可能来自定时任务，持续偏高时再核对进程。',
  ],
  内存: ['内存使用率', '%', 80, 90, 100, '主机实际使用的内存占比。持续上升时检查占用最高的容器。'],
  磁盘: [
    '磁盘使用率',
    '%',
    80,
    95,
    100,
    '磁盘已用空间占比。接近满盘可能导致写入失败，先查增长最快的目录。',
  ],
  数据库: [
    '数据库查询耗时',
    'ms',
    50,
    200,
    300,
    '建立连接后执行只读检查所用时间，不代表所有业务查询。连接超时没有耗时读数。',
  ],
  缓存: [
    '缓存响应时间',
    'ms',
    10,
    50,
    80,
    'Redis 响应一次 PING 的时间。持续变慢时检查网络和主机负载。',
  ],
  证书: [
    '证书剩余有效期',
    '天',
    30,
    7,
    90,
    '离证书失效还有多少天。剩余时间越短越紧急，检查自动续签是否生效。',
  ],
  服务: [
    'API 响应时间',
    'ms',
    300,
    800,
    1200,
    '接口健康路径的响应耗时，不代表所有请求。变慢时对照代理和数据库。',
  ],
}
export function metrics(n, waiting, failed) {
  if (n.unavailable) return []
  waiting = waiting || n.checking
  const ids = n.type === '服务器' ? ['服务器', '内存', '磁盘'] : [n.type]
  return ids
    .filter((id) => definitions[id] && (id !== '服务' || n.fields.健康路径))
    .map((id) => {
      const [label, unit, a, b, max, help] = definitions[id]
      const raw = id === '内存' || id === '磁盘' ? n.fields[id + '使用'] : n.value
      const value =
        waiting || failed ? null : Number(raw?.match(/\d+(?:\.\d+)?(?=\s*(?:ms|%|天))/)?.[0] ?? NaN)
      const reverse = a > b
      const rank = !Number.isFinite(value)
        ? -1
        : reverse
          ? value <= b
            ? 2
            : value <= a
              ? 1
              : 0
          : value >= b
            ? 2
            : value >= a
              ? 1
              : 0
      const ranges = reverse
        ? ['> ' + a, b + ' < 值 ≤ ' + a, '≤ ' + b]
        : ['< ' + a, a + ' ≤ 值 < ' + b, '≥ ' + b]
      return { id, label, unit, a, b, max, help, value, rank, ranges, reverse, n, failed, waiting }
    })
}
const colors = ['ok', 'risk', 'critical']
const labels = ['正常', '轻微', '严重']
export function Hint({ text }) {
  const [on, set] = useState(false)
  const id = React.useId()
  function position(e) {
    const box = e.currentTarget.getBoundingClientRect()
    const half = Math.min(122, (window.innerWidth - 28) / 2)
    const center = box.left + box.width / 2
    const safe = Math.max(half + 14, Math.min(window.innerWidth - half - 14, center))
    e.currentTarget.style.setProperty('--shift', safe - center + 'px')
    e.currentTarget.classList.toggle('below', box.top < 130)
  }
  return (
    <span
      className="hint"
      onFocus={position}
      onPointerEnter={position}
      onBlur={() => set(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') set(false)
      }}
    >
      <button aria-label="指标说明" aria-describedby={id} aria-expanded={on} onClick={() => set(!on)}>
        <Info />
      </button>
      <span id={id} role="tooltip" hidden={!on}>
        {text}
      </span>
    </span>
  )
}
export function Scale({ m, compact = false, name = false }) {
  const { a, b, max, rank, reverse, value, unit, ranges, waiting, failed } = m
  const order = reverse ? [2, 1, 0] : [0, 1, 2]
  const bounds = [0, Math.min(a, b), Math.max(a, b), max]
  return (
    <span className={'scale ' + (compact ? 'mini' : '')}>
      <span className="measure">
        {name && <small>{m.label}</small>}
        <b className={failed ? 'critical' : colors[rank]}>
          {failed
            ? '连接超时 · 严重'
            : waiting
              ? '等待首检'
              : rank === -1
                ? '未知'
                : value + ' ' + unit + (compact && rank === 0 ? '' : ' · ' + labels[rank])}
        </b>
        <small>
          正常 {ranges[0]} {unit}
        </small>
      </span>
      <span
        className="gauge"
        role="img"
        aria-label={ranges.map((v, i) => labels[i] + v + unit).join('，')}
      >
        {order.map((r, i) => (
          <span
            key={r}
            className={colors[r]}
            style={{ width: ((bounds[i + 1] - bounds[i]) / max) * 100 + '%' }}
          />
        ))}
        {rank >= 0 && (
          <CaretDown weight="fill" style={{ left: Math.min(100, (value / max) * 100) + '%' }} />
        )}
      </span>
      {!compact && (
        <span className="bounds">
          {order.map((i) => (
            <small className={colors[i]} key={i}>
              {labels[i]} {ranges[i]} {unit}
            </small>
          ))}
        </span>
      )}
    </span>
  )
}
export function Trend({ p, m }) {
  const base = m?.value ?? p.ms
  const values = Array.from({ length: 49 }, (_, i) =>
    i === 48
      ? base
      : m?.reverse
        ? base + 1
        : Math.min(
            m?.max ?? Infinity,
            Math.round(
              base *
                (1 +
                  0.06 * Math.sin(i * 0.51 + p.i) +
                  0.04 * Math.cos(i * 3.6 + p.i) +
                  (i === (11 + p.i * 5) % 45 ? 0.24 : 0)),
            ),
          ),
  )
  const bands = m && (m.reverse ? [m.max, m.a, m.b, 0] : [0, m.a, m.b, m.max])
  const unit = m?.unit || 'ms'
  return (
    <Plot
      className={m ? 'chart' : 'spark'}
      make={() => ({
        grid: m
          ? { top: 15, right: 35, left: 64, bottom: 32 }
          : { top: 3, right: 2, left: 2, bottom: 1 },
        tooltip: m ? { trigger: 'axis', valueFormatter: (v) => v + ' ' + unit } : undefined,
        xAxis: {
          type: 'category',
          show: !!m,
          boundaryGap: false,
          data: values.map((_, i) => (i === 48 ? '现在' : (48 - i) / 2 + ' 小时前')),
          axisLabel: { interval: 11, color: '#8594a8' },
        },
        yAxis: {
          type: 'value',
          show: !!m,
          min: m ? 0 : 'dataMin',
          max: m?.max,
          axisLabel: { formatter: '{value} ' + unit, color: '#8594a8' },
        },
        series: [
          {
            type: 'line',
            data: values,
            showSymbol: false,
            smooth: 0.2,
            lineStyle: { width: 2 },
            color: m ? '#467aff' : '#17b58d',
            areaStyle: { opacity: 0.08 },
            markArea: m
              ? {
                  silent: true,
                  data: ['#17b58d', '#efaa32', '#e55363'].map((color, i) => [
                    { yAxis: bands[i], itemStyle: { color, opacity: 0.11 } },
                    { yAxis: bands[i + 1] },
                  ]),
                }
              : undefined,
          },
        ],
      })}
    />
  )
}
function MetricRow({ m, p, enter, initial }) {
  const ref = React.useRef(null)
  const [expanded, setExpanded] = useState(initial)
  React.useLayoutEffect(() => {
    if (initial) {
      ref.current.querySelector('summary').focus({ preventScroll: true })
      ref.current.scrollIntoView({ block: 'center' })
    }
  }, [])
  return (
    <details
      className="metric"
      ref={ref}
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>
        <span className="line">
          <b>{m.label}</b>
          <Hint text={m.help} />
        </span>
        <Scale m={m} />
        <CaretDown />
      </summary>
      {expanded && (
        <section>
          <div className="row">
            <h3>{m.n.name} · 近 24 小时</h3>
            <button className="plain" onClick={() => enter(m.n)}>
              进入{m.n.type}详情
              <ArrowRight />
            </button>
          </div>
          <p>{m.help}</p>
          {m.failed ? (
            <p className="critical">连接超时，未获得查询耗时。请先检查数据库连接。</p>
          ) : m.rank < 0 || p.added ? (
            <p>暂时没有足够的历史记录。</p>
          ) : (
            <Trend m={m} p={p} />
          )}
        </section>
      )}
    </details>
  )
}
export function Performance({ list, p, problem, waiting, enter, target }) {
  const rows = list
    .flatMap((n) => metrics(n, waiting, problem(n)))
    .sort((x, y) => (y.failed ? 3 : y.rank) - (x.failed ? 3 : x.rank))
  const selected = rows.find((r) => r.n.type === target?.type && r.n.name === target.name)
  if (!rows.length) return <p>当前仅有部署或解析状态，尚无性能读数。</p>
  return (
    <section className="report">
      <div className="row">
        <h2>性能体检</h2>
        <small>示例参考范围 · 单次超限不等于持续故障</small>
      </div>
      {rows.map((m) => (
        <MetricRow key={m.id} m={m} p={p} enter={enter} initial={m === selected} />
      ))}
    </section>
  )
}
