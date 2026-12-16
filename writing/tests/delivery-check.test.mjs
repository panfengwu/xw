import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { readFile, mkdtemp, realpath, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { checkDelivery } from '../scripts/check-opening-delivery.mjs';
import { loadBundledSkills } from '../dist/adapters/desktop/bundled-skills.js';
import { segmentHabits } from '../dist/adapters/desktop/segment-guidance.js';

const manuscript='P01 | 甲乙。\r\n\r\n  P02 | cafe\u0301。  ';
const hash=v=>'sha256:'+createHash('sha256').update(v).digest('hex');
const options={session:'sample-one',workspace:'fiction-only',draft:'opening-101'};
const origin={type:'session',version:4,cwd:options.workspace,id:options.session,agentPreset:'standard'};
const check=(rows,story=manuscript,extra={})=>checkDelivery(Buffer.from(story),rows,{...options,...extra});
const ref={draftId:options.draft,revision:hash(manuscript)};
const skillText='<skill_content name="writing-author-readback">\n<skill_instructions>核对原句</skill_instructions>\n</skill_content>';
function eventLog(actions=['prepare','skill','pass','preview']) {
  const rows=[{...origin}];let step=0;
  function log(type,data,extra={}){rows.push({seq:rows.length-1,type,data,...extra});}
  log('agent-preset/selected',{agentPreset:'writing'});log('turn/start',{turn:1});
  let current=ref;
  for(const action of actions){
    const ctx={turn:1,step:++step}, id='sample-'+step;
    log('step/start',ctx);
    let args,output,meta;
    let name='writing_opening_trial';
    if(action==='prepare'||action==='replaced') {
      if(action==='replaced')current={...ref,draftId:'opening-102'};
      args={action:'prepare',chapterTitle:'试件',text:manuscript};
      output=`首章试稿 ${current.draftId} · ${current.revision}（未保存）\n===== 首章试稿开始 =====\n${manuscript}\n===== 首章试稿结束 =====`;
    }else if(action==='skill'){
      name='skill';args={name:'writing-author-readback'};output=skillText;
    }else if(action==='preview'){
      args={action:'preview',...current};meta={...current,kind:'writing-opening-preview-v1',text:manuscript,chapterTitle:'试件'};
      output=`已交付首章试稿：${current.draftId} · ${current.revision}。宿主在本轮展示同版正文`;
    }else {
      args={action:'review',...current,verdict:action,summary:'已核对本版。',findings:action==='pass'?[]:[{severity:'blocking',quote:'甲乙',note:'不通过'}]};
      output=`已记录首章同版回读：${action} · ${current.draftId} · ${current.revision}\n不是采用。`;
    }
    const wire=JSON.stringify(args);
    log('assistant/message',{...ctx,message:{role:'assistant',source:{kind:'model'},content:[{type:'tool-call',id,name,arguments:wire}]}});
    log('tool/call',{...ctx,callId:id,name,arguments:wire});
    log('tool/result',{...ctx,message:{role:'tool',source:{kind:'tool',callId:id},toolCallId:id,isError:false,content:[{type:'text',text:output}]},meta},{sourceEventSeqs:[rows.length-2]});
    log('step/end',ctx);
  }
  log('turn/end',{turn:1,reason:{kind:'completed'}});
  return rows;
}
const result=(rows,i)=>rows.filter(r=>r.type==='tool/result')[i];
const editArgs=(rows,i,change)=>{
  const call=rows.filter(r=>r.type==='tool/call')[i].data;
  const args=JSON.parse(call.arguments);change(args);
  const wire=JSON.stringify(args);call.arguments=wire;
  rows.filter(r=>r.type==='assistant/message')[i].data.message.content[0].arguments=wire;
};

test('交付核验只认可当前会话、根工作区、最新稿号和逐字一致的试读卡',()=>{
  const rows=eventLog();const actual=check(rows);
  assert.equal(actual.status,'verified');assert.equal(actual.ok,true);
  assert.equal(actual.fileRevision,ref.revision);assert.equal(actual.draftReview.verdict,'pass');
  for(const extra of [{workspace:'别的目录'},{session:'sample-two'},{draft:'opening-102'},{draft:undefined}])assert.equal(check(rows,manuscript,extra).ok,false);
  const nested=eventLog();editArgs(nested,0,a=>a.projectDir='另一个项目');assert.equal(check(nested).reason,'different_project');
});

test('外部合稿：字、标点、BOM、空格、末换行、CRLF 和 Unicode 组成方式均精确核验',()=>{
  const rows=eventLog();for(const v of [manuscript.replace('甲','丙'),manuscript.replace('。','！'),'\ufeff'+manuscript,manuscript.trimEnd(),manuscript+'\n',manuscript.replaceAll('\r\n','\n'),manuscript.normalize('NFC')]){
    const r=check(rows,v);assert.equal(r.status,'changed');assert.equal(r.ok,false);assert.notEqual(r.draftRevision,r.fileRevision);
    assert.equal(check(rows,v,{reviewOnly:true}).ok,false);
  }
});

test('独立复审不冒充试读，读了没提交不算审核；blocked 不能靠仅验审模式放行',()=>{
  const r=eventLog(['prepare','skill','pass']);assert.equal(check(r).status,'reviewed');assert.equal(check(r).ok,false);
  assert.equal(check(r,manuscript,{reviewOnly:true}).ok,true);
  for(const [actions,status]of [[['prepare','skill'],'pending'],[['prepare','skill','blocked'],'blocked'],[['prepare','skill','pass','preview','blocked'],'blocked']]){
    const data=check(eventLog(actions),manuscript,{reviewOnly:true});assert.equal(data.ok,false);assert.equal(data.status,status);
  }
  const replay=eventLog(['prepare','skill','pass','preview','pass']);assert.equal(check(replay).status,'reviewed');assert.equal(check(replay).ok,false);
});

test('相同字节重新冻结也要新审核，旧版通过、投影和旧草稿号不能沿用',()=>{
  const rows=eventLog(['prepare','skill','pass','preview','replaced']);assert.equal(check(rows).reason,'not_latest_draft');
  assert.equal(check(rows,manuscript,{draft:'opening-102'}).status,'pending');
  const preparedAgain=eventLog(['prepare','skill','blocked','replaced','pass','preview']);
  assert.equal(check(preparedAgain,manuscript,{draft:'opening-102'}).status,'verified');
});

test('工具调用次序、回读技能、工具回执、作者和模型角色及事件来源不可缺失或串接',()=>{
  for(const flow of [['skill','prepare','pass','preview'],['prepare','pass','preview'],['prepare','skill','preview'],['prepare','skill','blocked','preview']])assert.equal(check(eventLog(flow)).ok,false);
  for(const mutate of [r=>r.pop(),r=>r.at(-1).data.reason.kind='cancelled',r=>r[1].data.agentPreset='standard',r=>r[3].seq++,r=>result(r,1).data.message.isError=true,
    r=>result(r,1).data.message.content[0].text='writing-author-readback',r=>result(r,2).data.message.source.callId='other',r=>result(r,2).data.step=9,
    r=>result(r,2).sourceEventSeqs=[12],r=>result(r,2).data.message.isError=true,r=>result(r,2).data.message.content[0].text='pass',
    r=>r.find(e=>e.type==='assistant/message').data.message.source.kind='user',r=>r.find(e=>e.type==='tool/call').data.arguments='{}']) {
    const rows=eventLog();mutate(rows);assert.equal(check(rows).ok,false,String(mutate));
  }
});

test('正文、引用、阻断级别、哈希和卡片任何一处不一致都拒绝交付',()=>{
  for(const mutate of [r=>editArgs(r,0,x=>x.text+=' '),r=>editArgs(r,0,x=>x.revision=hash('abc')),r=>editArgs(r,2,x=>x.revision=hash('123')),
    r=>editArgs(r,2,x=>x.findings=[{quote:'另一个版本',note:'a',severity:'advisory'}]),r=>editArgs(r,2,x=>x.findings=[{quote:'甲乙',note:'a',severity:'blocking'}]),
    r=>editArgs(r,2,x=>x.summary=''),r=>editArgs(r,2,x=>x.text='其他稿'),r=>editArgs(r,3,x=>x.text='其他稿'),r=>result(r,3).data.meta.text+=' ',
    r=>result(r,3).data.meta.chapterTitle='不同',r=>result(r,3).data.meta.draftId='opening-another',r=>result(r,3).data.meta=null,
    r=>result(r,0).data.message.content[0].text=result(r,0).data.message.content[0].text.replace('甲乙','改字')]) {
    const rows=eventLog();mutate(rows);assert.equal(check(rows).ok,false,String(mutate));
  }
});

test('桌面核对 CLI：状态可用于交付脚本，坏日志拒绝，既不重建也不写原文件',async t=>{
  const parent=await realpath(tmpdir()),dir=await mkdtemp(join(parent,'delivery-'));
  t.after(async()=>{assert.equal(await realpath(dir),dir);assert.equal(dirname(dir),parent);await rm(dir,{recursive:true,force:true})});
  const cli=fileURLToPath(new URL('../scripts/check-opening-delivery.mjs',import.meta.url));
  const file=join(dir,'draft.md'),log=join(dir,'session.v4.jsonl.zstd');
  const run=(...extra)=>spawnSync(process.execPath,[cli,file,log,options.session,options.workspace,options.draft,...extra],{encoding:'utf8',windowsHide:true});
  const save=events=>writeFile(log,zstdCompressSync(Buffer.from(events.map(x=>JSON.stringify(x)).join('\n')+'\n')));
  await writeFile(file,manuscript);await save(eventLog());const good=run();assert.equal(good.status,0);assert.equal(JSON.parse(good.stdout).status,'verified');
  assert.ok(!good.stdout.includes('甲乙'));assert.equal(run('--wrong').status,2);
  await writeFile(file,manuscript+' ');assert.equal(run().status,1);assert.equal(JSON.parse(run().stdout).status,'changed');
  await writeFile(file,manuscript);await save(eventLog(['prepare','skill','pass']));assert.equal(run().status,1);assert.equal(run('--review-only').status,0);
  await writeFile(log,'invalid');assert.equal(run().status,2);assert.equal(await readFile(file,'utf8'),manuscript);assert.equal(await readFile(log,'utf8'),'invalid');
  assert.deepEqual((await readdir(dir)).sort(),['draft.md','session.v4.jsonl.zstd']);
});

test('回读的现场和编辑判断实际进入技能与组稿，落笔中没有审稿问题、样本或强制改稿',()=>{
  const skills=loadBundledSkills(); const read=skills.find(s=>s.name==='writing-author-readback').content;
  const draft=skills.find(s=>s.name==='writing-author-draft').content;
  for(const body of [read,segmentHabits('readback')]){
    assert.match(body,/局部改句只是提案.*从头到尾读这一版/u);assert.match(body,/手里已有了什么.*平日的习惯.*添一个来回/u);
    assert.match(body,/试着停在前一句.*独有的心思.*断语/u);assert.match(body,/审美建议不冒充逻辑阻断/u);
    assert.doesNotMatch(body,/冯老六|阿满|岑三娘|两桶水|挑一头|夜里有鸡/u);
  }
  assert.doesNotMatch(draft,/局部改句只是提案|别靠自己添一个来回|试着停在前一句/u);
});

test('跨轮重新暂存不能借上一轮的回读；同一轮改稿仍须有新回执',()=>{
  function secondTurn(reload) {
    const rows=eventLog(['prepare','skill','pass','preview']);
    const more=eventLog(['replaced',...(reload?['skill']:[]),'pass','preview']).slice(2);
    for (const e of more) {
      e.data.turn=2;e.seq=rows.length-1;
      if(e.type==='assistant/message') e.data.message.content[0].id+='-second';
      if(e.type==='tool/call') e.data.callId+='-second';
      if(e.type==='tool/result') {
        e.sourceEventSeqs=[e.seq-1];e.data.message.toolCallId+='-second';e.data.message.source.callId+='-second';
      }
      rows.push(e);
    }
    return check(rows,manuscript,{draft:'opening-102'});
  }
  assert.equal(secondTurn(false).reason,'no_readback_skill');
  assert.equal(secondTurn(true).status,'verified');
  const noAck=eventLog(['prepare','skill','pass','preview','pass']);
  result(noAck,4).data.message.isError=true;
  assert.equal(check(noAck,manuscript,{reviewOnly:true}).status,'pending');
});

test('记录中模型又发起改稿而没有成对执行记录，不能沿用上一版试读',()=>{
  const rows=eventLog();
  const first=rows.find(e=>e.type==='assistant/message').data.message.content[0];
  const last=rows.filter(e=>e.type==='assistant/message').at(-1);
  last.data.message.content.push({...first,id:'missing-execution'});
  assert.equal(check(rows).reason,'unpaired_step');
  const bad=eventLog();editArgs(bad,2,x=>x.summary='a'.repeat(4001));
  assert.equal(check(bad).reason,'missing_judgment');
});
