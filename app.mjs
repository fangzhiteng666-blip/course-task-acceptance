import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';
process.chdir(dirname(fileURLToPath(import.meta.url)));
const db=new DatabaseSync(process.argv.includes('--test')?':memory:':'work.db');
db.exec(readFileSync('schema.sql','utf8'));
const list=()=>db.prepare('SELECT * FROM work ORDER BY id DESC').all();
const app=createServer(async(req,res)=>{
 res.setHeader('Content-Type','application/json; charset=utf-8');
 const reply=(code,obj)=>res.writeHead(code).end(JSON.stringify(obj));
 if(req.headers.host!=='127.0.0.1:17621')return reply(403,'本机访问');
 if(req.method==='GET'&&req.url==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(readFileSync('mobile.html'));
 if(req.method==='GET'&&req.url==='/tasks')return reply(200,list());
 if(req.method!=='POST'||req.headers.origin!=='http://127.0.0.1:17621'||req.headers['content-type']!=='application/json')return reply(403,'非法请求');
 try{
 let raw='';req.setEncoding('utf8');for await(const x of req){raw+=x;if(raw.length>1500)return reply(413,'内容超长')}
 const {id,title,owner,evidence}=JSON.parse(raw);
 if(req.url==='/add'){
  if(![title,owner].every(s=>typeof s==='string'&&s.trim()&&s.length<=80))return reply(400,'必须填写任务与负责人');
  db.prepare('INSERT INTO work(title,owner) VALUES(?,?)').run(title.trim(),owner.trim());
 }else if(req.url==='/finish'){
  if(typeof evidence!=='string'||!evidence.trim()||evidence.length>250)return reply(400,'必须填写成果依据');
  const r=db.prepare('UPDATE work SET evidence=?,done=1 WHERE id=? AND done=0').run(evidence.trim(),id);
  if(!r.changes)return reply(409,'状态已变更');
 }else if(req.url==='/review'){
  const row=db.prepare('SELECT title FROM work WHERE id=?').get(id);if(!row)return reply(404,'未找到任务');
  const r=await fetch('http://127.0.0.1:17561/api/chat',{method:'POST',signal:AbortSignal.timeout(95000),body:JSON.stringify({model:'qwen2.5:0.5b-instruct',stream:false,messages:[{role:'user',content:'给出以下开发任务的一条可测验收建议。不要宣称已完成。任务：'+row.title}],options:{num_predict:80,temperature:0.1}})});
  const answer=(await r.json()).message?.content;if(!answer)return reply(502,'模型尚未就绪');
  return reply(200,answer);
 }else return reply(404,'未找到入口');
 reply(200,list());
 }catch{reply(400,'请核对数据、重复任务或本机模型连接')}
});
app.listen(17621,'127.0.0.1',()=>console.log('http://127.0.0.1:17621'));
