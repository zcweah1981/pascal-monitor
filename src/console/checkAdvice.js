import { containerChecks, endpointName } from './containerHealth.js'
import { kinds } from './discovery.js'

export function checkAdvice(n) {
  if (n.stale || n.changed) return '先更新发现并核对归属，再选择检查。'
  if (n.excluded || ['暂不推荐','临时容器','采集与运维'].includes(n.bucket)) return '建议暂缓，确认需要长期监控后再接入。'
  if (n.bucket === '单次任务' || n.evidence === 'systemd-task' || n.run) return '看最近执行结果，任务正常退出后无需常驻。'
  return {
    host: '看心跳、CPU、内存和根分区。同机项目共用一份主机读数。',
    site: '仅选公开入口检查 HTTP 响应。内部管理页请保留在内网。',
    domain: '先确认 DNS 解析，注册到期时间需另看登记信息。',
    certificate: '看 TLS 握手和证书有效期，页面响应另看网站检查。',
    container: '先看运行、重启和自检。无自检时，首次采样后可核对健康路径或端口。',
    database: n.host ? '先看数据库容器状态，容器运行不能证明查询可用。' : '核对连接和只读查询，平台状态单独判断。',
    platform: '核对平台授权与环境，公网可用性请另看绑定网址。',
    systemd: '常驻服务看激活状态。若执行后退出，请先按单次任务核对。',
  }[n.kind]
}

export function planScope(n) {
  if (!n.checks.length) return '仅登记，不新增检查'
  return n.checks.map(({kind,seconds})=>{
    const label = kinds[kind] || {expiry:'到期时间'}[kind] || kind.toUpperCase()
    const cadence = seconds === 86400 ? '每天' : seconds % 60 ? seconds + ' 秒' : seconds / 60 + ' 分钟'
    return label + ' · ' + cadence
  }).join('、')
}

export function containerDepth(n, catalog) {
  const docker=n.latest?.DockerState
  if (!['running','healthy','unhealthy'].includes(docker)) return
  const rows=containerChecks(n,catalog)
  const http=rows.some(r=>r.kind==='http')
  const self=docker!=='running'
  const label=http?'含健康路径':self?'含容器自检':rows.length?'仅端口':'仅存活'
  const next=(n.latest.Options || []).filter(e=>!rows.some(r=>r.kind===e.Kind))
  const candidate=next.find(e=>e.Kind==='http') || (!rows.length && next[0])
  const scope=http?'HTTP 只验证所选健康路径，公网响应另看入口。'
    : self?'Docker 自检只覆盖镜像声明的检查。'
    : rows.length?'端口连通或绑定不能证明应用可用。':'容器运行不能证明应用可用。'
  const pending=rows.some(r=>r.state==='unknown'||r.missed)
  const extra=!self && !http && candidate ? '建议核对 ' + endpointName(candidate) + '，确认用途后再启用。' : ''
  const failed=rows.filter(r=>!r.missed && ['warn','bad'].includes(r.state)).map(r=>r.kind.toUpperCase())
  const problem=failed.length ? failed.join('、')+' 检查异常，请查看容器健康详情。' : ''
  return {label, attention:!!problem || pending, text:problem+scope+(pending?'部分检查待核实。':'')+extra}
}

export function explainIssue(n,event) {
  if (!n || event?.Ended || event?.Rule==='authorization' || event?.Rule?.startsWith('probe:')) return null
  if (event?.Rule==='offline') return '未按时收到 Agent 心跳。先核对采集服务和上报网络，再对照独立入口。'
  const v=n.latest
  if (!['bad','warn'].includes(v?.State)) return null
  if (n.kind==='host') {
    const metric=[
      ['CPU',v.CPU,'对照同机容器 CPU 与主机趋势，确认是短时峰值还是持续争用。'],
      ['内存',v.Memory,'核对可用内存与换页活动，再看容器内存变化。'],
      ['根分区',v.Disk,'对照磁盘增长趋势，分别核对镜像、构建缓存、日志和数据卷。'],
    ].find(([name])=>v.Text?.startsWith(name+' '))
    if (metric) return v.Text+(Number.isFinite(metric[1])?'，本次 '+metric[1].toFixed(1)+'%':'')+'。'+metric[2]
  }
  if (n.kind==='site') {
    if (v.Text === 'TLS 证书校验失败') return '本次检查无法验证证书。先对照独立测点，再核对证书链和监控端的时钟、根证书。'
    if (v.Code>=500) return '入口返回 HTTP '+v.Code+'。先对照代理和上游健康路径，再核对同一时段的资源压力。'
    if (v.Code>=400) return '入口返回 HTTP '+v.Code+'。核对访问权限、路径和预期状态码。'
    if (v.Code) return '已收到响应，请核对预期状态、内容断言和耗时阈值。'
    return '先核对 DNS、TLS 和连接超时，再对照不同探测点。'
  }
  if (n.kind==='certificate') return '核对证书有效期、域名匹配和证书链，再检查各入口是否已更新。'
  if (n.kind==='domain') return '分别核对解析和注册到期信息。登记信息缺失不能证明解析失败。'
  if (n.kind==='systemd') return '先区分常驻服务和单次任务，再核对最近状态与执行时间。'
  return null
}

export function pressurePeers(n,catalog,event) {
  const v=n?.latest
  if (!n?.host || n.kind!=='host' || event?.Ended || event?.Rule==='offline' ||
      v?.State!=='warn' || !v.Text?.startsWith('CPU ') || !v.At) return []
  return catalog.resources.filter(r=>r.host===n.host && ['container','database'].includes(r.kind) &&
    r.checks.length && Number.isFinite(r.latest?.CPU) && r.latest.State!=='unknown' &&
    Math.abs(r.latest.At-v.At)<=90).sort((a,b)=>b.latest.CPU-a.latest.CPU).slice(0,3)
}
