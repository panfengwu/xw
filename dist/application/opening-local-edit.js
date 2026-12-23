/** Local replacements on the exact bytes of a blocked independent opening draft. */
export const OPENING_LOCAL_EDIT_LIMIT = 4;
export const OPENING_TEXT_MAX_BYTES = 128_000;
const invalid = (message) => ({ ok: false, message });
// Allow line breaks and tabs; reject control characters and lone surrogates.
const invalidCharacters = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uD800-\uDFFF]/u;
/** Locate all edits on the same original before constructing anything. No fuzzy match or normalization. */
export function applyOpeningLocalEdits(original, input) {
    if (!Array.isArray(input) || input.length === 0 || input.length > OPENING_LOCAL_EDIT_LIMIT) {
        return invalid('一次只接受 1–4 处原文和改句；没有合入任何修改。');
    }
    const edits = [];
    let removed = 0;
    let added = 0;
    for (const edit of input) {
        if (typeof edit !== 'object' || edit === null || Array.isArray(edit)
            || Object.keys(edit).length !== 2 || !Object.hasOwn(edit, 'quote') || !Object.hasOwn(edit, 'replacement')) {
            return invalid('每处只接受 quote 原文和 replacement 改句；没有合入任何修改。');
        }
        const { quote, replacement } = edit;
        if (typeof quote !== 'string' || !quote.trim() || quote.length > 320 || invalidCharacters.test(quote)
            || typeof replacement !== 'string' || replacement.length > 480 || invalidCharacters.test(replacement)
            || quote === replacement) {
            return invalid('每处须是有实际变化的短段修补；没有合入任何修改。');
        }
        const start = original.indexOf(quote);
        if (start === -1 || original.indexOf(quote, start + 1) !== -1) {
            return invalid('引文必须在当前版原文中逐字且只出现一次；没有合入任何修改。');
        }
        edits.push({ start, end: start + quote.length, replacement });
        removed += quote.length;
        added += replacement.length;
    }
    if (removed > 800 || added > 1_200 || removed * 2 > original.length) {
        return invalid('所改范围已不是局部修补；没有合入任何修改。');
    }
    let cursor = 0;
    const slices = [];
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
        if (edit.start < cursor)
            return invalid('同一批修改的原文不能重叠；没有合入任何修改。');
        slices.push(original.slice(cursor, edit.start), edit.replacement);
        cursor = edit.end;
    }
    slices.push(original.slice(cursor));
    const text = slices.join('');
    if (!text.trim() || text === original || new TextEncoder().encode(text).byteLength > OPENING_TEXT_MAX_BYTES) {
        return invalid('修补后正文无有效变化或超出首章大小限制；没有合入任何修改。');
    }
    return { ok: true, text };
}
