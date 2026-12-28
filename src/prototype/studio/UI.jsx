import React, { useContext, useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  CaretRight,
  X,
  Circle,
  Globe,
  LockKey,
  Clock,
  HardDrives,
  Database,
  Cube,
  Cloud,
  Browser,
  Pulse,
  Stack,
  Hash,
  Image,
  CalendarBlank,
} from '@phosphor-icons/react'
import { useTable } from '../Table'
import { Plot, wave } from '../Charts'
import logo from '../pascal-light.svg?inline'
import { levels } from '../workspace'
export { logo }
export const Context = React.createContext(null)
export const useStudio = () => useContext(Context)
export { resourceGroups as groups, groupFor } from '../workspace'
export const icons = {
  域名: Globe,
  网站: Browser,
  接口: Cloud,
  证书: LockKey,
  任务: Clock,
  服务器: HardDrives,
  容器: Cube,
  数据库: Database,
  缓存: Database,
  系统服务: Pulse,
  托管应用: Cloud,
  外部探针: Globe,
}

export function Mark({ id }) {
  const I = { weekly: CalendarBlank, agency: Stack, thread: Hash, gallery: Image }[id] || Cube
  return (
    <span className={'markBox ' + id}>
      {id === 'pascal' ? <img width="24" src={logo} alt="" /> : <I weight="bold" />}
    </span>
  )
}
export function Header({ title, sub, children }) {
  return (
    <div className="titleRow">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function Status({ value, children }) {
  return (
    <span className={'signal ' + value}>
      <Circle weight="fill" />
      {children || levels[value] || '未接入'}
    </span>
  )
}
export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <b>{label}</b>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function Select({ label, options, value, onChange, ...rest }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {options.map((o) =>
        typeof o === 'string' ? (
          <option key={o}>{o}</option>
        ) : (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ),
      )}
    </select>
  )
}
export function Empty({ children }) {
  return <div className="blank">{children || '没有符合条件的记录，请尝试调整筛选。'}</div>
}
export function Modal({ title, children, close }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="pop"
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <div className="titleRow">
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Confirm({ title, children, action, onYes, close, disabled = false }) {
  return (
    <Modal {...{ title, close }}>
      {children}
      <div className="actions end">
        <button className="outline" onClick={close}>
          取消
        </button>
        <button
          className="primary"
          disabled={disabled}
          onClick={() => {
            onYes()
            close()
          }}
        >
          {action}
        </button>
      </div>
    </Modal>
  )
}
export function Grid({ rows, columns, cells, values, empty, filter = '', onRow }) {
  const table = useTable(rows, columns, values, filter)
  if (!rows.length) return <Empty>{empty}</Empty>
  return (
    <>
      {table.sortMenu}
      <div className="sheet">
        <table>
          <thead>
            <tr>{table.headers}</tr>
          </thead>
          <tbody>
            {table.items.map((r, i) => (
              <tr key={r.id ?? i} className={onRow ? 'clickRow' : ''} onClick={() => onRow?.(r)}>
                {cells(r).map((c, j) => (
                  <td key={j} data-label={columns[j]}>
                    {j === 0 && onRow ? (
                      <button
                        className="cellLink"
                        onClick={(e) => {
                          e.stopPropagation()
                          onRow(r)
                        }}
                      >
                        {c}
                      </button>
                    ) : (
                      c
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.pager}
    </>
  )
}
export function Trend({
  index = 0,
  alert = false,
  large = false,
  hours = 24,
  value,
  unit = ' ms',
  tap,
  cursor,
  samples,
}) {
  const color = alert ? '#ef990e' : '#05b67a'
  if (!Number.isFinite(value)) return <small>暂无读数</small>
  const data = samples || wave(value, index % 3, hours, 36)
  data[35] = value
  let plotWidth
  return (
    <Plot
      tap={
        tap &&
        ((ratio) => tap(Math.max(0, Math.min(35, Math.round(((ratio * plotWidth - 52) * 35) / (plotWidth - 76))))))
      }
      className={large ? 'historyPlot' : 'miniPlot'}
      make={(width, height) => {
        plotWidth = width
        return {
          graphic:
            cursor == null
              ? []
              : [
                  {
                    type: 'line',
                    shape: {
                      x1: 52 + ((width - 76) * cursor) / 35,
                      x2: 52 + ((width - 76) * cursor) / 35,
                      y1: 25,
                      y2: height - 34,
                    },
                    style: { stroke: '#8291a4', lineDash: [3, 3] },
                  },
                ],
          grid: large ? { left: 52, right: 24, top: 25, bottom: 34 } : { top: 4, bottom: 3, left: 2, right: 3 },
          tooltip: { trigger: 'axis', renderMode: 'richText', formatter: ([x]) => x.name + ' · ' + x.value + unit },
          xAxis: {
            show: large,
            type: 'category',
            boundaryGap: false,
            axisLabel: { interval: 11, color: '#8291a4' },
            data: data.map((_, i) => (i === 35 ? '现在' : Math.round((((35 - i) * hours) / 35) * 10) / 10 + ' 小时前')),
          },
          yAxis: {
            type: 'value',
            scale: true,
            show: large,
            axisLabel: { color: '#8291a4' },
            splitLine: { lineStyle: { color: '#8396ab32' } },
          },
          series: [
            {
              type: 'line',
              symbol: 'none',
              smooth: 0.42,
              data,
              lineStyle: { width: 2, color },
              areaStyle: { color, opacity: 0.08 },
            },
          ],
        }
      }}
    />
  )
}
export function Line({ title, sub, children, onClick }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className="line" onClick={onClick}>
      <span>
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
      {children}
      {onClick && <CaretRight />}
    </Tag>
  )
}
export function Tabs({ options, value, change }) {
  return (
    <div className="tabStrip">
      {Object.entries(options).map(([key, name]) => (
        <button key={key} aria-current={key === value ? 'page' : undefined} onClick={() => change(key)}>
          {name}
        </button>
      ))}
    </div>
  )
}
export function Hint({ title, children, action, click }) {
  return (
    <div className="hint">
      <Pulse />
      <div>
        <h3>{title}</h3>
        {children && <p>{children}</p>}
      </div>
      {action && (
        <button className="primary" onClick={click}>
          {action}
          <ArrowRight />
        </button>
      )}
    </div>
  )
}
