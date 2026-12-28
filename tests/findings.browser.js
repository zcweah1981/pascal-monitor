// Run with the project Playwright CLI. Keep all edits in an isolated demo context.
async (base) => {
  const p = await base
    .context()
    .browser()
    .newPage({ viewport: { width: 1440, height: 900 } })
  p.setDefaultTimeout(4500)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const main = p.locator('main')
  const button = (name) => p.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name) => button(name).click()
  const go = async (path) => {
    await p.goto('http://127.0.0.1:5206/?' + path)
    await main.locator('h1').waitFor()
  }
  const expect = async (yes, no) => {
    await main.getByRole('heading', { name: '正在发现资源' }).waitFor({ state: 'hidden' })
    const t = await main.innerText()
    if (!t.includes(yes) || (no && t.includes(no))) throw Error(yes + ' / ' + no + ' ' + t.slice(0, 400))
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error('横向溢出 ' + yes)
  }
  const pick = (name, v) => p.getByLabel(name, { exact: true }).selectOption({ label: v })
  const shot = (name) => p.screenshot({ path: 'board-' + name + '.png', animations: 'disabled' })
  const dialog = p.getByRole('dialog')
  const results = 'find&view=install&mode=results&'
  const batch = async () => {
    await click('批量确认')
    await click('确认并开始监控')
    await expect('等待首次检查')
    await click('模拟首次检查')
    await expect('已完成模拟首次检查')
  }
  try {
    await go(results + 'light')
    await expect('2 个可直接监控，1 个需确认', 'pine-web')
    if (!(await p.getByLabel('选择 松果文档').isDisabled())) throw Error('冲突项被选中')
    await click('星桥商城 发现依据')
    await expect('完整域名一致')
    await click('忽略建议')
    await expect('已选 1 个项目')
    await click('恢复建议')
    await click('星桥商城 发现依据')
    await p.getByLabel('全选可监控项目').uncheck()
    if (!(await button('批量确认').isDisabled())) throw Error('空批次')
    await p.getByLabel('全选可监控项目').check()
    await click('批量确认')
    if ((await dialog.innerText()).includes('松果文档')) throw Error('混入未确认项目')
    await click('取消')
    await batch()
    await click('继续核对')
    await click('去确认')
    if (!(await button('保存建议').isDisabled())) throw Error('冲突尚未处理')
    await pick('pine-web 环境', '测试')
    await click('保存建议')
    await p.reload()
    await main.locator('h1').waitFor()
    await expect('已选 1 个项目')
    await batch()
    await click(/^松果文档 · 测试/)
    await expect('pine-web')
    await go(results + 'night')
    await click('模拟复扫')
    for (const name of ['新增 1 项', '北辰笔记', '新增 3 项', '已选 3 个项目']) await expect(name)
    await p.locator('.toast').waitFor({ state: 'hidden' })
    await shot('increment')
    await batch()
    await click('模拟复扫')
    await expect('发现 4 个项目', '批量确认')
    await main.locator('summary').filter({ hasText: '尚未归类' }).click()
    await button('指定归属').first().click()
    await pick('所属项目', '蓝鲸相册')
    await pick('所属环境', '测试')
    await click('保存建议')
    await expect('新增 1 项')
    await batch()
    for (const width of [1280, 390]) {
      await p.setViewportSize({ width, height: width === 390 ? 844 : 850 })
      await go(results + 'empty&night')

      await expect('发现 3 个项目')
      await click('去确认')
      await pick('pine-web 环境', '生产')
      await click('保存建议')
      await expect('已选 3 个项目')
      await batch()
      await click('模拟复扫')
      await expect('北辰笔记')
      await p.evaluate(() => localStorage.clear())
    }
    if (errors.length) throw Error(errors.join(' / '))
    return '项目建议、纠正、忽略、批量接入、首次检查、拓扑、增量、手动归属与窄屏通过'
  } finally {
    await p.close()
  }
}
