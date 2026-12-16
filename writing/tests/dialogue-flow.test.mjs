import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { dialogueOrderExcerpts, dialogueOrderNote } from '../dist/adapters/desktop/dialogue-order.js';
import { chapterNote, installChapterReadNotes } from '../dist/adapters/desktop/chapter-read-notes.js';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const proof = text => JSON.parse(dialogueOrderNote(text).split('\n').at(-1));
const quote = '“先装布匹，再装茶叶。”';
const body = quote + '\n\n她却先把茶叶扛上了车。';
const cwd = resolve('unit-prose-fixture');
const chapter = join(cwd, '第一章.md');
const source = (path = chapter, text = body) => {
  const lines = text.split('\n').map((text,i)=>({number:i+1,text}));
  const value = {path,offset:1,lines,totalLines:lines.length};
  const content = [{type:'text',text:`<path>${path}</path>\n<type>file</type>\n<content>\n${lines.map(l=>l.number+': '+l.text).join('\n')}\n\n(End of file - total ${lines.length} lines)\n</content>`}];
  return {isError:false,value,content};
};
const excerpt = (path,text) => {const {value,content}=source(path,text);return chapterNote(cwd,value,content)};
const exec = {name:'read',agent:{id:'a',session:{id:'s'}},signal:new AbortController().signal};
function listener(get = ()=>({get:()=>cwd})) {
  let hook;
  installChapterReadNotes({on:(event,fn)=>{assert.equal(event,'tools/post-execute');hook=fn;},get});
  return hook;
}

test('同段短句只取说完以后实际发生的事，同一行不把前文拼作后果',()=>{
  const before = '柜上本来放着两匹布。';
  const follow = '她先把茶叶扛上了车。';
  assert.deepEqual(proof(before+quote+follow),[{line:1,quote,following:[{line:1,text:follow}]}]);
  assert.deepEqual(proof('“先挂红牌，后挂青牌。”\r\n\r\n他却先把青牌挂了起来。')[0].following,[{line:3,text:'他却先把青牌挂了起来。'}]);
  assert.deepEqual(proof('“先浇北坡，后浇南坡。”她浇了南坡。')[0].following,[{line:1,text:'她浇了南坡。'}]);
});

test('换场边界：上一场不拿下一场的动作作证；下一场独立识别',()=>{
  for(const marker of ['***','* * *','# 另一天','第十二章 晚班','---','◇ ◇ ◇','——']) {
    const [first,second]=proof([quote,'',marker,'轮到工人交班了。','“先点人，再关门。”','门卫却先关了门。'].join('\n'));
    assert.deepEqual(first.following,[],marker);
    assert.equal(second.line,5);assert.deepEqual(second.following,[{line:6,text:'门卫却先关了门。'}]);
  }
});

test('反例：称谓、名词、反复语气、单独的先后及非引语不算安排',()=>{
  for(const s of ['“我没见过这样的先例，再也不想听了。”','“他是先知，再请教一下。”','“我们先后见过两次，再见就熟了。”',
    '“先天如此，再想也无益。”','“先说吧，后来呢？”','“工钱付完了，再见。”','“先别急。”\n“明天再说。”','先结清货款，再打烊。']) assert.equal(dialogueOrderNote(s),undefined,s);
});

test('语义边界：照办、临时变卦、没有下文都不由工具判错，不跨次关联',()=>{
  const ordered='“先取票，再进站。”\n取票后才进站。';
  const revised='“先取票，再进站。”\n广播改口，让大家先过闸。\n她进站后才取票。';
  const changed=proof(revised);assert.deepEqual(changed[0].following.map(x=>x.line),[2,3]);
  assert.equal(proof(ordered)[0].following.length,1);
  assert.deepEqual(proof(quote)[0].following,[]);
  assert.equal(dialogueOrderNote('她进站后才取票。'),undefined);
  for(const sample of [ordered,revised,quote])assert.doesNotMatch(JSON.stringify(proof(sample)),/blocking|verdict|严重|违约|过审|结清/u);
});

test('普通 read：仅完整可见的章节全文，保留原始行、相对出处，不包含绝对目录',()=>{
  for(const name of ['第一章.md','第015章-站台.txt','第一回　早春.MD','正文/重逢.md','南线/正文/来信.txt']) {
    const note=excerpt(join(cwd,name));assert.ok(note?.includes(JSON.stringify(join(name))),name);
    assert.ok(note.endsWith(dialogueOrderNote(body)));assert.ok(!note.includes(cwd));
  }
  for(const name of ['../第一章.md','../unit-prose-fixture2/第一章.md','.dsh/正文/第一章.md','.writing/第一章.md','技能/README.md','人物设定.txt','正文/信件.json','第一章.md.bak','正文/.hidden.md']) assert.equal(excerpt(join(cwd,name)),undefined,name);
  assert.equal(excerpt(chapter,'只有一句“先看看”。'),undefined);
});

test('普通 read：非首窗、分页、断号、字节截断、伪造包络或内容被替换均不附行摘',()=>{
  const {value:v,content:b}=source();
  for (const candidate of [{...v,offset:2},{...v,totalLines:4},{...v,lines:v.lines.slice(0,2)},
    {...v,lines:[...v.lines.slice(0,2),{number:4,text:'轮到她。'}]}, {...v,lines:null},null,{}]) assert.equal(chapterNote(cwd,candidate,b),undefined);
  for (const content of [[],[...b,...b],[{type:'text',text:'空白'}],[{...b[0],text:b[0].text.replace('茶叶','小米')}],[{type:'image'}]])assert.equal(chapterNote(cwd,v,content),undefined);
  assert.equal(excerpt(chapter,body+'... (line truncated to 2000 chars)'),undefined);
  assert.equal(excerpt(chapter,'<content>\n1: 说明\n</content>\n'+body)?.split('\n').at(-1).includes('"line":4'),true);
});

test('写作预设只附一条独立来源的上下文，保留宿主卡、原值、下游上下文与调用身份',async()=>{
  const hook=listener(),r=source();const saved=structuredClone(r);
  const other={role:'user',source:{kind:'other'},id:'prior'};
  const current=Object.freeze({kind:'accept',additionalContexts:Object.freeze([other])});
  let n=0;const result=await hook(exec,r,async()=>{n++;return current;});
  assert.equal(n,1);assert.equal(result.additionalContexts.length,2);assert.equal(result.additionalContexts[0],other);
  const note=result.additionalContexts[1];assert.equal(note.source.kind,'writing-chapter-order');assert.equal(note.source.form,'notice');
  assert.ok(note.content[0].text.endsWith(dialogueOrderNote(body)));assert.deepEqual(r,saved);
  assert.equal(Object.hasOwn(result,'content')||Object.hasOwn(result,'value'),false);
  assert.notEqual(note.id,(await hook(exec,r,async()=>current)).additionalContexts[1].id);
});

test('写作预设不覆盖拒绝、改写、失败、取消、子调用，旧宿主无事件也可用',async()=>{
  const hook=listener(),r=source();const accept={kind:'accept'};
  for(const decision of [{kind:'block',feedback:[]},{kind:'accept',value:{}},{kind:'accept',content:[]}]) assert.equal(await hook(exec,r,async()=>decision),decision);
  for(const change of [{name:'skill'},{name:'writing_read_draft'},{name:'writing_knowledge_query'},{agent:undefined},{parent:{}},{signal:AbortSignal.abort()}]) assert.equal(await hook({...exec,...change},r,async()=>accept),accept);
  assert.equal(await hook(exec,{...r,isError:true},async()=>accept),accept);
  assert.equal(await listener(()=>{throw Error('无服务')})(exec,r,async()=>accept),accept);
  await assert.rejects(hook(exec,r,async()=>{throw Error('拒绝')}),/拒绝/u);
  assert.doesNotThrow(()=>installChapterReadNotes({}));
});

test('完整读取并发不混工作区、稿件、行号或通知；相邻 read 不拼成整章',async()=>{
  const alt=resolve('other-prose-fixture'),other='“先核姓名，再入场。”\n她先核姓名。';
  const hook=listener(()=>({get:s=>s.id==='s'?cwd:alt}));const accept={kind:'accept'};
  const call=(agentId,result)=>hook({...exec,agent:{session:{id:agentId}}},result,async()=>accept);
  const [x,y,skip]=await Promise.all([call('s',source()),call('t',source(join(alt,'第九章.txt'),other)),call('t',source())]);
  assert.ok(x.additionalContexts[0].content[0].text.endsWith(dialogueOrderNote(body)));
  assert.ok(y.additionalContexts[0].content[0].text.endsWith(dialogueOrderNote(other)));assert.equal(skip,accept);
  for(const off of [1,2]) {const r=source();r.value.lines=r.value.lines.slice(off-1,off);r.value.offset=off;assert.equal(await call('s',r),accept);}
});

test('只有显式启用的预设接入 read，工具清单、权限与不支持事件的旧入口不变',async t=>{
  const patch=await readFile(new URL('../cordis.patch.yml',import.meta.url),'utf8');assert.match(patch,/^ +chapterReadNotes: true$/mu);
  const names=[];
  for(const enabled of [undefined,false,true]) {
    const host=createFakeDshHost({root:await mkdtemp(join(tmpdir(),'order-opt-'))});t.after(()=>host.dispose());
    const events=[];apply({...host.ctx,on:(name,handler)=>events.push([name,handler])},{chapterReadNotes:enabled});
    assert.deepEqual(events.map(x=>x[0]),enabled?['tools/post-execute']:[]);names.push([...host.registered.keys()]);
  }
  assert.deepEqual(names[0],names[1]);assert.deepEqual(names[1],names[2]);
});

test('短场直写：只从哈希吻合的本次冻结参数生成行摘；旧版本、错长度、空值与失败不得借稿',async t=>{
  const root=await mkdtemp(join(tmpdir(),'order-freeze-'));
  const host=createFakeDshHost({root});t.after(()=>host.dispose());
  await mkdir(join(root,'正文'));await writeFile(join(root,'正文','前章.md'),'原有前章。\n');
  apply(host.ctx);const runner=host.exec();const call=(name,args)=>host.registered.get(name).execute(args,runner);
  const init=await call('writing_project_init',{title:'测试',branches:[{id:'main',title:'主线',dir:'正文'}]});assert.equal(init.ok,true);
  const {continuationId}=await call('writing_begin',{});const raw=body.replaceAll('\n','\r\n');
  const args={continuationId,text:raw},result=await call('writing_draft',args);
  const render=(args,r)=>host.registered.get('writing_draft').output.render(args,r).map(x=>x.text);
  assert.equal(result.ok,true);assert.equal(result.textSha256,'sha256:'+createHash('sha256').update(body).digest('hex'));assert.equal(result.text,undefined);
  assert.equal(render(args,result)[1],dialogueOrderNote(body));assert.equal(render(args,result)[0].includes(quote),false);
  const again=await call('writing_read_draft',{continuationId,draftId:result.draftId});
  assert.equal(host.registered.get('writing_read_draft').output.render({},again)[1].text,render(args,result)[1]);
  for(const a of [{},null,{text:body.replace('装布','装茶')},{text:'  '},{text:12}])assert.equal(render(a,result).length,1);
  for(const r of [{...result,charCount:0},{...result,ok:false,code:'wrong'},{...result,textSha256:'sha256:bad'}]) assert.equal(render(args,r).length,1);
  const replacement={continuationId,text:'她开始装车了。'};const fixed=await call('writing_draft',replacement);
  assert.equal(render(replacement,fixed).length,1);assert.equal(render(args,fixed).length,1);
  assert.deepEqual((await call('writing_read_draft',{continuationId,draftId:fixed.draftId})).text,replacement.text);
});

test('短场冻结与完整读回的路由分开，只读旧稿不自动登记或伪造提交',async()=>{
  const patch=await readFile(new URL('../cordis.patch.yml',import.meta.url),'utf8');
  assert.match(patch,/writing_draft 冻结这一版.*draftId.*writing_read_draft 读回同版全文再审核.*不能代替全文/u);
  assert.match(patch,/只读已有章节不登记作品.*不因行摘去重冻、提交审核或写盘/u);
  assert.doesNotMatch(patch,/右手套|验绸缎|小孟点数|汽修站|末班车要走|再收白布|洗完碗再送/u);
});
