// @ts-check
/** @import { Reading, Resource } from './monitoring' */

/** @param {Resource} n */
export const localCheck = (n) => (n.kind === 'domain' ? n.dns : n.latest)

/** @param {{State: string, Control: string}[]} [probes] */
export function probeOverview(probes = []) {
  if (!probes.length) return ''
  const online = probes.filter((p) => p.State === 'online')
  const counts = [online.length + ' / ' + probes.length + ' 在线']
  for (const [state, label] of [
    ['offline', '离线'],
    ['pending', '待配对'],
    ['paired', '等待心跳'],
  ]) {
    const count = probes.filter((p) => p.State === state).length
    if (count) counts.push(count + ' ' + label)
  }
  const failed = online.filter((p) => ['unready', 'unreachable'].includes(p.Control)).length
  if (failed) counts.push(failed + ' 处控制台检查未通过')
  return counts.join(' · ')
}

// Compare only independent, reasonably contemporaneous results. A DNS lookup
// says nothing about the registration date or the HTTP path.
/** @param {Resource} n */
export function compareChecks(n) {
  if (!n.vantages?.length || !n.checks.length) return ''
  /** @param {Reading | null | undefined} p @returns {p is Reading} */
  const available = (p) => !!p?.At && p.State !== 'unknown'
  const all = n.vantages.filter((v) => v.State === 'online').map((v) => v.Latest).filter(available)
  if (!all.length) return n.vantages.every((v) => v.State === 'offline') ? '外部探针离线' : '外部读数不足'
  const local = localCheck(n)
  if (!available(local)) return '控制台读数不足'
  const tolerance = Math.min(n.checks[0].seconds, 300)
  const peers = all.filter((p) => Math.abs(p.At - local.At) <= tolerance)
  if (!peers.length) return '采样时间不一致'
  /** @param {Reading} p */
  const failed = (p) =>
    p.State === 'bad' && !(p.Days != null && (n.kind === 'certificate' || (p.Code != null && p.Code >= 200 && p.Code < 400)))
  if (peers.some(failed) && !peers.every(failed)) return '各地结果不一致'
  if (failed(local)) return peers.every(failed) ? '多点异常' : '控制台路径异常'
  if (peers.every(failed)) return '外部路径异常'
  if ([local, ...peers].some((r) => r.State !== 'ok')) return '存在超限'
  if (peers.length < n.vantages.length) return '部分探针无同期读数'
  return '多点正常'
}
