// Rates describe one observed window. Never sum overlapping windows.
export const jobFields = {
  Depth: ['到期待处理', '项'],
  Succeeded: ['15 分钟成功', '项'],
  Failed: ['15 分钟失败', '项'],
  SuccessRate: ['15 分钟成功率', '%'],
  WorkerMS: ['15 分钟平均处理耗时', 'ms'],
  Age: ['同步延迟', '秒'],
  Clients: ['连接数', '个'],
  Evicted: ['累计淘汰', '个'],
  ReceiptLag: ['采样到入库', '秒'],
}

export function jobValue(point, key) {
  if (point.peak) return point[key] ?? null
  if (key === 'ReceiptLag') return point.ReceiptLag ?? null
  const sample = point.Job?.Sample
  if (!sample || sample.Failure) return null
  if (key === 'Failed' && sample.Succeeded == null) return null
  if (key === 'SuccessRate') {
    const total = sample.Succeeded + sample.Failed
    return total > 0 ? 100 * sample.Succeeded / total : null
  }
  return sample[key] ?? null
}

// Raw receipt times can differ from source timestamps during a rollout.
export function observationPoint(p) {
  if (!p.Job?.Sample || !p.Job.Run) return p
  const lag = (p.Job.Received || p.At) - p.Job.Run
  return {...p, At:p.Job.Run, ReceiptLag:lag >= 0 ? lag : null}
}
