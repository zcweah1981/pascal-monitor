import { splitScope, assign, scopes, project } from './model.js'

// Only compare complete deployment labels, never path text, query values or partial names.
export function suggestion(label, platform = '') {
  const tokens = label.toLowerCase().split(/[._-]/)
  const test =
    tokens.some((x) => ['test', 'stage', 'staging', 'preview', 'dev', 'qa'].includes(x)) ||
    ['Preview', 'Staging', 'Test'].includes(platform)
  const prod = tokens.some((x) => ['prod', 'production'].includes(x)) || platform === 'Production'
  if (test && prod) return { conflict: true, reason: '生产与测试标记冲突，请手动指定环境。' }
  if (!test && !prod) return { reason: '没有明确的环境标记，请核对所选环境。' }
  const env = test ? '测试' : '生产'
  return { env, reason: (platform ? '平台标记 ' + platform : '名称中有环境标记') + '，建议使用' + env + '环境。' }
}

// Resolve projects once for preview and commit. Infrastructure follows selected workloads.
export function planDiscovery(space, selected, groups) {
  const projects = space.projects.map((p) => ({ ...p, envs: [...p.envs] }))
  const rows = selected.map((n) => ({ ...n }))
  for (const n of rows) {
    if (!n.group || n.group === 4 || !n.env || (n.old && n.scopes?.length)) continue
    const target = groups.find((g) => g.id === n.group)
    if (!target) continue
    if (!projects.some((p) => p.id === target.pid)) projects.push({ ...project(target.pid, target.name), envs: [] })
    assign(n, [target.pid + '/' + n.env])
  }
  for (const n of rows) {
    if (n.group === 0 && !n.corrected) {
      const workloads = rows.filter((x) => x.group && (n.type === '服务器' || x.route))
      assign(n, [...scopes(n), ...workloads.flatMap(scopes)])
    }
    for (const key of scopes(n)) {
      const [pid, env] = splitScope(key)
      const p = projects.find((a) => a.id === pid)
      if (p && !p.envs.includes(env)) p.envs.push(env)
    }
  }
  return { projects, rows }
}
