import React, { useState } from 'react'
import { Install } from './Install.jsx'

const entries = (s) =>
  s
    .trim()
    .split(/[\s,，、]+/)
    .filter(Boolean)

export function HostBatch({ item, data, close, busy, error, run }) {
  const [warning, warn] = useState('')
  const adding = item.action === 'pair-hosts'
  const selected = item.selected || []
  const common = (value) =>
    selected.length && selected.every((d) => value(d) === value(selected[0])) ? value(selected[0]) : ''
  function submit(e) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const hosts = adding ? entries(form.get('hosts')) : selected.map((d) => d.Host)
    const group = form.get('group').trim()
    const tags = entries(form.get('tags'))
    const label = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,23}$/u
    if (
      !hosts.length ||
      hosts.length > 20 ||
      hosts.some((s) => !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(s))
    )
      return warn('请填写 1 至 20 个有效主机标识。标识以英文字母或数字开头，允许点、下划线和短横线。')
    if (new Set(hosts).size !== hosts.length) return warn('同一批次内不能有重复的主机标识。')
    if (adding && data.Devices?.some((d) => hosts.includes(d.Host)))
      return warn('主机标识已存在，请修改或对已有设备重新配对。')
    if (
      (group && !label.test(group)) ||
      tags.length > 8 ||
      tags.some((v) => !label.test(v)) ||
      new Set(tags).size !== tags.length
    )
      return warn('分组和标签限 24 字，以文字或数字开头，允许点、下划线和短横线。最多 8 个不同标签。')
    warn('')
    run(item.action, { space: data.Space, hosts, group, tags })
  }
  return (
    <form className="fields" onSubmit={submit}>
      <h2>{adding ? '批量添加设备' : '设置分组和标签'}</h2>
      {adding ? (
        <>
          <label>
            主机标识
            <textarea required className="border" rows={4} name="hosts" placeholder="每行一个，最多 20 台" />
          </label>
          <small>每台设备有独立配对码，5 分钟内有效。请先准备好各主机终端，再分批签发。</small>
        </>
      ) : (
        <>
          <strong>{selected.map((d) => d.Host).join('、')}</strong>
          <small>将统一替换所选设备的分组和标签。留空会清除对应内容，不改变项目归属。</small>
        </>
      )}
      <label>
        设备分组
        <input name="group" defaultValue={common((d) => d.Group)} placeholder="例如 华东" />
      </label>
      <label>
        标签
        <input
          name="tags"
          defaultValue={common((d) => d.Tags.join('、'))}
          placeholder="最多 8 个，用逗号分隔"
        />
      </label>
      {(warning || error) && (
        <span className="red" role="alert">
          {warning || error}
        </span>
      )}
      <div className="row">
        <button type="button" onClick={close}>
          取消
        </button>
        <button className="primary" disabled={busy}>
          {adding ? '生成配对码' : '保存分组和标签'}
        </button>
      </div>
    </form>
  )
}

export function BatchInstall({ pairs, data, close, error }) {
  const [index, select] = useState(0)
  const pair = pairs[index]
  const status = (p) => {
    const d = data.Devices?.find((item) => item.Host === p.Host)
    return d && !d.Expires
      ? '已配对'
      : d?.Expires === p.Expires && Date.now() < p.Expires * 1000
        ? '待安装'
        : '已失效'
  }
  const count = pairs.filter((p) => status(p) === '已配对').length
  return (
    <>
      <div className="fields batchHead">
        <h2>
          批量安装 · {count} / {pairs.length} 已配对
        </h2>
        <label>
          目标主机
          <select value={index} onChange={(e) => select(+e.target.value)}>
            {pairs.map((p, i) => (
              <option key={p.Host} value={i}>
                {p.Host} · {status(p)}
              </option>
            ))}
          </select>
        </label>
        <small>请分别在对应主机运行命令。关闭后无法再次查看配对码。</small>
        {error && (
          <span role="alert" className="red">
            {error}
          </span>
        )}
      </div>
      {status(pair) === '待安装' ? (
        <Install key={pair.Host} host={pair.Host} code={pair.Code} />
      ) : (
        <div className="fields">
          <strong>
            {pair.Host} · {status(pair)}
          </strong>
          <small>
            {status(pair) === '已配对' ? '回到设备管理可分别查看发现结果。' : '请重新申请配对码。'}
          </small>
        </div>
      )}
      <div className="row batchFoot">
        <button onClick={() => select((index + 1) % pairs.length)} disabled={pairs.length === 1}>
          下一台
        </button>
        <button className="primary" onClick={close}>
          返回设备管理
        </button>
      </div>
    </>
  )
}
