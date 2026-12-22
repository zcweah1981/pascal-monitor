import React, { useState } from 'react'

export function Lifecycle({ node, data, generation, Modal, request, go, reloadDevices, changed }) {
  const [preview, show] = useState(null)
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  if (data.Role === 'viewer') return null
  const state = node.lifecycle?.Status
  const archived = state === 'archived'
  const device = data.Devices?.find((d) => d.Host === node.host)
  const label = archived ? '移除资源' : '归档资源'
  const stale = preview && preview.generation !== generation
  async function rescan() {
    lock(true)
    warn('')
    try {
      if (device.Rescan !== 'pending') await request('rescan', { space: data.Space, hosts: [node.host] })
      await reloadDevices()
      go('discovery', node.host)
    } catch (e) {
      warn(e.status === 409 ? '设备状态已变化，请刷新后重试。' : e.message)
    } finally {
      lock(false)
    }
  }
  async function submit(confirm) {
    if (busy) return
    lock(true)
    warn('')
    try {
      const body = { space: data.Space, target: node.key, generation, operation: archived ? 'remove' : 'archive' }
      if (confirm) {
        await request('lifecycle-confirm', { ...body, digest: preview.Digest })
        show(null)
        changed(archived ? 'removed' : 'archived')
      } else {
        const { Impact } = await request('lifecycle-preview', body)
        show({ ...Impact, generation })
      }
    } catch (e) {
      warn(e.status === 409 ? '目录或影响范围已变化，请刷新后重新核对。' : e.message)
      if (e.status === 409) show(null)
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <div className="row">
        {(!state || (archived && data.Role === 'owner')) && (
          <button className="border" disabled={busy} onClick={() => submit(false)}>{label}</button>
        )}
        {state && !node.host && (archived || data.Role === 'owner') && <button className="border" onClick={() => go('discovery')}>重新接入原网址</button>}
        {state && node.host && (archived || data.Role === 'owner') && (
          <>
            <button className="border" disabled={busy || device?.State !== 'online'} onClick={rescan}>
              复扫并核对
            </button>
            <small>
              {device?.State !== 'online' ? '设备上线并重新上报后可操作。' :
                '在最新发现中核对同一资源，手动选择监控或仅登记。跨主机依赖需要重新确认。'}
            </small>
          </>
        )}
        {state === 'removed' && data.Role !== 'owner' && <small>已移除的资源仅限所有者重新纳管。</small>}
      </div>
      {error && !preview && <p className="red" role="alert">{error}</p>}
      {preview && (
        <Modal close={(e) => busy ? e.preventDefault() : show(null)}>
          <div className="fields">
            <h2>{label}</h2>
            <p>{node.host} · {node.name}</p>
            <section className="taskSummary">
              <b>影响范围</b>
              <span>{preview.Projects} 个项目 · {preview.Checks} 项检查 · {preview.Dependencies} 条依赖</span>
              <span>{preview.Probes} 个独立探针 · {preview.OpenEvents} 个未结束事件</span>
            </section>
            <p>
              {archived
                ? '解除项目归属，移除资源策略、探针绑定和协议配置。仅所有者可通过新扫描重新纳管。'
                : '停止检查，结束未关闭的事件，并从当前拓扑移除相关依赖。保留项目归属、策略和探针绑定。'}
            </p>
            <small>历史按保留策略继续可查。主机、容器和数据文件不受影响。</small>
            {(stale || error) && <p className="red" role="alert">{error || '目录已变化，请关闭后重新预览。'}</p>}
            <div className="row">
              <button type="button" disabled={busy} onClick={() => show(null)}>取消</button>
              <button className="primary" disabled={busy || stale} onClick={() => submit(true)}>确认{label}</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
