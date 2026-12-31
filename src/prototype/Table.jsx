import React, { useState } from 'react'
import { ArrowsLeftRight } from '@phosphor-icons/react'

export function useTable(rows, columns, values, filterKey, pageSize = 10, initialIndex = 0) {
  const [sort, order] = useState(null)
  const [cursor, move] = useState({ key: filterKey, page: Math.floor(initialIndex / pageSize) })
  const pages = Math.ceil(rows.length / pageSize)
  const page = cursor.key === filterKey ? Math.max(0, Math.min(cursor.page, pages - 1)) : 0
  if (cursor.page !== page) move({ key: filterKey, page })
  const sorted =
    sort && sort.index < columns.length
      ? [...rows].sort((a, b) => {
          const cell = (row) => String(values(row)[sort.index] ?? '')
          return sort.direction * cell(a).localeCompare(cell(b), 'zh', { numeric: true })
        })
      : rows
  function change(index) {
    order({ index, direction: sort?.index === index ? -sort.direction : 1 })
    move({ key: filterKey, page: 0 })
  }
  const headers = columns.map((name, i) => (
    <th key={name + i} aria-sort={sort?.index === i ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}>
      <button aria-label={'按' + name + '排序'} onClick={() => change(i)}>
        {name}
        {sort?.index === i && <ArrowsLeftRight />}
      </button>
    </th>
  ))
  const pager = pages > 1 && (
    <div className="row">
      <button disabled={page === 0} onClick={() => move({ key: filterKey, page: page - 1 })}>
        上一页
      </button>
      <small>
        {page + 1} / {pages} · 共 {rows.length} 项
      </small>
      <button disabled={page + 1 >= pages} onClick={() => move({ key: filterKey, page: page + 1 })}>
        下一页
      </button>
    </div>
  )
  const sortMenu = (
    <div className="row compactSort">
      <select aria-label="排序字段" value={sort?.index ?? ''} onChange={(e) => change(+e.target.value)}>
        <option value="" disabled>
          排序字段
        </option>
        {columns.map((name, i) => (
          <option key={i} value={i}>
            {name}
          </option>
        ))}
      </select>
      {sort && <button onClick={() => change(sort.index)}>{sort.direction === 1 ? '升序' : '降序'}</button>}
    </div>
  )
  return { headers, pager, sortMenu, items: sorted.slice(page * pageSize, (page + 1) * pageSize) }
}
