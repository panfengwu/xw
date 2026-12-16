/** 演员上一接点近况的内部保留话题；不属于普通人物知识查询语义。 */

export const ACTOR_CUT_TOPIC_PREFIX = '@cut:';
export const ACTOR_CUT_TYPES = ['body', 'mood', 'concern'] as const;
export type ActorCutType = (typeof ACTOR_CUT_TYPES)[number];

export const ACTOR_CUT_START_TOPICS: Readonly<Record<ActorCutType, string>> = {
  body: '@cut:body',
  mood: '@cut:mood',
  concern: '@cut:concern',
};

export const ACTOR_CUT_END_TOPICS: Readonly<Record<ActorCutType, string>> = {
  body: '@cut:end:body',
  mood: '@cut:end:mood',
  concern: '@cut:end:concern',
};

export const ACTOR_CUT_NOTE = '这是你在上一处交接时的处境，眼下若有变化就以眼下为准，不必重提或表演出来';

export interface ActorCutMarkerInfo {
  readonly reserved: readonly string[];
  readonly types: ReadonlySet<ActorCutType>;
  readonly unknown: boolean;
  readonly wellFormed: boolean;
}

function typeOfMarker(topic: string): ActorCutType | undefined {
  for (const type of ACTOR_CUT_TYPES) {
    if (topic === ACTOR_CUT_START_TOPICS[type] || topic === ACTOR_CUT_END_TOPICS[type]) return type;
  }
  return undefined;
}

/** 任一带 @cut: 前缀的话题都算内部保留标记；未知与混用由调用方拒绝。 */
export function hasActorCutMarker(topics: readonly string[] | undefined): boolean {
  return (topics ?? []).some(topic => topic.startsWith(ACTOR_CUT_TOPIC_PREFIX));
}

export function actorCutMarkerInfo(topics: readonly string[] | undefined): ActorCutMarkerInfo {
  const reserved = (topics ?? []).filter(topic => topic.startsWith(ACTOR_CUT_TOPIC_PREFIX));
  const types = new Set<ActorCutType>();
  let unknown = false;
  for (const topic of reserved) {
    const type = typeOfMarker(topic);
    if (type === undefined) unknown = true;
    else types.add(type);
  }
  return {
    reserved,
    types,
    unknown,
    wellFormed: reserved.length === 1 && !unknown,
  };
}

export function isActorCutEndMarker(topic: string): boolean {
  return Object.values(ACTOR_CUT_END_TOPICS).includes(topic);
}
