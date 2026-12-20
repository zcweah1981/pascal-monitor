import React, { useEffect, useState } from 'react'
import { Copy, DownloadSimple, ArrowRight } from '@phosphor-icons/react'
import { installCommand } from './install.js'

export function Install({ host, code, discovery }) {
  const [resident, select] = useState(false)
  const [mode, set] = useState('host')
  const [options, update] = useState({ socket: '', file: '', proxy: '', network: '' })
  const [hashes, manifest] = useState(null)
  const [info, notify] = useState('')
  useEffect(() => {
    fetch('/downloads/agents.json', { cache: 'no-store' })
      .then((r) => r.json())
      .then(manifest)
      .catch(() => manifest({}))
  }, [])
  const command = installCommand({ origin: location.origin, host, hashes, mode, resident, ...options })
  function field(name, label, example) {
    return (
      <label>
        {label}
        <input
          autoComplete="off"
          value={options[name]}
          placeholder={example}
          onChange={(e) => update({ ...options, [name]: e.target.value })}
        />
      </label>
    )
  }
  async function copy(text, msg) {
    try {
      await navigator.clipboard.writeText(text)
      notify(msg)
    } catch {
      notify('请手动复制')
    }
  }
  return (
    <div className="fields installWizard">
      <h2>
        <DownloadSimple />
        安装 Linux Agent
      </h2>
      <div className="row">
        <strong>{host}</strong>
        <small>Linux x86_64 / ARM64 · 自动校验 SHA-256</small>
      </div>
      <label>
        1　选择采集范围
        <select
          value={mode}
          onChange={(e) => {
            set(e.target.value)
            notify('')
          }}
        >
          <option value="host">仅主机身份与心跳</option>
          <option value="docker">Docker 容器与 Compose 项目</option>
          <option value="caddy">Docker + Caddy 路由</option>
          <option value="nginx">Docker + Nginx 路由</option>
        </select>
      </label>
      {mode !== 'host' && (
        <>
          {field('socket', '只读列表接口', '受限 Unix 套接字绝对路径')}
          <small>只允许读取裁剪后的容器列表。不要授予 Docker 控制权或使用原始 docker.sock。</small>
        </>
      )}
      {['caddy', 'nginx'].includes(mode) && (
        <>
          {field('proxy', '入口容器名', '填写实际代理容器名')}
          {field('file', '代理配置文件', '授权的只读配置绝对路径')}
          {mode === 'nginx' && field('network', '共享网络', '填写代理和上游所在的网络名')}
        </>
      )}
      <label>
        2　运行方式
        <select
          value={resident ? 'service' : 'once'}
          onChange={(e) => {
            select(e.target.value === 'service')
            notify('')
          }}
        >
          <option value="once">前台试用 · 关闭终端后停止</option>
          <option value="service">常驻运行 · 开机自启</option>
        </select>
      </label>
      {resident && (
        <small>
          使用专用普通用户登录，需 systemd 用户服务。管理员先为该账号执行 sudo loginctl enable-linger
          用户名。凭据仅保存在此用户的私有目录。
        </small>
      )}
      <strong>在目标主机用普通用户运行 Bash 命令</strong>
      {command ? (
        <>
          <pre>{command}</pre>
          <button className="border" onClick={() => copy(command, '已复制安装命令')}>
            <Copy />
            复制安装命令
          </button>
        </>
      ) : (
        <small>
          {!hashes
            ? '正在读取安装包信息…'
            : !hashes.amd64 || !hashes.arm64
              ? '服务端缺少 Linux 安装包'
              : '请补全授权信息。路径使用字母、数字、点、横线或下划线。'}
        </small>
      )}
      <small>
        需要 curl 和 sha256sum。
        {resident
          ? '不覆盖同名服务。检查状态可执行 systemctl --user status pascal-agent-' + host + '.service'
          : '每次安装创建独立私有目录，前台运行，Ctrl+C 停止。'}
      </small>
      <strong>3　在终端提示时输入配对码</strong>
      <code>{code}</code>
      <div className="between">
        <small>有效期 5 分钟，仅显示一次</small>
        <button onClick={() => copy(code, '已复制配对码')}>
          <Copy />
          复制配对码
        </button>
      </div>
      {info && (
        <small className="good" role="status">
          {info}
        </small>
      )}
      <button className="primary" onClick={() => discovery(host)}>
        查看发现结果
        <ArrowRight />
      </button>
    </div>
  )
}
