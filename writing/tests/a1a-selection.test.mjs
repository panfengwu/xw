/**
 * A1a B｜版本与选择：trial-progress.ts 的独立行为测试。
 *
 * 从编译产物导入：../dist/application/trial-progress.js 与
 * ../dist/application/trial-progress-contract.js；离线执行脚本会先 tsc 再跑本文件。
 * 用可控替身（计数器时钟、确定性标识、真实 sha256）驱动，合成例只造
 * 「乙_B02 / 甲_A02」样式短文本，不嵌入任何真实作品。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createTrialSelection } from '../dist/application/trial-progress.js';
import {
  TRIAL_ERROR_DECLINED,
  TRIAL_ERROR_STALE,
  TRIAL_LINE,
  TRIAL_QUESTION_PICK,
  TRIAL_RECORD_VERSION,
} from '../dist/application/trial-progress-contract.js';

/** 注入端口使用真实 sha256，保证 revision 与正文哈希口径一致。 */
const sha256 = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

const EARLIER = '乙_B02。\n\nB-END。\n';
const LATER = '甲_A02。\n\nA-END。\n';

function makeHarness() {
  let tick = 0;
  let count = 0;
  const ports = {
    now: () => {
      tick += 1000;
      return tick;
    },
    nextId: (prefix) => {
      count += 1;
      return `${prefix}-${String(count).padStart(4, '0')}`;
    },
    sha256,
  };
  const selection = createTrialSelection(ports);
  return { ports, selection };
}

const makeScope = (session = 's-1', target = 'ws/root/books/demo') => ({
  key: JSON.stringify([session, 'ws/root', target]),
  projectDir: 'books/demo',
  projectIdentity: target,
});

const makeBinding = (over = {}) => ({
  workspaceId: 'ws-1',
  canonicalDirDigest: `sha256:${'a'.repeat(64)}`,
  trialLine: TRIAL_LINE,
  consentVersion: 1,
  ...over,
});

const reviewPass = (over = {}) => ({
  kind: 'review',
  verdict: 'pass',
  sessionId: 's-1',
  callId: 'call-review-1',
  scope: makeScope(),
  draftId: 'draft-1',
  revision: sha256(EARLIER),
  ...over,
});

const preview = (text = EARLIER, over = {}) => ({
  kind: 'preview',
  sessionId: 's-1',
  callId: 'call-preview-1',
  scope: makeScope(),
  draftId: 'draft-1',
  revision: sha256(text),
  chapterTitle: 'T01',
  text,
  ...over,
});

test('乙先甲后：两稿并存、顺序稳定、短摘与标签可辨', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass({ callId: 'call-review-b', draftId: 'draft-b', revision: sha256(EARLIER) }));
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-b', draftId: 'draft-b' }));
  selection.noteReviewPass(reviewPass({ callId: 'call-review-a', draftId: 'draft-a', revision: sha256(LATER) }));
  selection.notePreview(preview(LATER, { callId: 'call-preview-a', draftId: 'draft-a' }));
  const list = selection.candidates(makeScope());
  assert.equal(list.length, 2);
  assert.equal(list[0].draftId, 'draft-b');
  assert.equal(list[0].text, EARLIER);
  assert.equal(list[1].draftId, 'draft-a');
  assert.equal(list[1].text, LATER);
  assert.match(list[0].excerpt, /乙_B02/);
  assert.match(list[1].excerpt, /甲_A02/);
  assert.notEqual(list[0].label, list[1].label);
  assert.notEqual(list[0].candidateKey, list[1].candidateKey);
});

test('同文异审：相同全文的两个稿按来源区分，不按全文合并', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass({ callId: 'call-review-1', draftId: 'draft-1' }));
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-1', draftId: 'draft-1' }));
  selection.noteReviewPass(reviewPass({ callId: 'call-review-2', draftId: 'draft-2' }));
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-2', draftId: 'draft-2' }));
  const list = selection.candidates(makeScope());
  assert.equal(list.length, 2);
  assert.notEqual(list[0].candidateKey, list[1].candidateKey);
  assert.notEqual(list[0].label, list[1].label);
  assert.notEqual(list[0].reviewCallId, list[1].reviewCallId);
  assert.equal(list[0].text, list[1].text);
});

test('同版双卡：同稿两次交付追加两张可辨认卡', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass());
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-1' }));
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-2' }));
  const list = selection.candidates(makeScope());
  assert.equal(list.length, 2);
  assert.equal(list[0].draftId, 'draft-1');
  assert.equal(list[1].draftId, 'draft-1');
  assert.equal(list[0].text, EARLIER);
  assert.equal(list[1].text, EARLIER);
  assert.notEqual(list[0].previewCallId, list[1].previewCallId);
  assert.notEqual(list[0].label, list[1].label);
});

test('同号冲突：同一 previewCallId 重放不产生第二张卡', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass());
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-1' }));
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-1' }));
  const list = selection.candidates(makeScope());
  assert.equal(list.length, 1);
  assert.equal(list[0].previewCallId, 'call-preview-1');
});

test('只重放卡无凭据：没有同稿 review pass 的交付不产生候选', () => {
  const { selection } = makeHarness();
  selection.notePreview(preview(EARLIER));
  assert.deepEqual(selection.candidates(makeScope()), []);
  selection.noteReviewPass(reviewPass({ draftId: 'draft-other', revision: sha256(LATER) }));
  assert.deepEqual(selection.candidates(makeScope()), []);
});

test('无卡/失败卡：正文漂移、身份错位、跨工作区的交付都不算', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass());
  selection.notePreview(preview(EARLIER, { revision: sha256(LATER) }));
  selection.notePreview(preview(EARLIER, { draftId: 'draft-wrong' }));
  selection.notePreview(preview(EARLIER, { scope: makeScope('s-1', 'ws/other/books/demo') }));
  assert.deepEqual(selection.candidates(makeScope()), []);
});

test('重审阻断：同稿重审使旧卡失效、须重新展示，且不影响其他稿', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass({ callId: 'call-review-b', draftId: 'draft-b', revision: sha256(EARLIER) }));
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-b', draftId: 'draft-b' }));
  selection.noteReviewPass(reviewPass({ callId: 'call-review-a', draftId: 'draft-a', revision: sha256(LATER) }));
  selection.notePreview(preview(LATER, { callId: 'call-preview-a', draftId: 'draft-a' }));
  assert.equal(selection.candidates(makeScope()).length, 2);
  selection.noteReviewPass(reviewPass({ callId: 'call-review-b2', draftId: 'draft-b', revision: sha256(EARLIER) }));
  let list = selection.candidates(makeScope());
  assert.equal(list.length, 1);
  assert.equal(list[0].draftId, 'draft-a');
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-b2', draftId: 'draft-b' }));
  list = selection.candidates(makeScope());
  assert.equal(list.length, 2);
  const back = list.find((item) => item.draftId === 'draft-b');
  assert.equal(back.previewCallId, 'call-preview-b2');
  assert.equal(back.reviewCallId, 'call-review-b2');
});

test('范围漂移：只回当前作用域的合格候选', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass());
  selection.notePreview(preview(EARLIER));
  assert.equal(selection.candidates(makeScope()).length, 1);
  assert.deepEqual(selection.candidates(makeScope('s-2')), []);
  assert.deepEqual(selection.candidates(makeScope('s-1', 'ws/root/books/other')), []);
});

test('答后撤回：release 后不再出新候选，也不从历史复建守卫结果', async () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass());
  selection.notePreview(preview(EARLIER));
  assert.equal(selection.candidates(makeScope()).length, 1);
  selection.release('s-1');
  assert.deepEqual(selection.candidates(makeScope()), []);
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-late' }));
  assert.deepEqual(selection.candidates(makeScope()), []);
  let runs = 0;
  const identity = {
    sessionId: 's-1',
    callId: 'call-guard',
    scope: makeScope(),
    draftId: 'draft-1',
    revision: sha256(EARLIER),
  };
  const run = async () => {
    runs += 1;
    return runs;
  };
  await selection.guardShared(identity, run);
  await selection.guardShared(identity, run);
  assert.equal(runs, 1);
  selection.release('s-1');
  await selection.guardShared(identity, run);
  assert.equal(runs, 2);
});

test('保留空行和哈希：正文逐字不变，textSha256 与 revision 同口径', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass({ revision: sha256(EARLIER) }));
  selection.notePreview(preview(EARLIER));
  const [only] = selection.candidates(makeScope());
  assert.equal(only.text, EARLIER);
  assert.equal(only.revision, sha256(EARLIER));
  const record = selection.buildRecord(only, makeBinding(), 'book-1', '2026-01-01T00:00:00.000Z', 3);
  assert.equal(record.selected.text, EARLIER);
  assert.equal(record.textSha256, sha256(EARLIER));
  assert.equal(record.selected.revision, sha256(EARLIER));
  const resumed = selection.verifyRecord(record, makeBinding());
  assert.equal(resumed.ok, undefined);
  assert.deepEqual(resumed, { chapterTitle: 'T01', text: EARLIER, revision: sha256(EARLIER) });
});

test('只回所选：记录只含选中那一份，不含其他候选内容', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass({ callId: 'call-review-b', draftId: 'draft-b', revision: sha256(EARLIER) }));
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-b', draftId: 'draft-b' }));
  selection.noteReviewPass(reviewPass({ callId: 'call-review-a', draftId: 'draft-a', revision: sha256(LATER) }));
  selection.notePreview(preview(LATER, { callId: 'call-preview-a', draftId: 'draft-a' }));
  const list = selection.candidates(makeScope());
  const chosen = list[0];
  assert.equal(chosen.text, EARLIER);
  const record = selection.buildRecord(chosen, makeBinding(), 'book-9', '2026-02-02T02:02:02.000Z', 0);
  const serialized = JSON.stringify(record);
  assert.ok(!serialized.includes(LATER));
  assert.ok(!serialized.includes('draft-a'));
  assert.ok(!serialized.includes('call-preview-a'));
  assert.ok(!serialized.includes('call-review-a'));
  assert.equal(record.selected.text, EARLIER);
  assert.equal(record.selected.draftId, 'draft-b');
  const resumed = selection.verifyRecord(record, makeBinding());
  assert.equal(resumed.ok, undefined);
  assert.equal(resumed.chapterTitle, 'T01');
  assert.equal(resumed.text, EARLIER);
});

test('选版语义：恰好一个对应题号、唯一已知标签、无夹带非空自定义', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass());
  selection.notePreview(preview(EARLIER));
  const list = selection.candidates(makeScope());
  const label = list[0].label;
  const accepted = selection.pickChoice(list, { id: TRIAL_QUESTION_PICK, selected: [label] });
  assert.equal(accepted.candidateKey, list[0].candidateKey);
  assert.equal(accepted.text, EARLIER);
  const emptyCustom = selection.pickChoice(list, { id: TRIAL_QUESTION_PICK, selected: [label], custom: '' });
  assert.equal(emptyCustom.candidateKey, list[0].candidateKey);
  for (const answer of [
    { id: 'trial-progress-consent', selected: [label] },
    { id: TRIAL_QUESTION_PICK, selected: [label, label] },
    { id: TRIAL_QUESTION_PICK, selected: ['不存在的标签'] },
    { id: TRIAL_QUESTION_PICK, selected: [label], custom: '夹带' },
    { id: TRIAL_QUESTION_PICK, selected: [] },
    { id: TRIAL_QUESTION_PICK },
  ]) {
    const outcome = selection.pickChoice(list, answer);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, TRIAL_ERROR_DECLINED);
  }
  const duplicated = [{ ...list[0] }, { ...list[0], candidateKey: 'another-key' }];
  const ambiguous = selection.pickChoice(duplicated, { id: TRIAL_QUESTION_PICK, selected: [label] });
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.code, TRIAL_ERROR_DECLINED);
});

test('并发重入共享首个结果：成功与失败都只执行一次，不同身份不受影响', async () => {
  const { selection } = makeHarness();
  let runs = 0;
  const identity = {
    sessionId: 's-1',
    callId: 'call-g',
    scope: makeScope(),
    draftId: 'draft-1',
    revision: sha256(EARLIER),
  };
  const run = async () => {
    runs += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return `result-${runs}`;
  };
  const results = await Promise.all([
    selection.guardShared(identity, run),
    selection.guardShared(identity, run),
    selection.guardShared(identity, run),
  ]);
  assert.equal(runs, 1);
  assert.deepEqual(results, ['result-1', 'result-1', 'result-1']);
  const again = await selection.guardShared({ ...identity, callId: 'call-g2' }, run);
  assert.equal(again, 'result-2');
  assert.equal(runs, 2);
  await selection.guardShared(identity, run);
  assert.equal(runs, 2);
  let failedRuns = 0;
  const failing = async () => {
    failedRuns += 1;
    throw new Error('共享失败结果');
  };
  const failIdentity = { ...identity, callId: 'call-fail' };
  const settled = await Promise.allSettled([
    selection.guardShared(failIdentity, failing),
    selection.guardShared(failIdentity, failing),
  ]);
  assert.equal(failedRuns, 1);
  assert.ok(settled.every((item) => item.status === 'rejected'));
});

test('目录绑定摘要：确定、随工作区或项目身份变化、不含原文', () => {
  const { selection } = makeHarness();
  const one = selection.dirDigest('ws-1', 'identity/project/one');
  const same = selection.dirDigest('ws-1', 'identity/project/one');
  assert.equal(one, same);
  assert.match(one, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(one, selection.dirDigest('ws-2', 'identity/project/one'));
  assert.notEqual(one, selection.dirDigest('ws-1', 'identity/project/two'));
  assert.ok(!one.includes(EARLIER));
});

test('记录校验：损坏、篡改与同路径新身份 → stale，完好记录完整回读', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass());
  selection.notePreview(preview(EARLIER));
  const [only] = selection.candidates(makeScope());
  const binding = makeBinding();
  const record = selection.buildRecord(only, binding, 'book-1', '2026-01-01T00:00:00.000Z', 1);
  const good = selection.verifyRecord(record, binding);
  assert.equal(good.ok, undefined);
  assert.deepEqual(good, {
    chapterTitle: 'T01',
    text: EARLIER,
    revision: sha256(EARLIER),
  });
  const tamper = (patch) => selection.verifyRecord({ ...record, ...patch }, binding);
  assert.equal(tamper({ selected: { ...record.selected, text: LATER } }).code, TRIAL_ERROR_STALE);
  assert.equal(tamper({ selected: { ...record.selected, chapterTitle: '改过的标题' } }).code, TRIAL_ERROR_STALE);
  assert.equal(tamper({ bookId: 'book-2' }).code, TRIAL_ERROR_STALE);
  assert.equal(tamper({ checksum: `sha256:${'0'.repeat(64)}` }).code, TRIAL_ERROR_STALE);
  assert.equal(tamper({ textSha256: `sha256:${'0'.repeat(64)}` }).code, TRIAL_ERROR_STALE);
  assert.equal(tamper({ trialLine: 'other' }).code, TRIAL_ERROR_STALE);
  assert.equal(selection.verifyRecord(record, { ...binding, workspaceId: 'ws-rebuilt' }).code, TRIAL_ERROR_STALE);
  assert.equal(
    selection.verifyRecord(record, { ...binding, canonicalDirDigest: `sha256:${'f'.repeat(64)}` }).code,
    TRIAL_ERROR_STALE,
  );
  assert.equal(selection.verifyRecord(record, { ...binding, consentVersion: 2 }).code, TRIAL_ERROR_STALE);
  assert.equal(selection.verifyRecord(undefined, binding).code, TRIAL_ERROR_STALE);
  assert.equal(selection.verifyRecord({ ...record, workspaceId: 7 }, binding).code, TRIAL_ERROR_STALE);
});

test('记录组装：结构字段、不可变快照与 checksum 格式', () => {
  const { selection } = makeHarness();
  selection.noteReviewPass(reviewPass({ callId: 'call-review-1' }));
  selection.notePreview(preview(EARLIER, { callId: 'call-preview-1' }));
  const [only] = selection.candidates(makeScope());
  const binding = makeBinding({
    workspaceId: 'ws-9',
    canonicalDirDigest: `sha256:${'b'.repeat(64)}`,
  });
  const record = selection.buildRecord(only, binding, 'book-7', '2026-03-03T03:03:03.000Z', 4);
  assert.equal(record.recordVersion, TRIAL_RECORD_VERSION);
  assert.equal(record.bookId, 'book-7');
  assert.equal(record.workspaceId, 'ws-9');
  assert.equal(record.canonicalDirDigest, binding.canonicalDirDigest);
  assert.equal(record.trialLine, TRIAL_LINE);
  assert.equal(record.consentVersion, 1);
  assert.equal(record.grantedAtIso, '2026-03-03T03:03:03.000Z');
  assert.equal(record.revisionCount, 4);
  assert.equal(record.selected.sessionId, 's-1');
  assert.equal(record.selected.draftId, 'draft-1');
  assert.equal(record.selected.reviewCallId, 'call-review-1');
  assert.equal(record.selected.previewCallId, 'call-preview-1');
  assert.equal(record.selected.previewedAt, only.previewedAt);
  assert.equal(record.textSha256, sha256(EARLIER));
  assert.match(record.checksum, /^sha256:[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(record));
  assert.ok(Object.isFrozen(record.selected));
  const other = selection.buildRecord(only, binding, 'book-8', '2026-03-03T03:03:03.000Z', 4);
  assert.notEqual(other.checksum, record.checksum);
  assert.equal(selection.verifyRecord(record, binding).ok, undefined);
  assert.equal(selection.verifyRecord(other, binding).ok, undefined);
});
