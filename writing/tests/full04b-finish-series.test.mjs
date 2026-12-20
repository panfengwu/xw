/** 另一组独立材料。只替代主笔的选材、作者的操作和演员回包；绝不直写书位或制造成功回执。 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {makeCoreStage, rememberOpening, PREP, ENTRY, PREP_READ_CONFIRM, PREP_BRIEF_CONFIRM, ACTORS_CONFIRM} from './support/full04b-core-fixture.mjs';

const hero='赵杏', visitor='杜生', aunt='宁姑';
const intro='第一章 匣子\n\n赵杏把两只木匣摆到妆台上。宁姑走前还说要留一只给杜生，哪只都成。\n';
const editions=[
  '第二章 松木匣\n\n赵杏将松木匣交给了杜生。\n',
  '第二章 桐木匣\n\n赵杏将桐木匣交给了杜生。\n',
  '第二章 等一等\n\n赵杏打算把桐木匣交给杜生，还没有动手。\n',
];
const notice='西山庙会改到十五，今岁只开半天。';
const fragment='庙会改到十五';
const premise='写漆匠家的大女儿，最后去不去州里先放着。';
async function anchor(s) {
  const out=await s.prep('conceive',{intent:'scene',premise,protagonist:{name:hero,basis:'author'},
    fixed:['她家开漆铺'],reserved:['去不去州里未定']});
  assert.ok(out.ok,JSON.stringify(out));
}
async function preview(s,text){
  const draft=await s.chapter('freeze',{chapterTitle:text.split('\n')[0],text});
  assert.ok(draft.ok,JSON.stringify(draft));
  const key={draftId:draft.draftId};
  assert.equal((await s.chapter('read',key)).text,text);
  assert.equal((await s.chapter('review',{...key,verdict:'pass',summary:'同稿已阅。',findings:[]})).ok,true);
  const shown=await s.chapter('preview',key);
  assert.equal(shown.text,text);return shown;
}
async function run(t,choice,received=12){
  const s=await makeCoreStage(t);
  await anchor(s);
  const sourcePath='漆铺.md';
  writeFileSync(join(s.root,sourcePath),notice);
  s.queue('scene-prep-read',PREP_READ_CONFIRM);
  s.queue('scene-prep-brief',PREP_BRIEF_CONFIRM);
  const prep=await s.prep('prepare',{sourcePath,scene:{at:'初十午后',place:'南店',day:12,people:[aunt,visitor],
    reach:[{from:aunt,to:visitor,sight:true,hearing:'clear'}],
    world:{places:['西山','南店'],roads:[{id:'驿道',from:'西山',to:'南店',open:1,close:30,days:3}],
      facts:[{id:'庙会',text:notice,quote:notice,place:'西山',at:9,readerAt:null}],
      notices:[{id:'山信',fact:'庙会',holder:aunt,to:'南店',depart:9,received,fragment}],
      stays:[{person:aunt,place:'南店',start:7,end:18}]}}});
  assert.equal(prep.ok,true,JSON.stringify(prep));
  assert.equal(prep.scene.protagonistInScene,false);
  s.queue('entry-scene-actors',ACTORS_CONFIRM);
  s.actorReply=async packet=>{
    if(packet.actor!==aunt)return {outcome:'silent',text:''};
    const letter=packet.entryLife.history.find(h=>h.text.includes('庙会'));
    return {outcome:'speak',text:letter?.text ?? '没信儿呢'};
  };
  const beat=await s.entry('rehearse');assert.ok(beat.ok,JSON.stringify(beat));
  assert.equal(s.starts.length,2);assert.ok(s.starts.every(row=>row.actor!==hero));
  const spoken=beat.rows.find(row=>row.actor===aunt);
  assert.equal(spoken.text,received<=12?fragment:'没信儿呢');
  assert.doesNotMatch(s.starts.find(row=>row.actor===visitor).prompt,/庙会/);
  const response=await s.entry('respond',{selected:[spoken.ref],deliveries:[{
    ref:spoken.ref,to:visitor,channel:'heard',fragment:spoken.text,recognized:true,
  }]});
  assert.equal(response.ok,true,JSON.stringify(response));
  assert.equal(s.starts.length,4);
  const visitor2=s.starts.slice(2).find(row=>row.actor===visitor);
  assert.ok(visitor2.prompt.includes(spoken.text));
  assert.ok(s.starts.every(row=>!row.prompt.includes('只开半天')));
  const opening=intro+'\n宁姑说：“'+spoken.text+'。”\n';
  await rememberOpening(s,opening,'第一章 匣子');
  const start=await s.chapter('start');assert.equal(start.text,opening);assert.equal(start.order,1);
  const versions=[];
  for(const draft of editions) versions.push(await preview(s,draft));
  assert.equal((await s.chapter('start')).order,1);
  s.queue('trial-chapter-pick',(_q,labels)=>labels.find(label=>label.includes(editions[choice].trim().split('\n').at(-1))));
  const chosen=await s.chapter('choose');assert.ok(chosen.ok,JSON.stringify(chosen));
  const selected=await s.chapter('start');assert.equal(selected.order,2);
  assert.equal(selected.revision,versions[choice].revision);
  // 只从 start 的返回拿句子；类别是合成主笔判断，不是程序自动理解中文。
  const quote=selected.text.trim().split('\n').at(-1);
  const plan=quote.includes('打算');
  const effect={id:'交接',holder:hero,quote,text:quote,kind:plan?'plan':'history',status:plan?'plan':'effective'};
  const atThird={at:'十一早上',place:'南店',day:13,people:[hero,visitor]};
  const denied=await s.prep('prepare',{scene:{...atThird,consequences:[{...effect,quote:editions[(choice+1)%3].trim().split('\n').at(-1)}]}});
  assert.equal(denied.ok,false);
  s.queue('scene-prep-brief',PREP_BRIEF_CONFIRM);
  const third=await s.prep('prepare',{scene:{...atThird,consequences:[effect]}});
  assert.equal(third.ok,true,JSON.stringify(third));assert.equal(third.selection.revision,chosen.revision);
  assert.equal(third.writer.changes.length,plan?0:1);assert.equal(third.writer.plans.length,plan?1:0);
  s.queue('entry-scene-actors',ACTORS_CONFIRM);
  s.actorReply=async packet=>{
    if(packet.actor!==hero)return {outcome:'silent',text:''};
    const {plans,history}=packet.entryLife;
    return {outcome:'speak',text:plans.length?'那只匣子还在我这儿。':`你拿的是${history[0].text.includes('松木')?'松木':'桐木'}的。`};
  };
  const again=await s.entry('rehearse');assert.ok(again.ok,JSON.stringify(again));
  const packages=s.starts.slice(4);assert.equal(packages.length,2);
  assert.ok(packages.find(row=>row.actor===hero).prompt.includes(quote));
  assert.ok(!packages.find(row=>row.actor===visitor).prompt.includes(quote));
  const line=again.rows.find(row=>row.actor===hero).text;
  const thirdDraft=await preview(s,`第三章 回店\n\n赵杏说：“${line}”\n`);
  assert.equal(thirdDraft.order,3);assert.equal((await s.chapter('start')).text,selected.text);
  assert.equal(s.bookRows(),1);assert.deepEqual(await s.files(),{[sourcePath]:notice});
  return {letter:spoken.text,line,order:selected.order};
}

test('04B 异题三章：两版已做与一版只打算，单选不同，下一场本人包和第三章预览随之改变',async t=>{
  const results=[];
  for(let i=0;i<3;i++)results.push(await run(t,i));
  assert.deepEqual(results.map(r=>r.line),['你拿的是松木的。','你拿的是桐木的。','那只匣子还在我这儿。']);
});
test('04B 异题三章：只改确收日，首场实收、转述和首章随之改变；无关的选择不变',async t=>{
  const early=await run(t,0,12);const late=await run(t,0,13);
  assert.notEqual(early.letter,late.letter);assert.equal(early.line,late.line);
});

const alone={at:'十五傍晚',place:'南店',day:15,people:[aunt]};
test('04B 新入口在途换版：实际启动一次，迟到的回包作废，旧场不得再派发', {timeout:10000},async t=>{
  const s=await makeCoreStage(t);await anchor(s);
  s.queue('scene-prep-brief',PREP_BRIEF_CONFIRM);assert.ok((await s.prep('prepare',{scene:alone})).ok);
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  s.actorReply=async()=>{entered.resolve();await release.promise;return {outcome:'speak',text:'旧场迟到的消息'};};
  s.queue('entry-scene-actors',ACTORS_CONFIRM);
  const pending=s.entry('rehearse');
  try {
    await entered.promise;await tick();await tick();assert.equal(s.starts.length,1);assert.equal(s.replies.length,0);
    await rememberOpening(s,intro,'第一章 匣子',s.agent('other-session'));
  } finally {release.resolve();}
  const result=await pending;
  assert.equal(result.code,'entry_scene_stale');assert.equal(result.dispatched,1);assert.equal(result.rows,undefined);
  assert.doesNotMatch(JSON.stringify(result),/旧场迟到的消息/);
  assert.equal((await s.entry('rehearse')).ok,false);assert.equal(s.starts.length,1);
  assert.equal((await s.prep('view')).prepared,null);assert.equal((await s.chapter('start')).text,intro);
});
test('04B 新入口派发前撤销：不启动也不重抽',async t=>{
  const s=await makeCoreStage(t);await anchor(s);
  s.queue('scene-prep-brief',PREP_BRIEF_CONFIRM);assert.ok((await s.prep('prepare',{scene:alone})).ok);
  const ctl=new AbortController();s.queue('entry-scene-actors',()=>{ctl.abort();return ACTORS_CONFIRM;});
  const r=await s.raw(ENTRY,{action:'rehearse'},{signal:ctl.signal});
  assert.equal(r.ok,false);assert.equal(s.starts.length,0);assert.equal(s.bookRows(),0);
});
test('04B 旧资料回执不得借同名路径重放，改稿后查看不显示过期备料',async t=>{
  const s=await makeCoreStage(t);await anchor(s);const path=join(s.root,'来源.md');writeFileSync(path,'旧铺在西山。');
  const args={action:'prepare',sourcePath:'来源.md',scene:alone};const callId='same-call';
  s.queue('scene-prep-read',PREP_READ_CONFIRM);s.queue('scene-prep-brief',PREP_BRIEF_CONFIRM);
  const orig=await s.raw(PREP,args,{callId});assert.ok(orig.ok);
  writeFileSync(path,'旧铺在东山。');const r=await s.raw(PREP,args,{callId});
  assert.equal(r.code,'scene_prep_stale');assert.equal((await s.prep('view')).prepared,null);
  assert.equal(s.starts.length,0);assert.equal(s.asksIds().length,2);
});
