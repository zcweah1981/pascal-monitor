# Pascal Monitor

面向个人开发者与小工作室的监控工作台。该目录是独立项目根目录，具有独立的 Git、npm 锁文件、测试和构建流程。开发仅在此目录进行。

当前阶段为 React + Vite 交互原型，所有主机、发现、账单和账号操作均为模拟，不使用生产凭据。演示状态按浏览器来源保存。

## 开发

使用 Node.js 22 或 24 与 npm。首次运行 npm ci 安装依赖。

| 命令 | 作用 |
| --- | --- |
| npm run dev | 仅本机预览，默认 http://127.0.0.1:5206 |
| npm run offline | 构建 dist 和独立的 Pascal-Monitor.html |
| npm test | 构建后验证静态资源和路由 |

## 入口

- [新会话先读 · 产品、原型与开发交接](docs/HANDOFF.md)
- [产品与阶段计划](PLAN.md)
- [项目约定](AGENTS.md)
- [设计验收](design-qa.md)
- [工作台与导航](src/Console.jsx)
- [全局栏、账单和成员](src/Shell.jsx)
- [自动发现原型](src/Discovery.jsx)
- [示例数据](src/data.js)

运行后使用 /?view=install 体验首次接入，/?view=assets 查看资源分类，/?view=cloud 查看费用，/?view=users 管理成员。qa 保存各版设计验收截图。worker 为静态托管入口，实际监控后端与采集 Agent 尚待开发。
