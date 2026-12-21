// Invoked by TestRescanBrowser. Pair and upload only to its disposable TLS server.
const fs = require('node:fs')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PM_PW || 'playwright')
const [url, code] = fs.readFileSync(0, 'utf8').trim().split(/\s+/)
assert.match(url, /^https:\/\/127\.0\.0\.1:\d+$/)
const hosts = ['east', 'west']
const errors = []
let stage = 'login'

function button(page, name) {
  return page.getByRole('button', { name, exact: true }).first()
}
async function nav(page, name) {
  const open = button(page, '打开菜单')
  if (await open.isVisible()) await open.click()
  await button(page.locator('aside:visible'), name).click()
}
async function layout(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
    [...document.querySelectorAll('dialog')].every((el) => el.scrollWidth <= el.clientWidth + 1)))
}
function app(host, id, service = 'web') {
  return { name: host + '-' + service, service, instance: id.repeat(64), project: 'shop', slot: 1, state: 'running' }
}

async function flow(browser) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } })
  ctx.setDefaultTimeout(9000)
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.name)))
  const page = await ctx.newPage()
  const click = (s) => button(page, s).click()
  await page.goto(url)
  await click('使用邀请码')
  await page.locator('[name=name]').fill('admin')
  await page.locator('[name=code]').fill(code)
  await page.locator('[name=password]').fill(crypto.randomBytes(24).toString('hex'))
  await click('激活或加入')
  await page.locator('.dailyMonitor').waitFor()
  const space = await page.getByLabel('当前工作空间').inputValue()
  async function post(op, data, token) {
    const prefix = token ? '/api/pascal/v1/' : '/api/console/v1/'
    const headers = token ? { Authorization: 'Bearer ' + token } : { 'X-Pascal': 'console' }
    const res = await ctx.request.post(url + prefix + op, { data: token ? data : { space, ...data }, headers })
    assert.equal(res.status(), 200, op)
    return res.json()
  }
  const catalog = async () => (await post('catalog')).Catalog
  stage = 'pair'
  const tokens = {}
  const upload = (host, services, docker = 'ok') =>
    post('snapshots', { version: 2, host, services, routes: [], docker, proxy: 'unchecked',
      collectedAt: new Date().toISOString() }, tokens[host])
  const beat = (host) => post('heartbeat', {}, tokens[host])
  for (const { Host, Code } of (await post('pair-hosts', { hosts })).Pairs) {
    tokens[Host] = (await post('pair', { host: Host }, Code)).token
    await beat(Host)
    await upload(Host, [app(Host, 'a'), app(Host, 'b', 'job')])
  }
  const second = await ctx.newPage()
  await second.goto(url)
  await second.locator('.dailyMonitor').waitFor()
  async function discover(p, host) {
    await nav(p, '设备管理')
    await button(p, '刷新').click()
    await p.locator('.fleetRecords tbody tr').filter({ hasText: host })
      .getByRole('button', { name: '查看发现' }).click()
    await p.locator('.scanCanvas').waitFor()
    assert.equal(await p.getByLabel('选择设备', { exact: true }).inputValue(), host)
  }
  stage = 'concurrent initializations'
  await Promise.all([page, second].map(async (p, i) => {
    const host = hosts[i]
    await discover(p, host)
    await button(p, '选择资源并初始化').click()
    await p.getByLabel('处理方式 ' + host + '-job').selectOption(i === 0 ? 'ignore' : 'record')
    if (!i) {
      await button(p, 'east-web').click()
      await p.getByLabel('新项目名称').fill('独立项目')
      await button(p, '保存归属').click()
      await p.locator('dialog').waitFor({ state: 'hidden' })
    }
    await button(p, '初始化预览').click()
    await p.getByText(/新启用的检查/).waitFor()
  }))
  assert.equal((await catalog()).resources.length, 0)
  await Promise.all([page, second].map(async (p) => {
    await button(p, '确认入库').click()
    await p.locator('.records tbody button').first().waitFor()
  }))
  await second.close()
  const initial = await catalog()
  assert.equal(initial.resources.length, 5)
  assert.equal(initial.ignored.length, 1)
  assert.equal(initial.projects.length, 2)
  const target = initial.resources.find((n) => n.name === 'east-web').key
  const health = async (id, offset) => post('health', {
    Version: 'c'.repeat(64), Arch: 'amd64', At: Math.floor(Date.now() / 1000) + offset,
    Containers: { [target]: { State: 'running', Instance: id.repeat(64), CPU: 50 } },
  }, tokens.east)
  await health('a', -60)
  stage = 'batch rescan'
  await nav(page, '设备管理')
  for (const host of hosts) await page.getByLabel('选择 ' + host).check()
  await click('复扫在线设备 · 2')
  const fleet = page.locator('.fleetRecords tbody')
  await fleet.getByText('等待复扫结果', { exact: true }).first().waitFor()
  await layout(page)
  for (const host of hosts) assert.equal((await beat(host)).rescan, true)
  const next = [app('east', 'd'), app('east', 'b', 'job'), app('east', 'e', 'later')]
  await upload('east', next)
  await upload('west', [app('west', 'b', 'job'), app('west', 'a')])
  await health('d', -5)
  await click('刷新')
  await fleet.getByText('复扫无变化', { exact: true }).waitFor()
  await fleet.getByText('复扫有变化', { exact: true }).waitFor()
  await page.getByLabel('筛选复扫状态').selectOption('复扫有变化')
  assert.equal(await page.locator('.fleetRecords tbody tr').count(), 1)
  await page.getByLabel('筛选复扫状态').selectOption('')
  await layout(page)
  await discover(page, 'east')
  stage = 'comparison'
  await click('复扫对比 · 2')
  const rowText = (s) => page.locator('.records tbody').getByText(s, { exact: true }).first().waitFor()
  for (const s of ['实例替换', '新增待确认', '已跳过']) await rowText(s)
  await layout(page)
  await click('切换深色')
  await page.setViewportSize({ width: 1280, height: 850 })
  await layout(page)
  await click('核对并更新资源')
  assert.equal(await page.getByLabel('处理方式 east-job').inputValue(), 'ignore')
  assert.equal(await page.getByLabel('处理方式 east-later').inputValue(), 'defer')
  assert.match(await page.locator('.records tbody tr').filter({ hasText: 'east-web' }).innerText(), /独立项目/)
  await click('初始化预览')
  await page.getByText(/新启用的检查/).waitFor()
  await click('确认入库')
  await page.locator('.records tbody button').first().waitFor()
  const updated = await catalog()
  assert.equal(updated.resources.length, 5)
  const web = updated.resources.find((n) => n.key === target)
  assert.equal(web.instance, 'd'.repeat(64))
  assert(web.projects.includes('独立项目'))
  assert.equal(web.latest.Instance, web.instance)
  stage = 'mobile history'
  await page.reload()
  await page.setViewportSize({ width: 390, height: 844 })
  await nav(page, '资源')
  await click('east-web')
  const history = page.locator('.assetDetail summary').filter({ hasText: '实例历史' })
  await history.click()
  await page.getByText(/2 个采样阶段/).waitFor()
  await page.locator('.assetDetail details').getByText('a'.repeat(12)).waitFor()
  await layout(page)
  stage = 'conflicting preview'
  await discover(page, 'west')
  await click('核对并更新资源')
  assert.equal(await page.getByLabel('处理方式 west-job').inputValue(), 'record')
  await click('初始化预览')
  await page.getByText(/新启用的检查/).waitFor()
  await upload('west', [], 'denied')
  await click('确认入库')
  await click('重新核对最新发现')
  assert.equal(await page.getByLabel('选择设备', { exact: true }).inputValue(), 'west')
  await click('复扫对比 · 2')
  await rowText('Docker 权限不足')
  await layout(page)
  await click('立即复扫')
  await button(page, '复扫中').waitFor()
  assert(await button(page, '核对并更新资源').isDisabled())
  assert.equal((await beat('west')).rescan, true)
  await upload('west', [app('west', 'a')])
  await click('刷新')
  await page.getByText(/复扫有变化/).waitFor()
  await click('复扫对比 · 1')
  await rowText('本次未见')
  await layout(page)
  assert.equal((await catalog()).generation, updated.generation)
  assert.deepEqual(errors, [])
  console.log('PASS concurrent previews, batch and individual rescans, replacement, history, conflicts, desktop and mobile')
}
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    await flow(browser)
  } finally {
    await browser.close()
  }
})().catch((err) => {
  const line = err.stack?.match(/rescan\.browser\.cjs:(\d+)/)?.[1]
  console.error(stage, err.name, 'line', line)
  process.exitCode = 1
})
