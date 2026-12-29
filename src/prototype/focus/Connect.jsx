import React, { useState, useEffect } from 'react'
import {
  Globe,
  HardDrives,
  Cloud,
  ArrowRight,
  ArrowLeft,
  CaretRight,
  Copy,
  Plus,
  SpinnerGap,
} from '@phosphor-icons/react'
import { initial, first, second, nodes } from './model'
import { vendors } from '../studio/dns'

const choices = [
  ['服务器', HardDrives, '安装轻量 Agent，自动发现网站和容器。'],
  ['网站', Globe, '输入网址，检查访问、解析和证书。'],
  ['云平台与 DNS', Cloud, '读取部署、域名和数据库服务状态。'],
]
const cloud = [
  ['Vercel', '项目、部署和域名'],
  ['Railway', '项目、环境与服务'],
  ['Supabase', '项目和服务健康'],
  ['Cloudflare', 'Pages 和 Workers'],
  ...vendors.map(([name, , scope]) => [name.includes('Cloudflare') ? 'Cloudflare DNS' : name, scope]),
]
export function Connect({ source, projects, apply, leave }) {
  const [step, to] = useState(source)
  const [url, input] = useState('')
  const [error, fail] = useState('')
  const [vendor, provider] = useState(cloud[0][0])
  const [batch, set] = useState([])
  const [reader, assign] = useState('')
  const [copy, label] = useState('')
  const [ready, loading] = useState(false)
  const [agent, method] = useState(false)
  const [allow, grant] = useState(false)
  const [editing, edit] = useState(false)
  useEffect(() => {
    if (ready) {
      const timer = setTimeout(() => {
        loading(false)
        to('确认')
      }, 900)
      return () => clearTimeout(timer)
    }
  }, [ready])
  const names = batch.filter((q) => q.checked && q.sources.includes('服务器')).map((q) => q.name)
  const chosen = batch.filter((q) => q.checked)
  const command = agent
    ? '演示说明：先核对服务器身份与只读权限，预览 Pascal Agent 安装范围，等我确认。此原型不执行安装。'
    : '# 仅演示 · pascal-agent install --read-only'
  function change(i, patch) {
    set(batch.map((q, j) => (i === j ? { ...q, ...patch } : q)))
  }
  function discover() {
    let incoming
    if (step === '网站') {
      try {
        const u = new URL(url.includes('://') ? url : 'https://' + url)
        if (
          !['http:', 'https:'].includes(u.protocol) ||
          !u.hostname.includes('.') ||
          u.username ||
          u.password ||
          u.search ||
          u.hash
        )
          throw Error()
        incoming = [
          {
            name: u.hostname,
            domain: u.hostname,
            http: u.protocol === 'http:',
            path: u.pathname,
            sources: ['网站'],
          },
        ]
      } catch {
        return fail('请填写完整的公开网址，不要包含账号、查询参数或密钥。')
      }
    } else if (step === '服务器')
      incoming = [first, second].map((name) => ({ name, sources: ['网站', '服务器'] }))
    else
      incoming = [
        {
          name:
            vendor === 'Supabase' || vendor === 'Vercel' || vendor === 'Railway'
              ? 'ThreadWiser'
              : first,
          sources: [vendor],
        },
      ]
    const next = batch.slice()
    for (const q of incoming) {
      const i = next.findIndex((a) => a.name === q.name)
      if (i === -1) next.push({ ...q, checked: true })
      else
        next[i] = {
          ...next[i],
          ...q,
          checked: true,
          sources: [...new Set([...next[i].sources, ...q.sources])],
        }
    }
    set(next)
    loading(true)
    grant(false)
    edit(false)
  }
  const preview = chosen.map((q) => {
    const old = projects.find((r) => r.name === q.name)
    return {
      ...old,
      ...q,
      i: old?.i ?? initial.find((r) => r.name === q.name)?.i ?? 11,
      reader: (names.includes(q.name) && q.name === reader) || old?.reader,
      sources: [...new Set([...(old?.sources || []), ...q.sources])],
    }
  })
  const assigned = names.includes(reader)
  const valid =
    preview.length > 0 &&
    preview.every((q) => q.name.trim() && q.name === q.name.trim()) &&
    new Set(preview.map((q) => q.name.toLowerCase())).size === preview.length
  return (
    <div className="connect">
      <button
        className="back"
        onClick={() => {
          fail('')
          label('')
          loading(false)
          grant(false)
          if (step === '确认') to('')
          else if (step) to(batch.length ? '确认' : '')
          else leave()
        }}
      >
        <ArrowLeft />
        {step ? '返回' : '今日简报'}
      </button>
      {ready ? (
        <section className="welcome">
          <SpinnerGap size={36} />
          <h2>正在识别项目和资源…</h2>
          <p>只读预览，尚未开始监控</p>
        </section>
      ) : !step ? (
        <>
          <h1>安装与集成</h1>
          <p>选一个来源开始，其他的可以稍后补充。</p>
          <section className="box">
            {choices.map(([name, Icon, desc]) => (
              <button
                key={name}
                className="jump"
                onClick={() => {
                  to(name)
                  label('')
                }}
              >
                <span className="tile">
                  <Icon weight="duotone" />
                </span>
                <b>
                  {name === '网站' ? '监控网站' : '连接' + name}
                  <small>{desc}</small>
                </b>
                <CaretRight />
              </button>
            ))}
          </section>
          {batch.length > 0 && (
            <button className="plain" onClick={() => to('确认')}>
              返回已发现的项目
              <ArrowRight />
            </button>
          )}
        </>
      ) : step === '确认' ? (
        <>
          <h1>发现了 {batch.length} 个项目</h1>
          <p>勾选要监控的项目。已有项目只补充新来源。</p>
          <section className="box">
            {batch.map((q, i) => (
              <div className="jump" key={i}>
                <input
                  type="checkbox"
                  aria-label={'监控 ' + q.name}
                  checked={q.checked}
                  onChange={(e) => change(i, { checked: e.target.checked })}
                />
                <div className="grow">
                  {editing ? (
                    <input
                      aria-label="项目名称"
                      value={q.name}
                      onChange={(e) => change(i, { name: e.target.value })}
                    />
                  ) : (
                    <b>{q.name}</b>
                  )}
                  <small>
                    {q.sources.join(' · ')}
                    {projects.some((r) => r.name === q.name) ? ' · 合并到现有项目' : ''}
                  </small>
                </div>
              </div>
            ))}
            <button className="plain" onClick={() => edit(!editing)}>
              {editing ? '完成编辑' : '纠正项目名称'}
            </button>
            {chosen.some((q) => q.sources.includes('服务器')) && (
              <label>
                Reader 后台服务归属不确定
                <select value={assigned ? reader : ''} onChange={(e) => assign(e.target.value)}>
                  <option value="">暂时跳过</option>
                  {names
                    .filter((n) => chosen.some((q) => q.name === n))
                    .map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                </select>
              </label>
            )}
          </section>
          {preview.map((q, i) => (
            <details key={i}>
              <summary>
                {q.name} · 预览 {nodes(q).length} 项资源
              </summary>
              {nodes(q).map((n) => (
                <p key={n.type + n.name}>
                  {n.type} · {n.name}
                </p>
              ))}
            </details>
          ))}
          {!valid && <p className="risk">请至少选择一个项目，名称不能为空或重复。</p>}
          <div className="row">
            <button className="plain" onClick={() => to('')}>
              <Plus />
              继续连接来源
            </button>
            <button className="primary" disabled={!valid} onClick={() => apply(preview)}>
              确认并开始监控
              <ArrowRight />
            </button>
          </div>
          <button className="back" onClick={leave}>
            取消本次接入
          </button>
        </>
      ) : (
        <>
          <h1>{step === '网站' ? '监控网站' : '连接' + step}</h1>
          <section className="box">
            {step === '网站' ? (
              <>
                <h2>输入要检查的网址</h2>
                <p>无需安装 Agent。将检查此页面和域名解析，HTTPS 网址还会检查证书。</p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    discover()
                  }}
                >
                  <input
                    aria-label="网址"
                    placeholder="https://example.com"
                    value={url}
                    onChange={(e) => {
                      input(e.target.value)
                      fail('')
                    }}
                  />
                  {error && <p className="risk">{error}</p>}
                  <button className="primary">
                    预览监控
                    <ArrowRight />
                  </button>
                </form>
              </>
            ) : step === '服务器' ? (
              <>
                <h2>在 Linux 服务器上安装 Agent</h2>
                <p>只读发现 Docker、Caddy 和 Nginx，不修改现有服务。</p>
                <nav>
                  {['自己安装', '交给智能体'].map((l, i) => (
                    <button
                      className={+agent === i ? 'chosen' : ''}
                      key={i}
                      onClick={() => {
                        method(!!i)
                        label('')
                      }}
                    >
                      {l}
                    </button>
                  ))}
                </nav>
                <p>
                  {agent
                    ? '将以下说明交给你的智能体。'
                    : '在服务器终端运行安装命令。此处为不可执行示例。'}
                </p>
                <code>{command}</code>
                <button
                  className="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(command)
                      label('已复制')
                    } catch {
                      label('请手动选择上方文字')
                    }
                  }}
                >
                  <Copy />
                  {copy || (agent ? '复制说明' : '复制示例命令')}
                </button>
                <p>等待服务器连接</p>
                <button className="primary" onClick={discover}>
                  模拟连接成功
                  <ArrowRight />
                </button>
              </>
            ) : (
              <>
                <h2>选择服务商</h2>
                <select
                  aria-label="服务商"
                  value={vendor}
                  onChange={(e) => {
                    provider(e.target.value)
                    grant(false)
                  }}
                >
                  {cloud.map(([n]) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
                <p>只读取{cloud.find(([n]) => n === vendor)[1]}，不会修改平台配置。</p>
                <label>
                  <input type="checkbox" checked={allow} onChange={(e) => grant(e.target.checked)} />
                  授权读取示例账号的生产环境
                </label>
                <button className="primary" disabled={!allow} onClick={discover}>
                  模拟授权并发现
                  <ArrowRight />
                </button>
              </>
            )}
          </section>
          <small>交互原型 · 不会发起网络检查或连接真实账号，请勿输入凭据。</small>
        </>
      )}
    </div>
  )
}
