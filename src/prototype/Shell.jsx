import React,{useState,useRef,useEffect} from 'react'
import {List,MagnifyingGlass,Wallet,UsersThree,CaretDown,Bell,Buildings,ShieldCheck,Receipt,CheckCircle} from '@phosphor-icons/react'
import './shell.css'

const roles=['工作空间所有者','只读成员','平台管理员']
const phases=['自动续费','到期取消','宽限期 · 7 天','已降级']
const bills=['2026-12','2026-11','2026-10']
const members=[['林禾','所有者'],['陈墨','管理员'],['Alex','只读成员']]

export function useAccount(){
 const [role,setRole]=useState(roles[0])
 const [cycle,setCycle]=useState(0)
 const [team,setTeam]=useState(members)
 const [log,setLog]=useState([])
 const record=text=>setLog(old=>[text,...old])
 return {role,setRole,cycle,setCycle,team,setTeam,log,record}
}

export function TopBar({page,go,account,menu,options,risk}){
 const [panel,open]=useState(''),[term,search]=useState('')
 const bar=useRef(),input=useRef()
 const {role,setRole,cycle}=account
 useEffect(()=>{
  function outside(e){if(!bar.current?.contains(e.target))open('')}
  function keys(e){
   if(e.key==='Escape')open('')
   if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.closest('input,textarea,select,dialog,[contenteditable]')&&!document.querySelector('.overlay,dialog[open]')){
    e.preventDefault();open('search');input.current.focus()
   }
  }
  document.addEventListener('pointerdown',outside)
  document.addEventListener('keydown',keys)
  return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',keys)}
 },[])
 const toggle=t=>open(panel===t?'':t)
 function visit(t){open('');go(t)}
 const results=options.filter(([label,type])=>(label+type).toLowerCase().includes(term.trim().toLowerCase())).slice(0,8)
 function select(item){if(item){open('');search('');item[2]()}}
 return <div className="globalBar" ref={bar} role="banner" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))open('')}}>
  <button className="drawerTrigger" aria-label="打开菜单" onClick={()=>menu.current.showModal()}><List/></button>
  <button className="homeLink" aria-label="Pascal Monitor" onClick={()=>visit('brief')}><i>P</i><span>Pascal Monitor</span></button>
  <div className="spaceName"><Buildings/>松果工作室 <small>{cycle===3?'Free':'Studio'}</small></div>
  <div className={'globalSearch '+(panel==='search'?'searching':'')}>
   <button className="findTrigger" aria-label="全局搜索" onClick={()=>{open('search');input.current.focus()}}><MagnifyingGlass/></button>
   <input ref={input} value={term} aria-label="搜索项目、资源和功能" placeholder="搜索项目、资源和功能" onFocus={()=>open('search')} onClick={()=>open('search')} onChange={e=>{search(e.target.value);open('search')}} onKeyDown={e=>{if(e.key==='Enter')select(results[0])}}/><kbd>/</kbd>
   {panel==='search'&&<div className="barPanel results">{results.map((r,i)=><button key={i} onClick={()=>select(r)}>{r[0]}<small>{r[1]}</small></button>)}{!results.length&&<p>没有匹配结果</p>}</div>}
  </div>
  <div className="barLinks">
   <button className={page==='cloud'?'here':''} onClick={()=>visit('cloud')}><Wallet/>费用中心</button>
   <button className={page==='users'?'here':''} onClick={()=>visit('users')}><UsersThree/>用户管理</button>
   <button className="alerts" aria-label="查看待处理事件" onClick={()=>visit('events')}><Bell/>{risk>0&&<sup>{risk}</sup>}</button>
   <button className="profile" aria-label="账号菜单" aria-expanded={panel==='profile'} onClick={()=>toggle('profile')}><b>{role===roles[0]?'林':role===roles[1]?'A':'管'}</b><CaretDown/></button>
  </div>
  {panel==='profile'&&<div className="barPanel profileMenu">
   <b>松果工作室 · {cycle===3?'Free':'Studio'}</b>
   <small>预览身份 · 模拟权限</small>
   {roles.map(t=><button key={t} onClick={()=>{setRole(t);open('');if(t===roles[2])go('platform');else if(page==='platform')go('users')}}>{t}{role===t&&<CheckCircle/>}</button>)}
   {role===roles[2]&&<button onClick={()=>visit('platform')}><ShieldCheck/>平台管理</button>}
  </div>}
 </div>
}

export function CloudPage({page,account,hosts}){
 const {role,team,setTeam,cycle,setCycle,record,log}=account
 const [bill,view]=useState(null),[email,fill]=useState(''),[filter,query]=useState(''),[index,pick]=useState(0)
 const owner=role===roles[0],free=cycle===3
 const people=team.filter(([name])=>name.toLowerCase().includes(filter.trim().toLowerCase()))
 function renew(n){setCycle(n);record('松果工作室 · '+phases[n])}
 function invite(e){
  e.preventDefault()
  const address=email.trim().toLowerCase()
  if(!owner||!address||team.some(([name])=>name===address))return
  setTeam([...team,[address,'只读成员',true]]);fill('');query('');record('创建了模拟邀请')
 }
 const tenants=[['松果工作室',free?'Free':'Studio',free?'1 / 1':hosts+' / 10',team.length,phases[cycle]],['远山个人空间','Indie','2 / 3',1,'内测中'],['North Lab','邀请测试','1 / 1',2,'内测中']]
 const matching=tenants.filter(([name])=>name.toLowerCase().includes(filter.trim().toLowerCase()))
 const title={users:'用户管理',cloud:'费用中心',platform:'平台管理'}[page]
 return <main className="cloudPage">
 <div className="between heading"><div><h1>{title}</h1><p>{page==='platform'?'Pascal Cloud': '松果工作室'}　/　{role}</p></div><span className="demoLabel">模拟环境 · 不扣费、不发送邮件</span></div>
 {page==='cloud'&&<>
  <div className="billingSummary">
   <div><small>当前套餐</small><h2>{free?'Free':'Studio'} <small>{free?'免费':'$19 / 月'}</small></h2></div>
   <div><small>主机配额</small><h2>{free?'1 / 1':hosts+' / 10'}</h2></div>
   <div><small>订阅状态</small><h3>{phases[cycle]}</h3></div>
   {owner&&<div className="row"><button className="border" onClick={()=>renew((cycle+1)%4)}>{['模拟取消续费','模拟到期','模拟宽限期结束','模拟恢复订阅'][cycle]}</button>{cycle>0&&!free&&<button onClick={()=>renew(0)}>恢复续费</button>}</div>}
  </div>
  <p role="status">{['共享主机只计一次，账单仅包含 Pascal Cloud 订阅。','当前权益保留到本期结束，可随时恢复续费。','宽限期内继续检测，期满后只保留一台优先主机。','另有 '+(hosts-1)+' 台主机暂停探测，配置保留。'][cycle]}</p>
  <h2><Receipt/>订阅账单</h2>
  <div className="scroll"><table><thead><tr>{['账单月份','订单号','产品','金额','状态','操作'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>
   {bills.map(t=><React.Fragment key={t}><tr><td>{t}</td><td>PM-{t}-01</td><td>Studio 月付</td><td>$19.00</td><td className="good">已支付</td><td><button aria-expanded={bill===t} onClick={()=>view(bill===t?null:t)}>{bill===t?'收起':'详情'}</button></td></tr>
   {bill===t&&<tr><td colSpan="6">松果工作室 · {t} · Pascal Cloud Studio × 1　订阅 $19.00　附加费 $0.00　实付 $19.00</td></tr>}</React.Fragment>)}
  </tbody></table></div>
 </>}
 {page==='users'&&<>
  <div className="between"><h2>工作空间成员 · {team.length}</h2><input type="search" placeholder="搜索成员" value={filter} onChange={e=>query(e.target.value)}/></div>
  {owner&&<form className="row invite" onSubmit={invite}><input type="email" required value={email} onChange={e=>fill(e.target.value)} placeholder="成员邮箱" aria-label="成员邮箱"/><button className="primary">模拟邀请</button>{team.some(([name])=>name===email.trim().toLowerCase())&&<small>该成员已在列表中</small>}</form>}
  <div className="scroll"><table><thead><tr><th>用户</th><th>角色</th><th>状态</th><th>权限范围</th></tr></thead><tbody>
  {people.map(([name,r,pending])=><tr key={name}><td>{name}</td><td>{owner&&r!=='所有者'?<select aria-label={name+'的角色'} value={r} onChange={e=>{setTeam(team.map(a=>a[0]===name?[name,e.target.value,pending]:a));record('模拟更新成员权限')}}><option>管理员</option><option>只读成员</option></select>:r}</td><td>{pending?'待接受':'已加入'}</td><td>{pending?'待接受后生效':r==='所有者'?'订阅、成员及监控':r==='管理员'?'管理项目与资源':'查看监控'}</td></tr>)}
  </tbody></table></div>{!people.length&&<p>未找到成员。</p>}
 </>}
 {page==='platform'&&role===roles[2]&&<>
  <div className="between heading"><h2>工作空间管理</h2><input type="search" placeholder="搜索工作空间" value={filter} onChange={e=>{query(e.target.value);pick(0)}}/></div>
  {matching.map(([name,plan,cap,num,status],i)=><button key={name} className={'item '+(i===index?'on':'')} onClick={()=>pick(i)}>{name}<small>{plan} · 主机 {cap} · {num} 位成员</small><b>{status}</b></button>)}
  <p>平台仅显示汇总状态，隐藏客户配置和日志。</p>
  {matching.length?<button className="border" onClick={()=>record('已模拟发送用量摘要给 '+matching[index][0]+' 所有者')}>模拟发送用量摘要</button>:<p>未找到工作空间。</p>}
  <h3>审计记录</h3>{log.length?log.map((l,i)=><p key={i}>{l}</p>):<small>暂无操作</small>}
 </>}
 </main>
}
