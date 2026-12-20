import React, { useState, useEffect, useRef } from 'react'
import { HardDrives, ArrowsClockwise } from '@phosphor-icons/react'
import { useTable } from '../prototype/Table.jsx'
import { Trend } from './Monitor.jsx'

const names = {
  restart: '重启容器',
  upgrade: '升级 Compose 服务',
  rollback: '回退 Compose 服务',
  backup: '备份目录',
  restore: '隔离恢复',
  agent: '升级 Agent',
}
const states = {
  queued: '等待预检',
  checking: '分析影响中',
  preview: '等待确认',
  approved: '等待设备领取',
  running: '执行中',
  completed: '已完成',
  unchanged: '无需变更',
  cancelled: '已取消',
  expired: '已过期',
  failed: '失败',
  uncertain: '结果待核对',
  rejected: '已拒绝',
}
const notice = {
  restart: '仅重启指定实例，连接会短暂中断。',
  upgrade: '仅重建指定服务，会同时应用该服务的其他 Compose 配置变化。',
  rollback: '只回退镜像。不会还原卷、数据库或源 Compose 文件。',
  backup: '只读源目录，归档保存在主机。请先确保源文件一致、磁盘空间充足。',
  restore: '解包到新的隔离目录，原目录保持不变。',
  agent: '将重启采集服务。首次上报失败时尝试恢复原版本。',
}
const reasons = {
  stale_confirmation: '目标或影响范围已变化，请重新预览',
  package_failed: '安装包校验或下载失败',
  previous_restored: '启动失败，已恢复旧版',
  invalid_archive: '归档不匹配或已损坏',
  require_pinned_image: '请在主机固定镜像摘要',
  interrupted: '执行中断，请检查主机审计',
}
const active = ['queued', 'checking', 'preview', 'approved', 'running']
const short = (s) => s?.slice(0, 12) || '—'
const bytes = (n) =>
  n == null
    ? '—'
    : n < 1024
      ? n + ' B'
      : n < 1048576
        ? (n / 1024).toFixed(1) + ' KiB'
        : n < 1073741824
          ? (n / 1048576).toFixed(1) + ' MiB'
          : (n / 1073741824).toFixed(2) + ' GiB'
const used = (c) => (c?.totalBytes ? bytes(c.totalBytes - c.availableBytes) + ' / ' + bytes(c.totalBytes) : '—')
const duration = (n) =>
  n == null
    ? '—'
    : Math.floor(n / 86400) +
      ' 天 ' +
      Math.floor((n % 86400) / 3600) +
      ' 小时 ' +
      Math.floor((n % 3600) / 60) +
      ' 分 ' +
      (n % 60) +
      ' 秒'
const label = (t) => names[t.Action] + ' · ' + (t.Action === 'agent' ? short(t.Target) : t.Target)
const columns = ['时间', '操作与目标', '发起人', '状态']
function Result({ item, date }) {
  const r = item.Result || {},
    i = r.impact || {}
  return (
    <section className="taskSummary">
      <strong>
        {label(item)} · {states[item.Status]}
      </strong>
      <small>
        {date(item.Created)} · {item.Actor} · {short(item.ID)}
      </small>
      {item.Status === 'preview' && (
        <>
          <b>操作影响</b>
          <span>{notice[item.Action]}</span>
          <small>请在 {date(item.Expires)} 前确认</small>
        </>
      )}
      {i.project && (
        <span>
          项目与服务　{i.project} / {i.service}
        </span>
      )}
      {i.projects?.length > 0 && <span>关联项目　{i.projects.join('、')}</span>}
      {i.dependencies?.length > 0 && <span>依赖服务　{i.dependencies.join('、')}</span>}
      {i.dependents?.length > 0 && <span>可能中断的调用方　{i.dependents.join('、')}</span>}
      {i.routes && <span>关联网站　{i.sites?.join('、') || '无可确认的关联，仍需核对影响'}</span>}
      {r.container && (
        <span>
          实例　{short(r.container)} · {r.state}
        </span>
      )}
      {r.image && <span>当前记录　{r.image}</span>}
      {r.desired && <span>目标版本　{r.desired}</span>}
      {r.digest && <span>归档 SHA-256　{r.digest}</span>}
      {r.files != null && (
        <span>
          {r.files} 个文件 · {bytes(r.bytes || 0)}
        </span>
      )}
      {r.output && <span>恢复目录　{r.output}</span>}
      {r.rollbackReady && <span>已记录回退点</span>}
      {r.reconcileCompose && <span>请在下次发布前核对源 Compose 镜像版本。</span>}
      {r.reason && <span className="red">{reasons[r.reason] || '主机返回 · ' + r.reason}</span>}
      {item.Status === 'uncertain' && <strong className="red">操作可能已生效。核对主机审计前请勿重试。</strong>}
    </section>
  )
}

export function Device({ host, space, request, date }) {
  const [data, set] = useState(null),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [tab, show] = useState(0)
  const [version, manifest] = useState({}),
    [path, savePath] = useState('')
  const [choice, select] = useState(''),
    [digest, setDigest] = useState(''),
    [selected, pick] = useState(''),
    [query, search] = useState(''),
    [filter, limit] = useState('')
  const seq = useRef(0)
  async function refresh() {
    const id = ++seq.current
    try {
      const result = await request('device', { space, host })
      if (id === seq.current) set(result)
    } catch (e) {
      if (id === seq.current) {
        warn(e.message)
        set(null)
      }
    }
  }
  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 3000)
    fetch('/downloads/agents.json', { cache: 'no-store' })
      .then((r) => r.json())
      .then(manifest)
      .catch(() => manifest({}))
    crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(host))
      .then((b) =>
        savePath(
          '/opt/pascal-' +
            Array.from(new Uint8Array(b).slice(0, 8), (x) => x.toString(16).padStart(2, '0')).join('') +
            '-tasks.json',
        ),
      )
    return () => {
      clearInterval(timer)
      seq.current++
    }
  }, [space, host])
  async function act(op, body) {
    wait(true)
    warn('')
    try {
      await request(op, { space, host, ...body })
      pick('')
    } catch (e) {
      warn(e.message)
    } finally {
      await refresh()
      wait(false)
    }
  }
  const d = data?.Detail || {},
    h = d.Health,
    latest = version[h?.Arch],
    online = d.Heartbeat && Date.now() / 1000 - d.Heartbeat < 90
  const fresh = online && Date.now() / 1000 - d.Seen < Math.max(90, d.Interval * 2)
  const history = d.History || [],
    current = history.find((t) => active.includes(t.Status)),
    focus = current || history[0]
  const options = (d.Choices || [])
    .filter((t) => t.Action !== 'agent' || (t.Target === latest && t.Target !== h?.Version))
    .sort((a, b) => label(a).localeCompare(label(b), 'zh'))
  const item = options.find((t) => t.Action + ':' + t.Target === choice) || options[0]
  const values = (t) => [date(t.Created), label(t), t.Actor, states[t.Status]]
  const rows = history.filter(
    (t) =>
      (!filter || t.Status === filter) && values(t).join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const table = useTable(rows, columns, values, query + '|' + filter)
  const edit = data && data.Role !== 'viewer'
  const stats = [
    ['CPU 使用率', h?.Metrics.cpuPercent == null ? '—' : h.Metrics.cpuPercent.toFixed(1) + '%'],
    ['内存 · 已用 / 总量', used(h?.Metrics.memory)],
    ['根分区 · 已用 / 总量', used(h?.Metrics.root)],
    ['网络累计 · 接收 / 发送', bytes(h?.RX) + ' / ' + bytes(h?.TX)],
    ['主机运行时间', duration(h?.Metrics.uptimeSeconds)],
    ['Agent 运行时间', duration(h?.Seconds)],
    ['Agent 单核 CPU', h?.Process ? h.Process.CPU.toFixed(3) + '%' : '—'],
    ['Agent 驻留内存', h?.Process ? bytes(h.Process.RSS) : '—'],
  ]
  return (
    <div className="fields devicePanel">
      <h2>
        <HardDrives /> {host}
      </h2>
      <div className="tabs">
        {['设备详情', ...(edit ? ['远程任务', '任务记录'] : [])].map((x, i) => (
          <button
            key={x}
            className={tab === i ? 'chosen' : ''}
            onClick={() => {
              show(i)
              warn('')
            }}
          >
            {x}
          </button>
        ))}
      </div>
      {error && (
        <div role="alert" className="red">
          {error}
        </div>
      )}
      {!tab && data && (
        <>
          <div className="between">
            <small>{fresh ? '最近采样 ' + date(d.Seen) : '暂无最新采样，请检查设备连接及 Agent 版本'}</small>
            <button aria-label="刷新详情" onClick={refresh}>
              <ArrowsClockwise />
            </button>
          </div>
          <div className="deviceStats">
            {stats.map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <b>{fresh ? v : '—'}</b>
              </div>
            ))}
          </div>
          {d.Cost ? (
            <section className="trendPanel">
              <b>近 24 小时 · Agent 主进程开销</b>
              <span>
                单核 CPU 加权平均 {d.Cost.CPU.toFixed(3)}%　平均驻留 {bytes(d.Cost.MeanRSS)}　采样峰值{' '}
                {bytes(d.Cost.PeakRSS)}
              </span>
              <small>
                {d.Cost.Count} 个样本 · 累计观测 {duration(Math.round(d.Cost.Span))} · 不含独立读取与维护进程
              </small>
            </section>
          ) : (
            <small>暂无进程开销样本，请等待支持该指标的 Agent 完成两次上报。</small>
          )}
          <strong>Agent 版本 · {h?.Arch || '未知'}</strong>
          <span>
            运行版本 {short(h?.Version)}　发布版本 {short(latest)}　
            {latest && h?.Version && (latest === h.Version ? '已是当前版本' : '版本不同')}
          </span>
          {latest && (
            <details>
              <summary>发布包 SHA-256</summary>
              {latest}
            </details>
          )}
          <small>
            最后心跳 {date(d.Heartbeat)}　指标约每 {d.Interval} 秒更新
          </small>
          <Trend resource={{ key: host + '/host' }} request={request} space={space} />
          {edit && <small>未授权远程升级时，可在「管理 Agent」获取主机升级命令。</small>}
        </>
      )}
      {tab === 1 && edit && (
        <>
          {!current &&
            (options.length ? (
              <>
                <label>
                  已授权操作与目标
                  <select
                    value={item.Action + ':' + item.Target}
                    onChange={(e) => {
                      select(e.target.value)
                      setDigest('')
                    }}
                  >
                    {options.map((t) => (
                      <option key={label(t)} value={t.Action + ':' + t.Target}>
                        {label(t)}
                      </option>
                    ))}
                  </select>
                </label>
                {item.Action === 'restore' && (
                  <label>
                    备份摘要 SHA-256
                    <input list="archives" value={digest} onChange={(e) => setDigest(e.target.value.trim())} />
                    <datalist id="archives">
                      {history
                        .filter(
                          (t) => t.Action === 'backup' && t.Target === item.Target && t.Status === 'completed',
                        )
                        .map((t) => (
                          <option key={t.ID} value={t.Result.digest}>
                            {date(t.Created)}
                          </option>
                        ))}
                    </datalist>
                  </label>
                )}
                <button
                  className="primary"
                  disabled={!online || busy || (item.Action === 'restore' && !/^[0-9a-f]{64}$/.test(digest))}
                  onClick={() =>
                    act('task-preview', {
                      operation: item.Action,
                      target: item.Target,
                      digest: item.Action === 'restore' ? digest : '',
                    })
                  }
                >
                  预览操作影响
                </button>
              </>
            ) : (
              <small>暂无可用操作。请检查主机授权、版本和维护服务连接。</small>
            ))}
          {focus && <Result item={focus} date={date} />}
          {current && (
            <div className="row">
              {current.Status !== 'running' && (
                <button disabled={busy} onClick={() => act('task-cancel', { jobId: current.ID })}>
                  取消任务
                </button>
              )}
              {current.Status === 'preview' && current.Actor === data.User && (
                <button
                  className="primary"
                  disabled={busy || !online}
                  onClick={() => act('task-confirm', { jobId: current.ID })}
                >
                  确认执行
                </button>
              )}
            </div>
          )}
          <details>
            <summary>如何授权远程维护</summary>
            <p>
              仅限新版快捷安装。在主机按维护文档配置专属策略文件，属主 root，权限 0600。只开放允许的对象，升级
              Agent 需单独填入已核对的发布包摘要。
            </p>
            <p>{path}</p>
            <p>在「管理 Agent」选择「启用已授权的远程任务」，复制命令到主机执行。关闭维护不影响采集。</p>
          </details>
        </>
      )}
      {tab === 2 && edit && (
        <>
          <div className="taskFilters">
            <input placeholder="搜索最近 100 条任务" value={query} onChange={(e) => search(e.target.value)} />
            <select aria-label="任务状态" value={filter} onChange={(e) => limit(e.target.value)}>
              <option value="">全部状态</option>
              {Object.entries(states).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          {table.sortMenu}
          <div className="records">
            <table>
              <thead>
                <tr>{table.headers}</tr>
              </thead>
              <tbody>
                {table.items.map((t) => (
                  <tr key={t.ID}>
                    {values(t).map((v, i) => (
                      <td data-field={columns[i]} key={i}>
                        {i === 1 ? <button onClick={() => pick(t.ID)}>{v}</button> : v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {table.pager}
          {!rows.length && <small>没有匹配的任务</small>}
          {history
            .filter((t) => t.ID === selected)
            .map((t) => (
              <Result key={t.ID} item={t} date={date} />
            ))}
        </>
      )}
    </div>
  )
}
