// Run with the local Playwright CLI in a clean, temporary browser context.
async (base) => {
  const page = await base
    .context()
    .browser()
    .newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 140))
  })
  page.setDefaultTimeout(3500)
  const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name) => btn(name).click()
  const assert = (ok, label) => {
    if (!ok) throw Error(label)
  }
  async function go(path) {
    await page.goto('http://127.0.0.1:5206/?' + path)
    await page.locator('h1').first().waitFor()
    await page.evaluate(() => document.fonts.ready)
  }
  const shot = (name) => page.screenshot({ path: 'studio-' + name + '.png', animations: 'disabled' })
  try {
    for (const [name, url] of [
      ['brief', 'light'],
      ['map', 'night&view=map&id=weekly'],
      ['setup', 'light&view=install'],
      ['assets', 'night&view=assets&cat=SSL 证书'],
    ]) {
      await go(url)
      await shot(name)
    }
    const sees = async (t) => assert((await page.locator('main').innerText()).includes(t), t + ' 未显示')
    const select = (label, value) =>
      page.getByRole('combobox', { name: label, exact: true }).selectOption({ label: value })
    for (const width of [1440, 1280, 390]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : width === 390 ? 844 : 850 })
      for (const view of [
        'brief',
        'projects',
        'map',
        'list',
        'perf',
        'incidents',
        'assets',
        'asset',
        'install',
        'events',
        'notices',
        'policy',
        'devices',
        'probes',
        'members',
        'spaces',
        'audit',
        'password',
        'login',
      ]) {
        await go('view=' + view + '&id=' + (view === 'asset' ? 'web' : 'weekly'))
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), view + ' 溢出 ' + width)
        if (width === 390 && ['brief', 'map', 'assets', 'install'].includes(view)) await shot('mobile-' + view)
      }
    }
    await go('view=brief')
    await click('打开菜单')
    await click('资源')
    await click(/^SSL 证书 /)
    await sees('证书有效期')
    await page.reload()
    await page.locator('main h1').waitFor()
    await sees('monitor.example.com')
    await page.setViewportSize({ width: 1440, height: 900 })
    await click('按证书有效期排序')
    assert((await page.locator('tbody tr').first().innerText()).includes('26 天'), '证书按有效期排序')
    await page.setViewportSize({ width: 1440, height: 900 })
    await click(/^域名 /)
    await sees('解析与到期')
    await click(/^全部资源 /)
    await click('下一页')
    await click('更多筛选')
    await select('按来源筛选', 'Supabase')
    await sees('查询正常')
    await click(/^Supabase 数据库/)
    await sees('影响范围')
    await page.goBack()
    await click('项目')
    await page.getByRole('navigation').getByText('拾光周报').click()
    assert(page.url().includes('view=map'), '项目未默认进入拓扑图')
    await click('拓扑图')
    await click('管理依赖')
    await click('关闭')
    await click('查看任务详情')
    await sees('最终收件')
    await click('今日简报')
    await click('查看事件')
    await click('确认告警')
    await click('是什么原因？')
    await sees('暂无足够证据')
    await click('查看资源')
    await click('模拟复测通过')
    await click('通知中心')
    await click('投递记录')
    await sees('已恢复')
    await go('empty&view=brief')
    await click('连接来源')
    await page.getByText('更多接入方式').click()
    await click('手动创建项目')
    await page.getByPlaceholder('例如 团队周报').fill('测试站')
    await click('创建并接入资源')
    await page.getByLabel('公开网址').fill('bad')
    await click('预览监控项')
    await sees('请填写完整')
    await page.getByLabel('公开网址').fill('https://docs.example.com')
    await click('预览监控项')
    await click('确认接入')
    await sees('待验证')
    await click('模拟首次检查')
    await click('查看项目')
    await sees('测试站')
    await click('安装与集成')
    await click('安装 Agent')
    await page.getByText('服务器名称与模拟选项').click()
    await select('模拟连接情况', '连接超时')
    await click('模拟连接并扫描')
    await sees('尚未收到配对请求')
    await select('模拟连接情况', '自动检测')
    await click('模拟连接并扫描')
    await click('松果文档 预览拓扑')
    await click('确认此项目')
    await click('确认并开始监控')
    await click('模拟首次检查')
    await click(/^松果文档 · 生产/)
    await sees('松果文档')
    await click('安装与集成')
    await page.getByText('更多接入方式').click()
    await click('数据库')
    await select('选择平台', 'Supabase')
    await page.getByLabel(/使用模拟只读授权/).check()
    await click('预览监控项')
    await click('确认接入')
    await click('模拟首次检查')
    await sees('只读查询正常')
    await click('继续添加')
    await click(/任务与 AI 助手 检查任务/)
    await select('任务来源', 'n8n')
    await page.getByPlaceholder('例如 每日简报').fill('每周提醒')
    await click('预览监控项')
    await click('确认接入')
    await click('模拟首次检查')
    await click(/每周提醒 已收到任务回执/)
    await sees('任务已完成')
    await page.getByText('监控管理与原型演练').click()
    await click('归档资源')
    await page.getByRole('dialog').getByRole('button', { name: '归档资源' }).click()
    await sees('已归档')
    await click(/^服务器与设备 /)
    await click('批量添加')
    await page.getByPlaceholder('例如 华东节点一，华东节点二').fill('节点一，节点二')
    await click('生成模拟配对')
    await click(/^节点一 服务器/)
    await click('模拟配对')
    await select('模拟连接情况', '仅主机')
    await click('模拟连接并扫描')
    await click('预览监控项')
    await click('确认接入')
    await click('模拟首次检查')
    await click('查看设备')
    await click(/^节点一 服务器/)
    await click('管理 Agent')
    await page.getByText('历史发现记录').click()
    await sees('1 项候选')
    await click('账户与工作空间')
    await click('原型演练')
    await select('体验身份', '只读成员')
    assert(!(await btn('安装与集成').count()), '只读成员')
    await click('监控策略')
    await sees('工作空间默认')
    assert(!(await btn('保存策略').count()) && !(await btn('开始维护').count()), '只读用户不能修改策略')
    assert(!errors.length, errors.join(' / '))
    return '交互原型验收通过'
  } finally {
    await page.close()
  }
}
