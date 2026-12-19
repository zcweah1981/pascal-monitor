# Prototype Instructions

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.
保留线路地图与运行回放两套视觉方案，使用多项目模拟场景，支持今日简报、AI 助手和独立资源总表。
统一为一个产品。明暗主题只控制视觉，默认进入今日简报。三板布局，顶部放 SaaS 费用、用户管理、搜索和账号，左侧仅放监控导航及工具，右侧为工作区，窄屏左侧抽屉，整体字号紧凑，项目内使用概览、拓扑图、明细表、性能、回放五个视图，资源中心独立跨项目查询。
统一核心，开源优先发布，Cloud 同步设计、邀请内测后再商业化。安装 Agent 后优先自动发现、选择与确认，再生成拓扑。首版不增加业务结果监控及第三方费用管理。
左侧项目和资源使用可折叠的二级菜单，动态显示项目与资源分类，资源正文不重复展示分类按钮。
