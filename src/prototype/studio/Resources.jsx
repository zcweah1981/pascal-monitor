import React, { useState } from 'react'
import { ArrowLeft, Plus } from '@phosphor-icons/react'
import {
  useStudio,
  groups,
  groupFor,
  Header,
  Status,
  Hint,
  Field,
  Grid,
  Empty,
  Select,
  Tabs,
  Trend,
  Line,
  Modal,
  Confirm,
} from './UI'
import { resource, uid, disconnect, archive, levels, active, visible, describe, check, isIssue } from '../workspace'

const special = {
  域名: '解析与到期',
  'SSL 证书': '证书有效期',
  网站与接口: '响应结果',
  服务器: '最近采样',
  容器与服务: '运行情况',
  数据库与缓存: '连接健康',
  '任务与 AI': '执行结果',
}
export function Inventory({ nodes, embedded = false }) {
  const { s, asset, query, r } = useStudio(),
    cat = embedded ? '全部资源' : r.cat
  const [filter, scope] = useState(''),
    [status, phase] = useState(''),
    [env, stage] = useState(''),
    [shared, share] = useState(false),
    [kind, choose] = useState('')
  const [source, platform] = useState('')
  const [more, expand] = useState(false)
  const extras = [kind, source, env, shared].filter(Boolean).length
  const sources = [...new Set(nodes.map((n) => n.provider || n.source).filter(Boolean))]
  const owners = (n) =>
    s.projects
      .filter((p) => n.projects.includes(p.id))
      .map((p) => p.name)
      .join('、') || '未归属'
  const rows = nodes.filter(
    (n) =>
      (!source || (n.provider || n.source) === source) &&
      (n.name + n.type + owners(n) + (n.provider || n.source || '') + (n.url || '')).toLowerCase().includes(query) &&
      (!status || n.state === status) &&
      (!kind || n.type === kind) &&
      (!env || n.env === env) &&
      (!filter || n.projects.includes(filter)) &&
      (!shared || n.projects.length > 1),
  )
  const result = (n) => (n.state === 'ok' || n.state === 'late' ? n.detail : levels[n.state])
  const names = [...new Set(nodes.map((n) => n.type))]
  return (
    <>
      <div className="actions filters">
        {!embedded && (
          <Select
            label="项目归属"
            value={filter}
            options={[{ id: '', name: '全部项目' }, ...s.projects]}
            onChange={scope}
          />
        )}
        <Select
          label="监控状态"
          options={[
            { id: '', name: '全部状态' },
            ...[...new Set(nodes.map((n) => n.state))].map((id) => ({ id, name: levels[id] })),
          ]}
          value={status}
          onChange={phase}
        />
        {(!embedded || sources.length > 0 || names.length > 1) && (
          <button aria-expanded={more} className="link" onClick={() => expand(!more)}>
            {more ? '收起筛选' : '更多筛选'}
            {extras > 0 ? ' · ' + extras : ''}
          </button>
        )}
        {(extras > 0 || status || filter) && (
          <button
            onClick={() => {
              choose('')
              platform('')
              stage('')
              share(false)
              phase('')
              scope('')
            }}
          >
            重置
          </button>
        )}
        <small>{rows.length} 项</small>
      </div>
      {more && (
        <div className="actions filters">
          {' '}
          {names.length > 1 && (
            <Select
              label="资源类型"
              options={[{ id: '', name: '全部类型' }, ...names]}
              value={kind}
              onChange={choose}
            />
          )}
          {sources.length > 0 && (
            <Select
              label="按来源筛选"
              options={[{ id: '', name: '全部来源' }, ...sources]}
              value={source}
              onChange={platform}
            />
          )}
          {!embedded && (
            <>
              <Select
                label="按环境筛选"
                options={[{ id: '', name: '全部环境' }, ...[...new Set(nodes.map((n) => n.env))]]}
                value={env}
                onChange={stage}
              />
              <label>
                <input type="checkbox" checked={shared} onChange={(e) => share(e.target.checked)} /> 仅共享
              </label>
            </>
          )}
        </div>
      )}
      <Grid
        rows={rows}
        filter={[query, status, kind, env, filter, shared, source].join('/')}
        columns={['资源名称', embedded ? '类型' : '所属项目', special[cat] || '最近检查', '状态']}
        values={(n) => [
          n.name,
          embedded ? n.type : owners(n),
          ['证书', '域名'].includes(n.type) ? Number(n.detail.match(/(\d+) 天/)?.[1] || 9999) : result(n),
          levels[n.state],
        ]}
        cells={(n) => [
          <span>
            {n.name}
            <small>
              {!embedded && n.type + ' · '}
              {n.env}
            </small>
          </span>,
          embedded ? n.type : owners(n),
          result(n),
          <Status value={n.state} />,
        ]}
        onRow={asset}
      />
    </>
  )
}
export function Resources() {
  const { s, r, go, edit } = useStudio()
  const [tab, pick] = useState('current')
  const types = groups[r.cat],
    nodes = s.nodes.filter((n) => !n.pairing && (!types.length || types.includes(n.type)))
  const list = nodes.filter((n) =>
    ['archived', 'removed'].includes(tab)
      ? n.state === tab
      : tab === 'review'
        ? ['unknown', 'pending', 'denied', 'registered'].includes(n.state)
        : visible(n),
  )
  return (
    <>
      <Header
        title={r.cat}
        sub={
          r.cat === 'SSL 证书'
            ? '查看证书有效期。域名注册到期请到「域名」查看。'
            : r.cat === '域名'
              ? '查看解析与注册到期时间。显示未知时请核对注册商记录。'
              : '选择一项资源，查看检查依据和关联项目。'
        }
      >
        {edit && (
          <button
            className="primary"
            onClick={() =>
              go('install', '', {
                mode: types.includes('任务')
                  ? 'job'
                  : types.some((t) => ['服务器', '容器'].includes(t))
                    ? 'host'
                    : types.some((t) => ['数据库'].includes(t))
                      ? 'cloud'
                      : 'web',
              })
            }
          >
            <Plus />
            添加监控
          </button>
        )}
      </Header>
      <Tabs
        options={{
          current: '在管 · ' + nodes.filter(visible).length,
          review: '待核对',
          archived: '已归档',
          removed: '已移除',
        }}
        value={tab}
        change={pick}
      />
      <Inventory key={tab} nodes={list} />
    </>
  )
}
export function Asset() {
  const { s, r, go, node, change, edit, owner } = useStudio()
  const n = node(r.id)
  const [dialog, open] = useState(''),
    [ids, select] = useState(n?.projects || []),
    [expected, assert] = useState(n?.expected || '')
  if (!n) return <Empty>请从资源列表重新选择。</Empty>
  const projects = s.projects.filter((p) => n.projects.includes(p.id))
  const links = s.edges
    .filter((e) => e.includes(n.id))
    .map((e) => node(e.find((id) => id !== n.id)))
    .filter((x) => x && visible(x))
  const save = (label, fn) =>
    change(label, (d) =>
      fn(
        d.nodes.find((a) => a.id === n.id),
        d,
      ),
    )
  const close = () => open('')
  const actions = {
    暂停监控: (a) => (a.state = 'paused'),
    恢复监控: (a) => (a.state = 'pending'),
    归档资源: (a, d) => archive(d, a),
    移除资源: (a, d) => archive(d, a, true),
    开启监控: (a) => (a.state = 'pending'),
    恢复到待验证: (a) => (a.state = 'pending'),
    模拟检查失败: (a, d) => check(d, a, false),
    模拟复测通过: (a, d) => check(d, a, true),
    重新授权: (a) => (a.state = 'pending'),
    撤销授权: (a) => (a.state = 'denied'),
  }
  return (
    <>
      <button className="crumb" onClick={() => go('assets', '', { cat: r.cat })}>
        <ArrowLeft />
        {r.cat}
      </button>
      <Header title={n.name} sub={n.type + ' · ' + n.env + '环境'}>
        <Status value={n.state} />
      </Header>
      <Hint
        title={describe(n)[0]}
        action={edit && !n.pairing && active(n) && !['denied', 'unknown'].includes(n.state) ? '模拟复测通过' : null}
        click={() => save('复测通过', actions['模拟复测通过'])}
      >
        {describe(n)[1]}
      </Hint>
      <div className="columns">
        <section>
          <h2>检查详情</h2>
          {n.provider && <Line title="监控来源">{n.provider}</Line>}
          <Line title="检查状态">
            <Status value={n.state} />
          </Line>
          <Line title="检查频率">
            {n.frequency ||
              (n.type === '证书' ? '每天' : s.overrides?.[n.projects[0] + '/' + n.env]?.interval || s.policy.interval)}
          </Line>
          {n.url && <Line title="访问地址" sub={n.url} />}
          {n.type === '任务' && (
            <>
              <Line title="执行来源">{n.source}</Line>
              <Line title="任务结果" sub={n.state === 'ok' ? '任务已完成' : '没有最新结果'} />
              <Line title="最终收件" sub={n.state === 'ok' ? '接收端已确认' : '尚未确认'} />
            </>
          )}
          {n.type === '服务器' && <Line title="管理 Agent" onClick={() => go('devices', n.id)} />}
          {n.type === '网站' && (
            <details>
              <summary>网页检查规则</summary>
              <Field label="响应中需要包含的文字" hint="留空时只检查网页能否访问。">
                <input disabled={!edit} value={expected} onChange={(e) => assert(e.target.value)} />
              </Field>
              {edit && (
                <button className="outline" onClick={() => save('已保存检查规则', (a) => (a.expected = expected))}>
                  保存规则
                </button>
              )}
            </details>
          )}
          {['网站', '接口', '数据库', '服务器', '缓存'].includes(n.type) && n.state === 'ok' && (
            <details>
              <summary>近 24 小时趋势</summary>
              <Trend
                large
                value={parseInt(n.detail.match(/(\d+)\s*(ms|%)/)?.[1] || 80)}
                unit={n.type === '服务器' ? '%' : ' ms'}
              />
            </details>
          )}
        </section>
        <section>
          <h2>影响范围</h2>
          {projects.map((p) => (
            <Line
              key={p.id}
              title={p.name}
              sub={visible(n) ? '在拓扑图定位' : '历史归属'}
              onClick={() => go(visible(n) ? 'map' : 'overview', p.id, { env: n.env, focus: n.id })}
            />
          ))}
          {links.map((a) => (
            <Line
              key={a.id}
              title={a.name}
              sub={'关联' + a.type}
              onClick={() => go('asset', a.id, { cat: groupFor(a) })}
            />
          ))}
          {edit && visible(n) && (
            <button className="link" onClick={() => open('调整归属')}>
              调整归属
            </button>
          )}
          <h3>相关事件</h3>
          {s.events
            .filter((e) => e.node === n.id)
            .map((e) => (
              <Line key={e.id} title={e.title} sub={e.phase} onClick={() => go('events', e.id)} />
            ))}
          {!s.events.some((e) => e.node === n.id) && <p>暂无事件</p>}
        </section>
      </div>
      {edit && !n.pairing && !n.revoked && !['unknown', 'removed'].includes(n.state) && (
        <details>
          <summary>监控管理与原型演练</summary>
          <p>只改变示例状态，不会操作真实资源。</p>
          <div className="actions">
            {(!visible(n)
              ? owner
                ? ['恢复到待验证', '移除资源']
                : ['恢复到待验证']
              : n.state === 'registered'
                ? ['开启监控', '归档资源']
                : isIssue(n)
                  ? n.state === 'denied'
                    ? ['重新授权']
                    : []
                  : [
                      ...(active(n) ? ['暂停监控', '模拟检查失败', ...(n.provider ? ['撤销授权'] : [])] : ['恢复监控']),
                      '归档资源',
                    ]
            ).map((t) => (
              <button key={t} className="outline" onClick={() => open(t)}>
                {t}
              </button>
            ))}
          </div>
        </details>
      )}
      {dialog === '调整归属' && (
        <Modal title={dialog} close={close}>
          <p>选择多个项目后将作为共享资源，保留同一份监控记录。</p>
          {s.projects
            .filter((p) => p.envs.includes(n.env))
            .map((p) => (
              <label className="line" key={p.id}>
                {p.name}
                <input
                  type="checkbox"
                  checked={ids.includes(p.id)}
                  onChange={(e) => select(e.target.checked ? [...ids, p.id] : ids.filter((i) => i !== p.id))}
                />
              </label>
            ))}
          <button
            className="primary"
            disabled={!ids.length}
            onClick={() => {
              save('已更新归属', (a) => (a.projects = ids))
              close()
            }}
          >
            保存归属
          </button>
        </Modal>
      )}
      {actions[dialog] && (
        <Confirm title={dialog} action={dialog} close={close} onYes={() => save('已完成 · ' + dialog, actions[dialog])}>
          <p>
            {n.name} · 会改变 {projects.map((a) => a.name).join('、')} 的监控状态。
            {dialog === '移除资源'
              ? '将解除项目归属和探针绑定。'
              : dialog === '归档资源'
                ? '将停止检查并解除关联依赖。'
                : ''}
            历史记录保留，实际服务不受影响。
          </p>
        </Confirm>
      )}
    </>
  )
}
export function Devices() {
  const { s, r, go, asset, change, edit, query, node } = useStudio()
  const hosts = s.nodes.filter((n) => n.type === '服务器' && (visible(n) || n.pairing))
  const host = hosts.find((h) => h.id === r.id)
  const [batch, names] = useState('')
  const labels = batch
    .split(/[,，\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
  const conflict =
    new Set(labels).size !== labels.length || s.nodes.some((n) => n.type === '服务器' && labels.includes(n.name))
  const [op, task] = useState(''),
    [target, pick] = useState(''),
    [group, groupName] = useState(host?.group || '')
  const close = () => task('')
  if (!host)
    return (
      <>
        <Header title="设备管理" sub="查看 Agent 连接和发现记录。停止上报不代表网站不可访问。">
          {edit && (
            <button className="outline" onClick={() => task('batch')}>
              批量添加
            </button>
          )}
          {edit && (
            <button className="primary" onClick={() => go('install', '', { mode: 'host' })}>
              添加设备
            </button>
          )}
        </Header>
        {op === 'batch' && (
          <Confirm
            title="批量添加设备"
            close={close}
            action="生成模拟配对"
            disabled={!labels.length || conflict}
            onYes={() => {
              change('已创建待配对设备', (d) => {
                for (const label of labels)
                  d.nodes.push({
                    ...resource(uid(), label, '服务器', [], 'CPU 18% · 内存 42%'),
                    state: 'pending',
                    pairing: true,
                  })
              })
              names('')
            }}
          >
            <Field label="设备名称" hint="多个名称用逗号分隔。生成后逐台进入设备详情，模拟配对并选择发现范围。">
              <input value={batch} placeholder="例如 华东节点一，华东节点二" onChange={(e) => names(e.target.value)} />
            </Field>
            {conflict ? (
              <p role="alert">名称重复，请修改后重试。</p>
            ) : (
              <p>将生成 {labels.length} 个独立配对请求。没有连接前不会开始检查。</p>
            )}
          </Confirm>
        )}
        <Grid
          rows={hosts.filter((h) => h.name.toLowerCase().includes(query))}
          columns={['设备', '分组', '连接', 'Agent 版本']}
          values={(h) => [h.name, h.group, h.state, h.version]}
          cells={(h) => [
            h.name,
            h.group || '未分组',
            <Status value={h.revoked ? 'denied' : h.state}>
              {h.pairing ? '待配对' : h.revoked ? '已撤销' : h.state === 'ok' ? '在线' : levels[h.state]}
            </Status>,
            h.pairing ? '尚未上报' : h.version || 'v1.6.0',
          ]}
          onRow={(h) => go('devices', h.id)}
        />
      </>
    )
  const linked = s.nodes.filter((n) => n.host === host.id && visible(n))
  const ops = ['重启容器', '升级镜像', '回退镜像', '备份目录', '恢复备份', '升级 Agent', '撤销配对']
  const containers = linked.filter((n) => n.type === '容器' && visible(n))
  return (
    <>
      <button className="crumb" onClick={() => go('devices')}>
        <ArrowLeft />
        设备管理
      </button>
      <Header
        title={host.name}
        sub={
          host.pairing
            ? '待配对 · 尚未收到设备上报'
            : host.revoked
              ? '已撤销 · 只保留历史记录'
              : host.state === 'ok'
                ? host.detail
                : levels[host.state]
        }
      >
        {!host.pairing && (
          <button className="outline" onClick={() => asset(host)}>
            资源详情
          </button>
        )}
        {edit && (
          <button className="primary" onClick={() => go('install', '', { mode: 'host', focus: host.id })}>
            {host.pairing ? '模拟配对' : host.revoked ? '重新配对' : '重新扫描'}
          </button>
        )}
      </Header>
      <div className="columns">
        <section>
          <h2>已关联服务</h2>
          {linked.map((n) => (
            <Line key={n.id} title={n.name} sub={n.type} onClick={() => asset(n)} />
          ))}
          {!linked.length && <p>尚未关联应用服务。</p>}
          <details>
            <summary>历史发现记录</summary>
            <p>候选项来自当时的只读快照。当前监控范围以资源清单为准。</p>
            {(host.snapshots || []).map((snapshot, i) => (
              <details key={snapshot.id}>
                <summary>
                  第 {host.snapshots.length - i} 版 · {snapshot.mode} · {snapshot.items.length} 项候选
                </summary>
                {snapshot.items.map((item, j) => (
                  <Line key={j} title={item.name} sub={item.type}>
                    {item.included ? '当时已选' : '未选择'}
                  </Line>
                ))}
              </details>
            ))}
            {!host.snapshots?.length && <p>暂无保留的快照。</p>}
          </details>
          {edit && (
            <Field label="设备分组">
              <div className="actions">
                <input value={group} onChange={(e) => groupName(e.target.value)} />
                <button
                  className="outline"
                  onClick={() => change('已保存分组', (d) => (d.nodes.find((n) => n.id === host.id).group = group))}
                >
                  保存
                </button>
              </div>
            </Field>
          )}
        </section>
        <section>
          <h2>Agent 与维护</h2>
          <p>
            {host.pairing ? '尚未上报版本' : '当前版本 ' + (host.version || 'v1.6.0')}
            。演练只使用示例授权范围，绝不执行命令。
          </p>
          {edit && !host.revoked && !host.pairing && (
            <div className="actions">
              {ops.map((label, i) => (
                <button
                  key={label}
                  disabled={i < 3 && !containers.length}
                  className="outline"
                  onClick={() => {
                    task(label)
                    pick(i < 3 ? containers[0].id : host.id)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <h3>任务记录</h3>
          {s.tasks
            .filter((t) => t.host === host.id)
            .map((t) => (
              <Line key={t.id} title={t.name} sub="模拟完成 · 09:42" />
            ))}
        </section>
      </div>
      {op && (
        <Confirm
          title={op + ' · 影响预览'}
          action="确认模拟操作"
          close={close}
          onYes={() =>
            change(op + ' · 已模拟完成', (d) => {
              const h = d.nodes.find((n) => n.id === host.id)
              if (op === '撤销配对') {
                h.state = 'paused'
                h.revoked = true
                disconnect(d, h)
              }
              if (op === '升级 Agent') h.version = 'v1.6.1'
              d.tasks.unshift({ id: uid(), host: h.id, name: op + ' · ' + node(target).name })
            })
          }
        >
          {ops.indexOf(op) < 3 && <Select label="目标容器" options={containers} value={target} onChange={pick} />}
          <p>
            {op.includes('备份') || op.includes('目录') ? '示例目录 /data/demo。' : ''}可能影响{' '}
            {s.projects
              .filter((p) => host.projects.includes(p.id))
              .map((p) => p.name)
              .join('、')}
            。{op === '撤销配对' ? '停止接收采样，保留历史记录。' : '如涉及停机，建议提前设置维护窗口。'}
          </p>
        </Confirm>
      )}
    </>
  )
}
export function Probes() {
  const { s, change, node, edit, query } = useStudio()
  const sites = s.nodes.filter((n) => n.type === '网站' && active(n))
  const [dialog, set] = useState(''),
    [name, input] = useState(''),
    [target, pick] = useState(sites[0]?.id)
  return (
    <>
      <Header title="外部探针" sub="从其他网络复查同一网站。单个地区失败不能证明整个网站不可用。">
        {edit && (
          <button className="primary" onClick={() => set('add')}>
            添加探针
          </button>
        )}
      </Header>
      {s.probes
        .filter((p) => p.name.toLowerCase().includes(query))
        .map((p) => (
          <details key={p.id} open>
            <summary>
              {p.name}　·　{node(p.target)?.name}
            </summary>
            <Line title="控制台">{node(p.target)?.state === 'ok' ? node(p.target).detail : '暂无有效结果'}</Line>
            <Line title={p.name}>HTTP 200 · {p.ms} ms</Line>
            {edit && <button onClick={() => set(p.id)}>撤销探针</button>}
          </details>
        ))}
      {!s.probes.length && <Empty>尚未添加外部探针</Empty>}
      {dialog === 'add' ? (
        <Modal title="添加独立探针" close={() => set('')}>
          <p>使用独立身份，只检查指定的公网网址。配对仅在原型中模拟。</p>
          <Field label="探针名称">
            <input value={name} onChange={(e) => input(e.target.value)} />
          </Field>
          {sites.length ? (
            <Select label="目标网站" options={sites} value={target} onChange={pick} />
          ) : (
            <p>请先接入一个网站。</p>
          )}
          <button
            className="primary"
            disabled={!target || !name.trim()}
            onClick={() => {
              change('已模拟配对并完成首检', (d) => d.probes.push({ id: uid(), name, target, ms: 94 }))
              set('')
            }}
          >
            模拟配对并检查
          </button>
        </Modal>
      ) : (
        dialog && (
          <Confirm
            title="撤销探针"
            action="停止检测"
            close={() => set('')}
            onYes={() => change('已撤销探针', (d) => (d.probes = d.probes.filter((p) => p.id !== dialog)))}
          >
            <p>该地点会停止上报，控制台检查继续运行。</p>
          </Confirm>
        )
      )}
    </>
  )
}
