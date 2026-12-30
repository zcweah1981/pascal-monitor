// Classify by the actual check, never by a project or hostname substring.
export const resourceGroups = {
  domain: ['域名', '解析结果', '注册到期', '解析与注册到期分别检查。日期未知时请向注册商核对。'],
  site: ['网站与接口', 'HTTP 状态码', '响应耗时', '查看具体路径的访问结果。响应成功也可能未通过内容检查。'],
  certificate: ['SSL 证书', '剩余天数', '证书到期', '按实际握手结果判断证书有效期，与域名续费日期无关。'],
  proxy: ['代理','运行类型','所在设备','查看代理的转发检查和承载设备。'],
  container: ['容器', '运行类型', '所在设备', '运行中不代表服务可用。打开详情核对端口和健康检查。'],
  database: ['数据库', '检查来源', '最近成功或响应', '区分连接、只读查询与平台状态。没有查询权限时不能确认查询健康。'],
  cache: ['缓存','检查来源','最近成功或响应','缓存连接和队列检查分别判断。'],
  host: ['服务器', 'CPU / 内存', '根分区占用', '点击服务器查看趋势和承载项目。安装、配对与撤销在设备管理中操作。'],
  platform: ['云平台', '平台', '部署环境', '部署与公网访问分别判断。预览失败不等于生产中断。'],
  service: ['服务','运行类型','所在设备','查看系统服务和健康检查。'],
  job: ['任务与 AI', '最近成功', '下次期限', '心跳只说明程序仍在上报。执行结果与最终收件分开核对。'],
}

export function resourceCategory(n) {
  if (n.evidence==='proxy-routes') return 'proxy'
  if (n.job?.Source==='redis' || n.kind==='database' && /redis/i.test(n.engine || n.image || '')) return 'cache'
  if (n.kind==='systemd' && n.evidence!=='systemd-task') return 'service'
  return groupOf(n)
}

export function groupOf(n) {
  if (['supabase','supabase_public','database'].includes(n.provider) ||
      ['redis','postgres'].includes(n.job?.Source)) return 'database'
  if (n.kind === 'systemd') return n.evidence === 'systemd-task' ? 'job' : 'container'
  if (['health_http','health_tcp','health_udp'].includes(n.job?.Source)) return 'container'
  return n.kind
}

export function profileColumns(n, format) {
  const v = n.latest?.State === 'unknown' ? {} : n.latest || {}
  const metric = (value, unit) => value == null ? '未知' : Number(value.toFixed(2)) + unit
  const date = t => t ? format(t) : '未知'
  const source = n.job?.Source
  switch (groupOf(n)) {
    case 'domain':
      return [n.dns?.Text || '待验证', n.registration?.Source === 'provider' ? '由供应商管理' :
        n.registration?.State === 'unknown' ? '未知' : date(n.registration?.Expires)]
    case 'certificate': return [metric(v.Days,' 天'), date(v.TLSExpires)]
    case 'site': return [v.Code || '暂无响应', metric(v.MS,' ms')]
    case 'host': return [metric(v.CPU,'%') + ' / ' + metric(v.Memory,'%'), metric(v.Disk,'%')]
    case 'container': return [source ? source.replace('health_', '').toUpperCase() + ' 探针' :
      n.kind === 'systemd' ? '系统服务' : '容器', n.host || '未关联']
    case 'platform': return [n.provider || '未知', n.environment || '未标明']
    case 'database': return [({postgres:'PostgreSQL 只读查询',redis:'Redis 响应'})[source] || n.provider || n.host || '未标明', source ? date(n.job.LastSuccess) : metric(v.MS,' ms')]
    case 'job': return [date(n.job?.LastSuccess), date(n.job?.Due || v.Task?.next)]
    default: return ['—','—']
  }
}
