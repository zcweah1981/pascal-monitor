import { Scale, Hint, metrics } from './Performance'
import React from 'react'
import { CaretDown, CheckCircle, WarningCircle, ArrowRight, TreeStructure } from '@phosphor-icons/react'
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
  if (waiting) return <small>首次检查中</small>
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
export function Site({ list, table, enter, owners, problem, waiting }) {
  const domain = list.find((n) => n.type === '域名')
  const platforms = list.filter((n) => ['服务器', '云平台'].includes(n.type))
  function row(n) {
    const Icon = kinds[n.type][0]
    const label = n.type === '服务器' ? 'VPS' : n.type === '云平台' ? '托管' : n.type
    return (
      <details className={'assetRow ' + (problem(n) ? 'alert' : '')} key={n.type + n.name}>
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
          <button className="plain" onClick={() => enter(n)}>
            进入{n.type}详情
            <ArrowRight />
          </button>
        </section>
      </details>
    )
  }
  if (table) return <div className="assetTable">{list.map(row)}</div>
  return (
    <section className="siteMap">
      <div className="row">
        <h3>
          <TreeStructure />
          站点结构
        </h3>
        <small>按部署位置分组 · 标尺为示例参考范围</small>
      </div>
      {domain ? (
        <div className="siteRoot">
          {row(domain)}
          {list.filter((n) => n.parent === domain && !platforms.includes(n)).map(row)}
        </div>
      ) : (
        <p>尚未关联域名，先展示已发现的托管资源。</p>
      )}
      {!platforms.length && <p>尚未获取主机信息。连接服务器或托管平台后可查看部署分支。</p>}
      <div className={'branches ' + (domain ? 'linked' : '')}>
        {platforms.map((n) => (
          <section className="branch" key={n.name}>
            {row(n)}
            <div className="children">{list.filter((child) => child.parent === n).map(row)}</div>
          </section>
        ))}
      </div>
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
            使用项目: n.shared ? owners.map((q) => q.name).join('、') : p.name,
          }}
        />
      </section>
      <section className="box">
        <h2>健康检查</h2>
        <Readings {...{ n, waiting, problem }} />
        <p>{kinds[n.type][1]}</p>
        {failed && (
          <p className="risk">实例仍在线，但连续三次查询超时。先核对连接池和网络，再检查数据库服务。</p>
        )}
        {waiting ? (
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
                    {timeout ? '连接超时' : n.type === '证书' && i ? '剩余 ' + (43 + i) + ' 天' : check}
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
