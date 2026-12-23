export const EMPTY_SEGMENTS = Object.freeze({ revision: 0, parts: [], history: [], pending: [] });
export const MAX_SEGMENTS = 80;
export const MAX_SEGMENT_LENGTH = 100_000;
export const MAX_SEGMENT_HISTORY_CHARS = 1_600_000;
export const SEGMENT_SEPARATOR = '\n\n';
export function assembleSegments(composition) {
    return composition.parts.map(part => part.text).join(SEGMENT_SEPARATOR);
}
function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function validPart(part) {
    return object(part) && typeof part.segmentId === 'string' && /^segment-[1-9]\d*$/u.test(part.segmentId)
        && Number.isSafeInteger(part.version) && part.version > 0
        && typeof part.text === 'string' && part.text.trim().length > 0 && part.text.length <= MAX_SEGMENT_LENGTH
        && typeof part.textSha256 === 'string' && /^sha256:[0-9a-f]{64}$/u.test(part.textSha256);
}
/** Parse persisted fragment state; a corrupt record must not become an empty composition. */
export function parseSegmentComposition(value) {
    // Revision zero is a persisted routing lock, not a saved fragment.
    if (object(value) && value.revision === 0 && value.assembled === undefined
        && [value.parts, value.history, value.pending].every(items => Array.isArray(items) && items.length === 0))
        return EMPTY_SEGMENTS;
    if (!object(value) || !Number.isSafeInteger(value.revision) || value.revision < 1
        || !Array.isArray(value.parts) || value.parts.length === 0 || value.parts.length > MAX_SEGMENTS
        || !value.parts.every(validPart) || !Array.isArray(value.history) || !value.history.every(validPart)
        || !Array.isArray(value.pending))
        return undefined;
    const parts = value.parts;
    const history = value.history;
    const selected = new Map(parts.map(part => [part.segmentId, part.version]));
    if (parts.some((part, index) => part.segmentId !== `segment-${index + 1}`))
        return undefined;
    if (history.some(part => (selected.get(part.segmentId) ?? 0) <= part.version))
        return undefined;
    if (new Set(history.map(part => `${part.segmentId}:${part.version}`)).size !== history.length)
        return undefined;
    if ([...parts, ...history].reduce((size, part) => size + part.text.length, 0) > MAX_SEGMENT_HISTORY_CHARS)
        return undefined;
    if (value.pending.some(id => typeof id !== 'string' || !selected.has(id))
        || new Set(value.pending).size !== value.pending.length)
        return undefined;
    const pending = value.pending;
    if (parts.filter(part => pending.includes(part.segmentId)).some((part, index) => part.segmentId !== pending[index]))
        return undefined;
    const assembled = value.assembled;
    if (assembled !== undefined && (!object(assembled) || !Number.isSafeInteger(assembled.revision)
        || assembled.revision < 1 || assembled.revision > value.revision
        || typeof assembled.draftId !== 'string' || !/^draft-v[1-9]\d*$/u.test(assembled.draftId)))
        return undefined;
    return { revision: value.revision, parts, history, pending,
        ...(assembled === undefined ? {} : { assembled: assembled }) };
}
