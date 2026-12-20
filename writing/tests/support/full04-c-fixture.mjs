/**
 * 全线 04 C 线｜入场试演第二拍测试夹具（仅 full04-c-* 使用，全部为合成短句）。
 *
 * 只经普通写作 apply 注册出的真实 writing_entry_scene 工具（复用只读旧夹具
 * entry-scene-r2-harness.mjs 的 makeStage/a1a 宿主替身），不走内部捷径。
 * 三名人物的台词/名字只用于离线合成场景，不含真实作品、真实资料或旧开发树样本。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeStage } from './entry-scene-r2-harness.mjs';

export const PEOPLE = Object.freeze(['吉顺', '冬儿', '陆婶']);

/** 三段同场合成话：C1 speak、C2 propose、C3 speak；C2 另带不会外泄的私念标记。 */
export const FIRST = Object.freeze({
  吉顺: Object.freeze({ outcome: 'speak', text: '先把伞收了。' }),
  冬儿: Object.freeze({ outcome: 'propose', text: '今天不出摊了。', privateNote: '合成私念-冬儿还没想好怎么开口' }),
  陆婶: Object.freeze({ outcome: 'speak', text: '车钱还没结。' }),
});

export const SECOND_SILENT = Object.freeze({
  吉顺: Object.freeze({ outcome: 'silent', text: '' }),
  冬儿: Object.freeze({ outcome: 'silent', text: '' }),
  陆婶: Object.freeze({ outcome: 'silent', text: '' }),
});

/** 合成口头入场提案：三人彼此看得见、听得清（不写 reach 时由领域补全矩阵）。 */
export function syntheticBrief({ people = PEOPLE, reach, protagonist = people[0] } = {}) {
  return {
    owner: '合成作者',
    cutoff: '入场前·合成',
    at: '同一入场时点·午后',
    place: '合成杂货铺门口',
    protagonist,
    locked: ['合成约束：只是测试短句'],
    reserved: ['合成保留：不在本场揭开'],
    people: people.map(name => ({
      name,
      life: [{ kind: 'history', basis: 'proposal', text: `${name}的合成入场前经历。` }],
    })),
    ...(reach === undefined ? {} : { reach }),
  };
}

/** 按 actor 计数：第一次调用返回 first，第二次及以后返回 second；缺省为沉默。 */
export function scriptReplies(first, second = SECOND_SILENT) {
  const seen = new Map();
  return packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    const reply = n === 1 ? first[packet.actor] : second[packet.actor];
    return reply ?? { outcome: 'silent', text: '' };
  };
}

export function rowOf(result, actor) {
  const row = result.rows.find(item => item.actor === actor);
  assert.ok(row !== undefined, `回执 rows 应含 ${actor}：${JSON.stringify(result.rows)}`);
  return row;
}

export function refOf(result, actor) {
  const row = rowOf(result, actor);
  assert.equal(row.state, 'candidate', `${actor} 应为候选：${JSON.stringify(row)}`);
  assert.equal(typeof row.ref, 'string', `${actor} 应有 ref：${JSON.stringify(row)}`);
  return row.ref;
}

/** 只读计数快照：宿主启动、完整 prompt、回包、模型配置解析、作者问答、书位行。 */
export function countsOf(stage) {
  return {
    starts: stage.starts.length,
    prompts: stage.prompts.length,
    replies: stage.replies.length,
    resolveCalls: stage.resolveCalls.length,
    asks: stage.host.asks.length,
    bookRows: stage.bookRows(),
  };
}

export function sameCounts(actual, expected, label = '计数') {
  assert.deepEqual(actual, expected, `${label}应前后不变：${JSON.stringify(actual)}`);
}

/**
 * 经普通公开入口 propose → rehearse 拿到第一拍。
 * - options.first / options.second：各人第 1 / 第 2 次回包；
 * - options.actorReply：完全自定义（用于在途 gate）；
 * - options.markdown + options.sourcePath：需要真来源失效场景时可走 Markdown。
 */
export async function firstBeat(t, options = {}) {
  const stage = await makeStage(t);
  stage.actorReply = options.actorReply ?? scriptReplies(options.first ?? FIRST, options.second ?? SECOND_SILENT);
  if (options.markdown !== undefined) {
    await mkdir(join(stage.root, '资料'), { recursive: true });
    await writeFile(join(stage.root, '资料', '合成.md'), options.markdown, 'utf8');
    stage.queueReadConfirm();
  }
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', {
    ...syntheticBrief(options),
    ...(options.sourcePath === undefined ? {} : { sourcePath: options.sourcePath }),
  });
  assert.equal(proposed.ok, true, `propose 应成功：${JSON.stringify(proposed).slice(0, 800)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `rehearse 应成功：${JSON.stringify(first).slice(0, 1400)}`);
  return { stage, first, proposed };
}

/** 第一拍之后的第二拍调用（按人顺序），用于核对收件人究竟实际收到了什么。 */
export function secondCalls(stage, first) {
  return stage.starts.slice(first.peopleCount);
}

export function callOf(entries, actor) {
  const call = entries.find(item => item.actor === actor);
  assert.ok(call !== undefined, `应存在 ${actor} 的宿主启动记录`);
  return call;
}

/** 失败的 respond 只能有安全三字段 + 可选累计 dispatched（本轮新增不回写 dispatched）。 */
export function assertFailureShape(result, label = '失败回执') {
  assert.equal(result.ok, false, `${label} 应为 ok:false：${JSON.stringify(result)}`);
  assert.deepEqual(
    Object.keys(result).sort().filter(key => key !== 'dispatched'),
    ['code', 'message', 'ok'],
    `${label} 只能是安全三字段（可另带累计 dispatched）`,
  );
  assert.equal(typeof result.code, 'string');
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0, `${label} message 不得为空`);
  assert.equal(Object.hasOwn(result, 'rows'), false, `${label} 不得带候选行`);
  if (Object.hasOwn(result, 'dispatched')) {
    assert.ok(Number.isSafeInteger(result.dispatched) && result.dispatched > 0,
      `${label} dispatched 只允许为正整数累计宿主启动`);
  }
  return result;
}
