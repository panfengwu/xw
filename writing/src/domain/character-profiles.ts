/**
 * 作者维护的案头人物资料；不是人物所知记录、自动画像或正式作品状态。
 *
 * 从 0.2.11 只读原型迁入：格式、证据字段与角色边界不变，只提供解析与最小校验。
 * 本模块是纯函数层，不读文件、不写文件、不调模型。
 */

import { isRevisionId } from './project.js';
import type { StoryBasis } from './story-records.js';

/** 作者资料文件位置（工作区相对路径）；与正式索引分开。 */
export const CHARACTER_PROFILES_PATH = '.writing/character-profiles.json';
/** 单份人物资料的上限，防御误粘贴整本书。 */
export const MAX_CHARACTER_PROFILES_CHARS = 300_000;
/** 一场最多取用几条旧观察；取多了就变成替人物写小传。 */
export const CHARACTER_PROFILE_SCENE_LIMIT = 3;
const MAX_CHARACTERS = 60;
const MAX_NOTES = 600;
const MINIMAL_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;

/** 一条作者观察：主题词、可选对象、观察本身与正文依据。 */
export interface CharacterProfileNote {
  readonly id: string;
  /** 显式主题词，按场匹配，不靠原句中偶然撞词。 */
  readonly topics: readonly string[];
  /** 仅适用于这个对象的观察；省略时只是该主题下的通用参考。 */
  readonly counterpart?: string;
  /** 作者概括人物在过去处境里先顾什么，不是写手指令。 */
  readonly observation: string;
  readonly basis: StoryBasis;
}

/** 一个人物的作者资料。 */
export interface CharacterProfile {
  readonly id: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly notes: readonly CharacterProfileNote[];
}

/** 一份人物资料的完整结构。 */
export interface CharacterProfiles {
  readonly version: 1;
  readonly projectId: string;
  readonly characters: readonly CharacterProfile[];
}

/** 解析结果。 */
export type ParseCharacterProfilesResult =
  | { readonly ok: true; readonly profiles: CharacterProfiles }
  | { readonly ok: false; readonly reason: string };

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** 标签文本：非空、两端无空白、无控制字符。 */
export function isProfileLabel(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim() === value && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

function idOf(value: unknown): value is string {
  return isProfileLabel(value, 64) && MINIMAL_ID.test(value);
}

function labels(value: unknown, limit: number, width: number): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every(label => isProfileLabel(label, width))
    && new Set(value).size === value.length;
}

function basisOf(value: unknown): StoryBasis | undefined {
  const basis = object(value);
  if (basis === undefined || !isProfileLabel(basis.chapterId, 120) || !isRevisionId(basis.revisionId)
    || typeof basis.quote !== 'string' || basis.quote.trim().length === 0 || basis.quote.length > 800) return undefined;
  return { chapterId: basis.chapterId, revisionId: basis.revisionId, quote: basis.quote.replace(/\r\n?/gu, '\n') };
}

/**
 * 校验并规范化一份人物资料。
 * @param raw 已解析的 JSON 值。
 * @returns 规范化结果或第一条错误的可读原因。
 */
export function parseCharacterProfiles(raw: unknown): ParseCharacterProfilesResult {
  const bad = (reason: string): ParseCharacterProfilesResult => ({ ok: false, reason });
  const data = object(raw);
  if (data === undefined || data.version !== 1 || !isProfileLabel(data.projectId, 120)) return bad('需要 version=1 和作品索引中的 projectId');
  if (!Array.isArray(data.characters) || data.characters.length > MAX_CHARACTERS) return bad(`characters 必须是最多 ${MAX_CHARACTERS} 人的数组`);
  const people: CharacterProfile[] = [];
  const profileIds = new Set<string>();
  let noteCount = 0;
  for (const [i, rawProfile] of data.characters.entries()) {
    const profile = object(rawProfile);
    const aliases = profile?.aliases === undefined ? [] : profile.aliases;
    if (profile === undefined || !idOf(profile.id) || !isProfileLabel(profile.name, 80) || !labels(aliases, 8, 80)
      || !Array.isArray(profile.notes)) return bad(`characters[${i}] 的人物 ID、姓名、别名或 notes 不合法`);
    if (profileIds.has(profile.id)) return bad(`characters[${i}] 的人物 ID 重复`);
    profileIds.add(profile.id);
    noteCount += profile.notes.length;
    if (noteCount > MAX_NOTES) return bad(`人物资料条目总数超过 ${MAX_NOTES}`);
    const notes: CharacterProfileNote[] = [];
    const noteIds = new Set<string>();
    for (const [j, rawNote] of profile.notes.entries()) {
      const note = object(rawNote);
      const basis = basisOf(note?.basis);
      if (note === undefined || !idOf(note.id) || !labels(note.topics, 8, 48) || note.topics.length === 0
        || !isProfileLabel(note.observation, 240) || basis === undefined
        || (note.counterpart !== undefined && !isProfileLabel(note.counterpart, 80))) {
        return bad(`characters[${i}].notes[${j}] 需要条目 ID、至少一个主题、作者观察和正文依据；对象可省略`);
      }
      if (noteIds.has(note.id)) return bad(`characters[${i}].notes[${j}] 的条目 ID 重复`);
      noteIds.add(note.id);
      notes.push({ id: note.id, topics: note.topics, observation: note.observation, basis,
        ...(note.counterpart === undefined ? {} : { counterpart: note.counterpart }) });
    }
    people.push({ id: profile.id, name: profile.name, aliases, notes });
  }
  return { ok: true, profiles: { version: 1, projectId: data.projectId, characters: people } };
}

/**
 * 按作者给出的姓名/别名定位人物；同一范围多名命中时交由应用层报歧义。
 * @param profiles 已校验的人物资料。
 * @param person ID、姓名或别名。
 * @returns 命中的候选。
 */
export function findCharacterProfiles(profiles: CharacterProfiles, person: string): readonly CharacterProfile[] {
  const exact = profiles.characters.find(candidate => candidate.id === person);
  if (exact !== undefined) return [exact];
  return profiles.characters.filter(candidate => candidate.name === person || candidate.aliases.includes(person));
}
