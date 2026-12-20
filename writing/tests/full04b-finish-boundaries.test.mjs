import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {makeCoreStage, PREP, PREP_BRIEF_CONFIRM, ACTORS_CONFIRM} from './support/full04b-core-fixture.mjs';

const setup = {
  intent:'scene', premise:'本地木雕铺，先谈人物。', fixed:['周桐是木匠的儿子'],
  reserved:['是否回乡未定'], unrevealed:['小箱里有半张契'], protagonist:{name:'周桐',basis:'author'},
};
async function anchored(t) {
  const s=await makeCoreStage(t);
  assert.equal((await s.prep('conceive',structuredClone(setup))).ok,true);
  return s;
}
const other = {protagonist:{name:'方九',basis:'author'},authorChanged:true, fixed:['方九是本地人']};
const scene = () => ({at:'傍晚',place:'木雕铺',day:20,people:['平叔','阿彩'],
  life:[{holder:'平叔',kind:'doing',text:'在捡木片',at:20,basis:'proposal'},
    {holder:'阿彩',kind:'plan',text:'晚饭去邻家',at:19,basis:'proposal'}],
  space:{spots:['廊下','库内','厢房'],at:{平叔:'廊下',阿彩:'库内'},
    views:[{from:'廊下',to:'库内',sight:true,hearing:'partial'},
      {from:'库内',to:'库内',sight:true,hearing:'clear'}],
    moves:[{from:'廊下',to:'库内',open:true},{from:'厢房',to:'廊下',open:true}]},
});
async function start(t,open=true) {
  const s=await anchored(t);const input=scene();input.space.moves[0].open=open;
  s.queue('scene-prep-brief',PREP_BRIEF_CONFIRM);
  const prep=await s.prep('prepare',{scene:input});assert.equal(prep.ok,true,JSON.stringify(prep));
  s.queue('entry-scene-actors',ACTORS_CONFIRM);
  const action='平叔抬腿往里走。';
  s.actorReply=async p=>p.actor==='平叔'?{outcome:'act',text:action}:{outcome:'silent',text:''};
  const first=await s.entry('rehearse');assert.equal(first.ok,true,JSON.stringify(first));
  const ref=first.rows.find(row=>row.actor==='平叔').ref;
  const next=change=>s.entry('respond',{selected:[ref],deliveries:[{ref,to:'阿彩',channel:'saw',fragment:action,recognized:true}],
    changes:[{actor:'平叔',ref,noticedBy:['阿彩'],...change}]});
  return {s,prep,next};
}

test('04B 位置进入本人包；通行方向与动作实际改址后重算，未转送私念或缺席者',async t=>{
  const {s,next,prep}=await start(t);
  assert.equal(s.starts.find(p=>p.actor==='平叔').packet.situation.location,'廊下');
  assert.equal(s.starts.find(p=>p.actor==='阿彩').packet.situation.location,'库内');
  assert.match(s.renderPrep({action:'prepare'},prep),/廊下/);
  const r=await next({location:'库内'});assert.ok(r.ok,JSON.stringify(r));
  assert.equal(s.starts.length,4);
  assert.ok(!s.starts.some(p=>p.actor==='周桐'));
  const second=s.starts.slice(2).find(p=>p.actor==='平叔');
  assert.equal(second.packet.situation.location,'库内');
  assert.deepEqual(second.packet.situation.present,['阿彩']);
  assert.equal(second.packet.situation.doing,undefined);
  const seen=s.starts.slice(2).find(p=>p.actor==='阿彩').packet.situation.noticedChanges;
  assert.ok(seen.some(r=>r.actor==='平叔'&&r.from==='廊下'&&r.to==='库内'));
  for(const p of s.starts.filter(p=>p.actor==='平叔'))assert.doesNotMatch(p.prompt,/晚饭去邻家|厢房/);
});
for(const [label,target] of [['关闭','库内'],['反向','厢房'],['图外','后院']]) {
  test(`04B ${label}不能跨越：不派第二拍且不能重抽`,async t=>{
    const {s,next}=await start(t,false);
    const r=await next({location:target});assert.equal(r.ok,false);
    assert.equal(s.starts.length,2);assert.equal((await next({location:'廊下'})).ok,false);
    assert.equal(s.starts.length,2);
  });
}
test('04B 只换手头事不跳回总地点，未注意到的人不补知情',async t=>{
  const {s,next}=await start(t,false);const r=await next({doing:'在等人',noticedBy:[]});assert.ok(r.ok,JSON.stringify(r));
  const here=s.starts.slice(2).find(p=>p.actor==='平叔').packet.situation;
  assert.equal(here.location,'廊下');assert.equal(here.doing,'在等人');
  assert.equal(s.starts.slice(2).find(p=>p.actor==='阿彩').packet.situation.noticedChanges,undefined);
});
test('04B 初始位置也不能把保留信息发给人物',async t=>{
  const s=await anchored(t);const input=scene();input.space.spots.push('小箱里有半张契');input.space.at.平叔='小箱里有半张契';
  assert.equal((await s.prep('prepare',{scene:input})).ok,false);assert.equal(s.asksIds().length,0);
});

test('04B 换切入处不要问卷；模板空表、擅改已定或未揭不能覆盖原设',async t=>{
  const s=await anchored(t);
  assert.ok((await s.prep('conceive',{focus:'先从院外讲'})).ok);
  for(const change of [{fixed:[],reserved:[],unrevealed:[]},{fixed:['哥哥已经接掌铺面']},{unrevealed:[]},{protagonist:other.protagonist}]){
    const result=await s.prep('conceive',change);assert.equal(result.ok,false);assert.equal(result.code,'scene_prep_conflict');
  }
  const now=(await s.prep('view')).state;assert.deepEqual(now.fixed,setup.fixed);assert.deepEqual(now.reserved,setup.reserved);
  assert.deepEqual(now.unrevealed,setup.unrevealed);assert.equal(now.protagonist,'周桐');assert.equal(s.asksIds().length,0);
});
test('04B 改定声明不是授权；明确展示差异，取消保留旧场，确认后旧授权失效',async t=>{
  const s=await anchored(t);s.queue('scene-prep-brief',PREP_BRIEF_CONFIRM);
  const before=await s.prep('prepare',{scene:scene()});assert.ok(before.ok);
  s.queueCancel('scene-prep-amend');const declined=await s.prep('conceive',other);
  assert.equal(declined.code,'scene_prep_declined');assert.equal((await s.prep('view')).prepared.briefId,before.briefId);
  s.queue('scene-prep-amend',q=>{
    assert.match(q.detail,/周桐/);assert.match(q.detail,/方九/);assert.match(q.detail,/木匠的儿子/);return '确认改定';
  });
  const ok=await s.prep('conceive',other);assert.ok(ok.ok);assert.equal(ok.state.protagonist,'方九');
  assert.deepEqual(ok.state.fixed,other.fixed);assert.equal((await s.prep('view')).prepared,null);
  assert.equal((await s.entry('rehearse')).ok,false);assert.equal(s.starts.length,0);assert.equal(s.bookRows(),0);
});
test('04B 确认等待中取消不换人；清除作者设定也需本人许可，旧回执不复活',async t=>{
  const s=await anchored(t);const ctl=new AbortController();
  const seen=await s.raw(PREP,{action:'view'},{callId:'view-original'});assert.equal(seen.state.protagonist,'周桐');
  s.queue('scene-prep-amend',()=>{ctl.abort();return '确认改定'});
  const changed=await s.raw(PREP,{action:'conceive',...other},{signal:ctl.signal});assert.equal(changed.ok,false);
  assert.equal((await s.prep('view')).state.protagonist,'周桐');
  s.queueCancel('scene-prep-clear');assert.equal((await s.prep('forget')).ok,false);
  s.queue('scene-prep-clear','清除本会话构思');assert.ok((await s.prep('forget')).ok);
  assert.equal((await s.prep('view')).state,null);
  const stale=await s.raw(PREP,{action:'view'},{callId:'view-original'});assert.equal(stale.ok,false);assert.doesNotMatch(JSON.stringify(stale),/周桐/);
});
test('04B 新备料来源在作者确认时改动，不能安装过期材料；拒绝不改变构思',async t=>{
  const s=await anchored(t);const path=join(s.root,'本地.md');await writeFile(path,'本地铺面。');
  s.queue('scene-prep-read','允许只读这份资料');
  s.queue('scene-prep-brief',()=>{writeFileSync(path,'已经换过的记录。');return PREP_BRIEF_CONFIRM});
  const r=await s.prep('prepare',{sourcePath:'本地.md',scene:scene()});
  assert.equal(r.code,'scene_prep_stale');assert.equal((await s.prep('view')).prepared,null);assert.equal(s.starts.length,0);
});


test('04B 场内人不能同时在另一镇，场外来信不变成本人的见闻',async t=>{
  const s=await anchored(t);
  const world={places:['木雕铺','清溪镇'],roads:[],stays:[{person:'平叔',place:'清溪镇',start:19,end:20}]};
  const impossible=await s.prep('prepare',{scene:{...scene(),world}});
  assert.equal(impossible.code,'scene_prep_conflict');assert.equal(s.asksIds().length,0);
  world.stays=[{person:'小九',place:'清溪镇',start:19,end:20}];
  world.facts=[{id:'a',at:19,readerAt:null,place:'清溪镇',text:'小九买了个风筝。'}];
  world.notices=[{id:'b',holder:'小九',to:'清溪镇',fact:'a',depart:19,received:19,fragment:'买了个风筝'}];
  s.queue('scene-prep-brief',PREP_BRIEF_CONFIRM);
  const other=await s.prep('prepare',{scene:{...scene(),world}});assert.ok(other.ok,JSON.stringify(other));
  assert.deepEqual(other.writer.received,[]);assert.doesNotMatch(s.renderPrep({action:'prepare'},other),/风筝/);
});

test('04B 来源、载荷和规模：不吞错误字段，不借别处引文，不用不完整材料',async t=>{
  const s=await anchored(t);const base=scene();
  for(const extra of [{belief:'believes'},{unexpected:'多余数据'}]){
    const r=await s.prep('prepare',{scene:{...base,life:[{...base.life[0],...extra}]}});
    assert.equal(r.ok,false);assert.doesNotMatch(JSON.stringify(r),/多余数据/);
  }
  const wide=await s.prep('prepare',{scene:{...base,world:{places:['木雕铺'],roads:[],facts:[{id:'a',at:19,readerAt:null,place:'木雕铺',text:'山'.repeat(4001)}]}}});
  assert.equal(wide.ok,false);assert.equal(s.asksIds().length,0);
  const huge=await s.prep('conceive',{premise:'山'.repeat(350000)});assert.equal(huge.code,'scene_prep_invalid');
  writeFileSync(join(s.root,'本地.md'),'一份资料。');
  for(const bad of [{world:{places:['木雕铺'],roads:[],quote:'引用不存在'}},
    {life:[{holder:'周桐',kind:'history',at:18,basis:'fixed',text:'不在场的主角',quote:'引用不存在'}]}]){
    s.queue('scene-prep-read','允许只读这份资料');
    const r=await s.prep('prepare',{sourcePath:'本地.md',scene:{...base,...bad}});
    assert.equal(r.code,'scene_prep_invalid');assert.doesNotMatch(JSON.stringify(r),/引用不存在/);
  }
  assert.deepEqual(s.asksIds(),['scene-prep-read','scene-prep-read']);assert.equal(s.starts.length,0);
});

test('04B 改定请求被拒后同号重放不重问；新调用同意改定后旧回执过期',async t=>{
  const s=await anchored(t);const args={action:'conceive',...other};
  const call=()=>s.raw(PREP,args,{callId:'replace-once'});
  s.queueCancel('scene-prep-amend');assert.equal((await call()).code,'scene_prep_declined');
  assert.equal((await call()).code,'scene_prep_declined');assert.equal(s.asksIds().length,1);
  s.queue('scene-prep-amend','确认改定');assert.ok((await s.prep('conceive',other)).ok);
  assert.equal((await call()).code,'scene_prep_stale');assert.equal(s.asksIds().length,2);
});

test('04B 申请读源期间替换文件：旧许可失效，不再询问采用或派发',async t=>{
  const s=await anchored(t);const path=join(s.root,'本地.md');writeFileSync(path,'原资料。');
  s.queue('scene-prep-read',()=>{writeFileSync(path,'已经改写的新资料。');return '允许只读这份资料'});
  const r=await s.prep('prepare',{sourcePath:'本地.md',scene:scene()});assert.equal(r.code,'scene_prep_stale');
  assert.deepEqual(s.asksIds(),['scene-prep-read']);assert.equal(s.starts.length,0);
});
