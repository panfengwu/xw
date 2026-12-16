import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dialogueOrderNote} from '../dist/adapters/desktop/dialogue-order.js';
import {chapterNote} from '../dist/adapters/desktop/chapter-read-notes.js';
import {OpeningTrials} from '../dist/application/opening-trial.js';
import {join,resolve} from 'node:path';

const first='天亮后，方家送来了两坛酒。';
const question='“昨晚谁来送货了？”';
const reply='“方家的伙计。”';
const sample=[first,question,reply].join('\n\n');
const rows=body=>JSON.parse(dialogueOrderNote(body).split('\n').at(-1));
const good={severity:'advisory',quote:'方家',note:'先核对时间。'};
const stop={...good,severity:'blocking'};
function setup(){
  const scope={key:'a',projectDir:'.',projectIdentity:'sample'};
  const trials=new OpeningTrials({now:()=>1,nextId:()=> 'id',hash:s=>'sha256:'+createHash('sha256').update(s).digest('hex'),normalizePathCase:s=>s});
  const d=trials.prepare(scope,'测试',sample);
  const review=(verdict,findings)=>trials.review(scope,d.draftId,d.revision,{verdict,findings,summary:'依据待核。'});
  return {review,preview:()=>trials.preview(scope,d.draftId,d.revision),draft:d};
}

test('首章：空阻断和仅建议的阻断都须先更正，不能把建议自动升级成事实错误',()=>{
  for(const list of [[],[good]]){
    const t=setup();const result=t.review('blocked',list);assert.equal(result.code,'opening_review_conflict');
    assert.equal(t.preview().code,'opening_review_required');assert.equal(t.review('pass',list).draftId,t.draft.draftId);
    assert.equal(t.preview().text,sample);
  }
});

test('首章：混合阻断和建议可阻断；有阻断就不能通过；原句仍须同版',()=>{
  const t=setup();assert.equal(t.review('pass',[stop]).code,'opening_review_conflict');
  assert.equal(t.review('blocked',[{...stop,quote:'没有这句话'}]).code,'opening_review_quote_missing');
  assert.equal(t.review('blocked',[stop,good]).draftId,t.draft.draftId);assert.equal(t.preview().code,'opening_review_required');
  assert.equal(t.review('pass',[good]).draftId,t.draft.draftId);assert.equal(t.preview().text,sample);
});

test('同版时间定位：带行号投送叙述、原问、原答，不输出判罚',()=>{
  for(const eol of ['\n','\r\n','\r']){
    const r=rows(sample.replaceAll('\n',eol));assert.deepEqual(r,[{kind:'time-question',line:3,quote:question,anchors:[{line:1,text:first}],following:[{line:5,text:reply}]}]);
    assert.doesNotMatch(JSON.stringify(r),/verdict|blocking|冲突|错误/u);
  }
});

test('时间吻合以及答非所问都只是候选，人物订正、推测不抹去',()=>{
  const q='“今早哪家的车到了？”';
  for(const ans of ['“方家到了。”','“不是今早，方家的车昨夜就来了。”','“我听说是方家。”']){
    const r=rows([first,q,ans].join('\n'));assert.equal(r[0].following[0].text,ans);
    assert.match(dialogueOrderNote([first,q,ans].join('\n')),/不自动算写错/u);
  }
});

test('时间窗边界：人物说法不冒充叙述，不跨显式换场，不匹配无关人物或反问，未答不凑行摘',()=>{
  for(const s of ['“'+first+'”\n'+question+'\n'+reply, first+'\n***\n'+question+'\n'+reply,first+'\n'+question+'\n“只来了吴家。”',
    first+'\n'+question+'\n“你说方家？”',first+'\n'+question,first+'\n'+question+'\n没有人答。\n'+reply,
    '方家人一时都愣住了。\n'+question+'\n'+reply,first+'\n'+Array(10).fill('下雨了。').join('\n')+'\n'+question+'\n'+reply])assert.equal(dialogueOrderNote(s),undefined,s);
});

test('旧排序证据优先保留，加入时间定位后仍不超过三条',()=>{
  const ordered='“先登船，再放行李。”\n';
  for(let i=1;i<=3;i++){
    const data=rows(ordered.repeat(i)+sample);
    assert.equal(data.length,Math.min(i+1,3));assert.equal(data.filter(x=>x.kind==='time-question').length,i===3?0:1);
    assert.equal(data[0].quote,'“先登船，再放行李。”');
  }
});

test('自动读取与同版投送时间材料相同；只显示部分行时仍不推断',()=>{
  const cwd=resolve('test-time'),path=join(cwd,'第15章.md');
  const lines=sample.split('\n').map((text,i)=>({text,number:i+1}));
  const value={path,offset:1,totalLines:lines.length,lines};
  const text=`<path>${path}</path>\n<type>file</type>\n<content>\n${lines.map(l=>l.number+': '+l.text).join('\n')}\n\n(End of file - total ${lines.length} lines)\n</content>`;
  const blocks=[{type:'text',text}];assert.ok(chapterNote(cwd,value,blocks).endsWith(dialogueOrderNote(sample)));
  assert.equal(chapterNote(cwd,{...value,offset:2},blocks),undefined);
});

test('定位条件中不放测试人物、物件、行号和故事答案',async()=>{
  const code=await readFile(new URL('../src/adapters/desktop/dialogue-order.ts',import.meta.url),'utf8');
  assert.doesNotMatch(code,/冯老六|杜巡检|三娘|阿满|河床|南站|车主|方家|两坛|第七章|挑水|过来多少人|昨夜过来/u);
});
