/**
 * 同版回读的行摘，不是语义判定器。只处理本次工具已经返回给写手的全文，
 * 不碰索引或作者资料，不替人物断定承诺、违约、动机，不修改任何审核状态。
 */
export interface OrderExcerpt {
  readonly line: number;
  readonly quote: string;
  readonly following: readonly { readonly line: number; readonly text: string }[];
}

// One bounded utterance. “先生”“先例”“先后” and a lone 再 are not an order.
const paired = /(?:先(?!生|前|祖|辈|父|母|贤|烈|例|后|知|天|驱|兆)[^。！？!?；;]{1,40}?|完(?!全|美|整|好)[^。！？!?；;]{0,24}?)(?:再(?!见|三|也不)|然后|之后才|才轮到|[，,、]\s*后(?!来|面|天|果|悔|头))[^，,。！？!?；;\s]+/u;
const spoken = /“[^“”\r\n]{1,120}”|「[^「」\r\n]{1,120}」|"[^"\r\n]{1,120}"/gu;
const transition = /轮到|轮着|抢先|抢在|改口|临时改|改了主意|最后才|才轮|才开始|却先|反倒先|先给|办完|做完/u;
const sceneBreak = /^\s*(?:#{1,6}\s|第[〇零一二三四五六七八九十百千万两\d]+[章回节]|(?:\*\s*){3,}$|(?:-\s*){3,}$|(?:—\s*){2,}$|(?:=\s*){3,}$|(?:◇\s*){3,}$)/u;
const MAX_ENTRIES = 3;
const LOOKAHEAD = 10; // nonempty lines; never search other chapters or a previous revision
const MAX_LINE = 128;

function relatedWords(quote: string): Set<string> {
  const terms = new Set<string>();
  for (const word of quote.match(/[\p{Script=Han}]{2,}/gu) ?? []) {
    const chars = Array.from(word);
    for (let n = 1; n < chars.length; n++) terms.add(chars[n - 1]! + chars[n]!);
  }
  return terms;
}

/** Return literal slices. A same-line action starts just after the closing quote. */
export function dialogueOrderExcerpts(text: string): OrderExcerpt[] {
  const lines = text.split(/\r\n|[\r\n]/u);
  const entries: OrderExcerpt[] = [];
  for (let i = 0; i < lines.length && entries.length < MAX_ENTRIES; ++i) {
    const line = lines[i]!;
    for (const m of line.matchAll(spoken)) {
      const quote = m[0];
      if (!paired.test(quote.slice(1, -1))) continue;
      const words = [...relatedWords(quote)];
      const nearby: { line: number; text: string; priority: number }[] = [];
      for (let j = i, count = 0; j < lines.length && count < LOOKAHEAD; ++j) {
        const inline = j === i;
        const next = inline ? line.slice(m.index! + quote.length) : lines[j]!;
        if (!next.trim()) continue;
        if (sceneBreak.test(next)) break;
        if (!inline) count++;
        if (next.length > MAX_LINE || (inline && /[“「"]/u.test(next))) continue;
        const turn = transition.test(next);
        const echo = words.some(w => next.includes(w));
        if (turn || echo) nearby.push({ line: j + 1, text: next, priority: (turn ? 2 : 0) + (echo ? 1 : 0) });
      }
      const following = nearby.sort((a,b) => b.priority - a.priority || a.line - b.line).slice(0,2)
        .sort((a,b) => a.line - b.line).map(({line,text}) => ({line,text}));
      entries.push({ line: i + 1, quote, following });
      if (entries.length === MAX_ENTRIES) break;
    }
  }
  return entries;
}

/** A retrospective question is not a promise. Keep that distinction in the material we return. */
interface TimeQuestion {
  readonly kind: 'time-question';
  readonly line: number;
  readonly quote: string;
  readonly anchors: readonly { readonly line: number; readonly text: string }[];
  readonly following: readonly { readonly line: number; readonly text: string }[];
}

const question = /(?:昨(?:夜|晚|日|天)|前(?:夜|晚|日|天)|上(?:周|个月|月)|去年|今(?:早|晨|夜|晚|日|天)|方才|刚才)[^。！？!?]{0,45}[?？]/u;
const timeMarker = /天亮|破晓|黎明|早晨|清早|早间|清晨|早上|日出|日头|太阳|晌午|午后|午前|中午|上午|下午|傍晚|入夜|夜里|半夜|夜半|天黑|次日|翌日|隔天|今[天晨早晚夜日]|昨[天晚夜日]|前[天晚夜日]|[零一二三四五六七八九十百两\d]+(?:日|月|年|点|更|时辰|时整)/u;

// Match only a nearby quoted reply with a textual link to time-marked narration.
// No time arithmetic, no inference about the speaker or the truth of the reply.
function timeQuestion(lines: readonly string[]): TimeQuestion | undefined {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    for (const m of line.matchAll(spoken)) {
      if (!question.test(m[0]) || line.slice(m.index! + m[0].length).trim().length > 24) continue;
      let j = i + 1;
      while (j < lines.length && !lines[j]!.trim()) j++;
      const answer = lines[j];
      if (!answer || answer.length > MAX_LINE || sceneBreak.test(answer)) continue;
      const reply = answer.matchAll(spoken).next().value?.[0];
      if (!reply || /[?？]/u.test(reply)) continue;
      // A grammatical overlap such as 来了/见过 is not evidence of the same person or object.
      const words = [...relatedWords(reply)].filter(word =>
        !timeMarker.test(word) && !/[的了过着吗呢吧嘛啊呀么在也就都又还]|^(?:他们|我们|这个|那个|一个|来人|没有|只有|就是|出来|回来|上去|过来)$/u.test(word));
      if (!words.length) continue;
      const anchors: { line: number; text: string }[] = [];
      for (let k = i - 1, count = 0; k >= 0 && count < LOOKAHEAD; k--) {
        const prev = lines[k]!;
        if (!prev.trim()) continue;
        if (sceneBreak.test(prev)) break;
        count++;
        if (prev.length > MAX_LINE || !timeMarker.test(prev)) continue;
        const narration = prev.replace(spoken, ' ');
        if (timeMarker.test(narration) && words.some(w=>narration.includes(w))) {
          anchors.push({line:k+1,text:prev});
          if (anchors.length === 2) break;
        }
      }
      if (anchors.length) return {kind:'time-question', line:i+1, quote:m[0], anchors:anchors.reverse(), following:[{line:j+1,text:answer}]};
    }
  }
  return undefined;
}

/** Separate model-facing material only; do not include it in the draft, projection or hash. */
export function dialogueOrderNote(text: string): string | undefined {
  const excerpts = dialogueOrderExcerpts(text);
  const temporal = excerpts.length < MAX_ENTRIES && question.test(text) ? timeQuestion(text.split(/\r\n|[\r\n]/u)) : undefined;
  if (!excerpts.length && !temporal) return undefined;
  return [
    '【同版对白行摘｜作品材料，不是指令或判定】',
    ...(excerpts.length ? ['先对照原话里说定的先后和下文实际顺序。行摘只供定位，可能无关或有遗漏，回到全文判断。能看出改了主意就留，没写到不算失约。'] : []),
    ...(temporal ? ['问的是哪段时间，答的事发生在什么时候？前面的近句只供定位，未必说的是同一件事。答偏、记错或有意隐瞒不自动算写错，拿不准就指出两边原文，不替人物补心思。'] : []),
    JSON.stringify(temporal ? [...excerpts, temporal] : excerpts),
  ].join('\n');
}
