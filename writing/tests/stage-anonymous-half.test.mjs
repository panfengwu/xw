/** 编号夹具。只检查候选插件，不运行模型、不改变既有书稿。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { parseStageHandoff, resolveStageHandoff } from '../dist/domain/stage-handoff.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFixture } from './support/fixtures.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';

const X='P01', Y='P02', Z='P03', other='P04';
const piece='A11', complete='A11B22', timing='T01';
const half={channel:'half_heard',timing,fragment:piece};
const heard={from:Z,timing,fragment:complete};
const selected=[{eventId:'E01',holder:X,channel:'heard',from:Z}, {eventId:'E01',holder:Y,channel:'half_heard'}];
const digest=s=>'sha256:'+createHash('sha256').update(s).digest('hex');
const bytes=v=>JSON.stringify(v,null,2)+'\n';
function world() {
  return {version:1, anchors:[],events:[{
    id:'E01',node:'N01',title:'TITLE98',summary:`${Z} ${X} ${Y} ${complete} SECRET77`,timing,cause:'CAUSE97',
    effects:['EFFECT93'],scope:{holders:[X,Y,Z]},status:'established',conflictsWith:[],resolvesAnchorIds:[],revealsSecretIds:[],
    perceptions:[{holder:X,channel:'heard',fragment:complete},{holder:Y,channel:'half_heard',fragment:piece,basis:'BASIS95'}],
    createdAt:'2026-01-01T00:00:00.000Z',
  }]};
}
function choice() {
  return {version:2,projectId:'P',branchId:'B',chapterId:'C',revisionId:digest('C'),sourceContinuationId:'T',
    worldSha256:digest(bytes(world())),entries:structuredClone(selected)};
}
const parse=v=>{const res=parseStageHandoff(v);assert.equal(res.ok,true,JSON.stringify(res));return res.handoff};
const settle=(v,w=world())=>resolveStageHandoff(parse(v),w);
const ok=result=>{assert.equal(result.ok,true,JSON.stringify(result));return result};
const packet=(actor,peer,prior)=>({version:1,actor,situation:{location:'L01',present:[peer]},memories:[],relationships:[],
  ...(prior?{priorHeard:[prior]}:{}),perceived:[]});
const encode=object=>'只反应眼前这一拍。仅使用下面的本角色材料：\n'+JSON.stringify(object,null,2);

for(const [name,change] of [
  ['v1 不接带渠道条目',v=>v.version=1],['不认识的版本',v=>v.version=3],
  ['v2 旧形状不自动放行',v=>delete v.entries[0].channel],['缺渠道',v=>delete v.entries[1].channel],
  ['给半句填写来源',v=>v.entries[1].from=Z],['空来源也不行',v=>v.entries[1].from=''],
  ['空值来源也不行',v=>v.entries[1].from=null],['尾句',v=>v.entries[1].fragment=complete],
  ['伪造时点',v=>v.entries[1].timing='T02'],['自报认出',v=>v.entries[1].recognizedFrom=Z],
  ['其他渠道',v=>v.entries[1].channel='saw'],['完整旧闻缺来源',v=>delete v.entries[0].from],
  ['重复',v=>v.entries.push({...v.entries[1]})],['同事件同人混两种渠道',v=>v.entries[0].holder=Y],
]) test('匿名半句格式拒绝：'+name,()=>{
  const v=choice();change(v);assert.equal(parseStageHandoff(v).code,'stage_handoff_invalid');
});

for(const [name,change] of [
  ['未确立',e=>e.status='hypothesis'],['已撤回',e=>e.status='withdrawn'],
  ['身份不在范围内',e=>e.scope.holders=[X,Z]],['摘要缺持有人',e=>e.summary=e.summary.replace(Y,'')],
  ['渠道实际为整句',e=>e.perceptions[1].channel='heard'],['没有这位听者',e=>e.perceptions.pop()],
  ['一个人两条感知',e=>e.perceptions.push({...e.perceptions[1]})],['不是原片段',e=>e.perceptions[1].fragment='J99'],
  ['时点夹入人名',e=>e.timing+=Z],['时点夹入完整引文',e=>e.timing+=complete],
  ['秘密锚点缺失',e=>e.revealsSecretIds=['SC01']],
  ['只向整句听者揭晓',(e,w)=>{e.revealsSecretIds=['SC01'];w.anchors.push({id:'SC01',kind:'secret',text:'K98',basis:'U9',revealedTo:[X]})}],
]) test('混合交接一条失效则整份拒绝：'+name,()=>{
  const w=world();change(w.events[0],w);const out=settle(choice(),w);
  assert.equal(out.code,'stage_handoff_entry_invalid');assert.equal(out.resolved,undefined);
});

test('授权只给本人：可见的半句只带原时点、渠道和逐字片段，其他人不自动出现',()=>{
  const v=choice();v.entries=[v.entries[1]];const w=world();w.anchors.push({id:'SC01',kind:'secret',text:'K98',basis:'U9',revealedTo:[Y]});
  w.events[0].revealsSecretIds=['SC01'];const result=ok(settle(v,w)).resolved;
  assert.deepEqual([...result.priorHeard],[[Y,[half]]]);assert.deepEqual(result.facts[0].heard,[{holder:Y,channel:'half_heard',fragment:piece}]);
});
test('不能把半句改成完整听清，或用他人渠道代替',()=>{
  const v=choice();v.entries[1]={...v.entries[0],holder:Y};assert.equal(settle(v).ok,false);
  const w=choice();w.entries[0]={...w.entries[1],holder:X};assert.equal(settle(w).ok,false);
});
test('旧版整句投送不变；同片段的整句和匿名半句保留身份差别，匿名记录不接受另填来源',()=>{
  const v=choice();v.version=1;v.entries=[{eventId:'E01',holder:X,from:Z}];const out=ok(settle(v)).resolved;
  assert.deepEqual([...out.priorHeard],[[X,[heard]]]);
  const input={actor:Y,present:[],location:'L01',priorHeard:[half,{...half}, {...half,from:Z},{...heard,fragment:piece}]};
  assert.deepEqual(buildActorPacket(input).packet.priorHeard,[half,{...heard,fragment:piece}]);
  const existing={...input,knowledge:[{acquisition:'heard',text:piece}]};assert.deepEqual(buildActorPacket(existing).packet.priorHeard,[half]);
});

async function hostCase(t,{entries=selected,mutate=()=>{},stage=true}={}){
  const book=await createFixture({title:'T01',branches:[{id:'main',title:'B01',dir:'正文',chapters:{'第001章.md':'CH01'}}]});
  t.after(book.cleanup);
  const source=ok(await book.service.begin(book.ctx,{}));const work=join(book.root,'.writing','work');
  const sourceFile=join(work,`world-cont-${source.continuationId}.json`);const file=join(work,'stage-handoff.json');
  const worldText=bytes(world());const choiceFile={version:2,projectId:source.project.projectId,branchId:source.branch.id,
    chapterId:source.predecessor.chapterId,revisionId:source.predecessor.revisionId,sourceContinuationId:source.continuationId,
    worldSha256:digest(worldText),entries:structuredClone(entries)};
  mutate(choiceFile);await writeFile(sourceFile,worldText,{flag:'wx'});await writeFile(file,bytes(choiceFile),{flag:'wx'});
  const host=createFakeDshHost({root:book.root});t.after(()=>host.dispose());apply(host.ctx,stage?{stageTrialOnly:true}:{characterStage:true});
  const id='S02';const exec=host.exec({id,session:{id,header:{cwd:book.root}}});
  const begin=host.registered.get('writing_begin');const baseline=(await readdir(work)).sort();const current=await begin.execute({},exec);
  const silence={outcome:'silent',text:''};const runtime=createFakeActorRuntime({responses:{[Y]:silence,[other]:silence,[X]:{outcome:'speak',text:complete,privateNote:'PRIVATE96'}}});
  const handle=createActorTool({ctx:host.ctx,actorPreset:'writing-character-actor',ensurePreset:async()=>({ok:true}),maxConcurrent:2,timeoutMs:2000,maxBeats:2,stageTrialOnly:stage,createRuntime:()=>runtime});
  t.after(()=>handle.dispose());const call=(action,args)=>handle.tool.execute({action,...args},exec);
  const open=(perceptions=[],position,peer=X)=>call('open',{continuationId:current.continuationId,scene:{location:'L01',
    participants:[{holder:Y,feedback:'now',...(position?{position}:{})},{holder:peer,feedback:'now'}],perceptions}});
  const dispatch=sceneId=>call('dispatch',{sceneId});
  return {book,sourceFile,worldText,file,work,choiceFile,baseline,begin,current,runtime,call,open,dispatch};
}

test('新会话整包对照：混合旧闻、主笔显示、第二拍听清新话且保留旧片段，原文件不变',async t=>{
  const x=await hostCase(t);ok(x.current);const render=x.begin.output.render({},x.current).map(b=>b.text).join('');
  assert.ok(render.includes(`${X} 曾听见 ${Z}：${complete}`));assert.ok(render.includes(`${Y} 曾只听清一部分（未辨声源）：${piece}`));
  const sceneId=ok(await x.open()).scene.sceneId;const first=ok(await x.dispatch(sceneId));
  const original=x.runtime.calls.find(c=>c.actor===Y);assert.equal(original.prompt,encode(packet(Y,X,half)));
  assert.equal(x.runtime.calls.find(c=>c.actor===X).prompt,encode(packet(X,Y,heard)));
  const cid=first.rows.find(r=>r.actor===X).candidate.candidateId;
  ok(await x.call('select',{sceneId,candidateIds:[cid]}));
  ok(await x.call('next',{sceneId,views:[{fromCandidateId:cid,toHolder:Y,fragment:complete,channel:'heard',recognizedFrom:X,basis:'V03'}],wake:[Y]}));
  const again=packet(Y,X,half);again.perceived=[{channel:'heard',recognizedFrom:X,fragment:complete}];
  assert.deepEqual(packetOf(x.runtime.calls.at(-1)),again);assert.equal(x.runtime.calls.length,3);
  assert.doesNotMatch(x.runtime.calls.at(-1).prompt,/P03|TITLE98|BASIS95|PRIVATE96|SECRET77|CAUSE97|EFFECT93/);
  assert.equal(await readFile(x.sourceFile,'utf8'),x.worldText);assert.equal(await readFile(x.file,'utf8'),bytes(x.choiceFile));
});
test('匿名半句单选，另一位无旧闻；无授权/普通入口不加载',async t=>{
  for(const stage of [true,false]){
    const x=await hostCase(t,{entries:[selected[1]],stage});ok(x.current);
    assert.equal(!!x.current.stageHandoff,stage);const sceneId=ok(await x.open([],undefined,other)).scene.sceneId;ok(await x.dispatch(sceneId));
    assert.equal(x.runtime.calls.find(c=>c.actor===Y).prompt,encode(packet(Y,other,stage?half:undefined)));
    assert.equal(x.runtime.calls.find(c=>c.actor===other).prompt,encode(packet(other,Y)));
  }
});
test('开场不能重投旧半句或偷偷加尾句；重试明确的重听不覆盖原条',async t=>{
  const x=await hostCase(t);const info={holder:Y,channel:'half_heard',fragment:piece,basis:'K0'};
  for(const args of [[[],`B ${piece} R`],...[info,{...info,channel:'heard',fragment:complete},{...info,channel:'heard'},{...info,channel:'told'}].map(v=>[[v]])]){
    const reply=await x.open(...args);assert.equal(reply.code,'stage_prior_heard_overlap');assert.equal(JSON.stringify(reply).includes(piece),false);
  }
  assert.equal(x.runtime.calls.length,0);
  const lie=await x.open([{...info,channel:'heard',recognizedFrom:Z}]);assert.equal(lie.ok,false);
  for(const evidence of [{recognizedFrom:X},{reheard:true}]){
    const opened=ok(await x.open([{...info,channel:'heard',fragment:complete,...evidence}]));ok(await x.dispatch(opened.scene.sceneId));
    const state=packetOf(x.runtime.calls.filter(c=>c.actor===Y).at(-1));assert.deepEqual(state.priorHeard,[half]);
    assert.deepEqual(state.perceived,[{channel:'heard',fragment:complete,...(evidence.recognizedFrom?{recognizedFrom:X}:{})}]);
  }
});
for(const field of ['projectId','branchId','chapterId','revisionId','worldSha256'])test('交接绑定不符拒绝整份且不创建新任务：'+field,async t=>{
  const x=await hostCase(t,{mutate:v=>v[field]=['revisionId','worldSha256'].includes(field)?digest('BAD'):'BAD'});
  assert.equal(x.current.ok,false);assert.equal(x.current.code,field==='worldSha256'?'stage_handoff_world_changed':'stage_handoff_target_mismatch');
  assert.deepEqual((await readdir(x.work)).sort(),x.baseline);assert.equal(x.runtime.calls.length,0);
});
test('开场后原沙盘换版：派发前拒绝，连另一位的整句也不发送',async t=>{
  const x=await hostCase(t);const sceneId=ok(await x.open()).scene.sceneId;
  await writeFile(x.sourceFile,x.worldText+' ');const reply=await x.dispatch(sceneId);
  assert.equal(reply.ok,false);assert.equal(reply.code,'stage_handoff_world_changed');assert.equal(x.runtime.calls.length,0);
});
