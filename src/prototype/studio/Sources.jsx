import React, { useState } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  HardDrives,
  Cloud,
  Globe,
  Browser,
  ShieldCheck,
  CheckCircle,
  TreeStructure,
  Plus,
  MagnifyingGlass,
  CalendarCheck,
  Database,
} from '@phosphor-icons/react'
import { Header, Field, Line, Modal, useStudio } from './UI'
import { website, visible } from './model'
import { providers, sources } from './platforms'
import { findings } from './findings'
import { Brand, Grant } from './Bridge'
import { NewProject } from './Projects'
import './sources.css'

function Website({ close, done }) {
  const { change } = useStudio()
  const [url, set] = useState('')
  const [error, warn] = useState(false)
  return (
    <Modal title="从网址发现" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const site = website(url.trim(), '', '生产')[1]
          if (!site) return warn(true)
          change('已识别网址', (d) => {
            d.entries = [...new Set([...(d.entries || []), site.url])]
          })
          done()
        }}
      >
        <Field label="公开网址" hint="输入一个网址即可识别网站、域名和 HTTPS 证书。">
          <input
            required
            placeholder="https://shop.example.com"
            value={url}
            onChange={(e) => {
              set(e.target.value)
              warn(false)
            }}
          />
        </Field>
        {error && (
          <p role="alert" className="warn">
            请填写完整的公开网址，不要包含账号、参数或锚点。
          </p>
        )}
        <div className="actions end">
          <button type="button" className="outline" onClick={close}>
            取消
          </button>
          <button className="primary">
            发现资源 <ArrowRight />
          </button>
        </div>
      </form>
    </Modal>
  )
}
export function Sources() {
  const { s, go, r, query } = useStudio()
  const [dialog, open] = useState(r.mode === 'address' ? 'web' : '')
  const close = () => open('')
  const hosts = Object.values(s.findHosts || {}).filter(
    (h) => !s.nodes.some((n) => n.id === h.machine && (n.revoked || (!visible(n) && !n.pairing))),
  )
  const accounts = s.dnsAccounts || []
  const platforms = providers.filter((v) => v !== 'VPS')
  const connected = platforms.filter((v) => s.grants?.[v])
  const entries = s.entries || []
  const inventory = r.mode === 'connected'
  const cloud = r.mode === 'providers'
  const { list, infra, loose } = findings(s)
  const ready = list.filter((g) => g.state === '可直接监控').length
  const needs = list.filter((g) => g.state === '需确认').length
  const total = hosts.length + accounts.length + connected.length + entries.length
  const link = (mode) => go('install', '', { mode })
  const results = () => link('results')
  const scan = () => link('scan')
  const choices = [
    [
      HardDrives,
      'VPS 服务器',
      '安装轻量 Agent，发现网站、容器和后台服务。',
      '安装 Agent',
      () => link('agent'),
      hosts.length,
    ],
    [
      Globe,
      'DNS 服务商',
      '从解析记录发现域名、网站和证书，支持多个账号。',
      '连接 DNS',
      () => link('dns-add'),
      accounts.length,
    ],
    [
      Cloud,
      '云平台',
      '关联 Vercel、Railway、Cloudflare 和 Supabase。',
      '连接云平台',
      () => link('providers'),
      connected.length,
    ],
    [Browser, '网站地址', '只有一个网址？直接检查网站和 HTTPS 证书。', '输入网址', () => open('web'), entries.length],
  ]
  const matches = (v) => v.toLowerCase().includes(query.toLowerCase())
  if (inventory || cloud)
    return (
      <>
        <button className="crumb" onClick={() => go('install')}>
          <ArrowLeft />
          连接来源
        </button>
        <Header
          title={cloud ? '连接云平台' : '已连接来源'}
          sub={cloud ? '使用演示授权，只读取你选择的环境。' : '管理发现范围。已确认的检查和历史会独立保留。'}
        >
          {total > 0 && (
            <button className="primary" onClick={results}>
              查看发现结果 <ArrowRight />
            </button>
          )}
        </Header>
        <section className="bridge sourceList">
          {inventory && (
            <>
              {!total && (
                <Line title="还没有连接来源" sub="先连接任意一个来源即可。">
                  <button className="link" onClick={() => go('install')}>
                    添加来源
                  </button>
                </Line>
              )}
              {hosts
                .filter((h) => matches(h.label))
                .map((h) => (
                  <Line key={h.machine} title={h.label} sub={'VPS · ' + h.limited}>
                    <button
                      className="link"
                      onClick={() => (s.nodes.some((n) => n.id === h.machine) ? go('devices') : results)}
                    >
                      {s.nodes.some((n) => n.id === h.machine) ? '管理设备' : '查看候选'}
                    </button>
                  </Line>
                ))}
              {accounts
                .filter((a) => matches(a.name + a.account + a.zone))
                .map((a) => (
                  <Line key={a.id} title={a.name + ' · ' + a.account} sub={'DNS · ' + a.zone}>
                    <button className="link" onClick={() => link('dns-add')}>
                      管理账号
                    </button>
                  </Line>
                ))}
              {entries.filter(matches).map((url) => (
                <Line key={url} title={url} sub="手动输入的网址" onClick={results} />
              ))}
            </>
          )}
          <div className="providerList">
            {(inventory ? connected : platforms).filter(matches).map((v) => (
              <div className="providerRow" key={v}>
                <Brand name={v} />
                <div>
                  <b>{sources[v][1]}</b>
                  <small>{sources[v][2]}</small>
                </div>
                <span className={s.grants?.[v] ? 'ok' : 'muted'}>
                  {s.grants?.[v] ? s.access[v] : s.grants?.[v] === false ? '已撤销' : '未连接'}
                </span>
                <button
                  className="outline"
                  aria-label={v + (s.grants?.[v] ? ' 管理授权' : ' 只读接入')}
                  onClick={() => open(v)}
                >
                  {s.grants?.[v] ? '管理授权' : '只读接入'}
                </button>
              </div>
            ))}
          </div>
          <div className="actions end">
            <button className="link" onClick={() => go('install')}>
              <Plus />
              添加其他来源
            </button>
          </div>
        </section>
        {dialog && <Grant name={dialog} close={close} connected={scan} />}
      </>
    )
  return (
    <>
      <Header
        title={total ? '连接来源' : '发现你的项目'}
        sub="任选一个来源开始。Pascal 会整理资源并建议项目归属，你可以随时补充其他来源。"
      />
      <div className="sourceHub">
        <section aria-label="选择来源">
          {choices
            .filter(([, v, sub]) => matches(v + sub))
            .map(([I, name, sub, label, action, count]) => (
              <div className="sourceChoice" key={name}>
                <span className="foundIcon">
                  <I />
                </span>
                <div>
                  <h3>
                    {name} {count > 0 && <small className="ok">已连接 {count}</small>}
                  </h3>
                  <p>{sub}</p>
                </div>
                <button className="outline" onClick={action}>
                  {label}
                  <ArrowRight />
                </button>
              </div>
            ))}
          <details>
            <summary>更多接入方式</summary>
            <div className="actions">
              <button onClick={() => link('links')}>
                <TreeStructure />
                跨平台关联
              </button>
              {s.projects.length > 0 && (
                <>
                  <button onClick={() => link('cloud')}>
                    <Database />
                    数据库
                  </button>
                  <button onClick={() => link('job')}>
                    <CalendarCheck />
                    任务与 AI 助手
                  </button>
                </>
              )}
              <button onClick={() => open('create')}>
                <Plus />
                手动创建项目
              </button>
            </div>
          </details>
        </section>
        <aside className="sourceSteps">
          <h2>{total ? '发现进度' : '接下来会发生什么？'}</h2>
          {[
            [
              MagnifyingGlass,
              '只读发现',
              total
                ? total +
                  ' 个来源 · ' +
                  (list.reduce((a, g) => a + g.items.length, 0) + infra.length + loose.length) +
                  ' 项资源'
                : '提取资源和关联线索，不修改服务器或解析。',
            ],
            [
              TreeStructure,
              '核对项目与拓扑',
              total ? list.length + ' 个项目 · ' + needs + ' 个需确认' : '按业务查看关联，随时纠正归属和环境。',
            ],
            [
              CheckCircle,
              '确认后开始监控',
              total ? ready + ' 个项目可直接监控' : '自主选择范围，确认后再进行首次检查。',
            ],
          ].map(([I, title, sub]) => (
            <div key={title}>
              <I />
              <div>
                <b>{title}</b>
                <small>{sub}</small>
              </div>
            </div>
          ))}
          {total > 0 ? (
            <button className="primary" onClick={results}>
              查看发现结果 <ArrowRight />
            </button>
          ) : (
            <small>
              <ShieldCheck />
              仅演示，无需填写真实密钥
            </small>
          )}
        </aside>
      </div>
      {dialog === 'web' && <Website close={close} done={scan} />}
      {dialog === 'create' && <NewProject close={close} />}
    </>
  )
}
