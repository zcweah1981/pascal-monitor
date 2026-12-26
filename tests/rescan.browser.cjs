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
  await page.getByLabel('当前工作空间').waitFor({ state: 'attached' })
  const open = button(page, '打开菜单')
  if (await open.isVisible()) await open.click()
  const aside = page.locator('aside:visible')
  const parent = { '设备管理': '资源', '资源': '资源', '监控策略': '项目', '外部探针': '资源' }[name]
  if (parent && await button(aside, parent).getAttribute('aria-expanded') !== 'true') await button(aside, parent).click()
  await button(aside, name === '资源' ? '全部资源' : name).click()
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
  ctx.setDefaultTimeout(process.env.PM_BRIEF_ONLY === '1' ? 45000 : 9000)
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
  if (process.env.PM_BRIEF_ONLY === '1') {
    stage = 'briefing setup'
    await post('project-create', {title:'周报',generation:(await catalog()).generation})
    const c = await catalog()
    const {Code} = await post('job-create', {title:'生成周报',name:c.projects[0].id,operation:'worker',
      revision:3600,cursor:120,generation:c.generation})
    const run = Date.parse((await ctx.request.get(url+'/ready')).headers().date)/1000 - 2
    const send = (event, id) => post('receipt',{event,run:id},Code)
    await send('start',run)
    await send('failure',run)
    await page.reload()
    stage = 'event drilldown'
    await click('查看影响路径')
    await page.locator('.impactPanel').waitFor()
    const link = page.url()
    assert.equal(new URLSearchParams(new URL(link).hash.slice(1)).get('id'),(await catalog()).events[0].ID)
    await page.reload()
    await page.locator('.impactPanel').waitFor()
    await click('切换深色')
    for (const [width,height] of [[1440,900],[1280,850],[390,844]]) {
      await page.setViewportSize({width,height})
      await layout(page)
    }
    stage = 'incident delivery log'
    await click('本组投递记录')
    await page.getByRole('heading',{name:'本组投递记录'}).waitFor()
    await layout(page)
    await page.goBack()
    await page.locator('.impactPanel').waitFor()
    stage = 'ack and recovery'
    await click('确认告警')
    await button(page,'确认告警').waitFor({state:'hidden'})
    assert.equal((await catalog()).events[0].Ended,0)
    const retry = Math.max(run+1, Date.parse((await ctx.request.get(url+'/ready')).headers().date)/1000)
    await send('start',retry)
    await send('success',retry)
    await page.reload()
    await page.locator('.impactPanel').waitFor()
    assert((await catalog()).events[0].Ended>0)
    await nav(page,'今日简报')
    await page.getByText(/近 24 小时新增 1 条 · 恢复 1 条/).waitFor()
    await layout(page)
    assert.deepEqual(errors,[])
    console.log('PASS login, task failure, event link, refresh, themes, delivery filter, back, ack, recovery')
    return
  }
  stage = 'navigation'
  const main = page.locator('aside:visible nav')
  assert.equal(await main.getByRole('button').count(), 5)
  await click('资源')
  await button(main, '外部探针').waitFor()
  await click('项目')
  assert.equal(await button(main, '外部探针').count(), 0)
  await click('账户与工作空间')
  await click('成员权限')
  await page.getByRole('heading', { name: '成员权限', exact: true }).waitFor()
  await page.setViewportSize({width:960,height:800})
  await nav(page, '外部探针')
  await layout(page)
  await page.setViewportSize({width:390,height:844})
  await nav(page, '资源')
  await layout(page)
  await nav(page, '安装与集成')
  await page.locator('.entry').waitFor()
  await page.setViewportSize({width:1440,height:900})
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
  const first = initial.resources.find((n) => n.name === 'east-web')
  const target = first.key
  const health = async (id) => post('health', {
    Version: 'c'.repeat(64), Arch: 'amd64', At: Math.floor(Date.now() / 1000),
    Containers: { [target]: { State: 'running', Instance: id.repeat(64), CPU: 50 } },
  }, tokens.east)
  const nextSample = Date.now() + first.checks[0].seconds * 1000
  await health('a')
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
  // Both readings must fall inside the actual monitoring interval.
  if (Date.now() < nextSample) await new Promise((resolve) => setTimeout(resolve, nextSample - Date.now()))
  await health('d')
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
  stage = 'archive and cancel'
  await nav(page, '资源')
  await click('east-web')
  await click('归档资源')
  await page.locator('dialog').getByText('影响范围').waitFor()
  await layout(page)
  await click('取消')
  assert.equal((await catalog()).resources.length, 5)
  await click('归档资源')
  await click('确认归档资源')
  await page.getByRole('button', { name: '已归档 · 1', pressed: true }).waitFor()
  await click('east-web')
  await history.click()
  await page.getByText(/2 个采样阶段/).waitFor()
  const archived = await catalog()
  assert.equal(archived.resources.length, 4)
  assert.equal(archived.inactive[0].key, target)
  stage = 'archived after reload'
  await page.reload()
  await nav(page, '资源')
  await click('已归档 · 1')
  await click('east-web')
  stage = 'reactivate'
  await click('复扫并核对')
  await button(page, '复扫中').waitFor()
  assert.equal((await beat('east')).rescan, true)
  const after = (archived.inactive[0].lifecycle.At + 1) * 1000
  if (Date.now() <= after) await new Promise((resolve) => setTimeout(resolve, after - Date.now() + 25))
  await upload('east', next)
  await click('刷新')
  await click('核对并更新资源')
  const selection = page.getByLabel('处理方式 east-web')
  assert.equal(await selection.inputValue(), 'defer')
  await selection.selectOption('monitor')
  await click('初始化预览')
  await rowText('重新纳管 · 纳入监控')
  await click('确认入库')
  await page.locator('.records tbody button').first().waitFor()
  const restored = await catalog()
  assert.equal(restored.resources.length, 5)
  const same = restored.resources.find((n) => n.key === target)
  assert(same.projects.includes('独立项目'))
  assert(!same.latest)
  stage = 'owner removal'
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('切换浅色')
  await nav(page, '资源')
  await click('west-job')
  await click('归档资源')
  await click('确认归档资源')
  await page.getByRole('button', { name: '已归档 · 1', pressed: true }).waitFor()
  await click('west-job')
  await click('移除资源')
  await layout(page)
  await click('确认移除资源')
  await page.getByRole('button', { name: '已移除 · 1', pressed: true }).waitFor()
  await click('west-job')
  await page.locator('.assetDetail').getByText('已解除归属').waitFor()
  await layout(page)
  assert.equal((await catalog()).inactive[0].lifecycle.Status, 'removed')
  stage = 'capacity'
  await nav(page, '监控策略')
  const maxRows = page.locator('[name=MaxRows]')
  const healthPanel = page.locator('section').filter({ has: page.getByRole('heading', { name: '控制台健康' }) }).last()
  await healthPanel.getByText(/七份备份/).waitFor()
  await maxRows.fill('10000')
  await click('保存策略')
  await click('确认缩短并保存')
  await page.getByText(/策略已保存/).waitFor()
  const { Reliability: h, Usage: usage } = await post('policy')
  assert(usage.Raw > 0 && usage.Probes === 0)
  await page.getByText('站内原始样本 · ' + usage.Raw.toLocaleString(), { exact: true }).waitFor()
  await page.getByText('外部探针样本 · 0', { exact: true }).waitFor()
  assert(h.RequiredRows > 10000 && h.Estimate < h.Uncapped)
  assert(h.Limited.some((v) => v.Tier === 'raw' && v.Seconds < 7 * 86400))
  await healthPanel.getByText(/原始读数约/).waitFor()
  assert((await healthPanel.innerText()).includes(h.RequiredRows.toLocaleString('zh-CN')))
  assert((await healthPanel.innerText()).includes((7 * h.SnapshotEstimate / 1048576).toFixed(1) + ' MiB'))
  await layout(page)
  await maxRows.fill('20000')
  const refreshed = page.waitForResponse((r) => r.url().endsWith('/api/console/v1/policy'))
  await click('刷新健康状态')
  await refreshed
  assert.equal(await maxRows.inputValue(), '20000')
  await click('切换深色')
  for (const [width, height] of [[1280, 850], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await layout(page)
  }
  await page.reload()
  await nav(page, '监控策略')
  await healthPanel.getByText(/原始读数约/).waitFor()
  assert.equal(await maxRows.inputValue(), '10000')
  await layout(page)
  const website = (await post('create',{title:'网址验证'})).Space
  await page.setViewportSize({width:1440,height:900})
  await page.reload()
  await page.getByLabel('当前工作空间').selectOption(website)
  const readWeb = async () => (await post('catalog',{space:website})).Catalog
  const repeatWeb = previewId => post('web-confirm',{space:website,previewId})
  await page.locator('.entry').waitFor()
  await page.setViewportSize({width:390,height:844})
  stage = 'web onboarding'
  const box = page.locator('dialog')
  await click('接入网址')
  await box.getByLabel('项目名称').fill('独立官网')
  await box.getByRole('button',{name:'创建项目',exact:true}).click()
  await box.getByLabel('公开网址').fill('https://www.biztint.com/ready')
  await click('预览资源')
  await box.getByText('网址监控预览').waitFor()
  await layout(page)
  await click('取消预览')
  await box.getByLabel('公开网址').waitFor()
  assert.equal((await readWeb()).resources.length,0)
  await click('预览资源')
  const result = page.waitForResponse(r=>r.url().endsWith('/web-confirm'))
  await click('确认入库')
  const receipt = (await (await result).json()).Plan
  assert(receipt.confirmed)
  await repeatWeb(receipt.id)
  await page.getByText('拓扑图',{exact:true}).first().waitFor()
  await click('拓扑图')
  await page.getByText('www.biztint.com/ready',{exact:true}).first().waitFor()
  await layout(page)
  await page.reload()
  await page.locator('.dailyMonitor').waitFor()
  const confirmedWeb = await readWeb()
  assert.equal(confirmedWeb.resources.length,3)
  assert.equal(confirmedWeb.projects.length,1)
  assert(confirmedWeb.resources.every(n=>!n.host && n.checks.length===1))
  assert(confirmedWeb.resources.every(n=>!n.latest))
  await nav(page, '项目')
  await click('打开项目 独立官网')
  await page.getByRole('heading', { name: '独立官网', exact: true }).waitFor()
  await layout(page)
  assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('page'), 'projects')
  await page.reload()
  await page.getByRole('heading', { name: '独立官网', exact: true }).waitFor()
  await page.evaluate(() => { location.hash = 'space=other&page=events&id=x' })
  await page.locator('.dailyMonitor').waitFor()
  assert.equal(new URL(page.url()).hash, '')
  stage = 'website assertions'
  await nav(page, '资源')
  await click('www.biztint.com/ready')
  await page.getByText('网站断言', {exact:false}).first().click()
  await page.getByLabel('期望状态码').fill('200')
  await page.getByLabel('响应包含').fill('ready')
  await layout(page)
  const saved = page.waitForResponse(r => r.url().endsWith('/assertion'))
  await click('保存断言')
  assert.equal((await saved).status(), 200)
  assert.deepEqual((await readWeb()).resources.find(n => n.kind === 'site').assertion, {Status:200, Contains:'ready'})
  assert.deepEqual(errors, [])
  console.log('PASS concurrency, rescans, history, conflicts, archive, reactivation, removal, capacity and desktop/mobile themes')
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
