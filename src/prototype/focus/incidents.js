// Prototype snapshots only. Null means that the check returned no measurement.
export function incidents(mode, ack, projects) {
  if (mode === 'new') return []
  const result = []
  const owners = projects.filter((q) => q.i < 2 && q.sources.includes('服务器'))
  if (owners.length && ['issue', 'restored'].includes(mode)) {
    const done = mode === 'restored'
    result.push({
      id: 'pg',
      title: '共享数据库连接超时',
      day: '今天',
      done,
      owners,
      resource: 'PostgreSQL · pg-shared',
      type: '数据库',
      summary: done
        ? '数据库查询已恢复，两个项目的首页检查始终通过。'
        : '首页仍可访问，依赖数据库的读写可能受影响。',
      cause: '托管实例在线，连接检查连续超时。现有证据无法区分网络问题和数据库连接不足。',
      advice: '先检查连接池余量和网络连通性，再核对应用读写是否恢复。',
      frames: [
        ['09:35', '故障前', 8, 126, 90],
        ['09:36', '首次超时', null, 130, 94],
        ['09:38', '连续失败', null, 136, 98],
        ['09:39', '复查', null, 128, 91],
        ...(done ? [['09:42', '已恢复', 8, 128, 91]] : []),
      ],
      measures: ['查询耗时', ...owners.map((q) => q.name + ' 首页')],
      timeline: [
        ['09:36', '首次连接超时', '只读查询未取得耗时读数。'],
        ['09:38', '连续 3 次连接失败，发出告警', '同一数据库被两个生产项目使用。', 'branches'],
        [
          '09:39',
          ack ? '已确认收到，复查仍超时' : '复查仍超时',
          '确认收到仅表示知晓，恢复由检查结果判断。',
        ],
        ...(done
          ? [['09:42', '查询恢复，已发送恢复通知', '只读查询耗时 8 ms，两个首页检查均通过。']]
          : []),
      ],
    })
  }
  const first = projects.find((q) => q.i === 0)
  if (first)
    result.push({
      id: 'web',
      title: '网站首页响应缓慢',
      day: '昨天',
      done: true,
      owners: [first],
      resource: first.name + ' 首页',
      type: '网站',
      summary: '首页响应一度超过 1 秒，期间 HTTP 状态码始终为 200，8 分钟后恢复。',
      cause: '域名和证书检查均通过。只有公网响应变慢的证据，无法确定是网络还是应用引起。',
      advice: '若反复出现，请对照异地探针和同一时段的服务器负载。',
      frames: [
        ['16:29', '异常前', 118],
        ['16:30', '开始变慢', 1120],
        ['16:32', '连续超限', 1450],
        ['16:36', '好转', 620],
        ['16:38', '已恢复', 132],
      ],
      measures: ['网站响应时间'],
      timeline: [
        ['16:30', '首次超过 1 秒', '公网探针读数 1,120 ms。'],
        ['16:32', '持续变慢，发出告警', '收到 HTTP 200，首页可访问。', 'branches'],
        ['16:36', '响应时间降至 620 ms', '仍高于正常参考范围。'],
        ['16:38', '恢复正常，已发送恢复通知', '首页响应时间回落到 132 ms。'],
      ],
    })
  return result
}
export function inScope(event, project, test, asset) {
  if (test || !event.owners.includes(project)) return false
  if (!asset) return true
  return event.type === asset.type && (event.id !== 'pg' || asset.fields.实例 === 'pg-shared')
}
