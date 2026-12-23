/** Offline check of one explicit DSH desktop v4 session and one external manuscript.
 * No session discovery, writes, model call or authorization. Treat the given session as local evidence, not a signature.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';
import { applyOpeningLocalEdits, OPENING_TEXT_MAX_BYTES } from '../dist/application/opening-local-edit.js';

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const nonempty = s => typeof s === 'string' && s.trim().length > 0;
const opening = 'writing_opening_trial';
const plain = b => b?.type === 'text' && typeof b.text === 'string';
const matches = (d, x) => x && d.draftId === x.draftId && d.revision === x.revision;
const textAgrees = (s, expected) => s == null || s === '' || s === expected;
const statuses = {
  verified: '同版通过且已试读', reviewed: '同版通过，本次审核后未试读', blocked: '本版审核阻断', changed: '改后待复审',
  pending: '本版待复审', invalid: '证据不足或记录不一致',
};

function requireEvidence(value, reason) {
  if (!value) throw new Error(reason);
}

/** Accept the exact bytes that will be delivered. No trimming, newline or Unicode normalization. */
export function checkDelivery(bytes, records, { session, workspace, draft, reviewOnly = false } = {}) {
  const target = sha(bytes);
  const report = (status, fields = {}) => ({
    ok: status === 'verified' || (reviewOnly === true && status === 'reviewed'),
    status, label: statuses[status], fileRevision: target, ...fields,
  });
  try {
    const [header, ...events] = records;
    requireEvidence(nonempty(session) && nonempty(workspace) && header?.type === 'session' && header.version === 4 &&
      header.id === session && header.cwd === workspace, 'session_or_workspace');
    requireEvidence(nonempty(draft), 'missing_draft_id');
    requireEvidence(bytes.length > 0 && bytes.length <= OPENING_TEXT_MAX_BYTES, 'file_size');
    let writing = header.agentPreset === 'writing';
    let turn, step, source, current, review, preview, skill, lastTurn = 0, lastStep = 0;
    const announced = new Map(), dispatched = new Map(), used = new Set(), drafts = new Set();
    for (const [index, event] of events.entries()) {
      requireEvidence(event?.seq === index, 'event_sequence');
      const d = event.data;
      if (event.type === 'agent-preset/selected') {
        requireEvidence(turn === undefined, 'preset_changed_mid_turn');
        writing = d.agentPreset === 'writing';
      } else if (event.type === 'turn/start') {
        requireEvidence(turn === undefined && Number.isInteger(d.turn) && d.turn > lastTurn, 'turn_order');
        turn = lastTurn = d.turn; skill = undefined; lastStep = 0;
      } else if (event.type === 'turn/end') {
        requireEvidence(turn !== undefined && d.turn === turn && !dispatched.size && step === undefined, 'unpaired_turn');
        if (d.reason?.kind !== 'completed' && current?.turn === turn) throw new Error('unfinished_review_turn');
        turn = undefined;
      } else if (event.type === 'step/start') {
        requireEvidence(turn !== undefined && d.turn === turn && step === undefined && Number.isInteger(d.step) && d.step > lastStep, 'step_order');
        step = lastStep = d.step; source = undefined;
      } else if (event.type === 'step/end') {
        requireEvidence(d.turn === turn && step !== undefined && d.step === step && !announced.size && !dispatched.size, 'unpaired_step');
        step = undefined; source = undefined;
      } else if (event.type === 'assistant/message') {
        requireEvidence(turn !== undefined && step !== undefined && d.turn === turn && d.step === step && !source, 'assistant_order');
        source = d.message;
        for (const block of source.content) {
          if (block.type !== 'tool-call' || ![opening, 'skill'].includes(block.name)) continue;
          requireEvidence(nonempty(block.id) && !announced.has(block.id) && !used.has(block.id), 'duplicate_call');
          announced.set(block.id, block);
        }
      } else if (event.type === 'tool/call' && [opening, 'skill'].includes(d.name)) {
        requireEvidence(writing && turn !== undefined && step !== undefined && d.turn === turn && d.step === step, 'not_writing');
        requireEvidence(nonempty(d.callId) && !used.has(d.callId), 'duplicate_call');
        const block = announced.get(d.callId);
        requireEvidence(source?.role === 'assistant' && source.source?.kind === 'model' &&
          block?.name === d.name && block.arguments === d.arguments, 'missing_model_call');
        announced.delete(d.callId);
        const args = JSON.parse(d.arguments);
        requireEvidence(args && typeof args === 'object' && !Array.isArray(args), 'invalid_args');
        used.add(d.callId); dispatched.set(d.callId, { seq: index, name: d.name, args });
      } else if (event.type === 'tool/result') {
        const m = d.message, id = m?.toolCallId, call = dispatched.get(id);
        if (!call) {
          requireEvidence(!used.has(id) && d.meta?.kind !== 'writing-opening-preview-v1', 'unpaired_result');
          continue;
        }
        dispatched.delete(id);
        requireEvidence(d.turn === turn && d.step === step && m.role === 'tool' && m.source?.kind === 'tool' && m.source.callId === id &&
          event.sourceEventSeqs?.length === 1 && event.sourceEventSeqs[0] === call.seq, 'wrong_result');
        const args = call.args;
        const first = m.content?.[0];
        const raw = plain(first) && m.isError === false ? first.text : '';
        if (call.name === 'skill') {
          if (args.name === 'writing-author-readback') {
            const instructions = raw.match(/<skill_instructions>\s*([\s\S]*?)\s*<\/skill_instructions>/u)?.[1];
            skill = current?.turn === turn && current.step < step && raw.startsWith('<skill_content name="writing-author-readback">\n') &&
              raw.trimEnd().endsWith('</skill_content>') && nonempty(instructions)
              ? { step, seq: index, revision: sha(instructions) } : undefined;
          }
          continue;
        }
        // This checker deliberately supports one root project, not several projectDir values in a session.
        requireEvidence(args.projectDir == null || args.projectDir === '' || args.projectDir === '.', 'different_project');
        if (args.action === 'prepare') {
          review = preview = undefined;
          const info = /^首章试稿 (opening-[a-zA-Z0-9-]+) · (sha256:[a-f0-9]{64})（未保存）\n/u.exec(raw);
          requireEvidence(info && nonempty(args.text) && nonempty(args.chapterTitle) && !drafts.has(info[1]) &&
            textAgrees(args.revision, info[2]) && sha(args.text) === info[2] && raw.endsWith('===== 首章试稿开始 =====\n' + args.text + '\n===== 首章试稿结束 ====='), 'wrong_frozen_body');
          drafts.add(info[1]);
          current = { seq: index, draftId: info[1], revision: info[2], title: args.chapterTitle.trim(), text: args.text, turn, step };
        } else if (args.action === 'repair') {
          if (raw === '' || /^\[[a-z_]+\] /u.test(raw)) continue;
          const info = /^首章局部修订 (opening-[a-zA-Z0-9-]+) · (sha256:[a-f0-9]{64})（未保存）\n/u.exec(raw);
          requireEvidence(current && matches(current, args) && !current.repaired && review?.verdict === 'blocked'
            && review.resultSeq < index && textAgrees(args.text, ''), 'wrong_repair_base');
          const fixed = applyOpeningLocalEdits(current.text, args.edits);
          requireEvidence(info && !drafts.has(info[1]) && fixed.ok && sha(fixed.text) === info[2], 'wrong_repair_body');
          drafts.add(info[1]);
          current = { seq: index, draftId: info[1], revision: info[2], title: current.title, text: fixed.text, turn, step, repaired: true };
          skill = review = preview = undefined;
        } else if (args.action === 'read' && current?.repaired) {
          if (raw === '' || /^\[[a-z_]+\] /u.test(raw)) continue;
          requireEvidence(current.turn === turn && current.step < step
            && raw.startsWith(`首章试稿 ${current.draftId} · ${current.revision}（未保存）\n`)
            && raw.endsWith('===== 首章试稿开始 =====\n' + current.text + '\n===== 首章试稿结束 ====='), 'wrong_repair_readback');
          current.readStep ??= step;
        } else if (args.action === 'review') {
          review = preview = undefined;
          requireEvidence(current && matches(current, args) && current.turn === turn && current.step < step, 'wrong_review_draft');
          requireEvidence(skill && skill.step < step, 'no_readback_skill');
          if (current.repaired) requireEvidence(current.readStep !== undefined && current.readStep < skill.step, 'no_repair_readback');
          requireEvidence(textAgrees(args.text, current.text), 'changed_review_text');
          requireEvidence(['pass','blocked'].includes(args.verdict) && nonempty(args.summary) && args.summary.length <= 4000, 'missing_judgment');
          const findings = args.findings ?? [];
          requireEvidence(Array.isArray(findings) && findings.length <= 32 && findings.every(f => ['advisory','blocking'].includes(f.severity) &&
            nonempty(f.note) && nonempty(f.quote) && current.text.includes(f.quote)), 'unsupported_finding');
          if (!raw.startsWith(`已记录首章同版回读：${args.verdict} · ${current.draftId} · ${current.revision}\n`)) continue;
          requireEvidence(!current.repaired || !current.repairBlocked || args.verdict !== 'pass', 'repair_still_blocked');
          if (current.repaired && args.verdict === 'blocked') current.repairBlocked = true;
          // A legacy blocked result cannot green-light the file, even if all its issues were labelled advisory.
          requireEvidence(args.verdict !== 'pass' || !findings.some(f=>f.severity === 'blocking'), 'pass_with_blocker');
          review = { verdict: args.verdict, step, resultSeq: index, skillSeq: skill.seq, skillRevision: skill.revision };
        } else if (args.action === 'preview') {
          const meta = d.meta;
          requireEvidence(current && matches(current, args) && review?.verdict === 'pass' && current.turn === turn && review.step < step,
            'preview_without_review');
          requireEvidence(textAgrees(args.text, current.text) &&
            raw.startsWith(`已交付首章试稿：${current.draftId} · ${current.revision}。`) &&
            meta?.kind === 'writing-opening-preview-v1' && matches(current, meta) && current.title === meta.chapterTitle &&
            current.text === meta.text && sha(meta.text) === current.revision, 'wrong_preview_body');
          preview = { resultSeq: index, callId: id };
        } else if (!['read','save'].includes(args.action)) throw new Error('unknown_opening_action');
      }
    }
    requireEvidence(!dispatched.size && turn === undefined && step === undefined && current, 'missing_or_incomplete_session');
    const fields = {session, turn: current.turn, draftId: current.draftId, draftRevision: current.revision, draftPreparedSeq: current.seq, draftReview: review, draftPreview: preview};
    if (draft !== current.draftId) return report('invalid', {...fields, reason: 'not_latest_draft'});
    if (target !== current.revision || !Buffer.from(current.text,'utf8').equals(Buffer.from(bytes))) return report('changed', fields);
    if (!review) return report('pending', fields);
    if (review.verdict === 'blocked') return report('blocked', fields);
    return report(preview ? 'verified' : 'reviewed', fields);
  } catch (e) {
    return report('invalid', {reason: e instanceof SyntaxError ? 'bad_json' : e instanceof TypeError ? 'bad_record' : e.message});
  }
}

/** Require a named log, not a scan of private sessions. stdout contains hashes and status only. */
export async function main(argv) {
  const [manuscript, path, session, workspace, draft, mode] = argv;
  if (argv.length < 5 || argv.length > 6 || !nonempty(draft) || (mode !== undefined && mode !== '--review-only')) {
    console.error('usage: node scripts/check-opening-delivery.mjs MANUSCRIPT LOG SESSION_ID WORKSPACE DRAFT_ID [--review-only]');
    return 2;
  }
  try {
    const [bytes, input] = await Promise.all([readFile(manuscript), readFile(path)]);
    const data = zstdDecompressSync(input, {maxOutputLength: 128 * 1024 * 1024});
    const entries = new TextDecoder('utf8',{fatal:true}).decode(data).split('\n').filter(Boolean).map(l=>JSON.parse(l));
    const record = checkDelivery(bytes, entries, {session,workspace,draft,reviewOnly:mode === '--review-only'});
    console.log(JSON.stringify({...record,logRevision:sha(input)},null,2));
    return record.ok ? 0 : 1;
  } catch {
    console.error('文件或原始 DSH v4 会话不可读；未确认通过。');return 2;
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) process.exitCode = await main(process.argv.slice(2));
