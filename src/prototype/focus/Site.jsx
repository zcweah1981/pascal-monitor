import { Scale, Hint, metrics, grade } from './Performance'
import React from 'react'
import {
  CaretDown,
  CheckCircle,
  WarningCircle,
  ArrowRight,
  TreeStructure,
} from '@phosphor-icons/react'
import { kinds } from './model'

const terms = {
  注册商: '办理域名注册、续费和转移的服务商。域名续费与证书续签分开办理。',
  DNS服务商: '负责把域名解析到站点入口，可能与注册商不同。',
  记录类型: 'A 记录指向 IPv4 地址，CNAME 记录指向另一个域名。',
  解析目标: '访问该域名时，解析得到的地址或别名。',
  证书类型: 'DV 表示签发时验证了域名控制权。',
  连接池: '已使用的数据库连接数与连接上限。持续接近上限时，新请求可能需要等待。',
  健康路径: '用于检查服务能否响应的地址，不验证业务结果。',
  监听端口: '服务接收请求的端口号。',
  上游: '代理将请求转发到的服务和端口。',
  容器端口: '容器内部提供服务的端口，未必可从公网访问。',
}
function Fields({ fields, all = false }) {
  return (
    <dl className="properties">
      {Object.entries(fields)
        .slice(0, all ? undefined : 4)
        .map(([title, value]) => (
          <div key={title}>
            <dt>
              {title}
              {terms[title] && <Hint text={terms[title]} />}
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  )
}
function Readings({ n, waiting, problem }) {
  return metrics(n, waiting, problem(n)).map((m) => (
    <div className="reading" key={m.id}>
      <div className="line">
        <b>{m.label}</b>
        <Hint text={m.help} />
      </div>
      <Scale m={m} />
    </div>
  ))
}
export function State({ n, waiting, problem }) {
  const [m] = metrics(n, waiting, problem(n)).sort((a, b) => b.rank - a.rank)
  if (m) return <Scale m={m} compact name />
  if (n.unavailable) return <small>同步暂停</small>
  if (waiting || n.checking) return <small>首次检查中</small>
  return problem(n) ? (
    <strong className="risk">
      <WarningCircle weight="fill" />
      连接超时
    </strong>
  ) : (
    <strong className="ok">
      <CheckCircle weight="fill" />
      {n.value}
    </strong>
  )
}
function MapLines() {
  const svg = React.useRef(null)
  const [links, draw] = React.useState([])
  React.useLayoutEffect(() => {
    const tree = svg.current.parentElement
    const observer = new ResizeObserver(() => {
      const frame = tree.getBoundingClientRect()
      const edges = []
      for (const fork of tree.querySelectorAll('.fork')) {
        const source = fork.previousElementSibling
        const start = source.getBoundingClientRect()
        const selected = tree.querySelector('.mapNode[aria-pressed=true]')
        const lane = selected?.closest('.mapLane')
        const x = start.right - frame.left,
          y = start.top - frame.top + start.height / 2
        for (const node of fork.querySelectorAll(':scope > div > .mapNode')) {
          const end = node.getBoundingClientRect()
          const u = end.left - frame.left,
            v = end.top - frame.top + end.height / 2
          const bend = (u - x) * 0.55
          edges.push({
            tone: lane && !lane.contains(node) ? 'mutedLink' : node.dataset.tone,
            d: `M ${x} ${y} C ${x + bend} ${y}, ${u - bend} ${v}, ${u} ${v}`,
          })
        }
      }
      draw(edges)
    })
    observer.observe(tree)
    tree.querySelectorAll('.mapNode').forEach((n) => observer.observe(n))
    return () => observer.disconnect()
  }, [])
  return (
    <svg className="mapLines" ref={svg} aria-hidden="true">
      {links.map(({ tone, d }, i) => (
        <g key={i} className={tone}>
          <path d={d} />
          {tone === 'ok' && (
            <path
              d={d}
              className="pulse"
              pathLength="100"
              style={{ animationDelay: -i * 0.43 + 's' }}
            />
          )}
        </g>
      ))}
    </svg>
  )
}
export function Site({
  list,
  preview,
  table,
  enter,
  owners,
  problem,
  waiting,
  inspect,
  target,
  entry,
}) {
  const [picked, pick] = React.useState(null)
  const panel = React.useRef(null)
  React.useLayoutEffect(() => {
    if (picked) panel.current?.scrollIntoView({ block: 'nearest' })
  }, [picked])
  const selected = React.useRef(null)
  React.useLayoutEffect(() => {
    if (selected.current) {
      selected.current.open = true
      selected.current.querySelector('summary').focus({ preventScroll: true })
      selected.current.scrollIntoView({ block: 'center' })
    }
  }, [target?.type, target?.name])
  const domain = entry?.parent || list.find((n) => n.type === '域名')
  const platforms = list.filter(
    (n) => ['服务器', '云平台'].includes(n.type) || (!n.parent && n.type !== '域名'),
  )
  function row(n) {
    const Icon = kinds[n.type][0]
    const label = n.type === '服务器' ? 'VPS' : n.type === '云平台' ? '托管' : n.type
    return (
      <details
        onToggle={(e) => {
          if (e.currentTarget.open && selected.current !== e.currentTarget) inspect(1, n)
        }}
        name="resource-details"
        ref={target?.type === n.type && target.name === n.name ? selected : null}
        className={'assetRow ' + (problem(n) ? 'alert' : '')}
        key={n.type + n.name}
      >
        <summary>
          <Icon weight="duotone" />
          <b>{n.name}</b>
          <small>
            {label}
            {n.shared ? ' · 共享' : ''}
          </small>
          <State {...{ n, problem, waiting }} />
          <CaretDown />
        </summary>
        <section>
          <Fields fields={n.fields} />
          <Readings {...{ n, waiting, problem }} />
          {n.shared && <p>共同使用 · {owners.map((q) => q.name).join('、')}</p>}
          {problem(n) && <p className="risk">连续三次查询超时。实例在线，但应用读写可能受影响。</p>}
          <div className="line">
            <button className="plain" onClick={() => enter(n)}>
              进入{n.type}详情
              <ArrowRight />
            </button>
            {metrics(n, waiting, problem(n)).length > 0 && (
              <button className="plain" onClick={() => inspect(2, n)}>
                查看性能趋势
                <ArrowRight />
              </button>
            )}
          </div>
        </section>
      </details>
    )
  }
  if (table) return <div className="assetTable">{list.map(row)}</div>
  const current = list.find(
    (n) => n.type === (target || picked)?.type && n.name === (target || picked).name,
  )
  const readings = current ? metrics(current, waiting, problem(current)) : []
  function node(n) {
    const Icon = kinds[n.type][0]
    const [m] = metrics(n, waiting, problem(n)).sort((a, b) => b.rank - a.rank)
    const rank = waiting || n.checking || n.unavailable ? -1 : problem(n) ? 2 : (m?.rank ?? 0)
    const tone = ['ok', 'risk', 'critical'][rank] || 'pending'
    const status =
      n.peak && rank >= 0
        ? grade(n)
        : preview
          ? n.existing
            ? '已纳入'
            : '候选'
          : waiting || n.checking
            ? '待检查'
            : ['正常', '需关注', '异常'][rank] || '未知'
    return (
      <button
        key={n.type + n.name}
        className={'mapNode ' + tone}
        data-tone={tone}
        aria-pressed={current === n}
        onClick={() => {
          pick(n)
          if (!preview) inspect(0, n)
        }}
      >
        <Icon weight="duotone" />
        <span>
          <small>
            {n.type === '服务器' ? 'VPS' : n.type === '云平台' ? '托管平台' : n.type}
            {n.shared ? ' · 共享' : ''}
          </small>
          <b>
            {n.peak
              ? n.redirect
                ? '跳转访问'
                : '直接访问'
              : entry?.peak && n.type === '证书'
                ? 'HTTPS'
                : n.name}
          </b>
        </span>
        <strong>{status}</strong>
        <span className="mapTip" role="tooltip">
          {preview ? (
            <small>{n.existing ? '已纳入原项目' : '尚未开始监控'}</small>
          ) : (
            <State {...{ n, waiting, problem }} />
          )}
          <small>点击查看节点概况</small>
        </span>
      </button>
    )
  }
  return (
    <section className="siteMap">
      <div className="row">
        <h3>
          <TreeStructure />
          站点拓扑
        </h3>
        <small>
          {preview ? '点击节点查看概况 · 确认后开始检查' : '悬停看读数 · 点击看下方概况'}
        </small>
      </div>
      {entry?.peak && <small>连线表示部署与关联，流动表示节点检查正常，不代表实际请求流量。</small>}
      <div className="mapScroll" key={domain?.name}>
        <div className="mapTree">
          <MapLines
            key={
              (current?.type || '') +
              current?.name +
              (waiting ? 'pending' : list.some(problem) ? 'issue' : 'ready')
            }
          />
          <div className="mapEntry">
            {domain ? (
              list
                .filter((n) => n === domain || (n.parent === domain && !platforms.includes(n)))
                .map(node)
            ) : (
              <p>尚未关联域名</p>
            )}
          </div>
          <div className={domain && platforms.length ? 'fork' : ''}>
            {platforms.map((n) => {
              const services = list.filter((child) => child.parent === n)
              return (
                <div key={n.name} className="mapLane">
                  {node(n)}
                  {services.length > 0 && (
                    <div className="fork">
                      {services.map((child) => (
                        <div key={child.type + child.name}>{node(child)}</div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
            {!platforms.length && <p>尚未发现部署位置</p>}
          </div>
        </div>
      </div>
      {current && (
        <section className="nodeInfo" ref={panel} aria-live="polite">
          <div className="row">
            <h3>
              {current.name}
              <small>
                {current.type}
                {current.shared ? ' · 共享' : ''}
              </small>
            </h3>
            {!preview && (
              <div className="line">
                <button className="plain" onClick={() => inspect(1, current)}>
                  资源明细
                  <ArrowRight />
                </button>
                <button className="plain" onClick={() => inspect(3, current)}>
                  事件记录
                  <ArrowRight />
                </button>
                {readings.length > 0 && (
                  <button className="plain" onClick={() => inspect(2, current)}>
                    性能趋势
                    <ArrowRight />
                  </button>
                )}
              </div>
            )}
          </div>
          <p>
            {current.peak
              ? '可访问 · ' + grade(current) + '。未启用耗时告警。'
              : kinds[current.type][1]}
            {current.shared && '共同使用 · ' + owners.map((q) => q.name).join('、')}
          </p>
          {problem(current) && <b className="critical">连续三次连接超时，应用读写可能受影响。</b>}
          {!preview && (
            <div className="nodeStats">
              {readings.length ? (
                readings.map((m) => <Scale m={m} compact name key={m.id} />)
              ) : (
                <State n={current} problem={problem} waiting={waiting} />
              )}
              {readings.length < 2 && (
                <Fields fields={Object.fromEntries(Object.entries(current.fields).slice(0, 2))} />
              )}
            </div>
          )}
        </section>
      )}
    </section>
  )
}
export function Asset({ n, problem, waiting, owners, test, p, historic }) {
  const Icon = kinds[n.type][0]
  const failed = problem(n)
  const check = failed ? '连接超时' : n.value
  return (
    <>
      <div className="row">
        <div className="line">
          <span className="tile">
            <Icon weight="duotone" />
          </span>
          <h1>{n.name}</h1>
        </div>
        <State {...{ n, problem, waiting }} />
      </div>
      <section className="box">
        <h2>
          {n.type}信息 <small>示例数据</small>
        </h2>
        <Fields
          all
          fields={{
            ...n.fields,
            环境: test ? '测试' : '生产',
            使用项目: p.standalone
              ? '暂未关联'
              : n.shared
                ? owners.map((q) => q.name).join('、')
                : p.name,
          }}
        />
      </section>
      <section className="box">
        <h2>健康检查</h2>
        <Readings {...{ n, waiting, problem }} />
        <p>{kinds[n.type][1]}</p>
        {failed && (
          <p className="risk">
            实例仍在线，但连续三次查询超时。先核对连接池和网络，再检查数据库服务。
          </p>
        )}
        {n.unavailable ? (
          <p>请在「外部平台」中核对权限和连接状态。</p>
        ) : waiting || n.checking ? (
          <p>尚未收到结果</p>
        ) : (
          <div>
            {(p.added
              ? ['刚刚']
              : n.type === '证书'
                ? ['今天 09:42', '昨天 09:42', '前天 09:42']
                : failed
                  ? ['09:38', '09:37', '09:36']
                  : ['09:42', '09:41', '09:40']
            ).map((time, i) => {
              const timeout = failed || (n.shared && historic && n.type === '数据库' && i > 0)
              return (
                <div className="row reading" key={time}>
                  <span>{time}</span>
                  <b className={timeout ? 'risk' : 'ok'}>
                    {timeout
                      ? '连接超时'
                      : n.type === '证书' && i
                        ? '剩余 ' + (43 + i) + ' 天'
                        : check}
                  </b>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </>
  )
}
