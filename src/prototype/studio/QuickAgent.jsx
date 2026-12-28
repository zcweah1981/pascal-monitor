import React, { useState } from 'react'
import { Copy, TerminalWindow, Sparkle, ShieldCheck } from '@phosphor-icons/react'

const task =
  '请在指定 VPS 上先检查是否已安装，再用 Pascal 控制台的校验命令安装只读 Agent，选择自动发现，配对时由我输入一次性码，最后核对心跳和发现结果。'
// Show only the installer's final arguments. The demo never downloads or runs a script.
const command = '# 仅演示 · bash install.sh install https://monitor.example.com Orion-01 auto'

export function QuickAgent() {
  const [terminal, switchTo] = useState(false)
  const [feedback, notify] = useState('')
  const snippet = terminal ? command : task
  return (
    <div className="quickAgent">
      <div className="actions">
        {['交给智能体', 'VPS 终端'].map((label, i) => (
          <button
            key={label}
            type="button"
            aria-pressed={terminal === !!i}
            onClick={() => {
              switchTo(!!i)
              notify('')
            }}
          >
            {i ? <TerminalWindow /> : <Sparkle />}
            {label}
          </button>
        ))}
      </div>
      <p>
        {terminal
          ? '正式命令会自动下载并校验安装包，粘贴一次后按提示输入配对码。下方仅展示最后一步，复制后不会执行。'
          : '复制给已获该主机操作权限的智能体，例如 Codex 或 Claude Code。'}
      </p>
      <div className="agentSnippet">
        <span>{snippet}</span>
        <button
          type="button"
          className="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(snippet)
              notify(terminal ? '已复制示例，不会安装' : '已复制安装说明')
            } catch {
              notify('请选中上方文字手动复制')
            }
          }}
        >
          <Copy />
          {terminal ? '复制演示命令' : '复制给智能体'}
        </button>
        {feedback && <small role="status">{feedback}</small>}
      </div>
      <p className="bridgeTip">
        <ShieldCheck />
        配对码只在终端输入，不发给智能体。默认不授权远程维护。
      </p>
      <small>原型仅演示。正式安装在「服务器与设备 → 添加设备」获取命令，选择自动检测 Docker、Caddy 和 Nginx。</small>
    </div>
  )
}
