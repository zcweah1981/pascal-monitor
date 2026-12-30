import React, { useState } from 'react'
import { ArrowRight, Globe, Lock, Pulse, Cloud } from '@phosphor-icons/react'
import { scopeLabel } from './business.js'
import { infrastructureName, kinds } from './discovery.js'
import { matchEndpoints } from './findings.js'

const icons = { domain: Globe, certificate: Lock, site: Pulse }
export function PreviewPaths({ plan, schedule, cloud }) {
  const [focus, inspect] = useState('')
  const nodes = plan?.web || []
  const selected = Math.max(
    0,
    nodes.findIndex((n) => n.key === focus),
  )
  const row = plan?.rows[selected]
  return (
    <div className="reviewPaths">
      {nodes
        .filter((n) => n.kind === 'domain' || (n.kind === 'certificate' && !nodes.some(d => d.kind === 'domain' && d.name === n.name)))
        .map((d) => {
          const group = nodes.filter((n) => n.name.split('/')[0] === d.name)
          return (
            <div className="chain" key={d.key}>
              {['domain', 'certificate', 'site'].map((kind) => {
                const n = group.find((n) => n.kind === kind)
                if (!n) return null
                const Icon = icons[kind]
                return (
                  <React.Fragment key={n.key}>
                    {kind !== d.kind && <ArrowRight />}
                    <button
                      type="button"
                      className="scanNode"
                      aria-pressed={nodes[selected]?.key === n.key}
                      onClick={() => inspect(n.key)}
                    >
                      <Icon />
                      <small>{kinds[kind]}</small>
                      <b>{n.name}</b>
                    </button>
                  </React.Fragment>
                )
              })}
            </div>
          )
        })}
      {row && (
        <div className="taskSummary">
          <b>
            {kinds[nodes[selected].kind]} · {nodes[selected].name}
          </b>
          <span>
            {row.reactivate ? '重新纳管' : row.reused ? '复用已有资源' : '新增'} · {schedule(row.checks)}
          </span>
          <small>项目归属 · {row.projects.join('、') || '独立监控'}</small>
        </div>
      )}
      {cloud && (
        <b>
          <Cloud /> {cloud.Name} · {cloud.Label} · 每 5 分钟同步{row && ' · 域名匹配，调用关系待核实'}
        </b>
      )}
    </div>
  )
}

// Read-only data stays in this component until the user accepts the exact preview.
export function Review({
  catalog,
  data,
  request,
  schedule,
  stacks,
  pending,
  collect,
  url,
  operation,
  webCheck,
  hosted,
  binding,
  label,
  domains,
  evidence,
  owner,
  done,
  back,
}) {
  const snap = hosted?.Snapshot
  const dns = snap?.Env === 'dns'
  const cloud = snap && !dns
  const names = domains || snap?.Domains || []
  const rows = matchEndpoints(names, catalog, stacks, pending)
  const [loaded] = useState(Date.now)
  const [selection, select] = useState([])
  const [filter, search] = useState('')
  const suggestion = url && !owner && !rows.some(r => r.owners.length || r.suggestions.length)
    ? new URL(url).hostname : ''
  const propose = suggestion && suggestion.length <= 48 && !catalog.projects.some(p => p.title === suggestion)
  const [project, assign] = useState(owner || (propose ? '+' : ''))
  const [title, edit] = useState(propose ? suggestion : '')
  const [review, preview] = useState(null)
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const [sync, toggle] = useState(false)
  const prior = catalog.projects.find((p) => p.id === project)
  const save = cloud || (sync && prior)
  const standalone = project==='@standalone' && !!url && !snap && !owner
  const fresh = project === '+'
  const chosen = rows.filter((r) => selection.includes(r.domain) || url)
  const matches = chosen.length ? chosen : cloud ? rows : []
  const hints = [...new Set(matches.flatMap((r) => [...r.owners, ...r.suggestions]))]
  const evidenceRows = matches.filter(r => r.owners.length || r.suggestions.length || r.sources.length)
  const visible = rows.filter((r) => r.domain.includes(filter.toLowerCase().trim()))
  const valid =
    (fresh
      ? title.trim() && !infrastructureName(title) && !catalog.projects.some((p) => p.title === title.trim())
      : standalone || prior) &&
    (url || selection.length || save)
  const expired = !!snap && Date.now() - loaded >= 600000
  const stale =
    review && (catalog.generation !== review.generation || (review.plan && review.plan.expires * 1000 <= Date.now()))
  async function run(action) {
    if (busy) return
    if (action !== 'back' && snap && Date.now() - loaded >= 600000) return warn('本次发现已过期，请返回重新读取。')
    lock(true)
    warn('')
    const space = data.Space
    try {
      if (action === 'collect') return await collect(binding, hosted.Digest)
      if (action === 'back') {
        if (review.plan) await request('web-cancel', { space, previewId: review.plan.id })
        preview(null)
      } else if (!review) {
        const target = standalone ? {} : fresh ? { title: title.trim() } : { name: prior.id }
        const generation = catalog.generation
        const sites = (url ? [url] : selection.map((d) => 'https://' + d)).map((targetURL) => ({
          ...target,
          target: targetURL,
        }))
        const plan = sites.length ? (await request('web-preview', { space, generation, sites, operation, standalone, webCheck })).Plan : null
        preview({ plan, generation, target, name: standalone ? '独立监控' : prior?.title || title.trim() })
      } else {
        const previewId = review.plan?.id
        if (save) {
          const { Hosted } = await request('hosted-bind', {
            ...binding,
            ...review.target,
            space,
            previewId,
            generation: review.generation,
            digest: hosted.Digest,
          })
          if (Hosted.Issue) return warn(Hosted.Issue === 'timeout'
            ? '平台响应超时，尚未更改监控。请重试确认，无需先换令牌。'
            : '平台暂时无法验证，请返回核对授权。未变更监控。')
        } else await request('web-confirm', { space, previewId })
        const site = review.plan?.rows.find((_,i)=>review.plan.web[i].kind==='site')
        done(review.name, standalone ? (site || review.plan.rows[0]).key : '', site?.key)
      }
    } catch (e) {
      if (e.status === 409) preview(null)
      warn(
        webCheck?.record && e.status===400 ? '请核对记录类型及预期目标，A 和 AAAA 需填写对应的公网地址，CNAME 需填写域名。' : webCheck?.method && e.status===409 ? '已有检查的规则不同或目录已更新，请在资源详情核对。' : e.status === 409
          ? '目录、授权范围或域名已变化，也可能已有相同关联。请重新读取后核对。'
          : e.status === 400
            ? '请核对项目名称、域名和公开路径。网址不能带端口、凭据、参数或片段。'
            : e.message,
      )
    } finally {
      lock(false)
    }
  }
  return (
    <section className="reviewFlow">
      <div className="between">
        <h3>{review ? '拓扑预览 · ' + review.name : '确认项目归属'}</h3>
        <small>{label}</small>
      </div>
      {webCheck && <small>{webCheck.record ? ['检查 '+webCheck.record,webCheck.expected||'只要求记录存在',review?.plan?.rows.some(r=>r.reused)?'确认后更新此域名所有关联项目的检查条件':''].filter(Boolean).join(' · ') : webCheck.port ? 'TLS 端口 '+ webCheck.port : webCheck.method+' · 预期 HTTP '+webCheck.status}</small>}
      {review ? (
        <>
          <small>
            {standalone ? '不新建项目，保留已有归属' : review.target.title ? '确认后创建项目' : '加入已有项目'} ·{' '}
            {review.plan?.rows.filter((r) => !r.reused).length || 0} 项新资源 ·{' '}
            {review.plan?.rows.filter((r) => r.reused).length || 0} 项复用{save && ' · 同步平台并加密保存令牌'}
          </small>
          <PreviewPaths plan={review.plan} schedule={schedule} cloud={save && snap} />
          {review.plan?.rows.some((r) => r.reactivate) && (
            <p className="warn">选择包含已归档或已移除项，确认后将恢复这些检查。</p>
          )}
          <small>仅对有权监控的目标确认。首次检查前显示待验证。域名关联不能证明业务调用。</small>
          {stale && <span className="warn">预览已过期或目录已更新，请返回重新核对。</span>}
        </>
      ) : (
        <>
          {url ? (
            <><b>{url}</b>
              <small>可以改项目名或选择已有项目。预览不会保存监控。</small></>
          ) : (
            <>
              {evidence ||
                (snap && (
                  <b>
                    {snap.Name} · {snap.Label}
                  </b>
                ))}
              {snap && (
                <div className="taskSummary">
                  <button className="border" disabled={busy || expired} onClick={() => run('collect')}>
                    保存到工作台，继续接入
                  </button>
                  <small>
                    只读授权将加密保存在服务端，供你手动更新发现。移除来源会删除该草稿授权。此步不会开启监控。
                  </small>
                </div>
              )}
              {rows.length ? (
                <>
                  <small>
                    发现 {rows.length} 个域名，已选 {selection.length} 个。勾选需要检查
                    HTTPS、解析和证书的入口。同一批归入一个项目，最多 32 个。
                  </small>
                  {rows.length > 5 && (
                    <input
                      type="search"
                      placeholder="筛选域名"
                      value={filter}
                      onChange={(e) => search(e.target.value)}
                    />
                  )}
                  <div className="reviewList">
                    {visible.map((r) => (
                      <label className="endpoint" key={r.domain}>
                        <input
                          type="checkbox"
                          checked={selection.includes(r.domain)}
                          disabled={busy || (!selection.includes(r.domain) && selection.length >= 32)}
                          onChange={(e) =>
                            select(
                              e.target.checked ? [...selection, r.domain] : selection.filter((x) => x !== r.domain),
                            )
                          }
                        />
                        <span>
                          <b>{r.domain}</b>
                          <small>
                            {[r.monitored ? '已有检查' : '待核对', ...r.sources, ...r.owners, ...r.suggestions].join(
                              ' · ',
                            )}
                          </small>
                        </span>
                      </label>
                    ))}
                    {!visible.length && <small>没有匹配域名</small>}
                  </div>
                  <div className="row">
                    <button
                      disabled={busy}
                      onClick={() =>
                        select(
                          visible
                            .filter((r) => !r.monitored && !r.owners.length && !r.suggestions.length)
                            .slice(0, 32)
                            .map((r) => r.domain),
                        )
                      }
                    >
                      仅选当前未归属项（前 32 个）
                    </button>
                    <button disabled={busy} onClick={() => select([])}>
                      清空选择
                    </button>
                  </div>
                </>
              ) : (
                <small>
                  {dns ? '未发现可用的 A、AAAA 或 CNAME 主机名。' : '没有可关联域名，仍可单独监控平台健康。'}
                </small>
              )}
            </>
          )}
          {evidenceRows.length > 0 && (
            <details>
              <summary>查看匹配依据 · {evidenceRows.length} 个域名</summary>
              <small>同一域名可能对应多个入口。请按业务和环境分批确认，共用 DNS 或代理不能证明应用互相调用。</small>
              {evidenceRows.map(r => <div key={r.domain}>
                <b>{r.domain}</b>
                <small>匹配来源 · {r.sources.join('、')}</small>
                {!!r.owners.length && <small>已有归属 · {r.owners.join('、')}</small>}
                {!!r.suggestions.length && <small>服务器建议 · {r.suggestions.join('、')}</small>}
              </div>)}
            </details>
          )}
          {hints.length > 0 && (
            <div className="row">
              <small>{hints.length > 1 ? '多个归属线索，请分批核对' : '相同域名的归属线索'}</small>
              {hints.map((h) => (
                <button
                  key={h}
                  disabled={busy}
                  className="border"
                  onClick={() => {
                    assign(catalog.projects.find((p) => p.title === h)?.id || '+')
                    edit(h)
                    toggle(false)
                  }}
                >
                  {h}
                </button>
              ))}
            </div>
          )}
          <label>
            业务项目
            <select
              disabled={busy}
              value={project}
              onChange={(e) => {
                assign(e.target.value)
                toggle(false)
              }}
            >
              <option value="">选择归属</option>
              {!!url && !snap && !owner && <option value="@standalone">独立监控 · 保留已有归属</option>}
              <option value="+">确认时创建新项目</option>
              {catalog.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {scopeLabel(p)}
                </option>
              ))}
            </select>
          </label>
          {fresh && (
            <label>
              新项目名称
              <input
                disabled={busy}
                maxLength={48}
                value={title}
                onChange={(e) => edit(e.target.value)}
                placeholder="填写业务名称，主机和数据库是资源"
              />
              {title.trim() &&
                !valid &&
                (infrastructureName(title) || catalog.projects.some((p) => p.title === title.trim())) && (
                  <small className="warn">请使用新的业务名称，或直接选择已有项目。</small>
                )}
            </label>
          )}
          {dns && (
            <small>
              仅检查选中的入口，默认不保存 DNS
              令牌。一个区域内可能有多个业务。仅在整个区域属于同一已有项目时开启持续同步。
            </small>
          )}
          {dns && prior && (
            <label className="endpoint">
              <input type="checkbox" disabled={busy} checked={sync} onChange={(e) => toggle(e.target.checked)} />
              持续同步整个区域的域名线索
            </label>
          )}
          {cloud && <small>确认后持续检查平台健康。只为勾选的域名新增公网检查。</small>}
        </>
      )}
      {expired && <p className="warn">本次发现已过期，请返回重新读取。</p>}
      {error && (
        <p role="alert" className="red">
          {error}
        </p>
      )}
      <div className="row">
        <button disabled={busy} onClick={() => (review ? run('back') : back())}>
          {review ? '修改归属' : '返回'}
        </button>
        <button className="primary" disabled={busy || expired || (review ? stale : !valid)} onClick={() => run('next')}>
          {busy ? '核对中…' : review ? '确认并开始监控' : '预览拓扑'}
        </button>
      </div>
    </section>
  )
}
