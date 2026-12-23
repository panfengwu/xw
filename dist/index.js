/**
 * 共享公共入口：领域类型、工作区端口与应用服务。
 *
 * DSH 电脑版插件入口在 `adapters/desktop/plugin.js`；这里导出的是两端共用的 TS 核心，
 * 供夹具、未来鸿蒙适配与外部检查使用。
 */
export { ADOPT_APPROVE_LABEL, ADOPT_DECLINE_LABEL, candidateLabel, checkAdoptionReadiness, checkAuthorAuthorization, checkPredecessorBinding, checkSameVersionReview, createCardActionAuthorization, currentDraft, isCardActionAuthorization, nextDraftVersion, normalizeDraftText, pickCandidate, resolvePredecessor, selectCurrentDraft, validateReview, } from './domain/continuation.js';
export { chapterFileName, chaptersOfBranch, finalizeChapterText, isRevisionId, joinPath, naturalCompare, normalizeProjectDir, normalizeRelativePath, parseProjectIndex, planAdoption, projectRelativePath, PROJECT_INDEX_PATH, PROJECT_INDEX_VERSION, revisionId, tipOfBranch, WORK_DIR, workPath, } from './domain/project.js';
export { applyStoryChanges, deriveStoryState, migrateLegacyStoryState, normalizeHoldingIds, parseStoryRecord, parseStoryRecords, projectHoldings, projectPromises, storyRecordsOf, } from './domain/story-records.js';
export { applyKnowledgeChanges, knowledgeRecordsOf, parseKnowledgeRecord, parseKnowledgeRecords, projectKnowledge, } from './domain/knowledge.js';
export { applyRelationshipChanges, parseRelationshipRecord, parseRelationshipRecords, projectRelationships, relationshipRecordsOf, } from './domain/relationships.js';
export { findPlotlineParagraphs, matchPlotlineParagraph, normalizePlotlineTerms, splitPlotlineParagraphs, } from './domain/plotlines.js';
export { CHARACTER_PROFILES_PATH, CHARACTER_PROFILE_SCENE_LIMIT, findCharacterProfiles, isProfileLabel, MAX_CHARACTER_PROFILES_CHARS, parseCharacterProfiles, } from './domain/character-profiles.js';
export { isPlotlineLedgerId, latestPlotlineCheckpoint, MAX_PLOTLINE_LEDGER_CHARS, parsePlotlineLedger, PLOTLINE_LEDGER_PATH, } from './domain/plotline-ledger.js';
export { ACTOR_BOUNDARY, actorPrompt, buildActorPacket, } from './domain/actor-context.js';
export { acceptsStageReceipt, advanceStageScene, isStageTrialBindScene, openStageScene, recordStageBeat, sceneBindingKey, selectStageCandidates, validateActorOutput, validateDeliveries, validateSceneIdentity, wakeList, withdrawStageScene, } from './domain/actor-stage.js';
export { ActorStage } from './application/actor-stage.js';
export { runWorldSandbox, worldSandboxPath, worldTaskKey, } from './application/world-sandbox.js';
export { addWorldAnchor, emptyWorldSandbox, establishWorldEvent, parseWorldSandbox, perceptionsFor, proposeWorldEvent, summarizeWorldSandbox, withdrawWorldEvent, WORLD_ANCHOR_KINDS, WORLD_PERCEPTION_CHANNELS, } from './domain/world-sandbox.js';
export { createWritingService, MAX_DRAFT_CHARS, WritingService, } from './application/writing-service.js';
