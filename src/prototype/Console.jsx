import {TopBar,CloudPage,useAccount} from './Shell'
import {Setup,Imported,ImportedCards,groups,owner} from './Discovery'
import React,{useState as use,useEffect} from 'react'
import {Plugs,List,TreeStructure,Database,Bell,Sparkle,Stack,CalendarBlank,ChartLine,Sun,Moon,Globe,Cloud,HardDrives,LockKey,Pulse,Cube,ShieldCheck,ArrowRight,ArrowSquareOut,Play,Pause,X,CheckCircle,Warning,ArrowsLeftRight,Robot,PaperPlaneTilt,Gear,Clock,Flask,ArrowLeft,GlobeHemisphereEast,Envelope,CloudArrowUp,Timer,Newspaper,CaretRight} from '@phosphor-icons/react'
import {projects,model,scenes,clock,hh} from './data'
import {Tracks,Replay,Spark} from './Charts'
const icons={域名:Globe,DNS:TreeStructure,VPS:HardDrives,网站:Pulse,Docker:Cube,数据库:Database,备份:CloudArrowUp,Worker:Timer,云平台:Cloud,'TLS 证书':LockKey,SEO:ChartLine}
const cats=['VPS','Docker','网站','域名','TLS 证书','DNS','数据库','Worker','云平台','备份','SEO']
const pages={install:['安装与集成',Plugs],brief:['今日简报',Newspaper],projects:['项目',Stack],assets:['资源',Database],events:['事件',Bell],ai:['AI 助手',Sparkle],notices:['通知',Gear]}
const views={overview:['概览',Stack],map:['拓扑图',TreeStructure],list:['明细表',Database],perf:['性能',ChartLine],time:['回放',Clock]}
const params=new URLSearchParams(location.search)
const initialView=Object.hasOwn(views,params.get('view'))||['install','cloud','users','assets','projects'].includes(params.get('view'))?params.get('view'):'brief'
function initDark(){if(params.has('night'))return true;if(params.has('light'))return false;try{return localStorage.getItem('pascal-look')==='dark'}catch{return false}}
const themes=['light','dark']
function Tag({level,children}){return <span className={'tag '+level}>{level==='good'?<CheckCircle/>:<Warning/>}{children}</span>}
const labels={good:'正常',warn:'预警',red:'异常',unknown:'未知'}
export function App(){
const [saved,save]=use(()=>{try{return JSON.parse(localStorage.getItem('pascal-demo-orion-v1'))||[]}catch{return []}})
const [targetNode,locate]=use(null)
function commit(rows){save(rows);try{localStorage.setItem('pascal-demo-orion-v1',JSON.stringify(rows))}catch{}}
function show(group,id){locate({group:group||groups(saved)[0],id});go('discovered')}

const [dark,theme]=use(initDark),[page,pageTo]=use(initialView),[pid,pick]=use(0),[modes,setModes]=use([0,0,0,0,0]),[sel,choose]=use(6),[dialog,popup]=use(''),[cat,category]=use('VPS'),[detail,inspect]=use(null),[minute,seek]=use(1202),[span,period]=use(24),[query,search]=use(''),[sort,order]=use([0,1]),[only,filter]=use(false),[play,run]=use(false),[ask,input]=use(''),[chat,history]=use([]),[channels,enable]=use(['Telegram']),[test,preview]=use(''),[agent,connect]=use('Codex')
const all=projects.map((p,i)=>model(p,modes[i])),m=all[pid],nodes=all.flatMap(p=>p.nodes).concat(saved.map(r=>({...r,fields:{读数:r.value,采集源:'Orion-01'}}))),risk=all.filter(p=>p.active).sort((a,b)=>['立即','今日','本周'].indexOf(a.priority)-['立即','今日','本周'].indexOf(b.priority)),n=m.nodes[sel]||m.nodes[m.focus],iFocus=m.focus
const Icon=icons[n.cat],important=n.i===iFocus,Proj=<select aria-label="切换项目" value={pid} onChange={e=>project(+e.target.value,page)}>{all.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
function sectionFor(dest){
 if(dest==='assets')return 'assets'
 return dest==='projects'||dest==='discovered'||Object.hasOwn(views,dest)?'projects':null
}
const [branch,expandMenu]=use(()=>sectionFor(initialView))
const [floating,floatMenu]=use(false)
function go(dest){expandMenu(sectionFor(dest));floatMenu(false);menu.current?.close();if(dest==='time'&&minute<1440-span*60)period(24);if(dest==="map"&&minute<0)seek(clock(m.time));expand(null);pageTo(dest);run(false);popup('');inspect(null);scrollTo(0,0)}
function project(id,dest,index){let p=all[id];resetFilters();pick(id);choose(index??p.focus);seek(clock(p.time));go(dest)}
const [origin,setOrigin]=use(null)
const [keyword,find]=use(''),[kind,selectKind]=use(''),[abnormal,problems]=use(false),[target,watch]=use(-1),[drawer,expand]=use(null),[listQuery,searchProjects]=use('')
const inProject=Object.hasOwn(views,page)
const picked=drawer===null?null:m.nodes[drawer]
function resetFilters(){find('');selectKind('');problems(false);watch(-1)}
function switchMode(){
 theme(!dark)
 try{localStorage.setItem('pascal-look',dark?'light':'dark')}catch{}
}
function projectsPage(){
 const matches=all.filter(p=>(p.name+' '+p.domain).toLowerCase().includes(listQuery.trim().toLowerCase()))
 return <main>{heading('项目','按业务查看访问、依赖和近期变化',<input aria-label="搜索项目" value={listQuery} placeholder="搜索项目或域名" onChange={e=>searchProjects(e.target.value)}/>)}
 <div className="portfolio"><ImportedCards rows={saved} show={show} query={listQuery}/>{matches.map(p=><button className="projectCard" key={p.id} onClick={()=>project(p.id,'overview')}>
 <div className="projectTitle"><Stack/><span><b>{p.name}</b><small>{p.domain}</small></span><CaretRight/></div>
 <div className="between"><Tag level={p.level}>{p.title}</Tag><small>{p.nodes.length} 项资源</small></div>
 <p>{p.impact}</p>
 <div className="statline"><span>{p.a}　{p.fault?'超时':p.x+' ms'}</span><span>{p.b}　{p.y+' ms'}</span></div></button>)}</div>
 {!matches.length&&!groups(saved).some(g=>saved.some(r=>(!r.group||r.group===g)&&[owner({group:g}),r.name].some(v=>v.toLowerCase().includes(listQuery.trim().toLowerCase()))))&&<p>未找到项目。<button onClick={()=>searchProjects('')}>清除搜索</button></p>}</main>
}
function projectShell(){
 return <div className="project">
 <div className="projectBar"><div className="between"><div className="row identity"><button onClick={()=>go('projects')}><ArrowLeft/>全部项目</button><strong>{m.name}</strong><small>{m.domain}</small>{status()}</div><button className="border" onClick={()=>go('ai')}><Sparkle/>分析此项目</button></div>
 <div className="viewTabs" aria-label="项目视图">{Object.entries(views).map(([k,[t,I]])=><button key={k} aria-current={k===page?'page':undefined} onClick={()=>go(k)}><I/>{t}</button>)}</div></div>
 {({overview,map,list:inventory,perf:performanceView,time})[page]()}
 {picked&&<div className="overlay" onClick={()=>expand(null)}><section className="nodeDetails" role="dialog" aria-label="节点详情" onClick={e=>e.stopPropagation()}><div className="between"><h2>{picked.name}</h2><button aria-label="关闭详情" onClick={()=>expand(null)}><X/></button></div><div className="row"><Tag level={picked.status}>{labels[picked.status]}</Tag>{picked.cat} · {m.name}</div>{fields(picked)}
 {picked.i===m.focus&&<p>{m.impact} {m.fix}</p>}
 <div className="row"><button className="border" onClick={()=>{choose(picked.i);go('map')}}>拓扑定位</button>{picked.metric?.length>0&&<button className="border" onClick={()=>{watch(picked.i);go('perf')}}>性能趋势</button>}<button className="primary" onClick={()=>open(picked)}>完整资源详情<ArrowSquareOut/></button></div>
 </section></div>}</div>
}
function overview(){
 return <main><div className="briefing"><div><small>最近检查 · {m.time}</small><h2>{m.title}</h2><p>{m.impact}</p></div><button className="primary" onClick={()=>{choose(m.focus);go('map')}}>查看影响路径<ArrowRight/></button></div>
 <div className="split"><section><h2>项目状态</h2>{groups(saved).map(g=><button className="item" key={g} onClick={()=>show(g)}>{owner({group:g})}<small>Orion-01 · 已接入</small><ArrowRight/></button>)}{[4,5].map(i=>{let r=m.nodes[i];return <button className="item" key={i} onClick={()=>expand(i)}><div><b>{r.name}</b><small>{i===4?m.h:m.k}</small></div>{r.status!=='red'&&<Spark v={i===4?m.x:m.y}/>}<Tag level={r.status}>{r.value}</Tag></button>})}
 <button className="item" onClick={()=>go('list')}><b>项目资源 · {m.nodes.length}</b><span>{m.nodes.filter(r=>r.status!=='good').length} 项需关注</span><CaretRight/></button></section>
 <section><h2>近期变化</h2>{timeline()}</section></div>
 <div className="between"><h2>依赖与资源</h2><button onClick={()=>go('list')}>查看明细表<CaretRight/></button></div>
 <div className="dep">{m.nodes.map(r=>{let I=icons[r.cat];return <button key={r.i} onClick={()=>expand(r.i)}><I/><span>{r.name}<small>{r.cat}</small></span><b className={r.status}>{r.value}</b></button>})}</div></main>
}
function inventory(){
 const rows=m.nodes.filter(r=>(!abnormal||r.status!=='good')&&(!kind||kind===r.cat)&&[r.name,r.cat,r.value].join(' ').toLowerCase().includes(keyword.trim().toLowerCase()))
 return <main><div className="between heading"><h2>资源明细 <small>{rows.length} / {m.nodes.length}</small></h2>
 <div className="row"><input value={keyword} onChange={e=>find(e.target.value)} placeholder="搜索节点或指标" aria-label="搜索项目资源"/><select value={kind} aria-label="项目资源分类" onChange={e=>selectKind(e.target.value)}><option value="">全部类型</option>{[...new Set(m.nodes.map(r=>r.cat))].map(k=><option key={k}>{k}</option>)}</select><button className={abnormal?'active':'border'} aria-pressed={abnormal} onClick={()=>problems(!abnormal)}>仅看异常</button></div></div>
 <div className="scroll detailList"><table><thead><tr>{['资源','类型','状态','当前读数','检查信息','查看'].map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>{rows.map(r=>{let I=icons[r.cat];return <tr key={r.i} onClick={()=>expand(r.i)}><td><button><I/>{r.name}</button></td><td>{r.cat}</td><td><Tag level={r.status}>{labels[r.status]}</Tag></td><td>{r.value}</td><td>{Object.entries(r.fields).slice(0,2).map(([k,v])=>k+' '+v).join(' · ')}</td><td><button onClick={e=>{e.stopPropagation();choose(r.i);go('map')}}><TreeStructure/>定位</button></td></tr>})}</tbody></table></div>{!rows.length&&<p>当前筛选没有结果。<button onClick={resetFilters}>重置筛选</button></p>}</main>
}
function performanceView(){
 const measured=m.nodes.filter(r=>r.metric?.length)
 return <main><div className="between heading"><h2>性能趋势</h2><div className="row"><select aria-label="性能监控对象" value={target} onChange={e=>watch(+e.target.value)}><option value={-1}>所有可用指标</option>{measured.map(r=><option key={r.i} value={r.i}>{r.name}</option>)}</select><div className="segments">{[6,24,168,720].map((v,i)=><button key={v} className={span===v?'active':''} onClick={()=>period(v)}>{['6 小时','24 小时','7 天','30 天'][i]}</button>)}</div></div></div>
 {m.fault&&<p className="red">{m.h} 心跳中断，缺失的性能读数不计为零。</p>}
 {measured.filter(r=>target===-1||target===r.i).map(r=><div key={r.i}><button onClick={()=>expand(r.i)}><b>{r.name}</b><small>{r.cat}</small><CaretRight/></button><div className="plots">{r.metric.map(([t,v,u],i)=><section key={t}><div className="between"><small>{t}</small><b>{v}{u}</b></div><Spark large v={v} j={i} span={span}/><div className="between"><small>{span<24?span+' 小时':span/24+' 天'}前</small><small>现在</small></div></section>)}</div></div>)}</main>
}
function open(r){if(r.p==="agent")return show(r.group,r.id);if(inProject)setOrigin({pid,page,sel:r.i});else if(page!=='assets')setOrigin(null);if(r.cat!==cat){search('');filter(false);order([0,1])}go('assets');inspect(r);category(r.cat)}
function table(t){category(t);search('');order([0,1]);filter(false);go('assets')}
function move(v){seek(v);run(false);choose(v>=clock(m.time)?m.focus:v>=677?3:1)}
useEffect(()=>{if(!play)return;let id=setInterval(()=>{let v=minute+18;if(v>1439){run(false);seek(1439)}else{seek(v);choose(v>=clock(m.time)?m.focus:v>=677?3:1)}},350);return()=>clearInterval(id)},[play,minute,pid])
useEffect(()=>{let f=e=>{if(e.key==='Escape'){popup('');expand(null)}};window.addEventListener('keydown',f);return()=>window.removeEventListener('keydown',f)},[])
function nav(k){
 const [title,Icon]=pages[k]
 const current=sectionFor(page)
 if(k!=='projects'&&k!=='assets'){
  const active=page===k
  return <button key={k} aria-current={active?'page':undefined} title={title} className={active?'on':''}
   onClick={()=>{setOrigin(null);go(k)}} aria-label={title}><Icon/><span>{title}</span>
   {k==='events'&&risk.length>0&&<em>{risk.length}</em>}</button>
 }
 const expanded=branch===k
 function toggle(){
  const rail=matchMedia('(min-width:761px) and (max-width:1100px)').matches
  const opening=!expanded||(rail&&!floating)
  expandMenu(opening?k:null)
  floatMenu(rail&&opening)
 }
 function leaf(name,Symbol,selected,action,count){
  return <button key={name} aria-current={selected?'page':undefined} className={selected?'on':''}
   onClick={()=>{setOrigin(null);action()}}><Symbol/><span>{name}</span>{count!=null&&<small>{count}</small>}</button>
 }
 return <div className="navBranch" key={k}>
  <button title={title} aria-label={title} aria-expanded={expanded} aria-controls={k+'-links'}
   className={current===k?'branchActive':''} onClick={toggle}>
   <Icon/><span>{title}</span><CaretRight className="navArrow"/>
  </button>
  <div className="navLeaves" id={k+'-links'} hidden={!expanded}>
   {k==='projects'?<>
    {leaf('全部项目',Stack,page==='projects',()=>{searchProjects('');go('projects')},all.length+groups(saved).length)}
    {all.map(p=>leaf(p.name,Cube,inProject&&p.id===pid,()=>project(p.id,inProject?page:'overview')))}
    {groups(saved).map(g=>leaf(owner({group:g}),Cube,page==='discovered'&&targetNode?.group===g,()=>show(g)))}
   </>:cats.map(t=>leaf(t,icons[t],page==='assets'&&cat===t,()=>table(t),nodes.filter(r=>r.cat===t).length))}
  </div>
 </div>
}
function heading(t,sub,action){return <div className="between heading"><div><h1>{t}</h1><p>{sub}</p></div>{action}</div>}

function status(){return <Tag level={m.slow||m.fault?'red':'good'}>{m.fault?'部分中断':m.slow?'业务延迟':'访问正常'}</Tag>}
function timeline(){return <div className="timeline">{m.events.map(([time,title,text],i)=><button key={time} onClick={()=>{go('time');period(24);move(clock(time))}}><b>{time}</b><span>{title}</span><small>{text}</small></button>)}</div>}
function map(){return <div className="workspace"><div className="routepage">
<div className="row meta"><b>访问路径</b><small>{m.a} · {m.h}</small><small>{m.b} · {m.k}</small></div>
<Tracks m={m} dark={dark} sel={sel} choose={i=>{choose(i);if(innerWidth<900)expand(i)}} icons={icons}/>
<div className="row related">{m.nodes.slice(7).map(r=><button className={sel===r.i?'active':'border'} key={r.i} onClick={()=>{choose(r.i);if(innerWidth<900)expand(r.i)}}>{r.name}</button>)}</div><div className="tools"><button onClick={()=>{if(minute>=1439)seek(0);run(!play)}} aria-label={play?'暂停':'播放'}>{play?<Pause/>:<Play/>}</button><div className="grow"><div className="between"><b>运行回放　<small>近 24 小时</small></b><button onClick={()=>{period(24);go('time')}}>{hh(minute)}　{minute>=clock(m.time)?m.title:minute>=677?'部署完成':'例行检查'}<ArrowSquareOut/></button></div><input aria-label="运行回放时间" type="range" min="0" max="1439" value={minute} onChange={e=>move(+e.target.value)}/><div className="between">{['00:00','06:00','12:00','18:00','24:00'].map(t=><small key={t}>{t}</small>)}</div></div></div></div>
<section className="inspector"><div className="between"><h2><Icon/>{n.name}</h2><Tag level={n.status}>{labels[n.status]}</Tag></div><small>{m.name}　/　{n.cat}</small>
<div className={'note '+n.status}><h3>{n.status==='good'?<CheckCircle/>:<Warning/>}{important?m.title:n.value}</h3><p>{important?m.impact:n.status==='unknown'?'等待主机恢复上报。':Object.values(n.fields).slice(0,2).join(' · ')}</p>{important&&<b>{m.fault?'部分路径中断':m.slow?'用户任务延迟':'当前访问正常'}</b>}</div>
{fields(n)}<h3>证据时间线</h3>{timeline()}

<button className="primary" onClick={()=>important?popup('检查依据'):open(n)}>{important&&pid===0&&m.s===0?'查看配置差异':important?'查看检查依据':'查看资源详情'}<ArrowSquareOut/></button></section></div>}
function fields(n){return <div className="fields">{Object.entries(n.fields).map(([k,v])=><div key={k} className="between"><span>{k}</span><b>{v}</b></div>)}</div>}
function time(){return <main className="playback"><div className="between"><h2>运行回放</h2><div className="row"><div className="row border"><CalendarBlank/>2026-12-20</div><div className="segments">{[6,24,168,720].map((v,i)=><button key={i} className={span===v?'active':''} onClick={()=>{period(v);seek(clock(m.time))}}>{['6 小时','24 小时','7 天','30 天'][i]}</button>)}</div></div></div>

<div className="strip">{[4,5,6,1].map(i=>{let r=m.nodes[i],I=i===2&&!pid?Cloud:icons[r.cat];return <button key={i} onClick={()=>open(r)}><I/>{i===4?m.a+' · '+m.h:i===5?m.b+' · '+m.k:r.name}<b className={r.status}>{r.value}</b></button>})}</div>
<Replay {...{m,dark,span,minute,setMinute:seek}}/>
<div className="between rec"><h2>重要变更　<small>模拟记录</small></h2></div><div className="history">{timeline()}<button className="primary" onClick={()=>project(pid,'map')}>查看影响路径<ArrowRight/></button></div></main>}
function brief(){return <main>{heading('今日简报',(all.length+groups(saved).length)+' 个项目 · '+nodes.length+' 个资源 · 12 月 20 日',<button className="border" onClick={()=>go('projects')}>全部项目<ArrowRight/></button>)}
<div className="briefing"><div><small>今天先处理</small><h2>{risk.length?risk[0].name+' · '+risk[0].title:'所有业务均已通过检查'}</h2><p>{risk[0]?.impact||'没有需要立即处理的事件。'}</p></div><button className="primary" onClick={()=>project(risk[0]?.id??0,'map')}>查看影响路径<ArrowRight/></button></div>
<div className="split"><section><h2>用户任务</h2>{all.map(p=><button className="item" key={p.id} onClick={()=>project(p.id,'overview')}><div><b>{p.name}</b><small>{p.a} / {p.b}</small></div><Spark v={p.y} j={p.id}/><Tag level={p.level}>{p.fault?'中断':p.slow?'延迟':p.active?'可用 · 有风险':'正常'}</Tag></button>)}</section>
<section><h2>待办 · {risk.length}</h2>{risk.map(p=><button key={p.id} className="item" onClick={()=>project(p.id,'ai')}><div><b>{p.title}</b><small>{p.name} · {p.time}</small></div><b className={p.level}>{p.priority}</b></button>)}</section></div>
<h2>未来 180 天</h2><div className="chips">{nodes.filter(r=>(r.p!=='agent'||(r.cat!=='VPS'&&parseInt(r.value.replace(/[^0-9]/g,''))<=180))&&['VPS','域名','TLS 证书'].includes(r.cat)).map(r=><button className="border" key={r.p+'-'+r.i} onClick={()=>open(r)}>{r.name}　{r.fields['租期剩余']||r.fields['剩余天数']||r.value}</button>)}</div></main>}
function assets(){
if(detail){let p=all[detail.p],r=detail
return <main><div className="row">{origin&&<button onClick={()=>{pick(origin.pid);choose(origin.sel);go(origin.page);setOrigin(null)}}><ArrowLeft/>返回项目{views[origin.page][0]}</button>}<button onClick={()=>inspect(null)}><ArrowLeft/>返回{cat}总表</button></div>{heading(r.name,p.name+' / '+r.cat,<Tag level={r.status}>{labels[r.status]}</Tag>)}
<div className="split"><section>{fields(r)}</section><section><h2>维护影响预览</h2><p>暂停 {r.name} 可能影响{r.i===2?p.a:r.i===3?p.b:r.cat==='备份'?'灾难恢复':p.a+'、'+p.b}。当前仅按模拟依赖推演。</p><div className="row"><button className="primary" onClick={()=>project(r.p,'map',r.i)}>在拓扑定位</button><button onClick={()=>project(r.p,'ai',r.i)}>询问 AI</button></div></section></div>
{r.metric?.length>0&&<><div className="between"><h2>性能趋势</h2><div className="segments">{[6,24,168].map(t=><button key={t} className={span===t?'active':''} onClick={()=>period(t)}>{t===168?'7 天':t+' 小时'}</button>)}</div></div><div className="plots">{r.metric.map(([label,v,u],j)=><section key={label}><div className="between">{label}<b>{v}{u}</b></div><Spark {...{v,j,span}} large/></section>)}</div></>}
<h2>关联资源</h2>{p.nodes.filter(a=>a.i!==r.i).map(a=><button key={a.i} className="item" onClick={()=>open(a)}>{a.name}<small>{a.cat}</small><b className={a.status}>{a.value}</b></button>)}</main>}
const source=nodes.filter(r=>r.cat===cat),keys=[...new Set(source.slice().sort((a,b)=>Number(b.p==='agent')-Number(a.p==='agent')).flatMap(r=>Object.keys(r.fields)))].filter(k=>!['数据','心跳'].includes(k)).slice(0,5)
const cell=r=>[r.name,r.p==="agent"?owner(r):projects[r.p].name,labels[r.status],...keys.map(k=>r.fields[k]??'—')]
let rows=source.filter(r=>(!only||r.status!=='good')&&cell(r).join(' ').toLowerCase().includes(query.toLowerCase())).sort((a,b)=>sort[1]*cell(a)[sort[0]]?.localeCompare(cell(b)[sort[0]],'zh',{numeric:true}))
return <main>{heading('资源中心','跨项目查看 · '+nodes.length+' 项资源',<button className="border" onClick={()=>go("install")}>添加监控</button>)}<div className="between heading"><h2>{cat} · {rows.length}</h2><div className="row"><input placeholder="搜索资源或项目" value={query} onChange={e=>search(e.target.value)}/><button className={only?'active':'border'} onClick={()=>filter(!only)}>仅看异常</button></div></div>
<div className="scroll"><table><thead><tr>{['名称','所属项目','状态',...keys].map((k,i)=><th key={i}><button onClick={()=>order([i,sort[0]===i?-sort[1]:1])}>{k}{sort[0]===i&&<ArrowsLeftRight style={{transform:'rotate(90deg)'}}/>}</button></th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.p+'-'+r.i} onClick={()=>open(r)}>{cell(r).map((v,i)=><td key={i}>{i===2?<Tag level={r.status}>{v}</Tag>:i===0?<button>{v}</button>:v}</td>)}</tr>)}</tbody></table></div>{!rows.length&&<p>没有匹配资源。<button onClick={()=>table(cat)}>重置筛选</button></p>}</main>}
function events(){return <main>{heading('事件记录','按影响合并同一项目的信号',<button className="border" onClick={()=>go('notices')}>通知渠道</button>)}{all.slice().sort((a,b)=>clock(b.time)-clock(a.time)).map(p=><section key={p.id} className="event"><div className="between"><h3>{p.time}　{p.name} · {p.title}</h3><Tag level={p.level}>{p.priority}</Tag></div><p>{p.impact}</p><div className="row"><button onClick={()=>project(p.id,'time')}>回放</button><button onClick={()=>project(p.id,'map')}>影响路径</button><button onClick={()=>project(p.id,'ai')}>AI 分析</button></div></section>)}</main>}
function send(q){q=q.trim();if(!q)return
const p=all.find(a=>q.toLowerCase().includes(a.name.split(' ')[0].toLowerCase()))||m
const answer=/优先|先处理|所有项目/.test(q)?risk.map(a=>a.name+' · '+a.priority+' · '+a.title).join('；')||'暂无风险':/修复|解决|建议|下一步/.test(q)?p.fix:/重启|暂停|维护/.test(q)?'操作前请先确认 '+p.h+' 的备用路径。'+p.a+' 可能中断，恢复后需验证完整业务流程。':/证据|原因|为什么/.test(q)?p.proof:p.impact+' '+p.proof+' '+p.fix
history([{q,answer,agent,id:p.id,time:p.time},...chat]);input('')}
function ai(){return <main>{heading('AI 助手','本地模拟回答 · MCP 只读 · 不执行操作',<div className="row">{Proj}<select aria-label="AI 客户端" value={agent} onChange={e=>connect(e.target.value)}>{['Codex','Hermes Agent','Claude'].map(a=><option key={a}>{a}</option>)}</select></div>)}
<div className="split"><section><h2><Sparkle/>{m.title}</h2><p>{m.impact}</p><h3>证据</h3><p>{m.proof}</p><h3>建议</h3><p>{m.fix}</p><div className="row"><button className="border" onClick={()=>go('time')}>查看回放</button><button className="primary" onClick={()=>project(pid,'map')}>查看影响路径</button></div></section>
<section><h2>向 {agent} 提问</h2><div className="chips">{['所有项目先处理什么？','为什么出现异常？','建议下一步做什么？','维护主机会影响什么？'].map(q=><button key={q} onClick={()=>send(q)}>{q}</button>)}</div><form onSubmit={e=>{e.preventDefault();send(ask)}} className="row"><input className="grow" placeholder="输入问题，按场景模拟回答" value={ask} onChange={e=>input(e.target.value)}/><button className="primary" aria-label="发送问题"><PaperPlaneTilt/></button></form></section></div>
{chat.map((a,j)=><section className="event" key={j}><small>{a.agent} · {all[a.id].name} · {a.time} 的模拟快照</small><h3>{a.q}</h3><p>{a.answer}</p><button onClick={()=>project(a.id,'time')}>当前项目记录<ArrowSquareOut/></button></section>)}</main>}
function notices(){return <main>{heading('通知中心','仅在当前页面模拟启用和测试，不向外部发送消息',Proj)}<div className="chips">{['Telegram','邮件 SMTP','企业微信','钉钉','飞书','Slack','Teams','Discord','Webhook','短信','PagerDuty','浏览器推送'].map(c=><button className={channels.includes(c)?'active':''} key={c} onClick={()=>{preview('');enable(channels.includes(c)?channels.filter(a=>a!==c):channels.concat(c))}}>{channels.includes(c)&&<CheckCircle/>}{c}</button>)}</div><section className="event"><h2>通知预览</h2><p>{m.name} · {m.title}　{m.impact}</p><button className="primary" disabled={!channels.length} onClick={()=>preview('已模拟投递至 '+channels.join('、'))}>模拟测试</button><p>{test}</p></section></main>}
const menu=React.useRef(null)
const [mobile,setMobile]=use(()=>matchMedia('(max-width: 760px)').matches)
useEffect(()=>{
 const screen=matchMedia('(max-width: 760px)')
 const change=()=>{setMobile(screen.matches);floatMenu(false)}
 screen.addEventListener('change',change)
 return ()=>screen.removeEventListener('change',change)
},[])
const account=useAccount()
const options=[
 ['费用中心','订阅账单',()=>go('cloud')],['用户管理','成员权限',()=>go('users')],
 ...['brief','events','ai','install','notices'].map(k=>[pages[k][0],'功能',()=>go(k)]),
 ...all.map(p=>[p.name,'项目',()=>project(p.id,'overview')]),
 ...groups(saved).map(g=>[owner({group:g}),'项目',()=>show(g)]),
 ...cats.map(t=>[t,'分类',()=>table(t)]),
 ...nodes.map(r=>[r.name,r.cat,()=>open(r)])
]
const sidebar=<aside className={'sidebar'+(floating?' floating':'')} onKeyDown={e=>{if(e.key==='Escape')floatMenu(false)}}>
 <nav aria-label="主菜单">{['brief','projects','assets','events','ai','install'].map(nav)}</nav>
 <div className="sideActions">
  <button title="模拟场景" aria-label="模拟场景" onClick={()=>{menu.current?.close();popup('模拟场景')}}><Flask/><span>模拟场景</span></button>
  <button className={page==='notices'?'on':''} aria-label="通知设置" title="通知设置" onClick={()=>go('notices')}><Gear/><span>通知设置</span></button>
  <button aria-label={dark?'切换浅色':'切换深色'} title={dark?'切换浅色':'切换深色'} onClick={switchMode}>{dark?<Sun/>:<Moon/>}<span>{dark?'切换浅色':'切换深色'}</span></button>
 </div>
</aside>
return <div className={'app '+themes[+dark]}>
<TopBar {...{page,go,account,menu,options,risk:risk.length}}/>
{floating&&<button aria-label="收起侧栏" className="railShade" onClick={()=>floatMenu(false)}/>}{mobile?<>
<dialog ref={menu} aria-label="导航" onClick={e=>{if(e.target===menu.current)menu.current.close()}}>{sidebar}<button className="closeNav" aria-label="关闭菜单" onClick={()=>menu.current.close()}><X/></button></dialog></>:sidebar}
<div className="content">
{page==='install'?<Setup {...{rows:saved,commit,show,go}}/>:['cloud','users','platform'].includes(page)?<CloudPage key={page} page={page} account={account} hosts={nodes.filter(r=>r.cat==='VPS').length}/>:page==='discovered'?<Imported key={targetNode.group} rows={saved} go={go} initial={targetNode}/>:inProject?projectShell():({brief,projects:projectsPage,assets,events,ai,notices})[page]()}
</div>
{dialog&&<div className="overlay" onClick={()=>popup('')}><section role="dialog" aria-label={dialog} onClick={e=>e.stopPropagation()}><div className="between"><h2>{dialog}</h2><button onClick={()=>popup('')} aria-label="关闭"><X/></button></div>
{dialog==='模拟场景'?<><p>仅改变所选项目，所有视图同步更新。</p>{all.map(p=><label className="between" key={p.id}>{p.name}<select value={p.s} onChange={e=>{let j=+e.target.value;setModes(modes.map((a,i)=>i===p.id?j:a));if(pid===p.id){watch(-1);let q=model(projects[pid],j);choose(q.focus);seek(clock(q.time))}inspect(null);run(false)}}>{scenes.map((s,i)=><option key={i} value={i}>{i?s:p.title}</option>)}</select></label>)}<div className="between"><button onClick={()=>{watch(-1);setModes(modes.map(()=>0));choose(6);seek(clock(projects[pid].time));inspect(null)}}>恢复示例</button><button className="primary" onClick={()=>go('brief')}>查看今日简报</button></div></>:dialog==='添加监控'?<><p>{cat} · 选择项目预览默认规则</p><select value={pid} onChange={e=>{pick(+e.target.value);choose(all[+e.target.value].focus)}}>{all.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select><p>每 5 分钟检查，异常后 30 秒复测。有效期每天检查一次，通知按项目继承。演示不保存资源。</p></>:<><h3>{m.title}</h3><p>{m.proof}</p>{!pid&&!m.s&&<pre>上次校验　Caddy 配置 v18<br/>当前配置　Caddy 配置 v19<br/>差异　　　移除旧站点路由</pre>}<p>{m.fix}</p><button className="primary" onClick={()=>go('ai')}>交给 AI 分析</button></>}
</section></div>}
</div>}

