import { CandidateMap } from './CandidateMap'
import React, { useState, useEffect } from 'react'
import {
  ArrowRight,
  TreeStructure,
  ArrowsClockwise,
  CheckCircle,
  Question,
  BookOpen,
  Images,
  Storefront,
  Stack,
  Cube,
  CaretDown,
  Buildings,
  Plus,
} from '@phosphor-icons/react'
import { Header, Confirm, Select, Field, Line, Empty, useStudio } from './UI'
import { scopeName, splitScope } from './model'
import { findings, confirmFindings } from './findings'
import './findings.css'

function Adjust({ group: g, list, close, save }) {
  const { s } = useStudio()
  const [pid, target] = useState(s.projects.some((p) => p.id === g.pid) ? g.pid : '')
  const [name, rename] = useState(g.name)
  const [env, stage] = useState(g.saved.env || {})
  const [skip, omit] = useState(g.saved.skip || [])
  const items = g.items.filter((n) => !g.known.some((x) => x.id === n.id))
  const selected = items.filter((n) => !skip.includes(n.id))
  const duplicate =
    !pid && (s.projects.some((p) => p.name === name.trim()) || list.some((x) => x !== g && x.name === name.trim()))
  const needs = selected.some((n) => !(env[n.id] ?? n.env))
  const [more, expand] = useState(!g.conflicts.length)
  const order = more ? [...items].sort((a, b) => Number(!b.env) - Number(!a.env)) : g.conflicts
  return (
    <Confirm
      title={'核对归属 · ' + g.name}
      close={close}
      action="保存建议"
      disabled={!selected.length || needs || duplicate || (!pid && !name.trim())}
      onYes={() => save({ pid, name: name.trim(), env, skip })}
    >
      <section className="findAdjust">
        <Field label="归入项目">
          <Select
            label="归入项目"
            value={pid}
            options={[{ id: '', name: '新建项目' }, ...s.projects]}
            onChange={target}
          />
        </Field>
        {!pid && (
          <Field label="项目名称">
            <input value={name} maxLength={40} onChange={(e) => rename(e.target.value)} />
          </Field>
        )}
        {duplicate && (
          <p role="alert" className="warn">
            项目名已存在，请改名或选择已有项目。
          </p>
        )}
        <p>只调整新增资源。取消勾选会跳过该项，可在下次核对时重新选择。</p>
        {order.map((n) => (
          <div key={n.id} className="line">
            <label>
              <input
                type="checkbox"
                aria-label={'保留 ' + n.name}
                checked={!skip.includes(n.id)}
                onChange={(e) => omit(e.target.checked ? skip.filter((id) => id !== n.id) : [...skip, n.id])}
              />
              <span>
                {n.name}
                <small className={!n.env ? 'warn' : ''}>{n.env ? n.type : n.why}</small>
              </span>
            </label>
            <Select
              label={n.name + ' 环境'}
              value={env[n.id] ?? n.env}
              disabled={skip.includes(n.id)}
              options={[{ id: '', name: '请选择环境' }, '生产', '测试']}
              onChange={(v) => stage({ ...env, [n.id]: v })}
            />
          </div>
        ))}
        {!more && items.length > order.length && (
          <button className="link" onClick={() => expand(true)}>
            查看其余 {items.length - order.length} 项资源 <CaretDown />
          </button>
        )}
        {needs && <p className="warn">请指定冲突资源的环境，或先跳过该项。</p>}
      </section>
    </Confirm>
  )
}

export function Findings({ advanced, scanning = false }) {
  const { s, go, change, query } = useStudio()
  const { list, infra, loose, connections } = findings(s)
  const [preview, view] = useState('')
  const draft = list.find((g) => g.key === preview)
  const [progress, advance] = useState(scanning ? 0 : 3)
  useEffect(() => {
    if (progress === 3) return
    const id = setTimeout(() => advance(progress + 1), 320)
    return () => clearTimeout(id)
  }, [progress])
  const [filter, pick] = useState('全部')
  const [off, exclude] = useState([])
  const [placing, place] = useState(null)
  const manualName = placing?.name?.trim()
  const duplicateName = placing?.key === 'manual' && [...s.projects, ...list].some((p) => p.name === manualName)
  const [editing, edit] = useState('')
  const [confirm, ask] = useState(false)
  const [expanded, toggle] = useState('')
  const [report, show] = useState(false)
  const ready = list.filter((g) => g.state === '可直接监控')
  const needs = list.filter((g) => g.state === '需确认')
  const visible = list.filter(
    (g) =>
      (filter === '全部' || filter === g.state) &&
      [g.name, ...g.sources, ...g.items.map((n) => n.name)].join(' ').toLowerCase().includes(query.toLowerCase()),
  )
  const selectable = ready.filter((g) => visible.includes(g))
  const selected = draft ? ready.filter((g) => g === draft) : selectable.filter((g) => !off.includes(g.key))
  const ids = selected.map((g) => g.key)
  const newShared = new Set(
    selected
      .flatMap((g) => g.fresh.flatMap(g.sharedFor))
      .filter((x) => !s.nodes.some((n) => n.id === x.id && !n.pairing))
      .map((x) => x.id),
  )
  const settings = list.find((g) => g.key === editing)
  const open = (pid, env) => go('map', pid, { env })
  const batch = s.firstBatch
  const pending = batch?.added.filter((id) => s.nodes.some((n) => n.id === id && n.state === 'pending')) || []
  const home = () => go('install')
  const all = () => {
    pick('全部')
    show(false)
    toggle('')
    window.scrollTo(0, 0)
  }
  const save = (g, v) => {
    change('已更新发现建议', (d) => {
      d.picks = { ...d.picks, [g.key]: { ...g.saved, ...v } }
    })
    exclude(off.filter((k) => k !== g.key))
    pick('全部')
  }
  const rescan = () => {
    advance(0)
    change(s.expandedScan ? '复扫完成，未发现其他变化' : '已更新演示快照', (d) => {
      d.expandedScan = true
    })
    all()
  }
  const canScan =
    s.entries?.length > 0 ||
    Object.values(s.grants || {}).some(Boolean) ||
    s.dnsAccounts?.length > 0 ||
    Object.values(s.findHosts || {}).some((h) => !['仅主机', '容器权限不足'].includes(h.limited))
  const count = new Set([...list.flatMap((g) => g.items), ...loose, ...infra].map((n) => n.id)).size
  if (progress < 3)
    return (
      <section className="findPage" role="status">
        <Header title="正在发现资源" sub="只读演示 · 此时不会创建项目或启动监控。" />
        {['读取已连接来源', '整理 ' + count + ' 项资源，合并重复入口', '匹配项目、环境和部署关系'].map((title, i) => (
          <Line key={i} title={title}>
            {i < progress ? <CheckCircle className="ok" /> : i === progress ? '处理中' : '等待中'}
          </Line>
        ))}
      </section>
    )
  return (
    <>
      {draft ? (
        <CandidateMap
          g={draft}
          save={save}
          pending={!!pending.length}
          back={() => view('')}
          edit={() => edit(draft.key)}
          confirm={() => ask(true)}
        />
      ) : (
        <>
          <Header
            title="发现结果"
            sub={
              count ? `已整理 ${count} 项资源。先预览拓扑，确认后才会开始监控。` : '连接来源后，在这里查看项目建议。'
            }
          >
            <button className="outline" onClick={home}>
              <Plus />
              添加来源
            </button>
            {canScan && (
              <button className="outline" onClick={rescan}>
                <ArrowsClockwise />
                模拟复扫
              </button>
            )}
          </Header>
          <div className="findPage">
            {batch && (report || pending.length > 0) && (
              <div className="findReport">
                <div className="spread">
                  <h2>{pending.length ? '已确认，等待首次检查' : '已完成模拟首次检查'}</h2>
                  {pending.length > 0 ? (
                    <button
                      className="primary"
                      onClick={() =>
                        change('模拟首次检查完成', (d) => {
                          for (const n of d.nodes)
                            if (pending.includes(n.id) && n.state === 'pending') {
                              n.state = 'ok'
                              if (n.type === '域名') n.dns = '正常'
                            }
                        })
                      }
                    >
                      模拟首次检查
                    </button>
                  ) : (
                    <button className="link" onClick={all}>
                      继续核对
                    </button>
                  )}
                </div>
                {batch.targets.map((k) => (
                  <Line key={k} title={scopeName(s, k)} sub="查看项目拓扑" onClick={() => open(...splitScope(k))} />
                ))}
              </div>
            )}
            <div className="spread findHead">
              <h2>发现 {list.length} 个项目</h2>
              <small>
                {s.expandedScan ? '已复扫 · ' : ''}
                {ready.length} 个可直接监控，{needs.length} 个需确认
              </small>
            </div>
            <div className="findTabs">
              {['全部', '可直接监控', '需确认', '已接入', '已忽略'].map((k) => {
                const count = list.filter((g) => k === '全部' || g.state === k).length
                if (!count && k !== '全部' && filter !== k) return null
                return (
                  <button key={k} aria-pressed={k === filter} onClick={() => pick(k)}>
                    {k} <span>{count}</span>
                  </button>
                )
              })}
            </div>
            {!visible.length && (
              <Empty>
                {list.length
                  ? '没有符合条件的项目，请切换筛选或清空搜索。'
                  : '暂无项目候选。可先连接服务器、DNS 或云平台。'}
              </Empty>
            )}
            {visible.map((g) => {
              const ok = ready.includes(g),
                linked = g.state === '已接入',
                ignored = g.state === '已忽略'
              const Icon = g.key.startsWith('dns/')
                ? Storefront
                : g.key.endsWith('/1')
                  ? BookOpen
                  : g.key.endsWith('/2')
                    ? Images
                    : Cube
              const entry =
                g.items.find((n) => n.type === '域名')?.name || g.items.find((n) => n.domain)?.domain || g.device
              const delta =
                g.known.length && g.fresh.length
                  ? '新增 ' + g.fresh.length + ' 项'
                  : s.expandedScan && !g.known.length && g.key.endsWith('/notes')
                    ? '新项目'
                    : ''
              return (
                <section key={g.key} className="foundProject">
                  <div className="foundRow">
                    <input
                      aria-label={'选择 ' + g.name}
                      type="checkbox"
                      disabled={!ok}
                      checked={ok && ids.includes(g.key)}
                      onChange={(e) => exclude(e.target.checked ? off.filter((k) => k !== g.key) : [...off, g.key])}
                    />
                    <span className="foundIcon">
                      <Icon />
                    </span>
                    <div className="foundName">
                      <strong>{g.name}</strong>
                      {!linked && !ignored && !g.warning && (
                        <button
                          className="link draftOpen"
                          aria-label={g.name + ' 预览拓扑'}
                          onClick={() => {
                            view(g.key)
                            window.scrollTo(0, 0)
                          }}
                        >
                          <TreeStructure />
                          预览拓扑
                        </button>
                      )}
                      {delta && <small className="delta">{delta}</small>}
                      <small>
                        {[entry, g.conflicts.length ? '环境待确认' : g.envs.join(' / '), g.items.length + ' 项资源']
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </div>
                    <button
                      className="foundMore"
                      aria-expanded={expanded === g.key}
                      aria-label={g.name + ' 发现依据'}
                      onClick={() => toggle(expanded === g.key ? '' : g.key)}
                    >
                      {g.sources.length} 个来源 <CaretDown />
                    </button>
                    <div className="foundReason">
                      <b className={ok ? 'ok' : linked || ignored ? 'muted' : 'warn'}>
                        {ok || linked ? <CheckCircle /> : <Question />}
                        {g.state}
                      </b>
                      {!ignored && g.reason && <small>{g.reason}</small>}
                    </div>
                    {linked ? (
                      <button className="link" onClick={() => open(g.pid, g.envs[0])}>
                        查看拓扑
                      </button>
                    ) : ignored ? (
                      <button className="link" onClick={() => save(g, { ignore: false })}>
                        恢复建议
                      </button>
                    ) : g.warning ? (
                      <button className="link" onClick={() => go('assets')}>
                        查看资源
                      </button>
                    ) : (
                      <button className={ok ? 'link' : 'outline'} onClick={() => edit(g.key)}>
                        {ok ? '调整' : '去确认'}
                      </button>
                    )}
                  </div>
                  {expanded === g.key && (
                    <div className="foundDetail">
                      <div className="spread">
                        <strong>{g.sources.join(' · ')}</strong>
                        {!linked && !ignored && (
                          <button className="link" onClick={() => save(g, { ignore: true })}>
                            忽略建议
                          </button>
                        )}
                      </div>
                      {g.items.map((n) => (
                        <Line key={n.id} title={n.name} sub={n.type + ' · ' + n.source + ' · ' + n.why}>
                          {n.manual && (
                            <button
                              className="link"
                              onClick={() =>
                                change('已撤销归属建议', (d) => {
                                  delete d.placement[n.id]
                                })
                              }
                            >
                              撤销归属
                            </button>
                          )}
                          {g.known.some((x) => x.id === n.id)
                            ? '已登记'
                            : g.saved.skip?.includes(n.id)
                              ? '已跳过'
                              : g.envFor(n) || '需确认环境'}
                        </Line>
                      ))}
                      {g.shared && <p>共用 {g.shared.map((x) => x.name).join('、')}，只登记一次。</p>}
                      {connections.some((e) => e[3] === '完整域名一致' && g.items.some((n) => n.id === e[1])) && (
                        <p>完整域名一致的部署会与网站关联，域名绑定不证明服务间的调用关系。</p>
                      )}
                      {linked && g.saved.skip?.length > 0 && (
                        <button className="link" onClick={() => edit(g.key)}>
                          重新选择跳过项
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )
            })}
            {selectable.length > 0 && (
              <div className="spread findBar">
                <label>
                  <input
                    type="checkbox"
                    aria-label="全选可监控项目"
                    checked={ids.length === selectable.length}
                    onChange={(e) =>
                      exclude(
                        e.target.checked ? off.filter((k) => !selectable.some((g) => g.key === k)) : [...off, ...ids],
                      )
                    }
                  />
                  已选 {ids.length} 个项目
                </label>
                <button className="primary" disabled={!ids.length || !!pending.length} onClick={() => ask(true)}>
                  批量确认 <ArrowRight />
                </button>
              </div>
            )}
            {infra.length > 0 && (
              <details>
                <summary>
                  <Buildings />
                  共享基础设施 · {infra.length}
                  <CaretDown />
                </summary>
                <p>主机和反向代理随业务一起接入，多个项目共用一份监控。</p>
                {infra.map((n) => (
                  <Line key={n.id} title={n.name} sub={n.proof} />
                ))}
              </details>
            )}
            {!!loose.length && (
              <details>
                <summary>
                  <Stack />
                  尚未归类的资源 · {loose.length}
                  <CaretDown />
                </summary>
                <p>缺少明确归属，暂不监控。指定项目和环境后，可随项目一起确认。</p>
                {loose.map((n) => (
                  <Line key={n.id} title={n.name} sub={n.proof || n.signal}>
                    <button className="link" onClick={() => place({ id: n.id, key: '', env: n.env || '' })}>
                      指定归属
                    </button>
                  </Line>
                ))}
              </details>
            )}
            <div className="actions end">
              {advanced && (
                <button className="link" onClick={advanced}>
                  逐项核对
                </button>
              )}
              <button onClick={() => go('projects')}>
                全部项目 <ArrowRight />
              </button>
            </div>
          </div>
        </>
      )}
      {placing && (
        <Confirm
          title="指定资源归属"
          action="保存建议"
          disabled={!placing.env || !placing.key || (placing.key === 'manual' && (!manualName || duplicateName))}
          close={() => place(null)}
          onYes={() => {
            change('已指定资源归属', (d) => {
              const target = s.projects.find((p) => 'manual/' + p.id === placing.key)
              const item =
                placing.key === 'manual'
                  ? { ...placing, key: 'manual/' + placing.id, name: manualName }
                  : { ...placing, pid: target?.id, name: undefined }
              d.placement = { ...d.placement, [placing.id]: item }
            })
            all()
          }}
        >
          <section className="findAdjust">
            <p>{loose.find((n) => n.id === placing.id)?.name} · 归属确认后还需勾选项目并开始监控。</p>
            <Field label="所属项目">
              <Select
                label="所属项目"
                value={placing.key}
                options={[
                  { id: '', name: '请选择项目' },
                  ...list.filter((g) => !g.warning && !g.saved.ignore).map((g) => ({ id: g.key, name: g.name })),
                  ...s.projects
                    .filter((p) => !list.some((g) => g.pid === p.id))
                    .map((p) => ({ id: 'manual/' + p.id, name: p.name })),
                  { id: 'manual', name: '填写业务项目名称' },
                ]}
                onChange={(key) => place({ ...placing, key })}
              />
            </Field>
            {placing.key === 'manual' && (
              <Field label="业务项目名称" hint="只保存为候选，确认后才建项。">
                <input
                  maxLength={40}
                  value={placing.name || ''}
                  onChange={(e) => place({ ...placing, name: e.target.value })}
                />
                {duplicateName && <small className="warn">已有同名项目，请从列表选择。</small>}
              </Field>
            )}
            <Field label="所属环境">
              <Select
                label="所属环境"
                value={placing.env}
                options={[{ id: '', name: '选择环境' }, '生产', '测试']}
                onChange={(env) => place({ ...placing, env })}
              />
            </Field>
          </section>
        </Confirm>
      )}
      {settings && <Adjust group={settings} list={list} close={() => edit('')} save={(v) => save(settings, v)} />}
      {confirm && (
        <Confirm
          title="确认监控范围"
          action="确认并开始监控"
          close={() => ask(false)}
          onYes={() => {
            change('已接入所选项目', (d) => confirmFindings(d, ids))
            view('')
            show(true)
            exclude([])
            pick('全部')
            window.scrollTo(0, 0)
          }}
        >
          <section className="findAdjust">
            {selected.map((g) => (
              <Line key={g.key} title={g.name} sub={g.envs.join(' / ')}>
                新增 {g.fresh.length} 项
              </Line>
            ))}
            {newShared.size > 0 && <p>另接入 {newShared.size} 项基础设施。多个项目共用时只登记一次。</p>}
            <p>保留已有配置与历史。待确认和已忽略的项目不会接入。</p>
            <small>
              {s.channels.some((c) => c.enabled) ? '按环境策略发送模拟通知。' : '尚未配置通知，检查异常仅记录事件。'}
            </small>
          </section>
        </Confirm>
      )}
    </>
  )
}
