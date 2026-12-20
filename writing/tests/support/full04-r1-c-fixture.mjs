/**
 * 全线 04 R1 C 线｜分拍计数 / 在途部分实收 / bridge reason 的合成夹具。
 * 只复用首交只读夹具的 makeStage + a1a 宿主替身，走真实公开 writing_entry_scene；
 * 全部材料、姓名、台词为离线合成短句，不是作品正文。
 */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  FIRST,
  firstBeat,
  refOf,
  scriptReplies,
  syntheticBrief,
} from './full04-c-fixture.mjs';
import {
  makeStage,
  rememberOpeningAs,
  forgetOpeningAs,
} from './entry-scene-r2-harness.mjs';

export const C1 = '吉顺';
export const C2 = '冬儿';
export const C3 = '陆婶';
export const C1_TEXT = FIRST[C1].text;
export const C2_TEXT = FIRST[C2].text;
export const C3_TEXT = FIRST[C3].text;
export const MD_PATH = '资料/合成.md';
export const MD_TEXT = '# 合成资料\n\n只是离线测试短句，不是作品。\n';

export const ALL_SILENT = Object.freeze({
  [C1]: Object.freeze({ outcome: 'silent', text: '' }),
  [C2]: Object.freeze({ outcome: 'silent', text: '' }),
  [C3]: Object.freeze({ outcome: 'silent', text: '' }),
});

/** 合成口头提案；people 可变（二人/三人用例）。 */
export function oralBrief(people = [C1, C2, C3]) {
  return syntheticBrief({ people, protagonist: people[0] });
}

/** 两拍正例的 respond 参数：三人默认选 C1/C3 四条 heard；二人选两人互听。 */
export function respondArgsFor(first, people, firstReplies) {
  const refs = new Map(people.map(name => [name, refOf(first, name)]));
  if (people.length === 2) {
    const [left, right] = people;
    return {
      selected: [refs.get(left), refs.get(right)],
      deliveries: [
        { ref: refs.get(left), to: right, channel: 'heard', fragment: firstReplies[left].text },
        { ref: refs.get(right), to: left, channel: 'heard', fragment: firstReplies[right].text },
      ],
    };
  }
  const c1 = refs.get(C1);
  const c3 = refs.get(C3);
  return {
    selected: [c1, c3],
    deliveries: [
      { ref: c1, to: C2, channel: 'heard', fragment: C1_TEXT },
      { ref: c1, to: C3, channel: 'heard', fragment: C1_TEXT },
      { ref: c3, to: C1, channel: 'heard', fragment: C3_TEXT },
      { ref: c3, to: C2, channel: 'heard', fragment: C3_TEXT },
    ],
  };
}

export function repliesFor(people = [C1, C2, C3]) {
  if (people.length === 2) {
    return {
      [people[0]]: { outcome: 'speak', text: `${people[0]}的合成发言。` },
      [people[1]]: { outcome: 'speak', text: `${people[1]}的合成发言。` },
    };
  }
  return FIRST;
}

/** 走完真实 propose → rehearse → respond 的两拍成功场（可带 Markdown 来源）。 */
export async function twoBeatFlow(t, options = {}) {
  const people = options.people ?? [C1, C2, C3];
  const firstReplies = options.firstReplies ?? repliesFor(people);
  const secondReplies = options.secondReplies ?? ALL_SILENT;
  const { stage, first } = await firstBeat(t, {
    people,
    first: firstReplies,
    second: secondReplies,
    ...(options.markdown === undefined ? {} : { markdown: options.markdown, sourcePath: options.sourcePath ?? MD_PATH }),
    ...(options.reach === undefined ? {} : { reach: options.reach }),
  });
  const args = respondArgsFor(first, people, firstReplies);
  const second = await stage.entry('respond', args);
  assert.equal(second.ok, true, `两拍正例应成功：${JSON.stringify(second).slice(0, 800)}`);
  return { stage, first, second, respondArgs: args, firstReplies, people };
}

/** 三人两拍成功场，带 Markdown 来源（用于两拍后改资料）。 */
export function markedTwoBeatFlow(t, options = {}) {
  return twoBeatFlow(t, { ...options, markdown: options.markdown ?? MD_TEXT, sourcePath: MD_PATH });
}

export async function changeMarkdown(stage, extra = '\n- 第二拍完成后才改的资料。\n') {
  await writeFile(join(stage.root, '资料', '合成.md'), `${MD_TEXT}${extra}`, 'utf8');
}

/**
 * 续章模式两拍成功场：先真实 remember 首章 → propose/rehearse/respond。
 * 返回的 stage 已有一条书位；用于“书位/模式变化后”的两拍计数检查。
 */
export async function continuationTwoBeatFlow(t, options = {}) {
  const stage = await makeStage(t);
  const s1 = stage.agent('s1');
  await rememberOpeningAs(stage, s1, '甲写定的首章：雾还没有散。\n');
  stage.actorReply = scriptReplies(FIRST, ALL_SILENT);
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', oralBrief());
  assert.equal(proposed.ok, true, `续章 propose 应成功：${JSON.stringify(proposed).slice(0, 800)}`);
  assert.equal(proposed.mode, 'continuation', '应走续章模式');
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `续章 rehearse 应成功：${JSON.stringify(first).slice(0, 800)}`);
  const args = respondArgsFor(first, [C1, C2, C3], FIRST);
  const second = await stage.entry('respond', args);
  assert.equal(second.ok, true, `续章两拍应成功：${JSON.stringify(second).slice(0, 800)}`);
  assert.equal(second.dispatched, 6);
  return { stage, first, second, respondArgs: args, s1 };
}

export async function clearPossiblyChangedBook(stage, s1, s2) {
  await forgetOpeningAs(stage, s1);
  await rememberOpeningAs(stage, s2, '乙写定的另一本首章：雨停了。\n');
  assert.equal(stage.bookRows(), 1);
}
