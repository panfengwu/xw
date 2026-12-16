import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, sep } from 'node:path';
import { dialogueOrderNote } from './dialogue-order.js';
import type { DshHostContext, DshPostToolListener, DshWorkingDirectory } from './dsh-types.js';

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

// Limit automatic notes to chapter files. Ordinary project notes, skills and internal files are not prose.
function chapterPath(cwd: string, file: string): string | undefined {
  if (!isAbsolute(cwd) || !isAbsolute(file) || /[\r\n\0]/u.test(file)) return undefined;
  const rel = relative(cwd, file);
  const parts = rel.split(sep);
  if (isAbsolute(rel) || parts.some(s => !s || s.startsWith('.') || s.includes(':'))) return undefined;
  const leaf = parts.pop()!;
  if (!/\.(?:md|txt)$/iu.test(leaf)) return undefined;
  if (!/^第[〇零一二三四五六七八九十百千万两\d]+[章回节]/u.test(leaf) && !parts.includes('正文')) return undefined;
  return rel;
}

/** Use only the exact, fully visible file window from this call. No file lookup, secondary read or cross-call state. */
export function chapterNote(cwd: string, value: unknown, content: readonly unknown[]): string | undefined {
  const v = object(value);
  if (!v || typeof v.path !== 'string' || v.offset !== 1 || !Array.isArray(v.lines) || !v.lines.length ||
      v.lines.length !== v.totalLines || content.length !== 1) return undefined;
  const rel = chapterPath(cwd, v.path);
  if (!rel) return undefined;
  const block = object(content[0]);
  if (block?.type !== 'text' || typeof block.text !== 'string') return undefined;
  const lines: string[] = [];
  for (const item of v.lines) {
    const line = object(item);
    if (line?.number !== lines.length + 1 || typeof line.text !== 'string' || /[\r\n]|\.\.\. \(line truncated to \d+ chars\)$/u.test(line.text)) return undefined;
    lines.push(line.text);
  }
  // Respect any projection that has redacted or replaced the original; an unknown host envelope is a no-op.
  const expected = `<path>${v.path}</path>\n<type>file</type>\n<content>\n${lines.map((s,i)=>`${i + 1}: ${s}`).join('\n')}\n\n(End of file - total ${lines.length} lines)\n</content>`;
  if (expected !== block.text) return undefined;
  const note = dialogueOrderNote(lines.join('\n'));
  return note === undefined ? undefined : `本次完整读回的章节：${JSON.stringify(rel)}（仅对应本次读取）。\n${note}`;
}

/** Preserve the host read card and all prior decisions. An eventless host keeps its normal read behavior. */
export function installChapterReadNotes(ctx: DshHostContext): void {
  if (typeof ctx.on !== 'function') return;
  const listener: DshPostToolListener = async (exec, result, next) => {
    const decision = await next();
    if (exec.name !== 'read' || !exec.agent?.session || exec.parent !== undefined || result.isError !== false ||
        exec.signal?.aborted || decision.kind !== 'accept' || Object.hasOwn(decision,'value') || Object.hasOwn(decision,'content')) return decision;
    try {
      const directory = ctx.get('workingDirectory') as DshWorkingDirectory | undefined;
      const cwd = directory?.get(exec.agent.session);
      if (!cwd) return decision;
      const note = chapterNote(cwd, result.value, result.content);
      if (!note) return decision;
      // Only the model's next-step context gets the excerpt. Never spoof a human author or a review decision.
      const context = {
        id: randomUUID(), role: 'user',
        source: { kind: 'writing-chapter-order', form: 'notice', summary: '同版对白行摘（仅供回看）' },
        content: [{ type: 'text', text: note }],
      };
      return { ...decision, additionalContexts: [...decision.additionalContexts ?? [], context] };
    } catch {
      // This optional reminder must never prevent the original file from being read.
      return decision;
    }
  };
  ctx.on('tools/post-execute', listener);
}
