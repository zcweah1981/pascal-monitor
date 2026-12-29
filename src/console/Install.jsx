import React, { useEffect, useState } from 'react'
import { Copy, DownloadSimple, ArrowRight } from '@phosphor-icons/react'
import { installCommand, quickCommand, remoteOrigin } from './install.js'

export function Install({ host, code, discovery, assistant }) {
  const [resident, select] = useState(false)
  const [mode, set] = useState('host')
  const [quick, setQuick] = useState(true)
  const [action, choose] = useState(code ? 'install' : 'status')
  const [scope, permit] = useState('host')
  const [options, update] = useState({ socket: '', file: '', proxy: '', network: '' })
  const [hashes, manifest] = useState(null)
  const [info, notify] = useState('')
  useEffect(() => {
    if (!remoteOrigin(location.origin)) return
    fetch('/downloads/agents.json', { cache: 'no-store' })
      .then((r) => r.json())
      .then(manifest)
      .catch(() => manifest({ failed: true }))
  }, [])
  if (!remoteOrigin(location.origin)) return (
    <section className="taskSummary" role="status">
      <strong>请先配置目标主机可访问的 HTTPS 地址</strong>
      <p>当前地址不能用于跨主机安装。127.0.0.1 和 localhost 在 VPS 上指向它自己。请为控制台配置可达的域名和受目标主机信任的证书，再从该地址登录并获取安装命令。</p>
      <small>也可以先在「接入管理」中监控公网网址，无需 Agent。</small>
      {code && <details><summary>已配置可信地址，手动配对</summary><small>仅在目标主机的配对提示中输入一次性配对码，5 分钟内有效。</small><code>{code}</code></details>}
    </section>
  )
  const command = quick
    ? quickCommand({ origin: location.origin, host, hashes, action, scope })
    : installCommand({ origin: location.origin, host, hashes, mode, resident, ...options })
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
        {code ? '安装 Linux Agent' : '管理 Agent'}
      </h2>
      <div className="row">
        <strong>{host}</strong>
        <small>Linux x86_64 / ARM64 · 自动校验 SHA-256</small>
      </div>
      {code && (
        <div className="tabs">
          {['快捷安装', '普通用户安装'].map((label, i) => (
            <button
              key={label}
              className={quick === (i === 0) ? 'chosen' : ''}
              onClick={() => {
                setQuick(i === 0)
                choose('install')
                notify('')
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {quick ? (
        <>
          <label>
            操作
            <select
              value={action}
              onChange={(e) => {
                choose(e.target.value)
                notify('')
              }}
            >
              {code ? (
                <>
                  <option value="install">安装并常驻运行</option>
                  <option value="check">只检查环境与权限</option>
                </>
              ) : (
                <>
                  <option value="status">检查状态与版本</option>
                  <option value="enable-tasks">启用已授权的远程任务</option>
                  <option value="disable-tasks">关闭远程任务</option>
                  <option value="check">预检采集权限</option>
                  <option value="scope">调整只读采集范围</option>
                  <option value="upgrade">升级到当前版本</option>
                  <option value="uninstall">卸载并撤销设备</option>
                </>
              )}
            </select>
          </label>
          {(code || action === 'scope' || action === 'check') && (
            <label>
              授权范围
              <select
                value={scope}
                onChange={(e) => {
                  permit(e.target.value)
                  notify('')
                }}
              >
                <option value="host">主机指标、版本与心跳</option>
                <option value="systemd">主机和本机 systemd 服务</option>
                <option value="full">Docker、Caddy、Nginx 和 systemd 服务</option>
                <option value="auto">自动检测 Docker、Caddy 和 Nginx</option>
                <option value="docker">只读 Docker 列表</option>
                <option value="caddy">Docker 和 Caddy</option>
                <option value="nginx">Docker 和 Nginx</option>
              </select>
            </label>
          )}
          <small>
            {
              {
                install: '自动校验安装包，注册开机自启服务。常驻 Agent 使用独立低权限身份。',
                check: '检查所选权限，不配对、不注册服务。',
                status: '显示本机版本、权限和运行状态。',
                'enable-tasks':
                  '仅适用于新版快捷安装。先按设备详情准备本机策略。独立的维护服务将以管理员身份拉取白名单内的操作。',
                'disable-tasks': '停止拉取新任务，保留本机策略、审计和备份。',
                scope: '预检后更新读取助手，保留配对和历史。执行后请复扫。',
                upgrade: '保留配对和采集范围。首次上报失败时回退原版本。',
                uninstall: '核对主机标识后撤销凭据并卸载。保留已登记资源和历史记录。',
              }[action]
            }
          </small>
          {scope !== 'host' && (
            <small>{['full','systemd'].includes(scope) ? '只读识别本地服务名和激活状态，不读取服务环境、命令或日志。按需激活的服务请先核对运行预期。' : '按需启动本机只读助手，读取容器列表及获准的标准代理配置。不会改变容器或代理设置。'}</small>
          )}
          <strong>在目标服务器的 Bash 终端运行</strong>
        </>
      ) : (
        <>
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
        </>
      )}
      {command ? (
        <>
          <pre>{command}</pre>
          {assistant && action === 'install' && <button className="primary" onClick={() => copy(
            '请在我指定的 Linux 主机 ' + host + ' 上核对系统和安装范围，确认无冲突后执行以下命令。遇到权限或配对提示时停下让我在终端输入，不要收集凭据。\n' + command,
            '已复制智能体安装说明，不含配对码'
          )}>复制智能体安装说明</button>}
          <button className="border" onClick={() => copy(command, '已复制命令')}>
            <Copy />
            {action === 'install' ? '复制安装命令' : '复制命令'}
          </button>
        </>
      ) : (
        <small>
          {!hashes
            ? '正在读取安装包信息…'
            : hashes.failed ? '无法获取安装包信息，请检查网络和控制台证书后刷新。'
            : !hashes.amd64 || !hashes.arm64 || (quick && !hashes.installer)
              ? '服务端缺少 Linux 安装包'
              : '请补全授权信息。路径使用字母、数字、点、横线或下划线。'}
        </small>
      )}
      <small>
        需要 curl 和 sha256sum。
        {quick
          ? '快捷方式需要 root 或 sudo 及 systemd 250+。管理命令仅适用于快捷安装。'
          : resident
            ? '不覆盖同名服务。检查状态可执行 systemctl --user status pascal-agent-' + host + '.service'
            : '每次安装创建独立私有目录，前台运行，Ctrl+C 停止。'}
      </small>
      {action === 'install' && (
        <>
          <strong>在终端提示时输入配对码</strong>
          <code>{code}</code>
          <div className="between">
            <small>{discovery ? '5 分钟内有效，收到首份快照后自动进入发现页' : '签发后 5 分钟内有效，仅限本机使用'}</small>
            <button onClick={() => copy(code, '已复制配对码')}>
              <Copy />
              复制配对码
            </button>
          </div>
        </>
      )}
      {info && (
        <small className="good" role="status">
          {info}
        </small>
      )}
      {action === 'install' && discovery && (
        <button className="primary" onClick={() => discovery(host)}>
          查看发现结果
          <ArrowRight />
        </button>
      )}
    </div>
  )
}
