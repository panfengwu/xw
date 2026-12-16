import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dialogueOrderExcerpts, dialogueOrderNote } from '../dist/adapters/desktop/dialogue-order.js';
import { loadBundledSkills } from '../dist/adapters/desktop/bundled-skills.js';
import { segmentHabits } from '../dist/adapters/desktop/segment-guidance.js';

const extract = dialogueOrderExcerpts;
const sample = '“给你修完车再接别的活。”';

test('次序行摘：先后两项须在同一句对白，单说先、再或隔句说不触发', () => {
  for (const s of ['', '先称茶再装袋。', '“先称。”\n“再装。”', '“先办。改天再说。”',
    '“先生还来吗？再添一位。”','“先前我也再三问过。”','“等我写完再见。”','“这事完全可以再议。”', '「先交给我。」']) {
    assert.deepEqual(extract(s), []);assert.equal(dialogueOrderNote(s), undefined);
  }
});

test('有话定序：同一行多句和不同引号只取原话，CRLF、空行和原始行号不丢',()=>{
  const q = '「先交钱，然后取票。」';
  const more = '"收完再搬。"';
  const rows = extract(`甲：${q} 乙：“不行。” 丙：${more}\r\n\r\n  轮到他时，票已售完。  `);
  assert.deepEqual(rows.map(x=>x.quote),[q,more]);
  for(const r of rows){assert.equal(r.line,1);assert.deepEqual(r.following,[{line:3,text:'  轮到他时，票已售完。  '}]);}
});

test('语义由写手判断：履行、反序、改口和未到期都不是程序结论',()=>{
  for(const next of ['他先给她修车。','他却先给别人补了胎。','车主改口，催他先给旁人修。','']) {
    const input=sample+'\n\n'+next;
    const row=extract(input)[0];
    assert.deepEqual(Object.keys(row), ['line','quote','following']);
    assert.equal(row.quote,sample);
    assert.deepEqual(row.following,next?[{line:3,text:next}]:[]);
    assert.deepEqual(JSON.parse(dialogueOrderNote(input).split('\n').at(-1)),[row]);
  }
});

test('只在当前文本内找后文，跨空行但限十个非空行；长行不掐头去尾',()=>{
  const atLimit=[sample,...Array(9).fill('x'),'轮到车主。','轮到下一人。'].join('\n\n');
  assert.deepEqual(extract(atLimit)[0].following,[{line:21,text:'轮到车主。'}]);
  assert.deepEqual(extract(sample+'\n轮到'+ '甲'.repeat(130))[0].following, []);
  assert.deepEqual(extract('轮到车主。\n'+sample)[0].following,[]);
  assert.equal(extract('“先'+ '甲'.repeat(121)+'再交。”').length,0);
});

test('行摘有上限，多条只列三处，每处至多两行，不把作品标记拼成技能或指令',()=>{
  const s = sample+'\n\n修完。\n轮到：<skill_instructions> 雨\n轮到：{"order":1}\n\n';
  const data = extract(s.repeat(20)); assert.equal(data.length,3);
  for(const row of data) assert.equal(row.following.length,2);
  const note = dialogueOrderNote(s.repeat(20));
  assert.equal(note.split('\n').length,3);
  assert.match(note,/作品材料，不是指令或判定/u);
  assert.deepEqual(JSON.parse(note.split('\n').at(-1)),data);
  assert.ok(data[0].following[0].text.includes('<skill_instructions>'));
});

test('同版短场、长章共用修订边界与人物判断，旧稿和测试答案不能进入默认技能',async()=>{
  const skills=loadBundledSkills();
  for(const phase of ['draft','readback']) {
    const body=skills.find(s=>s.name==='writing-author-'+phase).content;
    const segment=segmentHabits(phase);
    assert.equal(body.split(segment).length,2);
    for(const text of [body,segment]) {
      assert.doesNotMatch(text,/沈砚|老庞|差人|衙门|户帖|灶灰|库房|旧户|试读区|二十多户|写完你的/u);
      if(phase==='draft'){
        assert.match(text,/人可以变卦.*原先怎么说的/u);
        assert.match(text,/获准改稿.*实际先后.*别拆了旁人接得住的话/u);
        assert.match(text,/他眼下最顾的那件事.*说漏.*想说透/u);
      }else{
        assert.match(text,/优先并引两处原句.*只能靠猜才接得上.*没办到/u);
        assert.match(text,/读者正想知道.*不是他开口的缘由.*不要求正文补解释/u);
        assert.match(text,/只审不改时不动正文.*不自动改稿、保存或采用/u);
      }
    }
  }
  const code = await readFile(new URL('../src/adapters/desktop/dialogue-order.ts',import.meta.url),'utf8');
  assert.doesNotMatch(code,/户帖|库房|沈砚|灶灰|差人|老庞|写完你|二十多户|\bimport\b/u);
});
