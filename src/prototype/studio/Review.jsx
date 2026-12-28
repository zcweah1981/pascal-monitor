import './review.css'
import React, { useState } from 'react'
import { Buildings, Stack, WarningCircle, CheckCircle } from '@phosphor-icons/react'
import { Select } from './UI'
import { scopes, scopeName, policyFor, ruleSummary } from './model'

export const unresolved = (n) => n.group === 4 || !n.env
export function Review({ rows, set, groups, plan }) {
  const [filter, pick] = useState('全部')
  const patch = (n, v) => set(rows.map((x) => (x === n ? { ...x, ...v } : x)))
  const filters = {
    全部: () => true,
    待确认: (n) => n.selected && unresolved(n),
    共享: (n) => !n.group || scopes(n).length > 1,
    已排除: (n) => !n.selected,
  }
  const list = rows.filter(filters[filter]).sort((a, b) => Number(!!b.conflict) - Number(!!a.conflict))
  const count = rows.filter(filters.待确认).length
  return (
    <>
      <div className="reviewBar">
        <div className="actions">
          {Object.entries(filters).map(([k, test]) => (
            <button key={k} aria-pressed={k === filter} onClick={() => pick(k)}>
              {k} {rows.filter(test).length}
            </button>
          ))}
        </div>
        <small>已选 {plan.rows.length} 项 · 确认前不会启用检查</small>
      </div>
      {count > 0 && (
        <div className="bindingNote warn" role="alert">
          <WarningCircle /> {count} 项需核对。请指定项目和环境，或取消勾选。
        </div>
      )}
      {!list.length && (
        <button className="link" onClick={() => pick('全部')}>
          当前没有此类资源，返回全部
        </button>
      )}
      {list.map((n) => {
        const item = plan.rows.find((a) => a.id === n.id) || n
        const shared = n.group === 0
        const fixed = n.old && scopes(n).length > 0
        return (
          <div className="reviewRow" key={n.id}>
            <label>
              <input
                type="checkbox"
                aria-label={'接入 ' + n.name}
                checked={n.selected}
                disabled={n.type === '服务器' || n.locked}
                onChange={(e) => patch(n, { selected: e.target.checked })}
              />
              <span>
                <strong>{n.name}</strong>
                <small className={n.conflict && !n.env ? 'warn' : ''}>
                  {n.type} · {n.proof}
                </small>
              </span>
            </label>
            {shared || fixed ? (
              <div className="scopeList">
                <strong>{fixed ? '沿用已确认归属' : shared ? '共享基础设施' : ''}</strong>
                <small>
                  {scopes(item)
                    .map((k) => scopeName(plan, k))
                    .join('、') || '仅登记在资源中'}
                </small>
              </div>
            ) : (
              <>
                <Select
                  label={n.name + ' 归属'}
                  value={n.group}
                  disabled={!n.selected}
                  options={groups}
                  onChange={(v) => patch(n, { group: groups.find((g) => String(g.id) === v).id })}
                />
                <Select
                  label={n.name + ' 环境'}
                  value={n.env}
                  disabled={!n.selected}
                  options={[{ id: '', name: '选择环境' }, '生产', '测试']}
                  onChange={(v) => patch(n, { env: v })}
                />
              </>
            )}
            {n.locked && <small>仅所有者可重新纳管</small>}
          </div>
        )
      })}
      <p>主机跟随承载的服务，代理跟随已匹配的路由。取消勾选不会停用已有监控。</p>
    </>
  )
}
export function Preview({ s, plan }) {
  const buckets = new Map()
  for (const n of plan.rows) {
    const keys = scopes(n)
    const k = keys.length > 1 ? 'shared' : keys[0] || 'machine'
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k).push(n)
  }
  return (
    <>
      <div className="bindingNote">
        <CheckCircle /> {plan.rows.filter((n) => !n.old).length} 项新增 · {plan.rows.filter((n) => n.old).length} 项已有
        · {plan.projects.length - s.projects.length} 个新项目
        <small>
          {s.channels.some((c) => c.enabled)
            ? '即时通知将发送到已启用的模拟渠道。'
            : '尚未启用通知渠道。可在首次检查后设置，目前只记录事件。'}
        </small>
      </div>
      {[...buckets].map(([k, items]) => {
        const shared = k === 'shared'
        const title = shared ? '共享资源' : k === 'machine' ? '独立设备' : scopeName(plan, k) + '环境'
        const common = ruleSummary(policyFor(s, items[0]))
        return (
          <section key={k} className="reviewGroup">
            <h3>
              {shared ? <Stack /> : <Buildings />}
              {title} · {items.length} 项
            </h3>
            {shared ? <p>只采集一次，多个环境共用。任一环境要求即时通知就会提醒，资源例外优先。</p> : <p>{common}</p>}
            {items.map((n) => {
              const rule = ruleSummary(policyFor(s, n))
              return (
                <div key={n.id} className="line">
                  <span>
                    <strong>{n.name}</strong>
                    <small>
                      {n.type} ·{' '}
                      {/已停止|已退出/.test(n.detail)
                        ? '仅登记，不启用检查'
                        : n.restore
                          ? '恢复检查'
                          : n.old
                            ? '保留原检查'
                            : '等待首次检查'}
                      {shared &&
                        ' · ' +
                          scopes(n)
                            .map((key) => scopeName(plan, key))
                            .join('、')}
                    </small>
                  </span>
                  {(shared || rule !== common) && <small>{rule}</small>}
                </div>
              )
            })}
          </section>
        )
      })}
    </>
  )
}
