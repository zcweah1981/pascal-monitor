// Run with the project Playwright CLI in a new browser context.
async (base) => {
  const page = await base
    .context()
    .browser()
    .newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 120))
  })
  const main = page.locator('main')
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name) => button(name).click()
  const see = async (t) => {
    if (!(await main.innerText()).includes(t)) throw Error(t + ' 未显示 ' + (await main.innerText()).slice(0, 140))
  }
  const shot = async (name) => {
    await page.screenshot({ path: 'studio-' + name + '.png', animations: 'disabled' })
  }
  const fit = async (label) => {
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error(label + ' 溢出')
  }
  try {
    await page.goto('http://127.0.0.1:5206/?view=devices')
    await main.locator('tbody tr').first().waitFor()
    await shot('fleet')
    await click(/华东节点 服务器/)
    await see('主机性能')
    await main
      .getByRole('button', { name: /定位峰值/ })
      .first()
      .click()
    await shot('host')
    await see('同一时刻')
    await click(/AgencyScope · 生产 在拓扑图定位/)
    await see('承载服务')
    await click('查看服务器详情')
    await click('返回项目拓扑')
    await see('华东节点')
    if (!(await page.locator('button.graphItem.selected:focus').count())) throw Error('返回时未恢复节点焦点')
    await page.keyboard.press('Enter')
    await see('承载服务')
    await click('资源')
    const checks = [
      ['域名', '注册到期'],
      ['SSL 证书', '信任链'],
      ['网站与接口', '不同位置的结果'],
      ['容器与服务', '实例状态'],
      ['托管应用', '最近部署'],
      ['数据库与缓存', '只读查询'],
      ['任务与 AI', '最近一次执行'],
      ['外部探针', '模拟地区异常'],
    ]
    for (const [category, term] of checks) {
      await click(new RegExp('^' + category + ' '))
      await main.locator('tbody tr .cellLink').first().click()
      await see(term)
      await fit(category)
      if (category === '任务与 AI') await shot('task')
    }
    await click('模拟地区异常')
    await see('当前地点访问失败')
    await click('模拟探针断线')
    await see('缺少观测数据')
    await click('监控策略')
    await shot('policy')
    const select = (label, val) => page.getByRole('combobox', { name: label, exact: true }).selectOption({ label: val })
    await select('策略范围', 'AgencyScope · 测试')
    await select('连续失败后告警', '5 次')
    await click('保存策略')
    await page.getByRole('dialog').getByRole('button', { name: '确认保存' }).click()
    await page.reload()
    await main.locator('h1').waitFor()
    if ((await page.getByLabel('连续失败后告警', { exact: true }).inputValue()) !== '5 次') throw Error('策略未保存')
    await click('恢复继承')
    await click('保存策略')
    await click('确认保存')
    const asset = async (id) => {
      await page.goto('http://127.0.0.1:5206/?view=asset&id=' + id)
      await main.locator('h1').waitFor()
    }
    const fail = async (id, action = '模拟检查失败') => {
      await asset(id)
      await main.getByText('监控管理与原型演练').click()
      await click(action)
      await page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click()
    }
    await fail('release', '模拟部署失败')
    await see('公网入口仍可访问')
    await click('模拟复测通过')
    await fail('api')
    await asset('db')
    await see('2 个关联项目')
    await see('1 个检查异常')
    await see('查询正常')
    await shot('database')
    await asset('api')
    await click('模拟复测通过')
    await asset('db')
    await see('0 个检查异常')
    await fail('sign')
    await asset('site')
    await see('HTTP 200')
    await asset('console')
    await see('状态未知')
    await page.goto('http://127.0.0.1:5206/?light&view=asset&id=threadjob')
    await click('模拟缺少收件回执')
    await see('任务已完成')
    await click('模拟收到独立回执')
    await see('接收端已确认')
    await click('切换深色')
    await page.reload()
    await button('切换浅色').waitFor()
    await click(/^服务器与设备 /)
    await page.setViewportSize({ width: 390, height: 844 })
    await fit('设备')
    await click(/华东节点 服务器/)
    await fit('主机详情')
    await shot('mobile-host')
    await page.getByRole('button', { name: '打开菜单' }).click()
    await click('监控策略')
    await fit('策略')
    if (errors.length) throw Error(errors.join(', '))
    return '资源、拓扑回跳、全局策略与探针通过'
  } finally {
    await page.close()
  }
}
