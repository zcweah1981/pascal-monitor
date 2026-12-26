import test from 'node:test'
import assert from 'node:assert/strict'
import { businessCandidates, reviewScan } from '../src/console/discovery.js'

const node = (kind, name, projects, evidence) => ({ key: 'west/' + name, name, kind, projects, evidence, recommended:true })
const host=node('host','west',['shop','supabase','daemon'],'host')
const web=node('site','shop.example',['shop'],'route:edge/front/web/shop.example/default')
const photo=node('site','photo.example',['photo'],'route:edge/front/photo/photo.example/default')
const edge=node('container','edge',['shop','photo'],'proxy-routes')
const store=node('database','sql',['supabase'],'compose:supabase/db')
const unit=node('systemd','daemon.service',['daemon'],'systemd-local')
const graph={host:'west',docker:'ok',proxy:'ok',candidates:[host,web,photo,edge,store,unit],edges:[]}
const catalog={resources:[],ignored:[],edges:[],projects:[]}
test('单台主机可独立接入，服务、共享代理、Supabase 不单独建项',()=>{
 assert.deepEqual(reviewScan({graph:{...graph,candidates:[host]}},catalog).rows[0].projects,[])
 assert.deepEqual(businessCandidates(graph,catalog).map(p=>p.title).sort(),['photo','shop'])
 assert.deepEqual(reviewScan({graph},catalog).rows[0].projects.sort(),['photo','shop'])
})
test('按业务预览仅选中该业务与必要共享节点，保留原归属及已暂停检查',()=>{
 const prior={...host,host:'west',projects:['shop'],checks:[]}
 const c={...catalog,resources:[prior,{...web,host:'west',checks:[]}],ignored:[store.key]}
 const [p]=businessCandidates(graph,c)
 assert.equal(p.title,'photo')
 const {rows}=reviewScan({graph,business:p.title},c)
 assert.equal(rows[0].mode,'record')
 assert.deepEqual(rows[0].projects,['shop','photo'])
 assert.equal(rows[1].mode,'defer')
 assert.equal(rows[2].mode,'monitor')
 assert.deepEqual(rows[3].projects,['photo'])
 assert.equal(rows[4].mode,'defer')
 assert.equal(rows[5].mode,'defer')
})
