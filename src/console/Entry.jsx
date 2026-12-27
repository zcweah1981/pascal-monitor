import { scopeLabel } from './business.js'
import { JobEntry } from '../Jobs'
import { Hosted } from '../Hosted'
import React, { useState } from 'react'
import { Globe, HardDrives } from '@phosphor-icons/react'
import { infrastructureName, kinds } from './discovery.js'

export function Entry({ page, catalog, data, request, go, Modal, add, reload, initial, schedule }) {
  const [mode, show] = useState('')
  const [project, choose] = useState(initial || '')
  const [title, edit] = useState('')
  const [url, change] = useState('')
  const [plan, preview] = useState(null)
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const [createdAtGeneration, markCreated] = useState(null)
  const updating = createdAtGeneration !== null && createdAtGeneration === catalog.generation
  const current = updating ? undefined : catalog.projects.find(p => p.id === project) || catalog.projects.find(p => p.title === project) || catalog.projects[0]
  const creating = mode === 'create' || mode === 'before-web'
  const first = !catalog.resources.length
  const devices = (data.Devices || []).filter(d => d.State !== 'revoked')
  const ready = devices.find(d => d.State === 'online' && d.Revision && !d.AwaitingScan)
  const stale = plan && plan.generation !== catalog.generation
  function open(next) {
    warn('')
    show(next)
  }
  async function submit(action) {
    if (busy) return
    lock(true)
    warn('')
    const generation = catalog.generation
    const space = data.Space
    try {
      if (action === 'project-create') {
        if (infrastructureName(title)) return warn('请填写业务名称。主机和 Supabase 请作为资源接入。')
        await request(action, { space, title: title.trim(), generation })
        markCreated(generation)
        choose(title.trim())
        edit('')
        reload()
        show(mode === 'before-web' ? 'web' : '')
      } else if (action === 'web-preview') {
        const { Plan } = await request(action, { space, generation, name: current.id, target: url.trim() })
        preview({ ...Plan, generation, project: current.id })
      } else {
        await request(action, { space, previewId: plan.id })
        preview(null)
        if (action === 'web-confirm') go('projects', plan.project)
      }
    } catch (e) {
      if (e.status === 409) {
        reload()
        preview(null)
      }
      warn(e.status === 409 ? creating ? '项目已存在或目录已更新，请核对后重试。' : '目录已更新或预览已过期，请重新预览。'
        : e.status === 400 ? creating ? '请输入有效项目名称。' : '请填写完整的公网 HTTP 或 HTTPS 网址，不含端口、参数、凭据或片段。' : e.message)
    } finally {
      lock(false)
    }
  }
  return (
    <section className="scanPage entry">
      <div className="between">
        <h2>接入中心{current && <small> · {current.title}</small>}</h2>
        <button className="border" disabled={updating} onClick={() => open('create')}>创建项目</button>
      </div>
      {updating && <small role="status">项目已创建，正在更新项目列表…</small>}
      {first && page === 'daily' && (
        <section className="taskSummary">
          <b>{ready ? '已收到发现结果，下一步确认资源' : devices.length ? '等待设备配对或上报' : current ? '选择第一项监控' : '先接入一个网站或一台服务器'}</b>
          <span>{ready ? '请核对项目归属，排除不需要的资源。只有确认后才会开始监控。'
            : '选择入口 → 预览并确认资源 → 查看首次检测 → 试发通知'}</span>
          {devices.length > 0 && <button className="border" onClick={() => ready ? go('discovery', ready.Host) : go('devices')}>
            {ready ? '核对 ' + ready.Host + ' 的发现结果' : '查看配对进度'}
          </button>}
        </section>
      )}
      <div className="entryOptions">
        <section className="taskSummary">
          <b><HardDrives /> VPS 自动发现</b>
          <span>安装轻量 Agent。需要发现容器和代理时，选择自动检测并预检权限。</span>
          <button className="border" onClick={add}>安装 Agent</button>
        </section>
        <section className="taskSummary">
          <b><Globe /> 网址接入</b>
          <span>无需安装软件。填写公网网址，检查域名解析、网页响应和 HTTPS 证书。</span>
          <button className="primary" disabled={updating} onClick={() => open(current ? 'web' : 'before-web')}>接入网址</button>
        </section>
      </div>
      <details>
        <summary>如何选择接入方式和授权范围？</summary>
        <p>只关心网站能否访问时，直接填写公开网址。预览域名、证书和网页后再确认。要从其他网络复查，可在「资源 → 外部探针」单独授权。</p>
        <p>要看主机和容器运行情况，在 VPS 安装 Agent。先检查采集权限，再核对服务归属和监控项。远程维护需要单独启用。</p>
        <p>查看部署与环境需要只读 API 令牌。换令牌时，展开原关联，点击「更新授权」，无需断开。多个环境共用令牌时，请逐项更新后再到平台撤销旧令牌。断开关联不会停止独立网址检查。</p>
        <p>Supabase 管理接口与数据库直连分开配置。直连需要管理员先在服务端登记只读账号。定时任务用运行回执判断完成情况，网关在线不能证明任务成功。</p>
      </details>
      <Hosted {...{ catalog, data, request, reload, go }}
        attach={(id,domain) => { choose(id); change('https://' + domain); open('web') }} />
      <JobEntry key={data.Space} {...{ catalog, data, request, reload, current }} />
      {mode && (
        <Modal close={e => {
          e.preventDefault()
          if (!busy) plan ? submit('web-cancel') : open('')
        }}>
          <form className="fields" onSubmit={e => {
            e.preventDefault()
            submit(creating ? 'project-create' : plan ? 'web-confirm' : 'web-preview')
          }}>
            <h2>{creating ? '创建项目' : plan ? '网址监控预览' : '接入网址'}</h2>
            {creating ? <>
              <label>项目名称<input autoFocus required maxLength={48} value={title} onChange={e => edit(e.target.value)} /></label>
              <small>{mode === 'before-web' ? '下一步填写网址。取消预览会保留空项目，可稍后继续。' : '创建后可接入网址，也可在 VPS 初始化时选择此项目。'}</small>
            </> : plan ? <>
              <small>项目 · {current?.title} · {plan.web.length} 项资源</small>
              <small>{url} · 预览有效至 {new Date(plan.expires * 1000).toLocaleTimeString()}</small>
              {plan.rows.map((r,i) => <div className="taskSummary" key={r.key}>
                <b>{kinds[plan.web[i].kind]} · {plan.web[i].name}</b>
                <span>{r.reactivate ? '重新纳管' : r.reused ? '复用' : '新增'} · {schedule(r.checks)}</span>
                <small>{r.projects.join('、')}</small>
              </div>)}
              <small>确认后由控制台检测所填路径，首次采样前显示待验证。复用资源保留原有项目和历史。</small>
              {stale && <span className="warn">预览已失效，请返回修改。</span>}
            </> : <>
              <label>所属项目<select required value={current?.id || ''} onChange={e => choose(e.target.value)}>
                {catalog.projects.map(p => <option key={p.id} value={p.id}>{scopeLabel(p)}</option>)}
              </select></label>
              <label>公开网址<input autoFocus required type="url" placeholder="https://example.com/health" value={url} onChange={e => change(e.target.value)} /></label>
              <small>仅接入有权检测的公网地址。使用标准端口和公开路径，不含密钥或参数。请优先填写跳转后的网址。</small>
            </>}
            {error && <p role="alert" className="red">{error}</p>}
            <div className="row">
              <button type="button" disabled={busy} onClick={() => plan ? submit('web-cancel') : open('')}>{plan ? '取消预览' : '取消'}</button>
              <button className="primary" disabled={busy || stale || (creating ? !title.trim() : !current)}>
                {creating ? '创建项目' : plan ? '确认入库' : '预览资源'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  )
}
