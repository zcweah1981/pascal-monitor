import React,{useState,useEffect} from 'react'
import {HardDrives,Cube,Globe,Pulse,Database,LockKey,CheckCircle,ArrowRight,ArrowLeft,ArrowDown,TreeStructure,Copy,ShieldCheck,TerminalWindow,Plugs,Warning,ArrowsClockwise,Stack} from '@phosphor-icons/react'
import {Spark} from './Charts'
import './discovery.css'

const names=['共享基础设施','松果文档','蓝鲸相册','预发布环境','待归类']
const symbols={'域名':Globe,'TLS 证书':LockKey,'Docker':Cube,'VPS':HardDrives,'网站':Pulse,'数据库':Database}
const inventory=[
 ['vps','VPS','Orion-01',0,'Ubuntu 24.04 · 4 核 / 8 GB','CPU 18%',18],
 ['edge','Docker','caddy-edge',0,'代理路由 · 2 个站点','运行 32 天',3],
 ['docs','域名','pine.example',1,'Caddy 站点地址','剩余 182 天'],
 ['tls','TLS 证书','pine.example TLS',1,'HTTPS 握手 · 证书有效期','剩余 64 天'],
 ['http','网站','pine.example /',1,'HTTPS · 反向代理入口','200 · 86 ms',86],
 ['web','Docker','pine-web',1,'Compose · pine / web','运行 12 天',8],
 ['db','数据库','pine-postgres',1,'Compose · pine / postgres','进程在线'],
 ['photo','域名','whale.example',2,'Caddy 站点地址','剩余 95 天'],
 ['album','网站','whale.example /',2,'HTTPS · 反向代理入口','200 · 128 ms',128],
 ['img','Docker','whale-api',2,'Compose · whale / api','运行 6 天',16],
 ['stage','Docker','pine-stage',3,'测试环境 · 已停止','已停止'],
 ['task','Docker','migrate-once',4,'一次性任务 · 已退出','已退出'],
 ['tool','Docker','worker-07',4,'运行中 · 无项目标签','运行 2 天',4]
].map(([id,cat,name,group,proof,value,metric],i)=>({id,cat,name,group,proof,value,metric,i,p:'agent',status:['stage','task'].includes(id)?'unknown':'good'}))
const byId=id=>inventory.find(x=>x.id===id)
const paths=[['docs','tls'],['tls','http'],['docs','http'],['http','edge'],['edge','web'],['web','db'],['photo','album'],['album','edge'],['edge','img']]
const steps=['安装 Agent','发现资源','确认归类','初始化预览','项目拓扑']
const modes=['Linux','Docker','Docker Compose']
const examples=['pascal-agent pair --token <一次性配对码>','docker run --name pascal-agent <已验证镜像>','services:\n  agent:\n    image: <已验证镜像>']
export function groups(rows){
 return [...new Set(rows.map(r=>r.group))].filter(Boolean).sort()
}
function projectSet(rows,g){return rows.filter(r=>!r.group||r.group===g)}
export const owner=r=>names[r.group]
export function ImportedCards({rows,show,query}){
 return groups(rows).map(g=>{
  const selected=projectSet(rows,g)
  if(![names[g],...selected.map(r=>r.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))return null
  return <button className="projectCard" key={g} onClick={()=>show(g)}>
   <div className="projectTitle"><Stack/><span><b>{names[g]}</b><small>Orion-01 · Agent 自动发现</small></span><ArrowRight/></div>
   <div className="between"><b className="good">已初始化</b><small>{selected.length} 项资源（含共享）</small></div>
   <p>{selected.filter(r=>r.group).map(r=>r.name).join(' · ')}</p></button>
 })
}
function Chip({r}){
 const Icon=symbols[r.cat]
 return <span className="device"><Icon/><span><b>{r.name}</b><small>{r.proof}</small></span></span>
}
export function Setup({rows,commit,show,go}){
 const [step,set]=useState(0),[mode,switchMode]=useState(0),[limited,limit]=useState(false),[scan,tick]=useState(0)
 const [copied,copy]=useState(''),[assigned,assign]=useState({}),[chosen,select]=useState([]),[freq,rate]=useState('5'),[connection,connect]=useState('正常')
 const next=n=>{set(n);window.scrollTo(0,0)}
 const source=inventory.filter(r=>!limited||!['Docker','数据库'].includes(r.cat))
 const known=r=>rows.some(a=>a.id===r.id)
 const pending=source.filter(r=>!known(r))
 const recommended=pending.filter(r=>r.group<3).map(r=>r.id)
 const selected=pending.filter(r=>chosen.includes(r.id)).map(r=>({...r,group:assigned[r.id]??r.group,frequency:freq}))
 const unresolved=selected.some(r=>r.group===4)
 const all=[...rows,...selected]
 function start(){
  limit(connection==='容器权限不足')
  tick(0);assign({});next(1)
 }
 useEffect(()=>{
  if(step!==1||scan>=4||connection==='连接超时')return
  const t=setTimeout(()=>tick(scan+1),320)
  return ()=>clearTimeout(t)
 },[step,scan,connection])
 function toggle(ids,on){select(on?[...new Set([...chosen,...ids])]:chosen.filter(x=>!ids.includes(x)))}
 const fixed=r=>r.id==='vps'
 const eligible=pending.filter(r=>!fixed(r)).map(r=>r.id)
 const fresh=groups(all).filter(g=>!groups(rows).includes(g))
 const band=<div className="scanSteps">{steps.map((t,i)=><span className={i===step?'current':i<step?'done':''} key={t}><b>{i<step?<CheckCircle/>:i+1}</b>{t}</span>)}</div>
 return <main className="setup">
  <div className="between"><h1>{['安装与集成','发现资源','确认归类','初始化预览','已完成初始化'][step]}</h1><span className="demoLabel">模拟环境 · 不连接真实主机</span></div>
  {band}
  {step===0&&<>
   {rows.length>0&&<button className="item" onClick={()=>show(groups(rows)[0])}><HardDrives/>Orion-01 已接入 · {rows.length} 项资源 <b>查看拓扑 →</b></button>}
   <div className="installGrid"><div>
   <h2><TerminalWindow/>{rows.length?'重新发现主机资源':'接入第一台 Linux 主机'}</h2><p>一次配对，自动识别容器、反向代理和网站。确认后才会创建监控。</p>
   <div className="row">{modes.map((t,i)=><button key={t} className={mode===i?'active':'border'} onClick={()=>{switchMode(i);copy('')}}>{t}</button>)}</div>
   <div className="terminal"><div className="between"><small>{modes[mode]} · 示例模板，无法执行</small><button onClick={async()=>{try{await navigator.clipboard.writeText(examples[mode]);copy('已复制')}catch{copy('请选中文本复制')}}}><Copy/>{copied||'复制示例'}</button></div><code>{examples[mode]}</code></div>
   <div className="permission"><ShieldCheck/><div><b>出站连接 · 只读采集</b><p>只上传主机指标、容器标签摘要与代理路由。密码、私钥及环境变量留在本机。</p></div></div>
   <div className="between"><select aria-label="模拟连接情况" value={connection} onChange={e=>connect(e.target.value)}>{['正常','容器权限不足','连接超时'].map(x=><option key={x}>{x}</option>)}</select>
   <button className="primary" onClick={start}>{rows.length?'重新扫描':'模拟连接并扫描'}<ArrowRight/></button></div></div>
   <div className="hostArt"><div className="network"><div><Globe/><LockKey/><Pulse/></div><ArrowDown/><div><Cube/><Database/></div><ArrowDown/><HardDrives/></div><h3>Orion-01</h3><small>Ubuntu 24.04　·　4 核　·　8 GB</small></div></div>
   <div className="integrationLinks">{rows.length>0&&<button onClick={()=>{commit([]);next(0)}}>重置本机演示</button>}<button onClick={()=>go('assets')}><Plugs/>已有资源 <ArrowRight/></button><button onClick={()=>go('notices')}>通知渠道 <ArrowRight/></button></div>
  </>}
  {step===1&&<div className="scanResult" aria-live="polite">
   <h2><HardDrives/>Orion-01</h2>
   {connection==='连接超时'?<><p>未收到心跳。请检查出站网络与配对码有效期。</p><button className="primary" onClick={()=>{connect('正常');tick(0)}}>模拟重新配对</button></>:<>
   <p>{scan===4?'扫描完成 · '+source.length+' 项可见资源，其中 '+pending.length+' 项待确认':'正在收集已授权的资源元数据…'}</p>
   <progress value={scan} max="4"/>
   {['系统与硬件','容器与数据库','域名与证书','网站与项目关联'].map((t,i)=><div className="between scanLine" key={t}>{t}{scan<=i?<small>检测中</small>:i===1&&limited?<b className="warn">未授权 · 已跳过</b>:<CheckCircle className="good"/>}</div>)}
   {limited&&<button onClick={()=>{connect('正常');limit(false);tick(0)}}><ArrowsClockwise/>模拟授予元数据权限并复扫</button>}
   <div className="endRow"><button className="primary" disabled={scan!==4} onClick={()=>{if(!pending.length)return show(groups(rows)[0]);select(recommended);next(2)}}>{pending.length?'选择资源':'无新增，查看拓扑'}<ArrowRight/></button></div></>}
   <button onClick={()=>next(0)}><ArrowLeft/>返回安装</button></div>}
  {step===2&&<div className="pickGrid"><div>
   <div className="between"><h3>Orion-01 <small>· {pending.length} 项待确认</small></h3><div className="row"><button onClick={()=>select(recommended)}>推荐选择</button><button onClick={()=>toggle(eligible,true)}>全选</button><button onClick={()=>toggle(eligible,false)}>清空可选</button></div></div>
   {names.map((name,g)=>{
    const items=pending.filter(r=>r.group===g)
    if(!items.length)return null
    const ids=items.filter(r=>!fixed(r)).map(r=>r.id)
    return <div className="resourceGroup" key={g}>
    <div className="between"><label><input type="checkbox" disabled={!ids.length} ref={el=>{if(el)el.indeterminate=items.some(r=>chosen.includes(r.id))&&!items.every(r=>chosen.includes(r.id))}} checked={items.every(r=>chosen.includes(r.id))} onChange={e=>toggle(ids,e.target.checked)}/><b>{name}</b></label><small>{['跨项目复用','高可信 · 路由与 Compose','高可信 · 路由与 Compose','默认排除','需人工确认'][g]}</small></div>
    {items.map(r=><div key={r.id} className="pickItem"><label><input type="checkbox" checked={chosen.includes(r.id)} disabled={fixed(r)} onChange={e=>toggle([r.id],e.target.checked)}/><Chip r={r}/></label>
    {g>0?<select aria-label={r.name+' 归属'} value={assigned[r.id]??g} onChange={e=>assign({...assigned,[r.id]:+e.target.value})}>{names.map((t,k)=>k>0&&<option key={k} value={k}>{t}</option>)}</select>:<small>{fixed(r)?'主机必选':'共享代理'}</small>}</div>)}</div>
   })}
   </div><div className="summaryBox"><h3><TreeStructure/>本次将添加</h3>
    <div className="figures"><div><b>{fresh.length}</b>新项目</div><div><b>{selected.length}</b>新资源</div><div><b>{pending.length-selected.length}</b>跳过</div></div>
    {groups(all).map(g=><div className="between tally" key={g}>{names[g]}<b>{all.filter(r=>r.group===g).length} 项</b></div>)}
    <p>共享资源只记录一次。已接入的 {rows.length} 项不重复创建。</p>
    {unresolved&&<p className="warn">请为待归类的资源指定项目，或取消勾选。</p>}
    {!groups(all).length&&<p>至少选择一个项目中的资源。</p>}
    <button className="primary" disabled={!selected.length||unresolved||!groups(all).length} onClick={()=>next(3)}>预览初始化<ArrowRight/></button><button onClick={()=>next(0)}>取消并返回</button></div></div>}
  {step===3&&<div className="scanResult"><h2>新增 {selected.length} 项资源 · 保留 {rows.length} 项</h2><p>确认后更新当前浏览器中的模拟工作空间。</p>
   {names.map((t,g)=>selected.some(r=>r.group===g)&&<div className="scanLine" key={t}><b>{t}</b><div>{selected.filter(r=>r.group===g).map(r=>r.name).join(' · ')}</div></div>)}
   {selected.some(r=>r.cat==='网站')&&<label className="between scanLine">新增网站探测频率<select value={freq} onChange={e=>rate(e.target.value)}>{[1,3,5,10].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select></label>}
   <p>Agent 每 60 秒汇总一次。域名和证书每日检查。已停止的服务仅登记，等待启用。</p>
   <div className="between"><button onClick={()=>next(2)}><ArrowLeft/>修改选择</button><button className="primary" onClick={()=>{commit(all);next(4)}}>确认并生成拓扑<ArrowRight/></button></div></div>}
  {step===4&&<><p className="good">Orion-01 · 已登记 {rows.length} 项资源，归入 {groups(rows).length} 个项目。</p><Imported rows={rows} go={go} embedded/></>}
 </main>
}

export function Imported({rows,go,initial,embedded=false}){
 const [group,setGroup]=useState(initial?.group||groups(rows)[0])
 const [focus,pick]=useState(initial?.id),[view,tab]=useState('拓扑图'),[moment,seek]=useState(2)
 const list=projectSet(rows,group)
 const r=list.find(n=>n.id===focus)||list.find(n=>n.cat==='网站')||list[0]
 const edges=paths.filter(([a,b])=>list.some(x=>x.id===a)&&list.some(x=>x.id===b)&&!(a==='docs'&&b==='http'&&list.some(x=>x.id==='tls')))
 const routes=[]
 for(const n of list.filter(n=>n.id!=='vps'&&!edges.some(([,to])=>to===n.id))){
  const chain=[n]
  while(true){
   const link=edges.find(([a])=>a===chain.at(-1).id)
   if(!link)break
   chain.push(byId(link[1]))
  }
  routes.push(chain)
 }
 const events=['主机配对成功','本地元数据扫描完成','用户已确认监控范围']
 function node(n){
  const Icon=symbols[n.cat]
  return <button key={n.id} title={n.name} aria-label={n.name} className={'graphNode '+(r.id===n.id?'marked':'')} onClick={()=>{pick(n.id);if(innerWidth<1000)document.querySelector(".diagramLayout .summaryBox")?.scrollIntoView({block:"nearest"})}}><Icon/><b className="fullName">{n.name}</b><b className="compactName">{{docs:"域名",photo:"域名",tls:"TLS 证书",http:"文档首页",album:"相册首页",db:"Postgres",task:"迁移任务"}[n.id]||n.name}</b><small className={n.status}>{n.value}</small></button>
 }
 const Body=embedded?'div':'main'
 return <Body className="imported">
 <div className="between">
 <div className="row">{!embedded&&<button onClick={()=>go('projects')}><ArrowLeft/>全部项目</button>}{!embedded?<strong>{names[group]}</strong>:<select aria-label="已接入项目" value={group} onChange={e=>{setGroup(+e.target.value);pick(null)}}>{groups(rows).map(g=><option key={g} value={g}>{names[g]}</option>)}</select>}<small>{list.length} 项资源 · 模拟数据</small></div>
 <button onClick={()=>go('notices')}>配置通知<ArrowRight/></button></div>
 <div className="viewTabs">{['概览','拓扑图','明细表','性能','回放'].map(t=><button key={t} aria-current={view===t?'page':undefined} onClick={()=>tab(t)}>{t}</button>)}</div>
 {view==='拓扑图'&&<div className="diagramLayout">
 <div className="graph"><small>宿主机 · 已关联 {groups(rows).length} 个项目</small>{node(list.find(n=>n.id==='vps'))}
 {routes.map(chain=><div className="chain" key={chain[0].id}>{chain.map((n,i)=><React.Fragment key={n.id}>{i>0&&<ArrowRight/>}{node(n)}</React.Fragment>)}</div>)}
 <small>箭头表示已发现的依赖。未确认的服务单独列出。</small></div>
 <div className="summaryBox"><small>节点详情　/　{r.cat}</small><h3>{r.name}</h3><b className={r.status}>{r.value}</b><p>{r.proof}</p>
 <div className="scanLine">归属 · {owner(r)}</div><div className="scanLine">{r.status==='unknown'?'仅登记，等待启用':r.cat==='网站'?'每 '+r.frequency+' 分钟探测':['域名','TLS 证书'].includes(r.cat)?'每日检查':'每 60 秒汇总'}</div>
 {r.metric&&<Spark v={r.metric}/>}<button className="border" onClick={()=>tab('明细表')}>查看明细表</button></div></div>}
 {['明细表','概览'].includes(view)&&<div>{view==='概览'&&<p>{list.filter(n=>n.status==='good').length} 项已验证 · {list.filter(n=>n.status!=='good').length} 项等待启用</p>}
 {list.map(n=><button className={'item '+(r.id===n.id?'on':'')} key={n.id} onClick={()=>{pick(n.id);tab('拓扑图')}}><Chip r={n}/><b>{n.value}</b><ArrowRight/></button>)}</div>}
 {view==='性能'&&<div className="plots">{list.filter(n=>n.metric).map(n=><section key={n.id}><h3>{n.name} · {n.cat==='网站'?'延迟 ms':'CPU %'} · {n.metric}</h3><Spark v={n.metric} large/></section>)}</div>}
 {view==='回放'&&<div className="scanResult"><h3>{events[moment]}</h3><input type="range" aria-label="接入回放" min="0" max="2" value={moment} onChange={e=>seek(+e.target.value)}/>{events.map((t,i)=><button className={'item '+(moment===i?'on':'')} key={t} onClick={()=>seek(i)}>第 {i+1} 步　{t}</button>)}</div>}
 {embedded&&<div className="endRow"><button onClick={()=>go('assets')}>资源中心</button><button className="primary" onClick={()=>go('projects')}>查看全部项目</button></div>}
 </Body>
}

