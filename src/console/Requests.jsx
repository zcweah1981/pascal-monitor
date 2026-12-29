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
      warn('无法读取。请选择 Chrome 或 Edge 导出的 HAR 文件。')
    } finally {
      wait(false)
    }
  }
  return <details className="requestProof">
    <summary>核对实际请求{pairs && ' · ' + pairs.length + ' 条关联'}</summary>
    <small>在网站打开浏览器开发者工具的「网络」，完成一次操作后导出已清理的 HAR。仅在本机匹配近 24 小时的 HTTPS 来源页与平台域名，不上传文件。请勿使用含敏感信息的记录。</small>
    <input type="file" accept=".har" aria-label="选择本地请求记录" disabled={reading || busy} onChange={read} />
    {error && <small className="warn">{error}</small>}
    {pairs?.length === 0 && <small>没有唯一匹配。请核对来源页、平台授权和环境。浏览器看不到服务端内部调用。</small>}
    {!!pairs?.length && <small>优先匹配已监控的接口路径，其次匹配平台。失败响应也能说明发起过请求，确认依赖后才计入故障影响。</small>}
    {pairs?.map(({left,right,at,status,count}) => {
      const linked = catalog.edges.some(e => e.from === left.key && e.to === right.key)
      return <div className="row" key={JSON.stringify([left.key,right.key])}>
        <button onClick={() => focus(left.key)}>{left.name}</button>→
        <button onClick={() => focus(right.key)}>{right.name}</button>
        <small>{count} 次 · 最近 {new Date(at).toLocaleString()} · HTTP {status}</small>
        {linked ? <b>拓扑已有依赖</b> : eligible && !eligible(left,right) ? <small>请到项目拓扑关联已在管的资源</small> : <button className="border" disabled={busy} onClick={() => review(left,right)}>核对并关联</button>}
      </div>
    })}
  </details>
}
