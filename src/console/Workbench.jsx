import React, { useState, useEffect } from 'react'
import { ArrowRight } from '@phosphor-icons/react'
import { useTable } from '../prototype/Table.jsx'
import { Topology } from './Discovery.jsx'
import { kinds, routes, siteBranches } from './discovery.js'
import { observing, projectReadings, referenceGrade, siteReading } from './projectHealth.js'
import { IncidentBody, MetricCells, Trend, summary, when } from './Monitor.jsx'
import { groups, local, Candidates } from './Center.jsx'
import { JobEvidence } from '../Jobs'

const tabs = { 拓扑图: '拓扑图', 明细表: '资源明细', 性能: '性能趋势', 事件记录: '事件记录' }
const rules = { authorization: '平台授权', offline: '设备离线', expiry: '注册到期', 'tls-expiry': '证书到期', check: '监控检查' }
function ResourcePicker({ nodes, value, choose, compare }) {
  return (
    <select aria-label={compare ? '对照资源' : '选择监控资源'} value={value} onChange={(e) => choose(e.target.value)}>
      {!value && !compare && <option value="" disabled>请选择历史资源</option>}
      {compare && <option value="">不对照</option>}
      {nodes.map((n) => (
        <option key={n.key} value={n.key}>
          {n.name} · {kinds[n.kind]} · {n.host}
        </option>
      ))}
    </select>
  )
}

function Strategy({ board, project, list, data, request, reload }) {
  const [target, pick] = useState('')
  const [draft, set] = useState(null)
  const [notice, say] = useState('')
  const [saving, lock] = useState(false)
  const n = list.find((r) => r.key === target)
  const inherited = target ? board.Inherited[target] : board.Workspace
  const stored = (target ? board.Resources[target] : board.Project) || {}
  const patch = draft?.changes || stored
  const editable = data.Role !== 'viewer' && !saving
  function change(k, v) {
    const changes = { ...patch }
    if (v === '') delete changes[k]
    else changes[k] = Number(v)
    set({ changes, generation: draft?.generation ?? board.Generation })
    say('')
  }
  async function save(e) {
    e.preventDefault()
    if (!editable || !draft) return
    const { WindowStart: start, WindowEnd: end } = patch
    if ((start || end) && (!start || !end || start >= end || end - start > 31 * 86400)) {
      return say('请完整设置资源维护时间，结束晚于开始，最长 31 天。')
    }
    lock(true)
    try {
      await request('scope-policy', {
        space: data.Space,
        operation: target ? 'resource' : 'project',
        target,
        name: project.id,
        generation: draft.generation,
        overrides: patch,
      })
      set(null)
      reload()
      say('分级策略已保存')
    } catch (e) {
      say(e.status === 409 ? '策略或项目已变更，请取消修改并刷新后重试。' : e.message)
    } finally {
      lock(false)
    }
  }
  return (
    <form className="event policyPage" onSubmit={save}>
      <div className="between">
        <h2>分级监控策略</h2>
        <select
          aria-label="策略作用范围"
          disabled={!!draft || saving}
          value={target}
          onChange={(e) => {
            pick(e.target.value)
            say('')
          }}
        >
          <option value="">项目 · {project.title}</option>
          {list.map((r) => (
            <option key={r.key} value={r.key}>
              {r.name} · {r.host}
            </option>
          ))}
        </select>
      </div>
      <p>工作空间 → 项目 → 资源。留空继承上级，资源设置对所有归属项目生效。</p>
      <small>共享资源按各项目生效值取更短间隔、更早提醒、更少触发次数、较短冷却、较大回差和更多恢复次数。响应阈值优先取非零值。</small>
      {n && (
        <p>
          归属 · {n.projects.join('、')}
          {!n.checks.length ? ' · 仅登记，设置不会启动采集' : ''}
        </p>
      )}
      {!!n?.checks.length && (
        <details open={!!(patch.WindowStart || patch.WindowEnd)}>
          <summary>资源维护窗口{patch.WindowEnd ? ' · 至 ' + when(patch.WindowEnd) : ''}</summary>
          <small>本地时间。窗口内该资源的新故障只记录，结束后仍未确认且未恢复才通知。已有告警和其他资源照常处理。共享节点对所有归属生效。</small>
          <div className="fields policyFields">
            {['WindowStart', 'WindowEnd'].map((k, i) => <label key={k}>
              {i ? '维护结束' : '维护开始'}
              <input type="datetime-local" disabled={!editable} value={local(patch[k])}
                onChange={e => change(k, e.target.value ? new Date(e.target.value).getTime() / 1000 : '')} />
            </label>)}
          </div>
          {editable && <button type="button" onClick={() => {
            const changes = { ...patch }
            delete changes.WindowStart
            delete changes.WindowEnd
            set({ changes, generation: draft?.generation ?? board.Generation })
          }}>清除资源窗口</button>}
        </details>
      )}
      {n?.kind === 'domain' && n.checks.some(c => c.kind === 'dns') && (
        <label>
          手填注册到期日（UTC）
          <input type="date" min="2000-01-01" max="2199-12-31" disabled={!editable}
            value={String(patch.ManualExpiry || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')}
            onChange={e => change('ManualExpiry', e.target.value.replaceAll('-', ''))} />
          <small>按所填日期的 UTC 零点提醒。与有效注册局日期不同时取较早的一天，同日以注册局为准。留空并保存可清除。</small>
        </label>
      )}
      {inherited && (
        <div className="fields policyFields">
          {groups
            .slice(0, 3)
            .flatMap(([, fields]) => fields)
            .filter(([k]) => k !== 'Repeat')
            .map(([k, label, min, max]) => {
              const attrs = {
                name: k,
                value: patch[k] ?? '',
                disabled: !editable,
                onChange: (e) => change(k, e.target.value),
              }
              const active = target ? board.Effective[target][k] : (stored[k] ?? inherited[k])
              return (
                <label key={k}>
                  {label}
                  {k === 'Interval' ? (
                    <select {...attrs}>
                      <option value="">继承 {inherited[k]}</option>
                      {[15, 30, 60, 120, 300].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  ) : (
                    <input {...attrs} type="number" min={min} max={max} placeholder={'继承 ' + inherited[k]} />
                  )}
                  <small>
                    生效 {active} · {stored[k] != null ? (target ? '资源' : '项目') : '继承'}
                  </small>
                </label>
              )
            })}
        </div>
      )}
      <div className="row">
        {editable && (
          <>
            <button
              type="button"
              onClick={() => {
                set({ changes: {}, generation: draft?.generation ?? board.Generation })
                say('保存后将清除本级设置')
              }}
            >
              恢复继承
            </button>
            {draft && (
              <button
                type="button"
                onClick={() => {
                  set(null)
                  say('')
                }}
              >
                取消修改
              </button>
            )}
            <button className="primary" disabled={!draft}>
              保存分级策略
            </button>
          </>
        )}
        <span role="status">{saving ? '正在保存…' : notice}</span>
      </div>
    </form>
  )
}

function Timeline({ workbench, backToTrend, focus, board, list, query, jump, catalog, go, request, space, edit, reload }) {
  const nodes = new Map(list.map(n => [n.key, n]))
  const incidents = new Map()
  for (const step of board.Timeline || []) {
    if (!incidents.has(step.ID)) incidents.set(step.ID, [])
    incidents.get(step.ID).push(step)
  }
  const [others, showOthers] = useState(()=>!!(workbench?.focus===focus && workbench?.episode && incidents.has(workbench.episode) && incidents.get(workbench.episode)[0].Key!==focus))
  const current = nodes.get(focus)
  const groups = [...incidents.values()].filter(steps => (!focus || (steps[0].Key!==focus)===others) && steps.some(t =>
    [t.Name || nodes.get(t.Key)?.name, t.Action, t.Message, rules[t.Rule], when(t.At)].join(' ').toLowerCase().includes(query.trim().toLowerCase())))
  const [active, setActive] = useState(()=>workbench?.focus===focus ? workbench?.episode || '' : '')
  useEffect(()=>{
    if (!workbench) return
    workbench.episode=active
    history.replaceState({workbench},'')
  },[active,workbench])
  const records=new Map(catalog?.events?.map(e=>[e.ID,e]))
  const subject=steps=>records.get(steps[0].ID)?.Message || steps.at(-1).Message || rules[steps[0].Rule]
  const batches = new Map()
  for (const steps of groups) {
    const key=JSON.stringify([steps[0].Key,steps[0].Rule,subject(steps)])
    if (!batches.has(key)) batches.set(key,[])
    batches.get(key).push(steps)
  }
  const page = useTable([...batches.values()], [], null, query)
  const origin = React.useRef(workbench?.episode)
  const selected = React.useRef(null)
  useEffect(()=>{
    if (selected.current && origin.current===active) {
      selected.current.scrollIntoView({block:'start'})
      origin.current=null
    }
  },[active,board])
  return <section className="scanPage">
    {!catalog && <h2>故障时间线</h2>}
    {focus && <div className="scanTabs">
      <button aria-pressed={!others} onClick={()=>{setActive('');showOthers(false)}}>{current?.name || '所选历史资源'}</button>
      <button aria-pressed={others} onClick={()=>{setActive('');showOthers(true)}}>同项目其他事件</button>
    </div>}
    {others && <p>以下事件来自其他资源，尚未证实与当前问题有关。</p>}
    {catalog && !others && current?.kind==='site' && <p>当前入口 · {siteReading(current)}{board.Effective?.[focus]?.Latency===0 && ' · 未开启响应时间告警，访问失败仍单独检查。'}</p>}
    {board.Truncated && <small>最多显示最近 500 条变化。</small>}
    {!groups.length && <p>所选时段{query && '和搜索范围'}内没有匹配的事件变化。
      {!others && current?.kind==='site' && backToTrend && <button className="border" onClick={()=>backToTrend(current)}>查看此入口的响应趋势</button>}
    </p>}
    {page.items.map(batch => {
      const episode = steps => {
      const last = steps[0]
      const first = steps.at(-1)
      const node = nodes.get(last.Key)
      const event = records.get(last.ID)
      const title = /HTTP\s*30[1278]/i.test(subject(steps)) ? '网站跳转检查失败' : subject(steps) || '外部探针'
      const tree=(records=[]) => {
        const notices=records.filter(r=>r.notice)
        const points=[...steps].reverse().concat(records.filter(r=>!r.notice)).sort((a,b)=>a.At-b.At)
        const phases=points.filter(t=>['触发','恢复'].includes(t.Action))
        return <ol>{points.map((t,i)=>{
          const receipts=notices.filter(r=>phases.findLast(p=>p.At<=r.At)===t)
          return <li key={i}>
            {t.ID ? <button onClick={()=>jump(t)}>{when(t.At)} · {t.Action} · 查看当时拓扑</button> : when(t.At)} {t.Message}
            {!!t.repeats?.length && <details><summary>后续检查失败 · {t.repeats.length} 次</summary>
              {t.repeats.map((r,j)=><small key={j}>{when(r.At)} · {r.Text || '网站检查失败'}</small>)}
            </details>}
            {!!receipts.length && <details><summary>同组通知 · {receipts.length} 条 · {receipts.every(r=>r.receipt)?'接收端已回执':'查看投递状态'}</summary>
              {receipts.map((r,j)=><small key={j}>{when(r.At)} · {r.Message}</small>)}
              <small>按投递时间归组。回执仅表明接收端收到通知。</small>
            </details>}
          </li>
        })}</ol>
      }
      return <details className="incidentSteps" key={last.ID} name="incident" ref={active===last.ID?selected:null} open={active===last.ID}
        onToggle={e => { if (e.currentTarget.open) setActive(last.ID); else setActive(old => old === last.ID ? '' : old) }}>
        <summary className="focusIncident"><span><b>{title}</b><small>{last.Name || node?.name || '历史资源'} · {first.Action==='触发'?when(first.At):event?.Opened ? when(event.Opened)+'（此前触发）':'此前已触发'} — {event && !event.Ended?'至今':when(last.At)}</small></span><b className={last.Action.includes('恢复')?'good':'warn'}>{observing(event,node)?'恢复观察中':last.Action}</b></summary>
      {title==='网站跳转检查失败' && <p>跳转未得到预期结果。仅凭这次检查无法认定数据库或其他入口故障。</p>}
      {active===last.ID && event ? <IncidentBody key={last.ID} resource={node} {...{event,space,request,catalog,go,edit,reload}}>{tree}</IncidentBody> : tree()}
      </details>
      }
      const last=batch[0][0]
      return batch.length===1 ? episode(batch[0]) : <details key={last.ID} open={batch.some(steps=>steps[0].ID===active)}>
        <summary>{last.Name || nodes.get(last.Key)?.name} · {subject(batch[0])} · 所选时段内 {batch.length} 次事件，恢复 {batch.filter(s=>s[0].Action==='恢复').length} 次 · 最近{last.Action} {when(last.At)}</summary>
        {batch.map(episode)}
      </details>
    })}
    {page.pager}
  </section>
}

function Replay({ jump, board, list, request, space, project, hours, query, openView, initial }) {
  const [cursor, seek] = useState(initial?.At || board.To)
  const [selected, pick] = useState(initial?.Key)
  const [frame, set] = useState(null)
  const [failed, warn] = useState(false)
  const [play, run] = useState(false)
  const [version, lockVersion] = useState(initial?.Version || 0)
  const current = frame?.cursor === cursor && frame?.version === version ? frame : null
  const snapshot = current?.board.Topology
  const historical = snapshot?.Nodes || []
  const node = selected ? historical.find(n=>n.key===selected) : historical[0]
  const origin = initial?.ID && list.find(n=>n.key===initial.Key)
  const moments = initial?.ID ? (board.Timeline || []).filter(t=>t.ID===initial.ID && ['触发','恢复'].includes(t.Action)).reverse() : []
  const versions = board.Versions || []
  const stamps = [
    ...new Set([
      board.From,
      ...versions.filter((v) => !v.Archived && v.At >= board.From).map((v) => v.At),
      ...(board.Timeline || []).map((t) => t.At),
      board.To,
    ]),
  ].sort((a, b) => a - b)
  const before = stamps.findLast((t) => t < cursor)
  const after = stamps.find((t) => t > cursor)
  function move(t, k, id = 0) {
    const moment = moments.find(m=>m.At===t && m.Key===k)
    if (moment) jump(moment)
    lockVersion(id)
    run(false)
    seek(t)
    if (k) pick(k)
  }
  useEffect(() => {
    let alive = true
    warn(false)
    const timer = setTimeout(
      () =>
        request('workbench', { space, target: project.id, revision: hours, cursor, version })
          .then((r) => {
            if (alive) set({ cursor, version, board: r.Board })
          })
          .catch(() => {
            if (alive) {
              warn(true)
              run(false)
            }
          }),
      100,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [cursor, version, space, project.id, hours])
  useEffect(() => {
    if (!play || !current) return
    if (cursor >= board.To) {
      run(false)
      return
    }
    const timer = setTimeout(() => {
      lockVersion(0)
      seek(Math.min(cursor + Math.ceil((hours * 3600) / 120), after ?? board.To))
    }, 1200)
    return () => clearTimeout(timer)
  }, [cursor, play, board.To, after, hours, current])
  const points = current?.board.Frame
  const events = current?.board.Active || []
  const graph = {
    candidates: historical.map((n) => ({ ...n, instance: '', latest: points?.[n.key] })),
    edges: snapshot?.Edges || [],
  }
  const event = events.find((e) => e.Key === node?.key)
  const model = routes(graph, '')
  const active = model.nodes.find((n) => n.key === node?.key)
  const path = origin && active?.kind==='site' && siteBranches(graph.candidates,graph.edges).find(b=>b.site.key===active.key)
  const trigger = moments.find(t=>t.Action==='触发')
  const isJump = path && (path.redirects.length || /^30[1278]$/.test(String(active.latest?.Code)) || /跳转|HTTP 30[1278]/.test(trigger?.Message+' '+active.latest?.Text))
  const reading = active?.latest
  const redirect = /^30[1278]$/.test(String(reading?.Code))
  const targetFailed = /目标未返回/.test(reading?.Text || '')
  const targetOK = /目标返回 2xx/.test(reading?.Text || '') && reading?.State==='ok'
  return (
    <>
      <div className="event policyPage">
        <div className="between">
          <h2>{when(cursor)}</h2>
          {!!historical.length && <ResourcePicker nodes={historical} value={node?.key || ''} choose={pick} />}
        </div>
        <div className="row scanGroups replayMoments">
          {moments.map(t=><button className="border" key={t.Action} aria-pressed={cursor===t.At}
            onClick={()=>move(t.At,t.Key,t.Version)}>{t.Action==='触发'?'告警触发':'确认恢复'} · {when(t.At)}</button>)}
          {origin && <button aria-label={origin.kind==='site'?'回到当前入口':'回到当前资源'} onClick={()=>openView('拓扑图',origin)}>{origin.kind==='site'?'回到当前入口':'回到当前资源'}<small>当前状态 · {origin.kind==='site'?siteReading(origin):summary([origin])}</small></button>}
        </div>
        <details open={!initial?.ID || node?.kind!=='site'}><summary>高级回放 · 版本与时间轴</summary>
        <div className="row scanGroups">
          <select
            aria-label="历史拓扑版本"
            value={version}
            onChange={(e) => {
              const v = versions.find((x) => x.ID === +e.target.value)
              move(v ? Math.max(board.From, v.At) : cursor, null, v?.ID || 0)
            }}
          >
            <option value={0}>按时间匹配拓扑</option>
            {versions.map((v) => (
              <option key={v.ID} value={v.ID}>
                第 {v.ID} 版 · {v.Title} · {when(v.At)}
                {{ 'resource-archive': ' · 归档资源', link: ' · 添加依赖', unlink: ' · 移除依赖', share: ' · 共享资源', unshare: ' · 解除共享', 'hosted-bind': ' · 关联托管服务' }[v.Reason]}
                {v.Archived ? ' · 已合并' : ''}
              </option>
            ))}
          </select>
          {snapshot && (
            <small>
              {snapshot.Title} · 第 {current.board.Version} 版 · {historical.length} 项资源 ·{' '}
              {snapshot.Edges.length} 条关系
            </small>
          )}
          {board.MoreVersions && <small>仅列出最近 200 版，可缩小时间窗口。</small>}
        </div>
        <input
          className="replayRange"
          type="range"
          aria-label="回放时间"
          min={board.From}
          max={board.To}
          value={cursor}
          onChange={(e) => move(+e.target.value)}
        />
        <div className="between">
          <small>{when(board.From)}</small>
          <small>{when(board.To)}</small>
        </div>
        <div className="row scanGroups">
          <button className="border" disabled={!before} onClick={() => move(before)}>
            上一时刻
          </button>
          <button
            className="primary"
            onClick={() => {
              if (!play && cursor >= board.To) move(board.From)
              run(!play)
            }}
          >
            {play ? '暂停' : '播放'}
          </button>
          <button className="border" disabled={!after} onClick={() => move(after)}>
            下一时刻
          </button>
          <small>按当时确认的资源与依赖回放。仅使用当时收到的原始采样，缺失或过期显示未知。</small>
        </div>
        </details>
        {!initial?.ID && (board.Timeline || [])
          .filter((t) => t.At === cursor)
          .map((t) => (
            <button key={t.ID + t.Action + t.Version} onClick={() => move(t.At, t.Key, t.Version)}>
              {t.Action} · {t.Name || list.find((n) => n.key === t.Key)?.name} {t.Message}
            </button>
          ))}
      </div>
      {failed ? (
        <p role="alert">回放读取失败，请调整时间后重试。</p>
      ) : !current ? (
        <p>读取历史采样…</p>
      ) : !snapshot ? (
        <p className="empty">该时刻尚无可用的历史拓扑版本。</p>
      ) : !node ? (
        <p className="empty">此版本没有所选资源，无法还原该时刻的状态。</p>
      ) : isJump ? (
        <section className="event">
          <h3>故障回放 · {moments.find(t=>t.At===cursor)?.Action || '历史采样'}{targetFailed?' · 跳转目标检查失败':targetOK?' · 跳转访问成功':''}</h3>
          <div className="jumpFrame">
            <div><small>访问入口</small><b>{active.name}</b>
              <strong>{redirect?'收到跳转指令 · HTTP '+reading.Code:reading?.Code?'HTTP '+reading.Code:'缺少当时读数'}</strong></div>
            <ArrowRight/>
            <div><small>跳转目标 · {path.redirects.length?'历史配置':'未记录目标地址'}</small>
              <b>{path.redirects.length ? path.target.name : '目标未知'}</b>
              <strong className={targetFailed?'red':targetOK?'signal-ok':''}>{targetFailed?'未返回成功状态':targetOK?'已返回 2xx':'目标结果未知'}</strong>
              {targetOK && reading.MS!=null && <small>整次访问 {reading.MS} ms · {siteReading(active)}</small>}</div>
          </div>
          {!targetOK && !targetFailed && <p>当时检查 · {active.latest?.Text || '缺少读数'}{active.latest?.State==='ok' && ' · '+siteReading(active)}</p>}
          <small>仅展示当时记录的跳转。无法由此推断其他服务的状态。</small>
          <details><summary>检查证据</summary>第 {current.board.Version} 版 · {when(active.latest?.At)}
            {active.latest?.Code>0 && <p>当时响应 · HTTP {active.latest.Code} {active.latest.MS!=null && active.latest.MS+' ms'}</p>}
          </details>
        </section>
      ) : (
        active && (
          <Topology
            siteMap scan={{ graph }}
            model={model}
            query={query}
            node={active}
            set={pick}
            detail={list.some((n) => n.key === node.key) ? () => openView('明细表', node) : null}
          >
            <small>历史采样 · {when(active.latest?.At)}</small>
            {active.kind === 'job' && <JobEvidence job={active.latest?.Job} />}
            {active.kind === 'site' && active.latest?.Code > 0 && <small>当时响应 · HTTP {active.latest.Code}{active.latest.MS != null && ` · ${active.latest.MS} ms`}</small>}
            {active.latest?.Instance && <small>当时实例 · {active.latest.Instance.slice(0, 12)}</small>}
          </Topology>
        )
      )}
      {event && (
        <details className="event impactPanel"><summary>查看排查依据</summary>
          <Candidates
            event={event}
            catalog={{ resources: graph.candidates, edges: graph.edges, events }}
            choose={pick}
          />
        </details>
      )}
      {!initial?.ID && <Timeline focus={initial?.Key} {...{ board, list, query }} jump={(t) => move(t.At, t.Key, t.Version)} />}
    </>
  )
}

export function Workbench({ workbench, siteFocus, project, list, catalog, data, query, view, openView, request, go, reload, focus }) {
  const [hours, range] = useState(workbench.hours ?? 24)
  const [board, set] = useState(null)
  const [failed, warn] = useState(false)
  const [policy, edit] = useState(false)
  const [initial, jump] = useState(() => workbench.project===project.id ? workbench.moment : null)
  const [collapsed, collapse] = useState('')
  const [showNormal, reveal] = useState(true)
  const metric = focus && collapsed!==focus ? focus : null
  const [against, compare] = useState('')
  const [period, changePeriod] = useState(workbench.period ?? 24)
  const [resolution,precision] = useState(workbench.resolution || '')
  useEffect(()=>{
    const moment = view==='回放' && initial ? {ID:initial.ID, Key:initial.Key, At:initial.At, Version:initial.Version} : null
    if (workbench.project && (workbench.project!==project.id || workbench.focus!==focus)) delete workbench.episode
    Object.assign(workbench,{space:data.Space,project:project.id,site:siteFocus.current,focus,view,moment,period,hours,resolution})
    history.replaceState({workbench},'')
  },[view,focus,initial,period,hours,resolution,project.id,data.Space,workbench,siteFocus])
  const space = data.Space
  const replay = view === '回放'
  const gen = catalog.generation
  const refresh = replay ? null : catalog
  useEffect(() => {
    let live = true
    request('workbench', { space, target: project.id, revision: hours })
      .then((r) => {
        if (live) {
          set(r.Board)
          warn(false)
        }
      })
      .catch(() => {
        if (live) warn(true)
      })
    return () => {
      live = false
    }
  }, [space, project.id, hours, gen, refresh])
  const monitored = list.filter((n) => n.checks.length)
  const recent = monitored.filter((n) => n.latest?.At)
  const {sites:services,inside,internal,status} = projectReadings(list)
  const waiting = services.filter(n => !n.latest?.At)
  const index = new Map(list.map((n) => [n.key, n]))
  const incidents = (catalog.events || []).filter((e) => index.has(e.Key) && !e.Ended)
  const watched = incidents.filter(e=>observing(e,index.get(e.Key)))
  const sourceEvent = catalog.events?.find(e=>e.ID===workbench.episode && e.Key===focus && e.Ended)
  const focusedEvent = incidents.find(e=>e.Key===focus)
  const outside = incidents.filter(e=>(!focus || e.Key===focus) && !board?.Timeline?.some(t=>t.ID===e.ID))
  function priority(n) {
    if (incidents.some(e=>e.Key===n.key) || ['异常','外部异常'].includes(summary([n]))) return 6
    if (n.latest?.State==='warn') return 5
    if (['待验证','按需等待','状态未知'].includes(summary([n]))) return -1
    return (referenceGrade(n)?.grade || 0)*2 || (n.kind==='site' ? 1 : 0)
  }
  function switchEntry(n) {
    collapse('')
    compare('')
    openView(view,n)
  }
  const sorted = view==='性能' ? [...monitored].sort((a,b)=>priority(b)-priority(a) || (a.kind===b.kind && a.kind==='site' ? (b.latest?.MS||0)-(a.latest?.MS||0) : 0)) : []
  const attention = sorted.filter(n=>priority(n)>1)
  const slowSites = services.filter(n=>summary([n])==='访问偏慢')
  const slowCount = slowSites.length
  const resource = monitored.find(n=>n.key===focus)
  const normal = sorted.filter(n=>n!==resource && priority(n)>=0 && priority(n)<2)
  const visible = sorted.filter(n=>n!==resource && (showNormal || !attention.length || !normal.includes(n)))
  if (resource) visible.unshift(resource)
  const linked = new Set()
  for (const {from,to} of catalog.edges || []) {
    if (from===resource?.key) linked.add(to)
    if (to===resource?.key) linked.add(from)
  }
  const similarity = n => (linked.has(n.key)?8:0) + (n.kind===resource?.kind?4:0) +
    (n.host && n.host===resource?.host?2:0) + (['domain','certificate'].includes(n.kind)?0:1)
  const peer = monitored.find(n => n.key === against && n.key !== resource?.key)
  const valid = board != null
  const selectedRow = React.useRef(null)
  useEffect(()=>{
    if (valid && view==='性能' && metric && selectedRow.current?.getBoundingClientRect().top>window.innerHeight-100) selectedRow.current.scrollIntoView({block:'center'})
  },[valid,view,metric])
  return (
    <>
      <div className="scanTabs workTabs">
        {Object.keys(tabs).map((t) => (
          <button
            key={t}
            aria-pressed={t === (replay ? '拓扑图' : view)}
            onClick={() => {
              jump(null)
              collapse('')
              compare('')
              openView(t,index.get(focus))
            }}
          >
            {tabs[t]}
          </button>
        ))}
        {replay && <button onClick={()=>openView('拓扑图',index.get(focus))}>回到当前</button>}
        <details className="workOptions"><summary>更多</summary>
        {view === '拓扑图' && (
          <button className="scopeButton" onClick={() => {
            jump(null)
            openView('回放',index.get(focus))
          }}>历史回放</button>
        )}
        <button className="scopeButton" aria-expanded={policy} onClick={() => edit(!policy)}>
          {policy ? '收起策略' : '分级策略'}
        </button></details>
      </div>
      {failed ? (
        <p role="alert">工作台数据读取失败，请刷新重试。</p>
      ) : !valid ? (
        <p>正在读取项目监控…</p>
      ) : (
        <>
          {view === '拓扑图' && <div className="between scanGroups">
            <div>
              {!!services.length && <strong>公网入口 · {status==='访问偏慢'?services.length+' 个均可访问，'+slowCount+' 个偏慢':status} </strong>}
              {!!inside.length && <strong>内部服务 · {internal==='正常' && watched.some(e=>inside.includes(index.get(e.Key)))?'恢复观察中':internal}</strong>}
              {!services.length && !inside.length && <strong>{recent.length} / {monitored.length} 项检查有读数</strong>}
              {focusedEvent && <p className="warn">{index.get(focus).name} · {focusedEvent.Message} · {observing(focusedEvent,index.get(focus))?'当前读数已回落，等待连续检查确认恢复':'有活动告警'}</p>}
              {status==='访问偏慢' && services.length>1 && <div className="row">偏慢入口
                {slowSites.map(n=><button key={n.key} onClick={()=>switchEntry(n)}>{n.name} · {n.latest.MS} ms</button>)}
              </div>}
              {!!waiting.length && <p role="status">已接入，等待首次网站检测 · {waiting.map(n => n.name).join('、')}。解析、证书和访问结果分别更新。</p>}
            </div>
            <button onClick={() => openView('事件记录',index.get(focusedEvent?.Key || incidents[0]?.Key || focus))}>查看事件 {!!incidents.length && ' · '+incidents.length} <ArrowRight /></button>
          </div>}
          {policy && <Strategy {...{ board, project, list, data, request, reload }} />}
          {(view === '事件记录' || replay) && (
            <div className="between scanGroups">
              <h2>{replay ? '历史拓扑 · 仅显示当时证据' : '故障时间线'}</h2>
              <select
                aria-label="故障时间范围"
                value={hours}
                onChange={(e) => {
                  range(+e.target.value)
                  jump(null)
                  set(null)
                }}
              >
                <option value={1}>近 1 小时</option>
                <option value={24}>近 24 小时</option>
                <option value={168}>近 7 天</option>
                <option value={720}>近 30 天</option>
                <option value={2160}>近 90 天</option>
              </select>
            </div>
          )}
          {['性能','事件记录'].includes(view) && services.length>1 && <details><summary>切换站点入口</summary><div className="siteChoices" aria-label="切换入口">
            <select aria-label="选择站点入口" value={services.some(n=>n.key===focus)?focus:''} onChange={e=>switchEntry(index.get(e.target.value))}>
              <option value="" disabled>选择站点入口</option>
              {services.map(n=><option key={n.key} value={n.key}>{n.name} · {siteReading(n)}</option>)}
            </select>
            {services.map(n=><button key={n.key} aria-pressed={n.key===focus} onClick={()=>switchEntry(n)}><b>{n.name}</b><small>{siteReading(n)}</small></button>)}
          </div></details>}
          {view === '事件记录' && (
            <div className="dailyMonitor">
              {outside.length > 0 && <section>
                <h3>其他仍在处理的告警 · {outside.length}</h3>
                {outside.map(e => <button className="item between" key={e.ID} onClick={() => go('events',e.ID)}>
                  {index.get(e.Key).name} · {e.Message} <ArrowRight />
                </button>)}
              </section>}
              <Timeline workbench={workbench} key={focus} focus={focus} backToTrend={n=>openView('性能',n)}
                {...{ board, list, query, catalog, request, space, go, reload }} edit={data.Role!=='viewer'}
                jump={(t) => {
                  jump(t)
                  openView('回放',index.get(t.Key) || {key:t.Key})
                }}
              />
            </div>
          )}
          {view === '性能' &&
            (monitored.length ? (
              <section className="event metricList">
                <div className="between"><h2>性能体检</h2><small>色带为参考范围，告警按实际策略判断</small></div>
                {sourceEvent && <p>正在回查 {when(sourceEvent.Opened)} 的事件，已于 {when(sourceEvent.Ended)} 结束。下方为当前读数{focusedEvent?'，当前告警属于另一次事件':''}。<button onClick={()=>openView('事件记录',resource)}>查看事发时读数</button></p>}
                {focus && !resource && <p>所选资源没有独立检查，以下为项目其他指标。</p>}
                {visible.map(n => <React.Fragment key={n.key}>
                <button className="item metricLine" ref={metric===n.key?selectedRow:null} aria-expanded={n === resource && metric !== null}
                  onClick={() => {collapse(metric===n.key ? n.key : '');openView('性能',n);compare('')}}>
                  <MetricCells node={n} policy={board.Effective?.[n.key]} alert={incidents.find(e=>e.Key===n.key)} open={n===resource && metric!==null}/>
                </button>
                {n === resource && metric !== null && <div className="metricBody">
                <div className="between">
                  <b>{resource.name}</b>
                  <button onClick={()=>go('resources',resource.key)}>进入资源详情</button>
                </div>
                <details><summary>关联排查</summary><div className="row">
                  <button onClick={()=>openView('拓扑图',resource)}>定位拓扑</button>
                  <button onClick={()=>openView('事件记录',resource)}>查看相关事件</button>
                  <button onClick={()=>openView('明细表',resource)}>资源明细</button>
                </div>
                {monitored.length > 1 && <details key={resource.key}><summary>对照其他资源</summary><div className="row">
                  <label>对照资源 <ResourcePicker compare nodes={monitored.filter(n=>n.key !== resource.key).sort((a,b)=>similarity(b)-similarity(a))}
                    value={peer?.key || ''} choose={compare} /></label>
                  <small>同一时段对照各自的单位与峰值。同步波动只是排查线索。</small>
                </div></details>}
                </details>
                <Trend inReport key={resource.key} policy={board.Effective?.[resource.key]} {...{ resource, space, request }} expanded
                  shared={{period, changePeriod,resolution,precision}} />
                {peer && <>
                  <h3>{peer.name} · {kinds[peer.kind]}</h3>
                  <Trend key={'peer:'+peer.key} resource={peer} policy={board.Effective?.[peer.key]} {...{ space, request }} expanded
                    shared={{period, changePeriod,resolution,precision}} />
                </>}
                </div>}
                </React.Fragment>)}
                {!!attention.length && !!normal.length && <button className="item" aria-expanded={showNormal} onClick={()=>reveal(!showNormal)}>{showNormal?'收起':'展开'}其余正常指标 · {normal.length}</button>}
              </section>
            ) : (
              <div className="empty">项目尚无监控资源</div>
            ))}
          {replay && (
            <Replay
              key={hours}
              {...{ jump, board, list, catalog, request, space, project, hours, query, openView }} initial={initial || (focus ? {Key:focus}:null)}
            />
          )}
        </>
      )}
    </>
  )
}
