export const endpointName = e => [e.Kind.toUpperCase(),e.Port,e.Path].filter(Boolean).join(' ')

export function containerChecks(node, catalog) {
  const attached = (catalog.edges || []).filter(e => e.from === node.key && ['health_tcp','health_http','health_udp'].includes(e.evidence))
  const rows = attached.flatMap(e => {
    const n = catalog.resources.find(r => r.key === e.to && r.job?.Source === e.evidence)
    return n ? [{kind:e.evidence.slice(7), node:n, state:n.latest?.State || 'unknown',
      code:n.job.Sample?.Status, resident:n.job.Transfer?.Active, missed:n.job.Phase==='missed', text:n.latest?.Text || '等待首次探测'}] : []
  })
  for (const e of node.ports || []) {
    const v = node.latest?.Results?.find(r => endpointName(r) === endpointName(e))
    const state = v?.State || 'unknown'
    const text = state === 'unknown' ? (v ? '未取得读数' : '等待采样')
      : e.Kind === 'udp' ? (state === 'ok' ? '已绑定' : '未绑定')
      : state === 'bad' && !v.Code ? '连接失败' : (v.Code ? 'HTTP ' + v.Code : '连通') + ' · ' + (v.MS || 0) + ' ms'
    rows.push({kind:e.Kind, endpoint:e, state, text, code:v?.Code})
  }
  return rows
}

export function diagnosis(node, rows) {
  const docker = node.latest?.DockerState
  const bad = k => rows.find(r => r.kind===k && r.state==='bad' && !r.missed)
  const http = bad('http')
  const advice = []
  if (['stopped','missing','exited'].includes(docker)) advice.push('容器已停止或本轮未发现。先核对部署实例和最近重启时间，再检查网络。')
  if (docker==='unhealthy') advice.push('Docker 自检失败。核对自检路径、超时和启动宽限期。')
  if (rows.some(r=>r.missed && r.resident)) advice.push('Agent 未按时上报探针读数。核对主机在线状态、容器网络和端口声明。')
  if (rows.some(r=>r.missed && !r.resident)) advice.push('独立探针未按时上报。先看观察器和上报网络，暂时无法据此判定服务中断。')
  if (bad('tcp')) advice.push('端口未连通。核对容器内部端口、监听地址和探针所在网络。')
  if (http) {
    const reach = rows.some(r=>r.kind==='tcp' && r.state==='ok' && r.endpoint && r.endpoint.Port===http.endpoint?.Port)
    const hint = http.code>=500 ? '健康接口返回服务端错误。检查应用就绪状态和依赖的健康读数。'
      : http.code>=400 ? '检查健康路径和访问权限。不要使用需要登录的页面。'
      : http.code>=300 ? '健康路径发生跳转。核对协议和路径，探针不会跟随跳转。'
      : '没有取得 HTTP 响应。核对服务协议、路径和响应超时。'
    advice.push((reach?'同端口 TCP 可连。':'') + hint)
  }
  if (bad('udp')) advice.push('未找到 UDP 绑定。核对监听端口及容器是否重建，独立观察器需跟随新实例。')
  if (rows.some(r=>r.state==='warn')) advice.push('检查耗时或采样缓冲提示，结合近期趋势核对是否持续。')
  if (rows.some(r=>r.endpoint && r.state==='unknown')) advice.push('等待下一轮采样。若持续无读数，请核对 Agent 在线状态、端口声明和容器网络。')
  return advice
}
