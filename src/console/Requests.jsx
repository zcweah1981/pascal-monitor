import React, { useState } from 'react'
import { requestPairs } from './requests.js'

export function Requests({ nodes, catalog, project, focus, review, busy, eligible }) {
  const [pairs, set] = useState(null)
  const [error, warn] = useState('')
  const [reading, wait] = useState(false)
  if (!nodes.some(n => n.kind === 'site') || !nodes.some(n => n.kind === 'platform')) return null
  async function read(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    set(null)
    warn('')
    if (file.size > 10 * 1024 * 1024) return warn('文件超过 10 MB，请仅录制需要核对的操作。')
    wait(true)
    try {
      set(requestPairs(JSON.parse(await file.text()),nodes,catalog,project))
    } catch {
      warn('无法读取。请选择浏览器 HAR 或 OpenTelemetry 导出的 OTLP JSON。')
    } finally {
      wait(false)
    }
  }
  return <details className="requestProof">
    <summary>核对实际请求{pairs && ' · ' + pairs.length + ' 条关联'}</summary>
    <small>已绑定的 HTTPS 入口会自动核对 Supabase 网关标记，无需修改应用。转发线索不能证明应用内部调用，确认前不影响告警。支持 Pascal-Call 的接口会另列调用回报。</small>
    <small>浏览器请求可从开发者工具的「网络」导出已清理的 HAR。服务端调用请选择脱敏的 OpenTelemetry 链路文件（OTLP JSON）。仅在本机分析近 24 小时的 HTTPS 请求，文件不会上传。</small>
    <input type="file" accept=".har,.json" aria-label="选择本地请求记录" disabled={reading || busy} onChange={read} />
    {error && <small className="warn">{error}</small>}
    {pairs?.length === 0 && <small>没有唯一匹配。请核对来源页、平台授权和环境。服务端需包含同一链路的入口和直接下游请求。</small>}
    {!!pairs?.length && <small>优先匹配已监控的接口路径，其次匹配平台。失败响应也能说明发起过请求，确认依赖后才计入故障影响。</small>}
    {pairs?.map(({left,right,at,status,count,server}) => {
      const linked = catalog.edges.some(e => e.from === left.key && e.to === right.key)
      return <div className="row" key={JSON.stringify([left.key,right.key])}>
        <button onClick={() => focus(left.key)}>{left.name}</button>→
        <button onClick={() => focus(right.key)}>{right.name}</button>
        <small>{server ? '服务端调用' : '浏览器请求'} · {count} 次 · 最近 {new Date(at).toLocaleString()} · HTTP {status}</small>
        {linked ? <b>拓扑已有依赖</b> : eligible && !eligible(left,right) ? <small>请到项目拓扑关联已在管的资源</small> : <button className="border" disabled={busy} onClick={() => review(left,right)}>核对并关联</button>}
      </div>
    })}
  </details>
}
