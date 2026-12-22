import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';

process.chdir(dirname(fileURLToPath(import.meta.url)));
const db = new DatabaseSync(process.argv.includes('--test') ? ':memory:' : process.env.WORK_DB || 'work.db');
db.exec(readFileSync('schema.sql','utf8'));
const port = Number(process.env.WORK_PORT || 17621);
const host = '127.0.0.1:' + port;
const list = () => db.prepare('SELECT * FROM work ORDER BY id DESC').all();
const snapshot = () => ({
  tasks:list(), issues:db.prepare('SELECT * FROM issue ORDER BY id DESC').all(),
  history:db.prepare('SELECT * FROM history ORDER BY id DESC').all()
});
function reject(status,message) {
  throw Object.assign(new Error(message),{status});
}
function field(value,label,max=250) {
  if(typeof value !== 'string' || !value.trim()) reject(400,'必须填写'+label);
  if(value.trim().length > max) reject(400,label+'过长');
  return value.trim();
}
function find(id) {
  if(!Number.isSafeInteger(id)) reject(400,'编号无效');
  return db.prepare('SELECT * FROM work WHERE id=?').get(id) || reject(404,'未找到任务');
}

// 状态和审计记录在同一事务中变更。页面只提供输入，规则在服务端复核。
function change(path,data) {
  let {id}=data;
  let action,note;
  if(path==='/add') {
    const title=field(data.title,'任务名称',80);
    const owner=field(data.owner,'负责人',80);
    id=db.prepare('INSERT INTO work(title,owner) VALUES(?,?)').run(title,owner).lastInsertRowid;
    action='登记任务';
    note=title;
  } else {
    const row=find(id);
    if(path==='/reopen') {
      if(!row.done) reject(409,'任务已经处于待验收状态');
      note=field(data.reason,'重开原因');
      // 重开只清除当前依据，历史表中仍有上一次登记的原文。
      db.prepare("UPDATE work SET done=0,evidence='' WHERE id=?").run(id);
      action='重新打开';
    } else {
      if(row.done) reject(409,'已登记成果，请先重新打开');
      if(path==='/issue') {
        note=field(data.problem,'缺陷描述');
        const issue=db.prepare('INSERT INTO issue(work_id,problem) VALUES(?,?)').run(id,note);
        action='登记缺陷 #'+issue.lastInsertRowid;
      } else if(path==='/resolve') {
        note=field(data.resolution,'复测依据');
        if(!Number.isSafeInteger(data.issue)) reject(400,'缺陷编号无效');
        // 同时检查父任务、缺陷编号与开放状态，防止跨任务关闭和重复关闭。
        const result=db.prepare("UPDATE issue SET resolution=? WHERE id=? AND work_id=? AND resolution=''").run(note,data.issue,id);
        if(!result.changes) reject(409,'缺陷已关闭或不属于此任务');
        action='关闭缺陷 #'+data.issue;
      } else if(path==='/finish') {
        note=field(data.evidence,'成果依据');
        // 未复测完毕时阻止登记，检查与更新在同一写事务中完成。
        if(db.prepare("SELECT 1 FROM issue WHERE work_id=? AND resolution=''").get(id)) reject(409,'请先复测并关闭未解决的缺陷');
        db.prepare('UPDATE work SET done=1,evidence=? WHERE id=?').run(note,id);
        action='登记成果';
      } else reject(404,'未找到入口');
    }
  }
  db.prepare('INSERT INTO history(work_id,action,note) VALUES(?,?,?)').run(id,action,note);
}

// 仅使用任务标题，模型输出只读。外部接口与本机模型共用建议入口。
async function review(id) {
  const title=find(id).title;
  const remote=process.env.AI_URL;
  const headers={'Content-Type':'application/json'};
  if(remote) {
    if(!remote.startsWith('https://') || !process.env.AI_KEY || !process.env.AI_MODEL) reject(503,'请核对外部模型配置');
    headers.Authorization='Bearer '+process.env.AI_KEY;
  }
  try {
    const response=await fetch(remote || 'http://127.0.0.1:17561/api/chat',{
      method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(180000),
      body:JSON.stringify({model:remote?process.env.AI_MODEL:'qwen2.5:0.5b-instruct',stream:false,
        messages:[{role:'user',content:'请用中文为下列任务提出一条可以实际执行的验收建议，说明输入和预期结果。任务：'+title}],
        ...(remote?{max_tokens:180}:{options:{num_predict:80,num_thread:4,temperature:0.1}})})
    });
    if(!response.ok) throw Error();
    const body=await response.json();
    const answer=remote?body.choices?.[0]?.message?.content:body.message?.content;
    if(typeof answer!=='string'||!answer.trim()) throw Error();
    return (remote?'外部模型':'本机 Qwen')+'建议 · '+answer.trim();
  } catch { reject(502,'模型暂不可用，请检查服务和配置。仍可手动登记验收依据。'); }
}

createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  const reply=(code,obj)=>res.writeHead(code).end(JSON.stringify(obj));
  try {
    if(req.headers.host!==host) reject(403,'仅限本机访问');
    if(req.method==='GET') {
      if(req.url==='/') return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(readFileSync('mobile.html'));
      if(req.url==='/tasks') return reply(200,list());
      if(req.url==='/state') return reply(200,snapshot());
      reject(404,'未找到入口');
    }
    if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json') reject(403,'请求来源或格式无效');
    let raw='';
    req.setEncoding('utf8');
    for await(const chunk of req) {
      raw+=chunk;
      if(raw.length>4096) reject(413,'内容超长');
    }
    const data=JSON.parse(raw);
    if(!data||typeof data!=='object') reject(400,'请核对输入');
    if(req.url==='/review') return reply(200,await review(data.id));
    db.exec('BEGIN IMMEDIATE');
    try {
      change(req.url,data);
      db.exec('COMMIT');
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
    reply(200,list());
  } catch(error) {
    if(error instanceof SyntaxError) return reply(400,'数据格式错误');
    if(error.errcode===2067) return reply(409,'该负责人已有同名任务');
    reply(error.status||500,error.status?error.message:'服务异常，请刷新核对记录');
  }
}).listen(port,'127.0.0.1',()=>console.log('http://'+host));

