import React, { useState } from 'react'
import { Sparkle, ArrowRight, Plus, ArrowLeft } from '@phosphor-icons/react'
import { useStudio, Header, Field, Grid, Select, Status, Line, Hint, Modal, Empty, Confirm, Tabs, logo } from './UI'
import {
  splitScope,
  applicableRules,
  policyFor,
  spacePolicy,
  policyOrigin,
  belongs,
  envLabel,
  scopes,
  scopeName,
  environmentPolicy,
  ruleSummary,
} from './model'
import { space, describe, uid, active } from '../workspace'

export function Events() {
  const { r, go, node, s, asset, edit, change, query } = useStudio()
  const [status, filter] = useState('全部状态'),
    [question, ask] = useState(''),
    [form, write] = useState('')
  const ev = s.events.find((e) => e.id === r.id),
    n = node(ev?.node)
  const update = (label, fn) => change(label, (d) => fn(d.events.find((e) => e.id === ev.id)))
  const rows = s.events.filter(
    (e) =>
      (e.title + e.scope + envLabel(e) + e.at).toLowerCase().includes(query) &&
      (status === '全部状态' || status === e.phase),
  )
  if (ev && n)
    return (
      <>
        <button
          className="crumb"
          onClick={() => (r.mode === 'project' ? go('incidents', r.focus, { env: r.env }) : go('events'))}
        >
          <ArrowLeft />
          {r.mode === 'project' ? '返回项目事件' : '全部事件'}
        </button>
        <Header
          title={ev.title}
          sub={(ev.affected?.join('、') || ev.scope + ' · ' + envLabel(ev) + '环境') + ' · ' + ev.at + ' 开始'}
        >
          {edit && !ev.ended && (
            <>
              {!ev.suppression && (
                <button className="outline" onClick={() => update('已调整通知', (e) => (e.muted = !e.muted))}>
                  {ev.muted ? '恢复通知' : '静默 1 小时'}
                </button>
              )}
              {ev.phase === '待处理' && (
                <button
                  className="primary"
                  onClick={() =>
                    update('已确认，恢复前仍会继续检查', (e) => Object.assign(e, { phase: '已确认', ackAt: '09:42' }))
                  }
                >
                  确认告警
                </button>
              )}
            </>
          )}
        </Header>
        <Hint
          title={
            ev.ended
              ? '已恢复 · ' + ev.ended
              : ev.phase + (ev.suppression ? ' · ' + ev.suppression : ev.muted ? ' · 通知已静默' : '')
          }
          action="查看资源"
          click={() => asset(n)}
        >
          {ev.ended ? '复测结果已恢复，保留故障时的记录。' : describe(n)[0] + ' 确认只表示已知悉，检查仍会继续。'}
        </Hint>
        <div className="columns">
          <section>
            <h2>故障时间线</h2>
            <div className="stepsLog">
              <Line title={ev.at + ' · 检查异常'} sub={ev.title} />
              {ev.rule && (
                <Line title={ruleSummary(ev.rule)} sub={ev.suppression || '连续成功 ' + ev.rule.recovery + ' 后恢复'} />
              )}
              {s.deliveries
                .filter((d) => (ev.rule ? d.eventId === ev.id : !d.eventId && d.subject.includes(ev.title)))
                .map((d, i) => (
                  <Line
                    key={i}
                    title={d.at + ' · ' + (d.subject.startsWith('已恢复') ? '恢复通知 · ' : '') + d.name}
                    sub={d.status}
                  />
                ))}
              {ev.ackAt && <Line title={ev.ackAt + ' · 已确认'} sub="检查继续运行" />}
              {ev.ended && <Line title={ev.ended + ' · 已恢复'} sub="已通过复测" />}
            </div>
            <h3>检测证据</h3>
            <p>{ev.proof}</p>
            <h3>可能影响</h3>
            <p>{ev.affected?.join('、') || ev.scope} · 以当时记录为准</p>
            {ev.paths ? (
              ev.paths.map((path, i) => (
                <Line
                  key={i}
                  title={path.name}
                  sub={
                    '可能影响 · ' +
                    (path.users.join('、') || '没有已确认的上游') +
                    (path.entry ? '。当时公网检查 · ' + path.entry : '')
                  }
                />
              ))
            ) : (
              <p>当时关联 · {ev.names.join('、') || '未记录'}。关联资源不一定发生故障。</p>
            )}
            {scopes(ev.scopeIds ? ev : n).map((k) => (
              <button
                key={k}
                className="link"
                onClick={() =>
                  go('map', splitScope(k)[0], {
                    env: splitScope(k)[1],
                    focus: n.id,
                    ...(ev.frames?.length ? { mode: ev.id } : {}),
                  })
                }
              >
                查看 {scopeName(s, k)} {ev.frames?.length ? '故障时拓扑' : '实时拓扑'} <ArrowRight />
              </button>
            ))}
            <h3>下一步</h3>
            <p>{ev.ended ? '无需处理。如反复发生，查看历史趋势。' : describe(n)[1]}</p>
            {edit && (
              <button className="outline" onClick={() => go('notices', ev.id, { mode: 'receipts' })}>
                查看投递记录
              </button>
            )}
          </section>
          <section>
            <h2>
              <Sparkle /> AI 解读
            </h2>
            <p>原型演示 · 根据本次检查记录解释，不执行任何操作。</p>
            <div className="actions">
              {['是什么原因？', '影响了谁？', '下一步怎么做？'].map((q) => (
                <button className="outline" key={q} onClick={() => ask(q)}>
                  {q}
                </button>
              ))}
            </div>
            <form
              className="actions"
              onSubmit={(e) => {
                e.preventDefault()
                ask(form.trim())
                write('')
              }}
            >
              <input
                aria-label="向 AI 提问"
                placeholder="询问这起事件"
                value={form}
                onChange={(e) => write(e.target.value)}
              />
              <button className="primary" disabled={!form.trim()}>
                提问
              </button>
            </form>
            {question && (
              <div className="answer">
                <b>{question}</b>
                <p>
                  {/影响|谁/.test(question)
                    ? ev.paths
                      ? ev.paths.map((x) => x.name + ' · ' + (x.users.join('、') || '没有已确认的上游')).join('。') +
                        '。仅为潜在影响，请核对使用方状态。'
                      : ev.scope + '。其他项目是否受影响还没有证据。'
                    : /原因|为什么/.test(question)
                      ? ev.proof + ' 暂无足够证据确认根因。'
                      : /建议|怎么|下一步/.test(question)
                        ? ev.ended
                          ? '已恢复，建议观察是否再次发生。'
                          : describe(n)[1]
                        : '目前只能解释这次事件的原因、影响和处理建议。'}
                </p>
                <small>
                  依据 · {ev.at} {n.name}
                </small>
              </div>
            )}
          </section>
        </div>
      </>
    )
  return (
    <>
      <Header title="事件" sub="确认表示已知悉，只有再次检查通过才算恢复。">
        {edit && (
          <button className="outline" onClick={() => go('notices')}>
            通知中心
          </button>
        )}
      </Header>
      <Select label="状态" options={['全部状态', '待处理', '已确认', '已恢复']} value={status} onChange={filter} />
      <Grid
        rows={rows}
        columns={['事件', '所属项目', '环境', '发生时间', '状态']}
        values={(e) => [e.title, e.scope, envLabel(e), e.at, e.phase]}
        filter={query + status}
        cells={(e) => [e.title, e.scope, envLabel(e), e.at, <Status value={e.ended ? 'ok' : 'late'}>{e.phase}</Status>]}
        onRow={(e) => go('events', e.id)}
        empty="当前没有匹配的事件。"
      />
    </>
  )
}

export function Notifications() {
  const { r, s, change, go, query } = useStudio()
  const [add, show] = useState(false),
    [name, pick] = useState('飞书')
  const receipts = r.mode === 'receipts',
    ev = s.events.find((e) => e.id === r.id)
  const list = s.deliveries.filter(
    (d) =>
      (!ev || (ev.rule ? d.eventId === ev.id : !d.eventId && d.subject.includes(ev.title))) &&
      (d.name + d.subject).toLowerCase().includes(query),
  )
  return (
    <>
      <Header title="通知中心" sub="试发成功后，确认接收端收到消息。所有投递均在本地模拟。">
        {!receipts && (
          <button className="primary" onClick={() => show(true)}>
            <Plus />
            添加渠道
          </button>
        )}
      </Header>
      {!receipts && (
        <div className="overviewStrip">
          <b>{s.channels.filter((c) => c.enabled).length} 个渠道已启用</b>
          <span>最近投递 · {s.deliveries[0]?.status || '尚无记录'}</span>
          <button className="link" onClick={() => go('policy')}>
            管理提醒规则
          </button>
        </div>
      )}
      <Tabs
        options={{ channels: '通知渠道', receipts: '投递记录' }}
        value={receipts ? 'receipts' : 'channels'}
        change={(mode) => go('notices', '', { mode })}
      />
      {receipts ? (
        <>
          {ev && (
            <button className="link" onClick={() => go('notices', '', { mode: 'receipts' })}>
              已筛选本次事件 · 查看全部
            </button>
          )}
          {ev?.suppression && <p>{ev.suppression}</p>}
          <Grid
            rows={list}
            filter={query}
            columns={['内容', '渠道', '结果', '时间']}
            values={(a) => [a.subject, a.name, a.status, a.at]}
            cells={(a) => [a.subject, a.name, a.status, a.at]}
          />
        </>
      ) : (
        s.channels
          .filter((c) => c.name.toLowerCase().includes(query))
          .map((c) => (
            <div key={c.name} className="line">
              <span>
                <b>{c.name}</b>
                <small>
                  {c.enabled ? '接收告警和恢复通知' : '已停用'} ·{' '}
                  {s.deliveries.find((d) => d.name === c.name)?.status || '尚未试发'}
                </small>
              </span>
              <div className="actions">
                <button
                  className="outline"
                  onClick={() =>
                    change('模拟试发成功', (d) =>
                      d.deliveries.unshift({
                        name: c.name,
                        at: '09:42',
                        subject: '测试消息',
                        status: c.name === 'Webhook' ? '接收端已确认' : '渠道已接受',
                      }),
                    )
                  }
                >
                  试发
                </button>
                <button
                  onClick={() =>
                    change('已调整通知渠道', (d) => (d.channels.find((x) => x.name === c.name).enabled = !c.enabled))
                  }
                >
                  {c.enabled ? '停用' : '启用'}
                </button>
              </div>
            </div>
          ))
      )}
      {!receipts && !s.channels.length && <Empty>还没有渠道，当前无法收到异常通知。</Empty>}
      {add && (
        <Modal title="添加通知渠道" close={() => show(false)}>
          <Field label="渠道类型" hint="演示使用内置接收端，不需要提供密钥。">
            <Select
              label="渠道类型"
              options={['Webhook', 'Telegram', '飞书', '企业微信', 'SMTP']}
              value={name}
              onChange={pick}
            />
          </Field>
          {s.channels.some((c) => c.name === name) ? (
            <p>该渠道已存在。</p>
          ) : (
            <button
              className="primary"
              onClick={() => {
                change('已添加并试发，请确认后启用', (d) => {
                  d.channels.push({ name, enabled: false })
                  d.deliveries.unshift({
                    name,
                    subject: '测试消息',
                    at: '09:42',
                    status: name === 'Webhook' ? '接收端已确认' : '渠道已接受',
                  })
                })
                show(false)
              }}
            >
              模拟配置并试发
            </button>
          )}
        </Modal>
      )}
    </>
  )
}
export function Policy() {
  const { s, r, go, change, edit, node } = useStudio()
  const resource = r.mode === 'resource' ? node(r.id) : null
  const p = s.projects.find((a) => a.id === r.id)
  const template = r.mode === 'template'
  const key = template ? 'template/测试' : resource ? 'resource/' + resource.id : p ? p.id + '/' + r.env : 'default'
  const local = !!(p || resource || template)
  const inherited = resource
    ? policyFor(s, resource, true)
    : p
      ? environmentPolicy(s, r.env)
      : template
        ? environmentPolicy({ ...s, overrides: {} }, '测试')
        : spacePolicy(s)
  const [changes, set] = useState(s.overrides?.[key] || {}),
    [target, pick] = useState('all'),
    [duration, length] = useState('30 分钟'),
    [confirm, open] = useState(false)
  const config = { ...inherited, ...changes }
  const rules = {
    notify: ['告警与恢复', '即时通知', '仅记录'],
    interval: ['检查间隔', '1 分钟', '5 分钟', '10 分钟', '30 分钟'],
    failure: ['连续失败后告警', '1 次', '2 次', '3 次', '5 次'],
    recovery: ['连续成功后恢复', '1 次', '2 次', '3 次'],
    retention: ['保留历史记录', '7 天', '30 天', '90 天'],
    cpu: ['CPU 使用率', '75%', '85%', '90%', '95%'],
    memory: ['内存使用率', '75%', '85%', '90%', '95%'],
    disk: ['根分区使用率', '75%', '85%', '90%', '95%'],
    tls: ['证书到期前', '7 天', '14 天', '30 天'],
    domain: ['域名到期前', '7 天', '14 天', '30 天', '60 天'],
    latency: ['响应时间超过', '500 ms', '1000 ms', '2000 ms'],
  }
  const patch = (d) => {
    if (!local) d.policy = config
    else {
      d.overrides = { ...d.overrides }
      if (Object.keys(changes).length) d.overrides[key] = changes
      else delete d.overrides[key]
    }
  }
  const draft = { ...s }
  patch(draft)
  const covered = s.nodes.filter(
    (n) =>
      active(n) && (resource ? n === resource : template ? belongs(n, null, '测试') : !p || belongs(n, p.id, r.env)),
  )
  const affected = covered.filter((n) => {
    const before = policyFor(s, n),
      after = policyFor(draft, n)
    return applicableRules(n).some((k) => before[k] !== after[k])
  })
  const relevant = (keys) => keys.filter((k) => !resource || applicableRules(resource).includes(k))
  const web = relevant(['latency', 'domain', 'tls']),
    machine = relevant(['cpu', 'memory', 'disk'])
  const field = (k) => (
    <Field
      key={k}
      label={rules[k][0]}
      hint={local && Object.hasOwn(changes, k) ? '单独设置 · 默认 ' + inherited[k] : null}
    >
      <Select
        label={rules[k][0]}
        disabled={!edit}
        options={local ? [{ id: '', name: '继承 · ' + inherited[k] }, ...rules[k].slice(1)] : rules[k].slice(1)}
        value={local ? changes[k] || '' : config[k]}
        onChange={(v) => {
          const next = { ...changes }
          if (v) next[k] = v
          else delete next[k]
          set(next)
        }}
      />
    </Field>
  )
  return (
    <>
      <Header title="监控策略" sub={s.name + ' · 默认规则适用于整个工作空间，单独设置的项目和资源优先。'}>
        {edit && (
          <button className="outline" onClick={() => go('notices')}>
            通知中心
          </button>
        )}
      </Header>
      <div className="overviewStrip">
        <Select
          label="策略范围"
          value={key}
          options={[
            { id: 'default', name: '工作空间默认 · 生产' },
            { id: 'template/测试', name: '测试环境默认' },
            ...s.projects.flatMap((a) => a.envs.map((env) => ({ id: a.id + '/' + env, name: a.name + ' · ' + env }))),
            ...s.nodes
              .filter((n) => !n.pairing && !['removed', 'archived'].includes(n.state))
              .map((a) => ({ id: 'resource/' + a.id, name: a.name + ' · ' + a.type + ' · ' + envLabel(a) })),
          ]}
          onChange={(v) => {
            const [a, b] = splitScope(v)
            if (a === 'template') go('policy', '', { mode: 'template' })
            else if (a === 'resource') go('policy', b, { mode: 'resource' })
            else go('policy', a === 'default' ? '' : a, b ? { env: b } : {})
          }}
        />
        <small>
          {covered.length} 项启用检查 ·{' '}
          {resource ? policyOrigin(s, resource) : Object.keys(s.overrides || {}).length + ' 个例外范围'}
        </small>
        {edit && local && (
          <button className="link" onClick={() => set({})}>
            恢复继承
          </button>
        )}
      </div>
      <div className="columns">
        <section>
          <h2>检查与告警</h2>
          <p>
            {resource && scopes(resource).length > 1
              ? '共享资源只检查一次。按较短间隔、较少失败次数和较长保留期合并，任一归属要求即时通知就会发送。'
              : template
                ? '适用于所有测试环境。仅记录时仍可在今日简报和事件记录中查看。'
                : !local
                  ? '生产沿用此规则。测试使用独立的间隔、失败次数、通知和保留期。'
                  : '未单独设置的项目沿用环境默认值。资源例外优先。'}
          </p>
          {!local && (
            <button className="link" onClick={() => go('policy', '', { mode: 'template' })}>
              测试环境默认 · {ruleSummary(environmentPolicy(s, '测试'))}
            </button>
          )}
          <div className="ruleGrid">{['interval', 'failure', 'recovery', 'notify', 'retention'].map(field)}</div>
          {web.length > 0 && (
            <details>
              <summary>网站、域名与证书</summary>
              {web.map(field)}
            </details>
          )}
          {machine.length > 0 && (
            <details>
              <summary>服务器与容器</summary>
              {machine.map(field)}
            </details>
          )}
          {edit && (
            <button className="primary" onClick={() => open(true)}>
              保存策略
            </button>
          )}
          {confirm && (
            <Confirm
              title="核对生效范围"
              action="确认保存"
              close={() => open(false)}
              onYes={() => change('监控策略已保存', patch)}
            >
              <p>
                {affected.length} 项监控的规则发生变化，{covered.length - affected.length}{' '}
                项保留原值。共享资源只计一次。
              </p>
              {affected.map((n) => (
                <Line
                  key={n.id}
                  title={n.name}
                  sub={s.projects
                    .filter((a) => n.projects.includes(a.id))
                    .map((a) => a.name)
                    .join('、')}
                />
              ))}
              {parseInt(config.retention) < parseInt(s.policy.retention) && (
                <p>保留时间缩短后，正式环境会清理到期记录。</p>
              )}
            </Confirm>
          )}
        </section>
        <section>
          <h2>维护窗口</h2>
          <p>维护期间继续检查，暂停相关通知。演示时间固定，可手动结束。</p>
          {edit && (
            <>
              <Field label="维护对象">
                <Select
                  label="维护对象"
                  options={[
                    { id: 'all', name: '整个工作空间' },
                    ...s.nodes.filter(active).map((n) => ({ ...n, name: n.name + ' · ' + n.type })),
                  ]}
                  value={target}
                  onChange={pick}
                />
              </Field>
              <Field label="持续时间">
                <Select label="持续时间" options={['30 分钟', '1 小时', '2 小时']} value={duration} onChange={length} />
              </Field>
              <button
                className="outline"
                disabled={s.windows.some((w) => w.target === target)}
                onClick={() => change('已开始维护', (d) => d.windows.push({ target, duration }))}
              >
                开始维护
              </button>
            </>
          )}
          {!edit && !s.windows.length && <p>当前没有维护窗口。</p>}
          {s.windows.map((w) => (
            <Line
              key={w.target}
              title={s.nodes.find((n) => n.id === w.target)?.name || '整个工作空间'}
              sub={w.duration}
            >
              {edit && (
                <button
                  onClick={() =>
                    change('已结束维护', (d) => (d.windows = d.windows.filter((a) => a.target !== w.target)))
                  }
                >
                  结束维护
                </button>
              )}
            </Line>
          ))}
          <details>
            <summary>控制台健康与备份</summary>
            <p>示例服务运行正常 · 最近备份 03:00 · 最近一次恢复演练通过</p>
          </details>
        </section>
      </div>
    </>
  )
}
export function Admin() {
  const { db, s, r, go, change, switchSpace, addSpace, owner, edit, query, toast } = useStudio()
  const [name, input] = useState(''),
    [role, pick] = useState('只读成员'),
    [modal, set] = useState(''),
    [pass, password] = useState(''),
    [actor, filterActor] = useState('全部身份')
  const match = (t) => t.toLowerCase().includes(query)
  if (r.view === 'password')
    return (
      <section className="narrow">
        <Header title="修改密码" sub="使用任意示例文字演练，不要输入真实密码。" />
        <Field label="模拟新密码">
          <input type="password" autoComplete="off" value={name} onChange={(e) => input(e.target.value)} />
        </Field>
        <Field label="再次输入">
          <input type="password" autoComplete="off" value={pass} onChange={(e) => password(e.target.value)} />
        </Field>
        <button
          className="primary"
          disabled={name.length < 8 || name !== pass}
          onClick={() => {
            toast('演练完成，未保存密码')
            go('brief')
          }}
        >
          模拟修改
        </button>
        <p aria-live="polite">
          {name.length < 8
            ? '至少 8 位，两次输入须一致。'
            : !pass
              ? '请再次输入示例密码。'
              : pass === name
                ? '两次输入一致。'
                : '两次输入不一致，请重新核对。'}
        </p>
      </section>
    )
  if (r.view === 'audit')
    return (
      <>
        <Header title="操作记录" sub={s.name + ' · 可搜索操作名称或按操作者身份查看。'} />
        <div className="overviewStrip">
          <Select
            label="操作者身份"
            value={actor}
            options={['全部身份', ...new Set(s.logs.map((a) => a.role))]}
            onChange={filterActor}
          />
        </div>
        <Grid
          rows={s.logs.filter((a) => match(a.label + a.role) && (actor === '全部身份' || a.role === actor))}
          columns={['操作', '身份', '时间']}
          values={(a) => [a.label, a.role, a.at]}
          cells={(a) => [a.label, a.role, a.at]}
          filter={query + actor}
          empty="未找到相符的操作记录。"
        />
      </>
    )
  const members = r.view === 'members'
  return (
    <>
      <Header
        title={members ? '成员权限' : '工作空间'}
        sub={members ? '管理员可管理只读成员，只有所有者可以授予管理权限。' : '各空间的数据独立保存。'}
      >
        {(members ? edit : owner) && (
          <button className="primary" onClick={() => set('add')}>
            {members ? '邀请成员' : '创建工作空间'}
          </button>
        )}
      </Header>
      <div className="overviewStrip">
        <b>{members ? s.members.length + ' 位成员' : s.name}</b>
        <span>
          {members
            ? '所有者可授权管理员，只读成员只能查看监控结果。'
            : '当前工作空间 · ' + s.projects.length + ' 个项目'}
        </span>
      </div>
      {members
        ? s.members
            .filter((a) => match(a.name))
            .map((a) => (
              <Line key={a.name} title={a.name} sub={a.state}>
                {a.role === '所有者' || !owner ? (
                  a.role
                ) : (
                  <Select
                    label={a.name + ' 身份'}
                    options={['管理员', '只读成员']}
                    value={a.role}
                    onChange={(v) =>
                      change('已变更成员权限', (d) => (d.members.find((m) => m.name === a.name).role = v))
                    }
                  />
                )}
                {edit && (a.role === '只读成员' || (owner && a.role === '管理员')) && (
                  <button onClick={() => set(a.name)}>撤销邀请</button>
                )}
              </Line>
            ))
        : db.spaces.map(
            (a, i) =>
              match(a.name) && (
                <Line title={a.name} key={a.id} sub={a.projects.length + ' 个项目'} onClick={() => switchSpace(i)}>
                  {a === s ? '当前空间' : '切换'}
                </Line>
              ),
          )}
      {modal === 'add' ? (
        <Modal title={members ? '邀请成员' : '创建工作空间'} close={() => set('')}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (members)
                change('邀请已模拟生成，未发送邮件', (d) =>
                  d.members.push({ name: name.trim(), role, state: '待加入' }),
                )
              else addSpace(name.trim())
              set('')
              input('')
            }}
          >
            <Field label={members ? '示例邮箱' : '空间名称'}>
              <input
                type={members ? 'email' : 'text'}
                required
                maxLength={64}
                value={name}
                onChange={(e) => input(e.target.value)}
              />
            </Field>
            {members && (
              <Field label="成员权限">
                <Select
                  label="权限"
                  options={owner ? ['管理员', '只读成员'] : ['只读成员']}
                  value={role}
                  onChange={pick}
                />
              </Field>
            )}
            <button
              className="primary"
              disabled={!name.trim() || (members ? s.members : db.spaces).some((a) => a.name === name.trim())}
            >
              {members ? '生成模拟邀请' : '创建'}
            </button>
          </form>
        </Modal>
      ) : (
        modal && (
          <Confirm
            title="撤销邀请"
            action="确认撤销"
            close={() => set('')}
            onYes={() => change('已撤销邀请', (d) => (d.members = d.members.filter((a) => a.name !== modal)))}
          >
            <p>{modal}</p>
          </Confirm>
        )
      )}
    </>
  )
}
export function Login() {
  const { db, set, go } = useStudio()
  const [join, switchMode] = useState(false),
    [activate, setup] = useState(false)
  if (activate)
    return (
      <main className="narrow">
        <img src={logo} alt="Pascal Monitor" width="48" />
        <h1>首次激活</h1>
        <p>正式安装后，所有者使用一次性激活码创建管理员。这里只演示流程。</p>
        <Field label="示例激活码">
          <input value="DEMO-ACTIVATE" readOnly />
        </Field>
        <button
          className="primary"
          onClick={() => {
            set({
              ...db,
              role: '所有者',
              logout: false,
              index: db.spaces.length,
              spaces: [...db.spaces, space('首次体验 ' + db.spaces.length, true)],
            })
            go('brief')
          }}
        >
          激活并进入新空间
        </button>
        <button onClick={() => setup(false)}>返回登录</button>
      </main>
    )
  return (
    <main className="narrow">
      <img src={logo} alt="" width="48" />
      <h1>{join ? '接受邀请' : '登录 Pascal Monitor'}</h1>
      <p>交互原型 · 仅体验本地示例，请勿填写真实凭据。</p>
      <Field label="演示账号">
        <input value="admin" readOnly />
      </Field>
      <Field label={join ? '邀请码' : '密码'}>
        <input readOnly value={join ? 'DEMO-INVITE' : '••••••••'} />
      </Field>
      <button
        className="primary"
        onClick={() => {
          set({ ...db, role: join ? '只读成员' : db.role, logout: false })
          go('brief')
        }}
      >
        {join ? '以只读成员体验' : '进入工作空间'}
        <ArrowRight />
      </button>
      {!join && <button onClick={() => setup(true)}>首次激活</button>}
      <button onClick={() => switchMode(!join)}>{join ? '返回登录' : '接受邀请'}</button>
    </main>
  )
}
