import React, { useState } from 'react'
import { ArrowLeft, ArrowRight, TreeStructure } from '@phosphor-icons/react'
import { Header, Select, Field, Line, useStudio } from './UI'
import { Diagram } from './Projects'
import { scopes } from './model'
import { edgeKey } from './platforms'

const about = {
  域名: '用户访问服务的名称。可检查解析和注册到期时间。',
  证书: '用于 HTTPS 加密连接。可检查是否有效和何时到期。',
  网站: '面向用户的访问入口。可检查响应状态与耗时。',
  服务器: '承载容器和后台服务。同一台主机只登记一次。',
  容器: '运行应用或代理的独立实例。可检查运行状态与重启情况。',
  数据库: '为应用提供数据服务。发现实例不代表已获准查询。',
  托管应用: '由云平台管理的部署。可检查发布状态，公网访问另行检测。',
}
export function CandidateMap({ g, back, edit, save, confirm, pending }) {
  const { s } = useStudio()
  const [filter, stage] = useState('全部环境')
  const [focus, pick] = useState(g.conflicts[0]?.id || (g.known.length && g.fresh[0]?.id))
  const [endpoint, filterEntry] = useState('')
  const skip = g.saved.skip || []
  const unlinked = g.saved.unlinked || []
  const rows = g.items.map((n) => {
    const old = g.known.find((x) => x.id === n.id)
    const env = old?.env || g.envFor(n)
    const badge = old
      ? '已登记'
      : skip.includes(n.id)
        ? '已跳过'
        : !env
          ? '需确认环境'
          : g.known.length
            ? '新增'
            : '待确认'
    return { ...n, old, env, badge, state: 'candidate' }
  })
  const entrances = rows.filter((n) => n.type === '域名' && g.key.startsWith('dns/'))
  const included = rows.filter(
    (n) =>
      (filter === '全部环境' || n.env === filter) &&
      (!endpoint || (n.url ? new URL(n.url).hostname : n.domain || n.name) === endpoint),
  )
  const shared = (g.shared || [])
    .filter((x) => included.some((n) => g.sharedFor(n).includes(x)))
    .map((x) => ({ ...x, badge: '共享设施', state: 'candidate', shared: true }))
  const nodes = [...included, ...shared]
  const get = (id) => nodes.find((x) => x.id === id)
  const chosen = get(focus) || nodes[0]
  const key = ([a, b]) => a + '|' + b
  const valid = ([a, b]) => {
    const l = get(a),
      r = get(b)
    if (!l || !r || skip.includes(a) || skip.includes(b)) return false
    if (l.shared || r.shared) return true
    const scope = g.pid + '/' + (l.env || r.env)
    if (s.dismissed?.[edgeKey(scope, a, b)]) return false
    if (l.old && r.old) return s.edges.some((e) => e[0] === a && e[1] === b && (!e[2] || e[2] === scope))
    if (l.old || r.old) return scopes(l.old || r.old).includes(g.pid + '/' + (l.old ? r.env : l.env))
    return !!l.env && l.env === r.env
  }
  const paths = g.path.filter(valid)
  const edges = paths.filter((e) => !unlinked.includes(key(e)))
  const adjacent = paths.filter(([a, b]) => a === chosen?.id || b === chosen?.id)
  const skipped = skip.includes(chosen?.id)
  const active = g.state === '可直接监控'
  return (
    <section className="draftMap">
      <button className="crumb" onClick={back}>
        <ArrowLeft />
        返回发现结果
      </button>
      <Header title={g.name} sub={'拓扑预览 · ' + g.sources.join('、')}>
        <button className="outline" onClick={edit}>
          调整归属
        </button>
        <button className="primary" disabled={!active || pending} onClick={confirm}>
          确认此项目 <ArrowRight />
        </button>
      </Header>
      <div className="spread">
        <div className="actions">
          <Select
            label="预览环境"
            value={filter}
            options={['全部环境', '生产', '测试']}
            onChange={(v) => {
              stage(v)
              filterEntry('')
            }}
          />
          {entrances.length > 1 && (
            <Select
              label="预览入口"
              value={endpoint}
              options={[
                { id: '', name: '全部入口' },
                ...entrances.filter((n) => filter === '全部环境' || n.env === filter).map((n) => n.name),
              ]}
              onChange={filterEntry}
            />
          )}
          <small>
            全项目 {g.fresh.length} 项待接入 · {g.known.length} 项已登记
          </small>
        </div>
        <span className={g.reason ? 'warn' : 'muted'}>
          {pending ? '请先完成上一批首次检查' : g.reason || '仅预览，尚未启用新检查'}
        </span>
      </div>
      {chosen ? (
        <div className="topo boardMap">
          <div className="scopeGraph">
            <Diagram preview {...{ nodes, edges, chosen, selectNode: pick }} />
            <div className="recentStrip">
              <TreeStructure />
              <b>选择节点查看依据</b>
              <small>跨环境或尚未确认环境的服务不会自动连线。</small>
            </div>
          </div>
          <aside className="inspector" aria-live="polite">
            <small>
              {chosen.type} · {chosen.badge}
            </small>
            <h2>{chosen.name}</h2>
            <p>{about[chosen.type]}</p>
            <div className="draftProof">
              <b>发现依据</b>
              <small>{[chosen.source, chosen.why || chosen.proof].filter(Boolean).join(' · ')}</small>
            </div>
            {chosen.shared ? (
              <p>按实际承载或路由关系随项目接入。</p>
            ) : chosen.old ? (
              <p>已接入的资源保留原有检查与历史。</p>
            ) : (
              <>
                <Field label="所属环境">
                  <Select
                    label="节点环境"
                    value={chosen.env}
                    disabled={skipped}
                    options={chosen.env ? ['生产', '测试'] : [{ id: '', name: '请选择环境' }, '生产', '测试']}
                    onChange={(env) => {
                      save(g, { env: { ...g.saved.env, [chosen.id]: env } })
                      stage('全部环境')
                    }}
                  />
                </Field>
                <button
                  className="link"
                  disabled={!skipped && g.fresh.length === 1}
                  onClick={() =>
                    save(g, { skip: skipped ? skip.filter((id) => id !== chosen.id) : [...skip, chosen.id] })
                  }
                >
                  {skipped ? '恢复此节点' : '跳过此节点'}
                </button>
              </>
            )}
            {adjacent.map((e) => {
              const [a, b, kind, why] = e
              const other = get(a === chosen.id ? b : a)
              const hidden = unlinked.includes(key(e))
              return (
                <div key={key(e)} className="draftLink">
                  <Line title={other.name} sub={kind + ' · ' + why} onClick={() => pick(other.id)} />
                  {kind !== '承载' && (!chosen.old || !other.old) && (
                    <button
                      className="link"
                      onClick={() =>
                        save(g, { unlinked: hidden ? unlinked.filter((k) => k !== key(e)) : [...unlinked, key(e)] })
                      }
                    >
                      {hidden ? '恢复连线' : '排除此连线'}
                    </button>
                  )}
                </div>
              )
            })}
          </aside>
        </div>
      ) : (
        <p>此环境没有候选节点，请切换到全部环境。</p>
      )}
    </section>
  )
}
