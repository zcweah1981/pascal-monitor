import { scopeLabel } from './console/business.js'
import React, { useState } from 'react'

const sources = { worker: 'Worker / Cron', hermes: 'Hermes Agent', openclaw: 'OpenClaw', n8n: 'n8n' }
const phases = { waiting: '等待首次开始', running: '执行中', success: '成功', failure: '失败', missed: '未按时开始', timeout: '执行超时' }
const time = at => at ? new Date(at * 1000).toLocaleString() : '未收到'
const flag = value => ({ ok: '成功', failed: '失败' }[value] || '未上报')

export function JobEvidence({ job }) {
  if (!job) return <small>此时没有任务分项记录</small>
  return <>
    <small>最近成功 {job.LastSuccess ? time(job.LastSuccess) : '暂无记录'}</small>
    <small>{job.Run ? time(job.Run) + ' 开始的任务 · ' : ''}模型 {flag(job.Model)} · 工具 {flag(job.Tool)} · 渠道 {flag(job.Channel)}</small>
  </>
}

export function JobStatus({ catalog, project }) {
  const jobs = catalog.resources.filter(r => r.job && r.projects.includes(project.title))
  if (!jobs.length) return null
  return <section className="hosted">
    <h3>任务回执 · {jobs.length}</h3>
    {jobs.map(({ key, name, job: j }) => <details key={key}>
      <summary><b>{name}</b> · {sources[j.Source]} · {phases[j.Phase]}
        {j.Fault && j.Phase === 'running' && ' · 上次故障待恢复'}</summary>
      <div className="hostedBody">
        <span>本次开始 {time(j.Run)} · 状态更新 {time(j.Updated)}</span>
        <span>最近心跳 {time(j.Beat)} · 心跳不代表任务已完成</span>
        <span>{j.Due ? (j.Phase === 'running' ? '完成期限 ' : '下次开始期限 ') + time(j.Due) : '等待下一次执行'}</span>
        <JobEvidence job={j} />
        <small>开始间隔上限 {j.Interval} 秒 · 执行超时 {j.Timeout} 秒 · 在资源详情归档可停用凭据</small>
      </div>
    </details>)}
  </section>
}

export function JobEntry({ catalog, data, request, reload, current, demo }) {
  const [plan, set] = useState(null)
  const [code, show] = useState('')
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    warn('')
    if (!plan) {
      const f = new FormData(e.currentTarget)
      set({ space: data.Space, generation: catalog.generation, name: f.get('project'), title: f.get('task').trim(),
        operation: f.get('source'), revision: Number(f.get('interval')), cursor: Number(f.get('timeout')) })
      return
    }
    lock(true)
    try {
      show(demo ? '演示模式，不生成真实凭据' : (await request('job-create', plan)).Code)
    } catch (err) {
      warn(err.status === 409 ? '目录已更新，请重新预览。' : '创建失败，请检查任务名称和权限。')
      set(null)
      reload?.()
    } finally { lock(false) }
  }
  return <details className="hosted">
    <summary><b>任务与 AI 助手</b> · 定时任务、Hermes Agent、OpenClaw、n8n</summary>
    {!catalog.projects.length ? <small>请先创建项目。</small> : code ?
      <div className="hostedBody">
        <b>{plan.title} · 请保存任务令牌，仅显示一次</b>
        <code>{code}</code>
        <span>POST {demo ? '控制台地址' : location.origin}/api/pascal/v1/receipt</span>
        <small>请求头使用 Authorization: Bearer 任务令牌。令牌放入密钥管理器，勿写入网址。</small>
        <span>任务启动时发送 {JSON.stringify({event:'start',run:1700000000})}，将示例数字替换为开始时的 Unix 秒。</span>
        <span>结束时用同一个 run 发送 success 或 failure。可附 model、tool、channel，值限 ok 或 failed。心跳单独发送 {JSON.stringify({event:'heartbeat'})}。</span>
        <button className="primary" onClick={() => { show(''); set(null); reload?.() }}>已保存令牌</button>
      </div> :
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          {!plan ? <>
            <label>所属项目<select name="project" defaultValue={current?.id}>{catalog.projects.map(p => <option key={p.id} value={p.id}>{scopeLabel(p)}</option>)}</select></label>
            <label>任务名称<input name="task" required maxLength={48} /></label>
            <label>来源<select name="source">{Object.entries(sources).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>等待开始上限（秒）<input type="number" name="interval" required min={10} max={2592000} defaultValue={3900} /></label>
            <label>执行超时（秒）<input type="number" name="timeout" required min={5} max={604800} defaultValue={300} /></label>
            <small>通用回执，需在任务中配置上报。首次从创建计时，之后从上次结束计时，请预留调度余量。每个任务仅支持串行执行。</small>
            {error && <span role="alert">{error}</span>}
            <button className="border">预览任务</button>
          </> : <>
            <b>{catalog.projects.find(p => p.id === plan.name)?.title} · {plan.title} · {sources[plan.operation]}</b>
            <span>确认后 {plan.revision} 秒内应开始，执行达到 {plan.cursor} 秒未结束将告警。只接收状态，不提交对话和输出。</span>
            <div className="row"><button type="button" className="border" onClick={() => set(null)}>返回</button><button className="primary">确认接入任务</button></div>
          </>}
        </fieldset>
      </form>}
  </details>
}
