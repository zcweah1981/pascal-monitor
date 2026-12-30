import React, { useEffect, useState } from 'react'
import { Copy, Plus } from '@phosphor-icons/react'
import { Table } from './Discovery.jsx'
import { describe, kinds } from './discovery.js'
import { when } from './Monitor.jsx'
import { installCommand, probeScope, remoteOrigin } from './install.js'
import { compareChecks, localCheck } from './vantage.js'

const states = { online: '在线', offline: '离线', paired: '等待心跳', pending: '待配对' }
const readiness = { ready: '就绪', unready: '就绪检查未通过', unreachable: '无法访问' }
const matches = (items, q) => items.join(' ').toLowerCase().includes(q.trim().toLowerCase())
const control = (p) => (p.State === 'online' ? readiness[p.Control] || '待检查' : '未知')

const scope = n => n.name.includes('/') ? n.protocol + '://' + n.name : n.name

function Register({ catalog, submit, busy, error, close }) {
  const [name, change] = useState('')
  const [location, edit] = useState('')
  const [query, search] = useState('')
  const [selected, pick] = useState([])
  const options = catalog.resources.filter(
    (n) => !n.public?.options?.port && n.public?.options?.method!=='HEAD' && n.checks.some((c) => ['http', 'tls', 'dns'].includes(c.kind)) && probeScope(scope(n)),
  )
  const values = (n) => [
    scope(n),
    kinds[n.kind],
    n.host,
    n.projects.join('、'),
    selected.includes(n.key) ? '已选' : '选择',
  ]
  const chosen = options.filter((n) => selected.includes(n.key))
  return (
    <section className="fields devicePanel">
      <h2>添加外部探针</h2>
      <small>在不同网络的 Linux 主机上使用普通用户运行。带路径的网址按协议、域名和路径精确授权，仅检查可用性。内容断言由控制台执行。</small>
      <label>
        探针标识
        <input
          placeholder="例如 east-01"
          maxLength={128}
          value={name}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <label>
        位置或网络
        <input
          placeholder="例如 华东电信"
          maxLength={48}
          value={location}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <label>
        检查目标 · 已选 {chosen.length} / 16
        <input placeholder="搜索域名、主机或项目" value={query} onChange={(e) => search(e.target.value)} />
      </label>
      {options.length ? (
        <Table
          key={query}
          columns={['目标', '类型', '主机', '项目', '授权']}
          items={options.filter((n) => matches(values(n), query))}
          values={values}
          renderLast={(n) => (
            <button
              aria-pressed={selected.includes(n.key)}
              disabled={chosen.length >= 16 && !selected.includes(n.key)}
              onClick={() =>
                pick(selected.includes(n.key) ? selected.filter((k) => k !== n.key) : [...selected, n.key])
              }
            >
              {selected.includes(n.key) ? '取消选择' : '选择'}
            </button>
          )}
        />
      ) : (
        <p>请先从资源发现中确认并监控公网入口。</p>
      )}
      <small>
        探针标识使用英文字母、数字、点、横线和下划线，以字母或数字开头。每个工作空间最多 16 个探针。
      </small>
      {error && (
        <span className="red" role="alert">
          {error}
        </span>
      )}
      <div className="row">
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={
            busy || !chosen.length || !location.trim() || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)
          }
          onClick={() =>
            submit(
              'probe-invite',
              {
                host: name,
                title: location.trim(),
                resources: chosen.map((n) => n.key),
                generation: catalog.generation,
              },
              [...new Set(chosen.map(scope))],
            )
          }
        >
          生成探针配对码
        </button>
      </div>
    </section>
  )
}

function InstallProbe({ item, current, close }) {
  const [hashes, set] = useState(null)
  const [resident, enable] = useState(false)
  const [info, notify] = useState('')
  useEffect(() => {
    fetch('/downloads/agents.json', { cache: 'no-store' })
      .then((r) => r.json())
      .then(set)
      .catch(() => set({}))
  }, [])
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text)
      notify('已复制')
    } catch {
      notify('请手动复制')
    }
  }
  const command = installCommand({
    mode: 'probe',
    domains: item.domains,
    origin: location.origin,
    host: item.host,
    hashes,
    resident,
  })
  const paired = current && current.State !== 'pending'
  return (
    <div className="fields installWizard">
      <h2>{paired ? '探针已配对' : '安装独立探针'}</h2>
      <strong>
        {item.host} · {item.domains.join('、')}
      </strong>
      {!paired && (
        <>
          <label>
            运行方式
            <select
              value={resident ? 'user' : 'once'}
              onChange={(e) => {
                enable(e.target.value === 'user')
                notify('')
              }}
            >
              <option value="once">普通用户前台运行</option>
              <option value="user">普通用户常驻运行</option>
            </select>
          </label>
          <small>在异地 Linux 主机使用 Bash，需 curl 和 sha256sum。请使用本次生成的命令，旧版探针不检查非根路径。</small>
          {resident && <small>需 systemd 用户服务。开机启动取决于该用户是否启用 linger。</small>}
          {command ? (
            <>
              <pre>{command}</pre>
              <button className="border" onClick={() => copy(command)}>
                <Copy />
                复制探针安装命令
              </button>
            </>
          ) : (
            <small>{!remoteOrigin(location.origin) ? '跨主机安装请从探针可访问且证书受信任的 HTTPS 地址登录。' : hashes ? '缺少可用的 Linux 安装包' : '正在校验安装包信息…'}</small>
          )}
          <small>终端提示时输入，签发后 5 分钟有效。关闭后无法再次查看。</small>
          <code>{item.code}</code>
          <button onClick={() => copy(item.code)}>
            <Copy />
            复制探针配对码
          </button>
          {info && <small role="status">{info}</small>}
        </>
      )}
      <button className="primary" onClick={close}>
        返回探针列表
      </button>
    </div>
  )
}

export function Probes({ catalog, data, request, query, go, Modal, reload }) {
  const [dialog, show] = useState(null)
  const [filter, choose] = useState('')
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const probes = catalog.probes || []
  const edit = data.Role !== 'viewer'
  const open = (item) => {
    warn('')
    show(item)
  }
  const close = () => {
    if (!busy) open(null)
  }
  async function submit(action, body, domains) {
    if (busy) return
    lock(true)
    warn('')
    try {
      const r = await request(action, { space: data.Space, ...body })
      open(r.Code ? { host: body.host, domains, code: r.Code } : null)
      reload()
    } catch (e) {
      warn(e.status === 409 ? '标识已存在、名额已满或目标已变化，请刷新核对。' : e.message)
    } finally {
      lock(false)
    }
  }
  const fields = (p) => [
    p.Host,
    states[p.State],
    p.Title,
    p.Targets.length,
    when(p.Heartbeat),
    control(p),
    edit ? '撤销' : '查看',
  ]
  const results = catalog.resources.flatMap((node) =>
    (node.vantages || []).filter((v) => !filter || filter === v.Host).map((v) => ({ node, v })),
  )
  const row = ({ node, v }) => [
    scope(node),
    kinds[node.kind],
    node.host,
    v.Title + ' · ' + v.Host,
    localCheck(node)?.Text || describe(node),
    v.Latest?.Text || (v.State === 'online' && node.name.includes('/') ? '路径待验证，请核对探针版本与授权' : states[v.State]),
    when(v.Latest?.At),
    compareChecks(node) || '检查已停用',
  ]
  const selected = probes.find((p) => p.Host === filter)
  return (
    <section className="scanPage">
      <div className="between">
        <h2>探针节点 · {probes.length}</h2>
        {edit && (
          <button className="primary" onClick={() => open({ add: true })}>
            <Plus />
            添加外部探针
          </button>
        )}
      </div>
      <p>探针从其他网络直连已授权的公网目标，同时检查控制台是否就绪。连续 90 秒没有心跳记为离线。</p>
      {probes.length ? (
        <Table
          key={query}
          columns={['探针标识', '状态', '位置或网络', '检查数', '最近心跳', '控制台', '操作']}
          items={probes.filter((p) => matches(fields(p), query))}
          values={fields}
          select={(p) => choose(p.Host)}
          renderLast={(p) =>
            edit ? (
              <button onClick={() => open({ revoke: p.Host, target: p.ID })}>撤销</button>
            ) : (
              <button onClick={() => choose(p.Host)}>查看</button>
            )
          }
        />
      ) : (
        <div className="empty">
          <h3>尚未接入独立探针</h3>
          <p>当前缺少其他网络的独立对照。先通过网址接入或 VPS 发现确认公网目标，再从另一网络接入探针。</p>
        </div>
      )}
      {!!probes.length && (
        <>
          <div className="between scanGroups">
            <h2>多点对照</h2>
            <select
              aria-label="筛选探针"
              value={selected?.Host || ''}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">全部探针</option>
              {probes.map((p) => (
                <option key={p.Host} value={p.Host}>
                  {p.Title} · {p.Host}
                </option>
              ))}
            </select>
          </div>
          {selected && !!selected.Recovered && (
            <p>
              上次与控制台恢复通信 {when(selected.Recovered)} · 间隔约 {selected.Gap} 秒
            </p>
          )}
          <small>
            点击目标查看读数历史。仅对照同一检查周期内、相差不超过 5
            分钟的有效结果。路径差异需要结合其他网络和内部指标核对。
          </small>
          <Table
            key={query + filter}
            columns={[
              '目标',
              '类型',
              '来源主机',
              '探针',
              '控制台检查',
              '外部检查',
              '外部采样时间',
              '综合判断',
            ]}
            items={results.filter((r) => (!filter || selected) && matches(row(r), query))}
            values={row}
            select={({ node }) => go('resources', node.key)}
          />
        </>
      )}
      {dialog && edit && (
        <Modal close={close}>
          {dialog.add ? (
            <Register {...{ catalog, submit, busy, error, close }} />
          ) : dialog.code ? (
            <InstallProbe item={dialog} current={probes.find((p) => p.Host === dialog.host)} close={close} />
          ) : (
            <div className="fields">
              <h2>撤销探针 · {dialog.revoke}</h2>
              <p>配对码和凭据将立即失效，停止分发检查并关闭此探针的活动告警。原有主机和控制台检查不变。</p>
              <small>
                前台进程可用 Ctrl+C 停止。常驻模式请在探针机执行 systemctl --user disable --now pascal-probe-
                {dialog.revoke}.service。
              </small>
              {error && (
                <span className="red" role="alert">
                  {error}
                </span>
              )}
              <div className="row">
                <button onClick={close}>取消</button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    submit('probe-revoke', { host: dialog.revoke, target: dialog.target }).then(() =>
                      choose(''),
                    )
                  }
                >
                  确认撤销探针
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </section>
  )
}
