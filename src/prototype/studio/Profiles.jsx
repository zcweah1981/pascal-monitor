import React, { useState } from 'react'
import { useStudio, Trend, Line, Status, Select, icons } from './UI'
import { scopes, envLabel, reading, roles, policyFor, probeRows } from './model'
import { visible, levels } from '../workspace'
import { wave } from '../Charts'

const descriptions = {
  域名: '解析与到期分开核对。注册有效期以注册域为准。',
  'SSL 证书': '按到期先后查看证书有效期、主机名匹配与信任链。',
  网站与接口: '对照公网响应、内容断言和不同地区的探测结果。',
  服务器与设备: '比较主机负载，点开查看峰值、容器与受影响的项目。',
  容器与服务: '核对服务是否运行、资源消耗和重启变化。',
  托管应用: '对照平台部署与公网访问。最近发布失败时旧版仍可能可用。',
  数据库与缓存: '查询、连接与队列分别判断，仅读取健康指标。',
  '任务与 AI': '查看执行结果与下一次截止时间。收到心跳不代表任务已完成。',
  外部探针: '比较同一目标在不同网络中的可用性。',
}
export const intro = (cat) => descriptions[cat] || '从一项资源反查依赖它的项目。每项共享资源只统计一次。'
const label = {
  cpu: 'CPU',
  memory: '内存',
  disk: '根分区',
  rx: '接收',
  tx: '发送',
  ms: '响应时间',
  days: '剩余期限',
  connections: '连接数',
  queue: '队列积压',
  restarts: '重启次数',
}
const unit = (k) =>
  ['cpu', 'memory', 'disk'].includes(k)
    ? '%'
    : ['rx', 'tx'].includes(k)
      ? ' MB/s'
      : k === 'ms'
        ? ' ms'
        : k === 'days'
          ? ' 天'
          : ''
const val = (n, k) => (reading(n, k) == null ? '—' : reading(n, k) + unit(k))
function Meter({ n, k }) {
  const { s } = useStudio(),
    v = reading(n, k)
  if (v == null) return '—'
  return (
    <span className="meter" data-warn={v >= parseInt(policyFor(s, n)[k])}>
      <b>{v}%</b>
      <progress value={v} max={Math.max(v, 100)} />
    </span>
  )
}
const status = (n) => <Status value={n.state}>{n.pairing ? '待配对' : n.revoked ? '已撤销' : levels[n.state]}</Status>
const fact = (n, key) => reading(n, key) ?? '未检查'
const result = (n) =>
  n.type === '托管应用' && n.state === 'down' ? '部署失败' : n.state === 'ok' ? n.detail : levels[n.state]
const receipt = (n) => reading(n, 'run')?.receipt || '未确认'
const service = (s, n) => s.nodes.find((h) => h.id === n.host)?.name || '未关联'
const linked = (s, n) =>
  s.nodes.filter(
    (a) =>
      visible(a) &&
      a.id !== n.id &&
      scopes(a).some((k) => scopes(n).includes(k)) &&
      s.edges.some(
        (e) =>
          e.slice(0, 2).includes(a.id) &&
          e.slice(0, 2).includes(n.id) &&
          (!e[2] || (scopes(n).includes(e[2]) && scopes(a).includes(e[2]))),
      ),
  )
const http = (s, n) => linked(s, n).find((a) => ['网站', '接口'].includes(a.type))
const resolve = (s, n) => n.domain || http(s, n)?.url || http(s, n)?.name || '未关联'
const due = (n, s) => {
  const days = reading(n, 'days')
  return days == null
    ? '未核实'
    : days <= parseInt(policyFor(s, n)[n.type === '证书' ? 'tls' : 'domain'])
      ? '临近到期'
      : '有效'
}
export function resourceColumns(s, cat, embedded, owners) {
  const number = (k) => [
    label[k],
    (n) => reading(n, k),
    (n) => (['cpu', 'memory', 'disk'].includes(k) ? <Meter n={n} k={k} /> : val(n, k)),
  ]
  const project = ['所属项目', owners]
  const state = ['状态', (n) => levels[n.state], status]
  const expiry = [cat === '域名' ? '注册剩余' : '证书有效期', (n) => reading(n, 'days') ?? 99999, (n) => val(n, 'days')]
  const fields = {
    服务器与设备: [
      state,
      number('cpu'),
      number('memory'),
      number('disk'),
      ['收 / 发 MB/s', (n) => reading(n, 'rx'), (n) => (reading(n, 'rx') == null ? '—' : n.rx + ' / ' + n.tx)],
      ['关联项目', (n) => n.projects.length],
    ],
    容器与服务: [
      ['所在主机', (n) => service(s, n)],
      ['运行情况', result],
      number('cpu'),
      number('memory'),
      number('restarts'),
    ],
    域名: [['DNS 解析', (n) => fact(n, 'dns')], expiry, ['注册状态', (n) => due(n, s)], project, state],
    'SSL 证书': [expiry, ['主机名', (n) => fact(n, 'match')], ['证书链', (n) => fact(n, 'chain')], project, state],
    网站与接口: [
      ['最近响应', result],
      ['近 24 小时', (n) => reading(n, 'ms'), (n) => <Trend value={reading(n, 'ms')} />],
      ['内容验证', (n) => (!n.expected ? '未设置' : n.state === 'ok' ? '通过' : '未确认')],
      project,
      state,
    ],
    托管应用: [
      ['部署平台', (n) => n.provider],
      ['最近发布', (n) => n.released],
      ['部署状态', result],
      ['关联入口', (n) => resolve(s, n)],
      ['公网实测', (n) => (http(s, n) ? result(http(s, n)) : '未关联')],
    ],
    数据库与缓存: [
      ['健康检查', result],
      number('connections'),
      ['容量 / 已用', (n) => reading(n, 'size')],
      ['队列积压', (n) => reading(n, 'queue')],
      project,
      state,
    ],
    '任务与 AI': [
      ['来源', (n) => n.source],
      ['执行结果', (n) => reading(n, 'run')?.result || (n.state === 'ok' ? '无执行回执' : levels[n.state])],
      [
        '耗时',
        (n) => reading(n, 'run')?.duration,
        (n) => (n.run?.duration && n.state === 'ok' ? n.run.duration + ' 秒' : '—'),
      ],
      ['下一截止', (n) => n.run?.deadline],
      ['最终收件', receipt],
    ],
    外部探针: [
      ['检测目标', (n) => s.nodes.find((x) => x.id === n.target)?.name],
      ['控制台', (n) => result(s.nodes.find((x) => x.id === n.target) || {})],
      ['该地区', result],
      state,
    ],
  }
  const first = [
    '资源名称',
    (n) => n.name,
    (n) => {
      const I = icons[n.type] || icons.容器
      return (
        <>
          <I />
          <span>
            {n.name}
            <small>
              {!embedded && n.type + ' · '}
              {envLabel(n)}
              {n.type === '服务器' ? ' · ' + (n.group || '未分组') : ''}
            </small>
          </span>
        </>
      )
    },
  ]
  return [first, ...(fields[cat] || [embedded ? ['类型', (n) => n.type] : project, ['最近检查', result], state])]
}
export const sortRisk = (a, b) => (reading(a, 'days') ?? Infinity) - (reading(b, 'days') ?? Infinity)
const history = (n, k, hours) => {
  const v = reading(n, k)
  if (v == null) return
  const seed = (n.name.length + Object.keys(label).indexOf(k)) % 3
  const series = wave(v, seed, hours, 36).map((x, i) =>
    k === 'disk'
      ? +Math.max(0, v - ((35 - i) * hours) / 2000).toFixed(1)
      : k === 'memory'
        ? +(v + (x - v) * 0.33).toFixed(1)
        : x,
  )
  series[35] = v
  return series.map((x) =>
    ['memory', 'disk'].includes(k) || (k === 'cpu' && n.type === '服务器') ? Math.min(100, x) : x,
  )
}
function Performance({ n, keys }) {
  const { s, asset } = useStudio()
  const [range, set] = useState('24'),
    [cursor, pick] = useState(35),
    [key, choose] = useState(keys[0])
  const children = s.nodes.filter((a) => a.host === n.id && visible(a))
  const at = (a, k) => history(a, k, +range)?.[cursor]
  const sorted = children.slice().sort((a, b) => (at(b, key) ?? -1) - (at(a, key) ?? -1))
  return (
    <>
      <div className="sectionTitle compact">
        <h2>{n.type === '服务器' ? '主机性能' : '历史趋势'}</h2>
        <Select
          label="趋势范围"
          value={range}
          options={[
            { id: '1', name: '近 1 小时' },
            { id: '24', name: '近 24 小时' },
            { id: '168', name: '近 7 天' },
          ]}
          onChange={(v) => {
            set(v)
            pick(35)
          }}
        />
      </div>
      <div className={'metricPlots ' + (keys.length === 1 ? 'single' : '')}>
        {keys.map((k) => {
          const samples = history(n, k, +range)
          return (
            <section key={k}>
              <div className="spread">
                <h3>{label[k]}</h3>
                <b>{samples ? samples[cursor] + unit(k) : '暂无读数'}</b>
              </div>
              {samples ? (
                <>
                  <Trend
                    value={reading(n, k)}
                    samples={samples}
                    hours={+range}
                    large
                    unit={unit(k)}
                    cursor={cursor}
                    tap={pick}
                  />
                  <button
                    className="link"
                    onClick={() => {
                      pick(samples.indexOf(Math.max(...samples)))
                      if (k === 'cpu' || k === 'memory') choose(k)
                    }}
                  >
                    定位峰值 {Math.max(...samples)}
                    {unit(k)}
                  </button>
                </>
              ) : (
                <p>没有足够的有效采样。</p>
              )}
            </section>
          )
        })}
      </div>
      {keys.some((k) => reading(n, k) != null) && (
        <label className="scrub">
          对照时间 · {cursor === 35 ? '最近采样' : Math.round(((35 - cursor) * Number(range) * 60) / 35) + ' 分钟前'}
          <input
            type="range"
            aria-label="对照时间"
            min="0"
            max="35"
            value={cursor}
            onChange={(e) => pick(+e.target.value)}
          />
        </label>
      )}
      {n.type === '服务器' && (
        <>
          <div className="sectionTitle">
            <h2>同一时刻的服务</h2>
            <Select
              label="服务排行"
              value={key}
              options={[
                { id: 'cpu', name: 'CPU 占用' },
                { id: 'memory', name: '内存占用' },
              ]}
              onChange={choose}
            />
          </div>
          {sorted.map((a) => (
            <Line key={a.id} title={a.name} sub={a.type + ' · ' + levels[a.state]} onClick={() => asset(a)}>
              {at(a, key) == null ? '无采样' : at(a, key) + '%'}
            </Line>
          ))}
          {!children.length && <p>没有已关联服务，可在 Agent 详情查看发现范围。</p>}
          <small>容器 CPU 按单核计，可超过 100%。网卡收发包含内部通信。</small>
        </>
      )}
    </>
  )
}
function Evidence({ items }) {
  return (
    <div className="evidence">
      {items.map(([title, value]) => (
        <div key={title}>
          <small>{title}</small>
          <b>{value ?? '未检查'}</b>
        </div>
      ))}
    </div>
  )
}
function Job({ n }) {
  const { edit, change } = useStudio(),
    run = n.run || {}
  return (
    <>
      <Evidence
        items={[
          ['来源', n.source],
          ['执行周期', n.frequency],
          ['最近心跳', run.heartbeat || '未报告'],
          ['下一截止', run.deadline || '未报告'],
        ]}
      />
      <h2>最近一次执行</h2>
      <div className="stepsLog">
        {[
          ['任务开始', run.start],
          ['模型调用', run.model],
          ['工具执行', run.tool],
          ['执行结果', run.result],
          ['最终收件', run.receipt],
        ].map(([k, v]) => (
          <Line key={k} title={k}>
            <Status value={!v ? 'unknown' : v.includes('失败') ? 'down' : 'ok'}>{v || '未确认'}</Status>
          </Line>
        ))}
      </div>
      {edit && n.state === 'ok' && (
        <button
          className="link"
          onClick={() =>
            change('已切换示例回执', (d) => {
              const a = d.nodes.find((x) => x.id === n.id)
              a.run = { ...run, receipt: run.receipt ? undefined : '接收端已确认' }
              a.detail = a.run.receipt ? '接收端已确认' : '任务已完成 · 收件未确认'
            })
          }
        >
          {run.receipt ? '模拟缺少收件回执' : '模拟收到独立回执'}
        </button>
      )}
    </>
  )
}
export function Profile({ n }) {
  const { s, go, asset } = useStudio()
  if (!visible(n)) return null
  const policy = policyFor(s, n)
  const host = s.nodes.find((h) => h.id === n.host && visible(h))
  const sites = probeRows(s).filter((p) => p.target === n.id)
  const web = http(s, n)
  const adjacent = linked(s, n).filter((a) => a.type !== '服务器')
  switch (n.type) {
    case '服务器':
      return (
        <>
          <Evidence
            items={[
              ['Agent', n.revoked ? '已撤销' : n.state === 'ok' ? '在线' : levels[n.state]],
              ['版本', n.version || 'v1.6.0'],
              ['设备分组', n.group || '未分组'],
              ['关联项目', n.projects.length],
            ]}
          />
          <Performance n={n} keys={['cpu', 'memory', 'disk', 'rx', 'tx']} />
        </>
      )
    case '证书':
    case '域名':
      return (
        <>
          <Evidence
            items={
              n.type === '域名'
                ? [
                    ['公网解析', fact(n, 'dns')],
                    ['注册到期', val(n, 'days')],
                    ['提醒阈值', policy.domain],
                    ['注册状态', due(n, s)],
                  ]
                : [
                    ['证书有效期', val(n, 'days')],
                    ['信任链', fact(n, 'chain')],
                    ['主机名', fact(n, 'match')],
                    ['提醒阈值', policy.tls],
                  ]
            }
          />
          <p>
            {roles[n.type]} {due(n, s) === '临近到期' ? '请核实续期安排。' : ''}
          </p>
        </>
      )
    case '任务':
      return <Job n={n} />
    case '托管应用':
      return (
        <>
          <Evidence
            items={[
              ['最近部署', result(n)],
              ['发布时间', n.released],
              ['绑定入口', resolve(s, n)],
              ['公网响应', web ? result(web) : '未关联'],
            ]}
          />
          <p>
            {n.state === 'down' && web?.state === 'ok'
              ? '最近部署失败，公网入口仍可访问。仅凭这两项结果无法确认线上版本。'
              : roles[n.type]}
          </p>
          {web && (
            <Line title={web.name} sub="查看独立公网检测" onClick={() => asset(web)}>
              {status(web)}
            </Line>
          )}
        </>
      )
    case '容器':
    case '系统服务':
      return (
        <>
          <Evidence
            items={[
              ['实例状态', result(n)],
              ['所在主机', service(s, n)],
              ['重启次数', val(n, 'restarts')],
              ['环境', envLabel(n)],
            ]}
          />
          {host && (
            <Line title={host.name} sub="查看主机负载" onClick={() => asset(host)}>
              {status(host)}
            </Line>
          )}
          {n.type === '容器' && <Performance n={n} keys={['cpu', 'memory']} />}
        </>
      )
    case '数据库':
    case '缓存':
      return (
        <>
          <Evidence
            items={[
              [
                n.type === '缓存' ? 'PING' : n.provider === 'Supabase' && n.upstream ? '管理 API 健康' : '只读查询',
                result(n),
              ],
              ['连接数', val(n, 'connections')],
              ['已用容量', reading(n, 'size')],
              ['检查耗时', val(n, 'ms')],
            ]}
          />
          {n.provider === 'Supabase' && n.upstream ? (
            <p>项目引用 {n.ref} · 仅检查平台服务健康。未授权公开 API 或 SQL 直连。</p>
          ) : (
            n.provider === 'Supabase' && (
              <Line title="公开接口" sub="公开接口和数据库连接独立核验">
                Auth {fact(n, 'auth')} · REST {fact(n, 'rest')}
              </Line>
            )
          )}
          {n.type === '缓存' && (
            <Line title="队列积压" sub={'最久等待 · ' + fact(n, 'oldest')}>
              {val(n, 'queue')}
            </Line>
          )}
          <h3>依赖检查</h3>
          <p>
            {n.projects.length} 个关联项目 · {adjacent.length} 个相邻服务 ·{' '}
            {adjacent.filter((a) => a.state === 'down').length} 个检查异常。相邻服务异常不能直接判定为{n.type}故障。
          </p>
          {adjacent.map((a) => (
            <Line key={a.id} title={a.name} sub={a.type + ' · ' + result(a)} onClick={() => asset(a)}>
              {status(a)}
            </Line>
          ))}
          <Performance n={n} keys={['ms']} />
        </>
      )
    default:
      return (
        <>
          <Evidence
            items={[
              ['公网检查', result(n)],
              ['内容断言', !n.expected ? '未设置' : n.state === 'ok' ? '通过' : '未确认'],
              ['慢响应阈值', policy.latency],
              ['外部测点', sites.length],
            ]}
          />
          <Performance n={n} keys={['ms']} />
          <h3>不同位置的结果</h3>
          <Line title="控制台" sub="公网直连">
            {result(n)}
          </Line>
          {sites.map((p) => (
            <Line key={p.id} title={p.name} onClick={() => go('probes', p.id)}>
              {result(p)}
            </Line>
          ))}
          {!sites.length && <p>尚未绑定独立探针，无法比较地区差异。</p>}
        </>
      )
  }
}
