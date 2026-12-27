import test from 'node:test'
import assert from 'node:assert/strict'
import { jobValue, observationPoint } from '../src/console/jobMetrics.js'

test('只用同一窗口的有效终态计算成功率，零任务不补 100%', () => {
  const point = Sample => ({Job:{Sample}})
  assert.equal(jobValue(point({Succeeded:3,Failed:1}),'SuccessRate'),75)
  assert.equal(jobValue(point({Succeeded:0,Failed:0}),'SuccessRate'),null)
  assert.equal(jobValue(point({Failed:1,Age:13}),'Failed'),null)
  assert.equal(jobValue(point({Failed:1,Age:13}),'SuccessRate'),null)
  assert.equal(jobValue(point({Depth:0}),'Depth'),0)
  assert.equal(jobValue(point({Failure:'query'}),'Depth'),null)
  assert.equal(jobValue({peak:true,WorkerMS:123},'WorkerMS'),123)
})

test('延迟补报按实际采样时间绘制，时钟领先与缺失不补零', () => {
  const p = {At:109,Job:{Run:100,Sample:{Failure:'query'}}}
  assert.equal(observationPoint(p).At,100)
  assert.equal(jobValue(observationPoint(p),'ReceiptLag'),9)
  assert.equal(jobValue(observationPoint({...p,At:99}),'ReceiptLag'),null)
  assert.equal(jobValue(observationPoint({At:109}),'ReceiptLag'),null)
})
