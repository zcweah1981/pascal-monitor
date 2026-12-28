async (base) => {
  const page = await base
    .context()
    .browser()
    .newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(4800)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name) => btn(name).click()
  const expect = async (text) => {
    await page.locator('main').getByText(text, { exact: false }).first().waitFor()
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error('横向溢出 ' + text)
  }
  const goto = (mode) => page.goto('http://127.0.0.1:5206/?quick&empty&view=install&mode=' + mode)
  try {
    await goto('host&light')
    // Capture only the prototype's writes. Never read or replace the user's clipboard.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            document.title = text
          },
        },
      })
    })
    await click('复制给智能体')
    if (!(await page.title()).includes('只读 Agent')) throw Error('缺少只读限定')
    await click('VPS 终端')
    await click('复制演示命令')
    if (!(await page.title()).startsWith('#')) throw Error('演示不能执行')
    await click('模拟连接并扫描')
    await expect('发现 2 个项目')
    await click('逐项核对')
    await expect('预览监控项')
    await goto('web&night')
    await click('从 DNS 服务商批量发现')
    await click(/阿里云 DNS/)
    await page.getByLabel('模拟缺少记录读取权限').check()
    if (!(await btn('授权并发现').isDisabled())) throw Error('无权限')
    await page.getByLabel('模拟缺少记录读取权限').uncheck()
    await click('授权并发现')
    await expect('星桥商城')
    await click('逐项核对')
    await expect('发现 3 个网站候选')
    await click('连接其他账号')
    await click(/腾讯云 DNSPod/)
    await page.getByLabel('演示账号').selectOption({ label: '星桥团队' })
    await click('授权并发现')
    await expect('发现 4 个网站候选')
    await page.getByLabel('选择 orders.example.com').uncheck()
    await click('确认并模拟检查（3）')
    await expect('已完成模拟首次检查')
    await click(/星桥商城 · 测试/)
    await expect('preview.shop.example.com')
    await page.setViewportSize({ width: 1280, height: 850 })
    await goto('dns&light')
    await click('逐项核对')
    await expect('复用 3 项检查')
    await click('管理账号')
    await btn('断开').first().click()
    await click('确认断开')
    await page.reload()
    await click('逐项核对')
    await expect('发现 3 个网站候选')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect('复用 3 项检查')
    await click('管理账号')
    await click('断开')
    await click('确认断开')
    await expect('选择 DNS 服务商')
    await goto('host&night')
    await expect('交给智能体')

    await page.goto('http://127.0.0.1:5206/?quick&empty&view=assets&cat=域名')
    await expect('preview.shop.example.com')
    if (errors.length) throw Error(errors.join(' / '))
    return '智能体和终端复制、扫描、跨账号去重、授权范围、撤销保留检查和窄屏验证通过'
  } finally {
    await page.close()
  }
}
