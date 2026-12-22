import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'work-test-')),url='http://127.0.0.1:18624'
let app
async function start(){
 app=spawn(process.execPath,[fileURLToPath(new URL('app.mjs',import.meta.url))],{env:{...process.env,WORK_DB:join(dir,'test.db'),WORK_PORT:'18624',AI_URL:'invalid'},stdio:['ignore','pipe','inherit'],windowsHide:true})
 await Promise.race([once(app.stdout,'data'),once(app,'exit').then(()=>{throw Error('测试服务已退出')})])
}
async function request(path,data,origin=url){
 return fetch(url+'/'+path,{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(data)})
}
async function check(path,data,expected,origin){
 const r=await request(path,data,origin)
 const result=await r.json()
 console.log(path,r.status,r.ok?'OK':result)
 assert.equal(r.status,expected)
}
const state=()=>fetch(url+'/state').then(r=>r.json())
try{
 console.log(new Date().toISOString(),process.version)
 await start()
 const a={title:'检索',owner:'甲'},id=1,done={id,evidence:'测试依据 A'}
 await check('add',a,403,'https://example.invalid')
 await check('add',{...a,title:' '.repeat(4100)},413)
 await check('add',{...a,title:' '},400)
 await check('add',a,200)
 await check('add',a,409)
 await check('add',{...a,owner:'乙'},200)
 await check('finish',{id:99,evidence:'A'},404)
 await check('finish',{id},400)
 await check('issue',{id,problem:'空输入'},200)
 await check('finish',done,409)
 const fix={id,issue:1,resolution:'空值已拦截'}
 await check('resolve',{...fix,id:2},409)
 await check('resolve',fix,200)
 await check('resolve',fix,409)
 await check('review',{id},503)
 const codes=(await Promise.all([request('finish',done),request('finish',done)])).map(r=>r.status).sort()
 assert.deepEqual(codes,[200,409]);console.log('concurrent finish',codes)
 await check('reopen',{id,reason:'回归测试'},200)
 const s=await state()
 assert.equal(s.tasks.at(-1).evidence,'');assert.equal(s.history.length,6);assert.equal(s.history[1].note,done.evidence)
 app.kill();await once(app,'exit');await start()
 assert.deepEqual(await state(),s)
 console.log('PASS restart, rollback, history',s.history.length)
}finally{if(app?.exitCode===null&&!app.killed){app.kill();await once(app,'exit')}rmSync(dir,{recursive:true,force:true})}
