import React,{useEffect,useRef,useState} from 'react'
import * as ec from 'echarts/core'
import {LineChart,ScatterChart} from 'echarts/charts'
import {GridComponent,TooltipComponent} from 'echarts/components'
import {CanvasRenderer} from 'echarts/renderers'
import {clock,hh} from './data'
ec.use([LineChart,ScatterChart,GridComponent,TooltipComponent,CanvasRenderer])
export function Plot({make,className='',tap}){
const ref=useRef()
useEffect(()=>{
 const chart=ec.init(ref.current)
 const draw=()=>{if(!ref.current.clientWidth)return;chart.resize();chart.setOption({animation:false,textStyle:{fontSize:11},...make(ref.current.clientWidth,ref.current.clientHeight)},true)}
 const ro=new ResizeObserver(draw);ro.observe(ref.current);draw()
 if(tap)chart.getZr().on('click',e=>tap(e.offsetX/ref.current.clientWidth))
 return ()=>{ro.disconnect();chart.dispose()}
},[make])
return <div ref={ref} className={'plot '+className}/>
}
export function Tracks({m,dark,sel,choose,icons}){
const green=dark?'#54e6be':'#0cbc74',blue=dark?'#85afff':'#205bff',bad='#ef5162'
let color=m.fault?bad:green,risk=m.active&&!m.fault?m.slow?bad:'#ffae00':green
const labels=['域名','DNSPod',m.h,m.k,m.nodes[4].name,m.nodes[5].name,m.r]
const pos=[[8,55],[24,55],[58,36],[58,75],[87,36],[87,75],[70,m.id?93:17]]
const curve=y=>[[24,55],[30,55],[32,55+(y-55)*.055],[34,55+(y-55)*.19],[42,55+(y-55)*.81],[44,55+(y-55)*.945],[46,y],[87,y]]
let lines=[[[8,55],[24,55]],curve(36),curve(75),m.id?[[64,75],[64,87],[65,90],[67,92],[68,93],[70,93]]:[[63,36],[65,35],[66,33],[66,22],[67,19],[69,17],[70,17]]]
return <div className="mapscroll"><div className="rails">
<Plot make={()=>({grid:{top:0,left:0,right:0,bottom:0},xAxis:{show:false,min:0,max:100},yAxis:{show:false,min:0,max:100,inverse:true},series:lines.flatMap((d,i)=>[11,3].map(w=>({type:'line',smooth:.25,symbol:'none',data:d,silent:true,lineStyle:{width:w,color:w===3?(dark?'#0d151a':'#fff'):[blue,color,blue,risk][i],join:'round',cap:'round'}})))})}/>
{pos.map(([x,y],i)=>{let Icon=icons[m.nodes[i].cat]
return <button key={i} className={'station s'+i+(sel===i?' selected':'')+' '+m.nodes[i].status} style={{left:x+'%',top:y+'%'}} onClick={()=>choose(i)}><span className="spot"><Icon size={29}/><strong>{labels[i]}</strong>{i===6&&<small>{m.nodes[i].value}</small>}</span>{i<6&&<span className="foot">{i===0?m.domain:i===1?'DNS 解析':i<4?m.nodes[i].value:<><b>{i===4&&m.fault?'超时':'200'}</b>{m.nodes[i].value}</>}</span>}</button>})}
{[m.a,m.b].map((t,i)=><button className={'route r'+i} key={t} style={{background:i?blue:color}} onClick={()=>choose(i+4)}>{t}</button>)}
</div></div>}
export function wave(v,j,span,n=160){
return Array.from({length:n},(_,i)=>+(v*(1+.045*Math.sin(i*.47)+.05*Math.sin(i*1.8+j)+.028*Math.cos(i*3.33+span)+.035*Math.sin(i*.173)+.3*Math.exp(-Math.pow((i/n-.39-j*.27)*24,2)))).toFixed(1))}
export function Spark({v,j=0,span=24,large=false}){
return <Plot className={large?'big':'spark'} make={()=>({grid:{top:6,left:1,right:1,bottom:2},xAxis:{show:false,type:'category'},yAxis:{show:false,scale:true},tooltip:{textStyle:{fontSize:12},trigger:'axis',formatter:a=>Math.round((59-a[0].dataIndex)*span/59*10)/10+' 小时前 · '+a[0].value},series:[{type:'line',symbol:'none',data:wave(v,j,span,60),lineStyle:{color:'#10bb96',width:2},areaStyle:{color:'#13c89924'}}]})}/>}
export function Replay({m,dark,span,minute,setMinute}){
const start=1440-span*60,pc=(minute-start)/(span*.6),mint=dark?'#59ecc2':'#0cb681',gray=dark?'#36434c':'#dae3ef',mark=m.slow||m.fault?'#ff7183':m.active?(dark?'#ffca64':'#995300'):mint
const at=minute<0?new Date(Date.UTC(2026,11,20,0,minute)).toISOString().slice(5,16).replace('T',' '):hh(minute),event=m.events.find(e=>clock(e[0])===minute)
const point=minute>=clock(m.time),failed=m.fault&&point
return <div className="timeseries">
<div className="legend">{[m.a+'访问',m.b+'访问','Docker 重启',m.type].map((t,i)=><div key={i}>{t}{i<2&&<strong>{!i&&failed?'超时':(event?(i?m.y:m.x):Math.round(wave(i?m.y:m.x,i,span)[Math.min(159,Math.floor(pc*1.6))]))+' ms'}</strong>}</div>)}</div>
<div className="scope">
<Plot tap={x=>setMinute(Math.min(1439,Math.round(start+x*span*60)))} make={w=>{
const end=1440,grid=[9,35,61,80].map((t,i)=>({left:0,right:0,top:t+'%',height:(i<2?26:19)+'%'}))
const step=span===6?60:span===24?120:span===168?1440:7200
return {grid,xAxis:grid.map((g,i)=>({gridIndex:i,type:'value',min:start,max:end,interval:w<600?step*2:step,position:'top',axisLine:{onZero:false,show:true,lineStyle:{color:gray}},axisTick:{show:false},axisLabel:{show:i===0,margin:12,hideOverlap:true,showMinLabel:false,showMaxLabel:false,color:dark?'#bbcad2':'#52667b',formatter:t=>span<=24?hh(t):new Date(Date.UTC(2026,11,20,0,t)).toISOString().slice(5,10)},splitLine:{lineStyle:{color:gray,opacity:.65,type:'dashed'}}})),yAxis:grid.map((g,i)=>({gridIndex:i,show:false,min:0,max:i<2?1.8:1})),
series:[0,1].map(i=>({type:'line',xAxisIndex:i,yAxisIndex:i,symbol:'none',lineStyle:{color:mint,width:2},areaStyle:{color:mint,opacity:.1},data:wave(1*100,i,span).map((y,k)=>{let t=start+k*span*60/159;return [t,m.fault&&!i&&t>=clock(m.time)?null:y/100-.32]})})).concat([2,3].map(i=>({type:'scatter',xAxisIndex:i,yAxisIndex:i,symbol:i===2?'rect':'circle',symbolSize:i===2?[4,22]:17,itemStyle:{color:i===2?'#cab7ff':mark},data:(i===2?['04:26','11:17']:[m.time]).map(t=>[clock(t),.5])})))} }}/>
<div className="cursor" style={{left:pc+'%'}}><b style={{transform:pc>93?'translateX(-100%)':pc<7?'none':'translateX(-50%)'}}>{at}</b></div>
<div className="callout" style={{left:Math.max(1,Math.min(pc-25,51))+'%',color:mark}}><b>{event?.[1]||'时间采样'}</b><small>{event?event[2]:point?m.impact:'此时尚未触发当前事件。'}</small></div>
</div></div>}

