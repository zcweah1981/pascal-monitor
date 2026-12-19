export const projects=[
[0,'Hermes 中文站','hermes-zh.com','国内','境外','腾讯云','ServerHost','国内证书','续签校验失败','网站仍可访问，当前证书剩余 90 天。','配置指纹发生变化，自动续签在校验阶段停止。','对照批准的 Caddy 配置，复核差异后重新检查续签。','20:02',86,182,'TLS 证书','今日'],
[1,'拾光周报','digest.example','工作台','周报生成','Railway','report-worker','任务心跳','Worker 心跳延迟','工作台可访问，Worker 已连续错过两次心跳。','最近一次心跳在 21:58，网站探测仍正常。','先查看 Worker 运行状态并检查上报网络。','22:06',119,308,'Worker','立即'],
[2,'星桥商城','shop.example','商品页','结算接口','海湾 VPS','checkout-api','PostgreSQL','连接占用 94%','浏览正常，结算等待时间升至 1.26 秒。','94 / 100 个连接正在使用。最近部署后空闲事务增加。','检查连接池释放和长事务，先用测试订单验证结算。','21:32',92,1260,'数据库','立即'],
[3,'山海图库','gallery.example','作品集','图片 API','Vercel','image-api','回源延迟','图片回源变慢','图片仍可访问，回源时间较昨日增加。','近 24 小时回源耗时上升，缓存命中率降至 67%。','检查热门原图的缓存键和过期时间。','19:46',78,236,'云平台','本周'],
[4,'北辰笔记','notes.example','阅读','同步','Sign','notes-sync','异地快照','备份延迟 32 小时','读写正常，最新内容尚无可验证的异地副本。','上传任务返回 403，上一次可恢复快照在昨天 14:40。','核对存储权限，补做快照并完成隔离恢复测试。','18:10',65,145,'备份','今日']
].map(([id,name,domain,a,b,h,k,r,title,impact,proof,fix,time,x,y,type,priority])=>({id,name,domain,a,b,h,k,r,title,impact,proof,fix,time,x,y,type,priority}))
export const scenes=['待处理','正常运行','入口中断','恢复验证']
export const clock=t=>+t.slice(0,2)*60+ +t.slice(3)
export const hh=m=>[Math.floor(m/60),Math.floor(m%60)].map(v=>String(v).padStart(2,'0')).join(':')
export function model(p,s){
const fault=s===2,base=s===0,active=fault||base,slow=base&&[1,2].includes(p.id),level=fault||slow?'red':base?'warn':'good',role=fault?'门户':p.r
const title=[p.title,'全部检查通过',p.a+'入口超时','服务已恢复'][s],impact=[p.impact,'两条业务路径正常，最近一次检查通过。',p.a+'请求连续两次超时，'+p.b+'仍有响应。','连续三次复测通过，继续观察 30 分钟。'][s]
const proof=[p.proof,'核心任务均按时完成，没有未处理的信号。','DNS 解析正常，入口连接超时。内部心跳已中断，无法确认容器状态。','22:21 起外部访问恢复，心跳已重新上报。'][s]
const fix=[p.fix,'保持常规检查，无需立即操作。','检查入口网络与主机心跳，恢复后验证正文和后台任务。','检查中断期间的未完成任务，避免重复执行。'][s]
const time=[p.time,'22:30','22:15','22:33'][s],focus=fault?2:6
const events=[[time,title,proof],[s===3?'22:15':'11:17',s===3?'入口超时':'应用重新部署',s===3?'连续两次外部检测失败。':'应用进程重启，12 秒后健康检查通过。'],['04:26','计划维护','后台容器滚动更新，无访问中断。']]
const x=p.x,y=slow?p.y:p.id===2?192:p.y
const metrics=['CPU','内存','磁盘','Swap','网络收发','磁盘读写']
const item=(name,cat,value,fields,status='good',metric=[])=>({name,cat,value,fields,status,metric})
function server(n,c,m,d,down=false){return item(n,'VPS',down?'心跳丢失':'CPU '+c+'%',down?{'心跳':'超时','数据':'等待重新采集'}:{'连续运行':(c-7)+' 天','CPU':c+'%','内存':m+'%','磁盘':d+'%','租期剩余':(d+42)+' 天','负载':(c/50).toFixed(2)},down?'red':'good',down?[]:metrics.map((l,j)=>[l,[c,m,d,12,7.2,3.6][j],j<4?'%':' MB/s']))}
function container(name,host,c,down){return item(name,'Docker',down?'状态未知':'运行 '+c+' 天',{'宿主机':host,'运行时间':down?'未知':c+' 天','重启 / 24h':down?'未知':'0','健康检查':down?'未采集':'通过','内存':down?'未知':c*23+' MB','自动恢复':'unless-stopped'},down?'unknown':'good',down?[]:[['CPU',c,'%'],['内存',c*23,' MB'],['网络',2,' MB/s']])}
const site=(n,v,down,delay)=>item(n+(p.id?'':'网站'),'网站',down?'连接超时':v+' ms',{'响应码':down?'超时':'200','延迟':down?'未知':v+' ms','正文':down?'未验证':'匹配','跳转':down?'未知':'正常','探测周期':'5 分钟'},down?'red':delay?'warn':'good',down?[]:[['响应时间',v,' ms']])
const cert={'签发方':'腾讯云 DV','有效期':'2027-03-20','剩余天数':'90 天','覆盖域名':p.domain,'续签校验':base?'失败':'通过'}
let nodes=[item(p.domain,'域名','余 180 天',{'注册到期':'2027-06-18','自动续费':'未核实','解析商':'DNSPod'}),item('DNSPod','DNS','解析正常',{'记录类型':'A','TTL':'600 秒','线路':p.id?'默认':'国内 / 境外'}),
p.id===1||p.id===3?item(p.h,'云平台',fault?'不可达':'在线',{'部署状态':fault?'待确认':'就绪','环境':'生产'},fault?'red':'good'):server(p.h,28+p.id*5,55,58,fault),
p.id?container(p.k,p.h,6+p.id,fault):server(p.k,41,68,65),
site(p.a,x,fault,false),site(p.b,y,false,slow),
item(p.r,p.type,base?p.title:'检查通过',p.id?({'所属项目':p.name,'检查结果':base?p.title:'通过','最近检测':time,'检查周期':p.id===4?'每日':'5 分钟'}):cert,base?level:'good')]
if(fault&&[1,2,4].includes(p.id))nodes[6]=item(p.r,p.type,'状态未知',{数据:'等待主机恢复上报'},'unknown')
if(!p.id)nodes.push(container('hermes-cn',p.h,8,fault),container('hermes-global',p.k,12,false),item('抓取报告','SEO','已生成',{'百度':'2 / 6 页','Google':'6 / 6 页','Bing':'5 / 6 页','周期':'近 7 天'}),item('境外证书','TLS 证书','余 90 天',{...cert,'签发方':'ACME','续签校验':'通过'}))
if(p.id===1)nodes.push(item('Supabase','数据库','连接 32%',{'连接数':'32 / 100','锁等待':'0','最近备份':'03:00'}))
// Keys describe the role on each example route, independent of translated names.
const keys=['domain','dns','primary','secondary','site-a','site-b','check',...(p.id===0?['cn-container','global-container','seo','global-tls']:['database'])]
return {...p,s,active,slow,fault,title,impact,proof,fix,time,x,y,focus,level,role,events,nodes:nodes.map((n,i)=>({...n,i,key:'demo/'+p.id+'/'+keys[i]})),priority:fault?'立即':base?p.priority:'已恢复'}
}
