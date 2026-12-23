/**
 * 共享公共入口：领域类型、工作区端口与应用服务。
 *
 * DSH 电脑版插件入口在 `adapters/desktop/plugin.js`；这里导出的是两端共用的 TS 核心，
 * 供夹具、未来鸿蒙适配与外部检查使用。
 */
export { ADOPT_APPROVE_LABEL, ADOPT_DECLINE_LABEL, candidateLabel, checkAdoptionReadiness, checkAuthorAuthorization, checkPredecessorBinding, checkSameVersionReview, createCardActionAuthorization, currentDraft, isCardActionAuthorization, nextDraftVersion, normalizeDraftText, pickCandidate, resolvePredecessor, selectCurrentDraft, validateReview, } from './domain/continuation.js';
export type { AdoptionAuthorization, AdoptionRecord, CardActionAuthorization, AuthorAuthorizationCheck, ContinuationRecord, DraftRecord, DraftSelection, FrozenPredecessor, PredecessorBindingCheck, PredecessorCandidate, PredecessorDecision, PredecessorRequest, PreviewRecord, ReviewFinding, ReviewRecord, ReviewRequest, ReviewValidation, VersionReadiness, WorkRecord, } from './domain/continuation.js';
export { chapterFileName, chaptersOfBranch, finalizeChapterText, isRevisionId, joinPath, naturalCompare, normalizeProjectDir, normalizeRelativePath, parseProjectIndex, planAdoption, projectRelativePath, PROJECT_INDEX_PATH, PROJECT_INDEX_VERSION, revisionId, tipOfBranch, WORK_DIR, workPath, } from './domain/project.js';
export type { AdoptionPlan, AdoptionPlanResult, BranchRecord, ChapterRecord, ParseProjectIndexResult, ProjectIndex, StateChangeProposal, StoryBasis, StoryStateEntry, } from './domain/project.js';
export { applyStoryChanges, deriveStoryState, migrateLegacyStoryState, normalizeHoldingIds, parseStoryRecord, parseStoryRecords, projectHoldings, projectPromises, storyRecordsOf, } from './domain/story-records.js';
export type { AppliedStoryChanges, ApplyStoryChangesResult, HoldingEvent, HoldingState, PromiseEvent, PromiseState, ProvenancedValue, StoryChangeFailure, StoryChangeProposal, StoryPromiseKind, StoryPromiseStatus, StoryRecord, StorySubjectKind, StoryUsable, } from './domain/story-records.js';
export { applyKnowledgeChanges, knowledgeRecordsOf, parseKnowledgeRecord, parseKnowledgeRecords, projectKnowledge, } from './domain/knowledge.js';
export type { AppliedKnowledgeChanges, ApplyKnowledgeChangesResult, KnowledgeAcquisition, KnowledgeBelief, KnowledgeChangeFailure, KnowledgeChangeProposal, KnowledgeEvent, KnowledgeMemory, KnowledgeState, } from './domain/knowledge.js';
export { applyRelationshipChanges, parseRelationshipRecord, parseRelationshipRecords, projectRelationships, relationshipRecordsOf, } from './domain/relationships.js';
export type { AppliedRelationshipChanges, ApplyRelationshipChangesResult, RelationshipAspect, RelationshipChangeFailure, RelationshipChangeProposal, RelationshipEvent, RelationshipState, RelationshipTargetKnowledge, } from './domain/relationships.js';
export { findPlotlineParagraphs, matchPlotlineParagraph, normalizePlotlineTerms, splitPlotlineParagraphs, } from './domain/plotlines.js';
export type { PlotlineParagraph } from './domain/plotlines.js';
export { CHARACTER_PROFILES_PATH, CHARACTER_PROFILE_SCENE_LIMIT, findCharacterProfiles, isProfileLabel, MAX_CHARACTER_PROFILES_CHARS, parseCharacterProfiles, } from './domain/character-profiles.js';
export type { CharacterProfile, CharacterProfileNote, CharacterProfiles, ParseCharacterProfilesResult, } from './domain/character-profiles.js';
export { isPlotlineLedgerId, latestPlotlineCheckpoint, MAX_PLOTLINE_LEDGER_CHARS, parsePlotlineLedger, PLOTLINE_LEDGER_PATH, } from './domain/plotline-ledger.js';
export type { ParsePlotlineLedgerResult, PlotlineCheckpoint, PlotlineLedger, PlotlineLedgerLine, } from './domain/plotline-ledger.js';
export { ACTOR_BOUNDARY, actorPrompt, buildActorPacket, } from './domain/actor-context.js';
export type { ActorBelief, ActorKnowledgeInput, ActorMaterialDrop, ActorMemoryChannel, ActorMemoryFact, ActorMemoryState, ActorPacket, ActorPacketInput, ActorPacketResult, ActorPerception, ActorPriorScene, ActorPriorSceneHeard, ActorPriorSceneInput, ActorPriorSceneSaid, ActorRelationFact, ActorRelationshipInput, ActorSituationParticipant, } from './domain/actor-context.js';
export { acceptsStageReceipt, advanceStageScene, isStageTrialBindScene, openStageScene, recordStageBeat, sceneBindingKey, selectStageCandidates, validateActorOutput, validateDeliveries, validateSceneIdentity, wakeList, withdrawStageScene, } from './domain/actor-stage.js';
export type { ActorBeat, ActorCandidate, ActorDispatchRow, ActorDispatchStatus, ActorFeedback, ActorOutcome, StageDelivery, StageFailure, StageParticipant, StageScene, StageSceneIdentity, StageSceneInput, StageSceneKind, StageTrialBindingIdentity, } from './domain/actor-stage.js';
export type { StageTrialSceneActorMaterial, StageTrialSceneSnapshot, } from './application/trial-scene-snapshot.js';
export { ActorStage } from './application/actor-stage.js';
export type { ActorMaterialPort, ActorStageDeps, ActorStageDispatchResult, ActorStageEvidenceResult, ActorStageFailure, ActorStageSceneView, ActorStageSelectionResult, } from './application/actor-stage.js';
export type { ActorModelSelection, ActorRuntimeEvidence, ActorRuntimeOutcome, ActorRuntimePort, ActorRuntimePreflight, } from './application/actor-runtime.js';
export { runWorldSandbox, worldSandboxPath, worldTaskKey, } from './application/world-sandbox.js';
export type { WorldSandboxInput, WorldSandboxResult } from './application/world-sandbox.js';
export { addWorldAnchor, emptyWorldSandbox, establishWorldEvent, parseWorldSandbox, perceptionsFor, proposeWorldEvent, summarizeWorldSandbox, withdrawWorldEvent, WORLD_ANCHOR_KINDS, WORLD_PERCEPTION_CHANNELS, } from './domain/world-sandbox.js';
export type { WorldAnchor, WorldAnchorInput, WorldAnchorKind, WorldChangeNote, WorldEvent, WorldEventInput, WorldEventScope, WorldEventStatus, WorldPerceived, WorldPerception, WorldPerceptionChannel, WorldSandbox, WorldSandboxFailure, WorldSandboxSummary, } from './domain/world-sandbox.js';
export type { AdoptionConfirmationRequest, AuthorAuthorityPort, BranchChoiceOutcome, BranchChoiceRequest, CallContext, ClockPort, DirEntryInfo, DirList, FileRead, FileStat, FileWrite, HasherPort, IdPort, WorkspacePort, WritingServicePorts, } from './application/ports.js';
export { createWritingService, MAX_DRAFT_CHARS, WritingService, } from './application/writing-service.js';
export type { AdoptInput, AdoptResult, AdoptionSummary, BeginResult, BranchSummary, ContinuationStatusResult, DraftFreezeInput, DraftInput, DraftSummary, Failure, FreezeResult, InitInput, InitResult, PreviewResult, PreviewSummary, ProjectStatusResult, ReadDraftResult, ReviewInput, ReviewResult, ReviewSummary, StatusResult, StoryBasisView, StoryContinuationView, StoryFieldView, StoryHoldingEventView, StoryHoldingView, StoryPromiseEventView, StoryPromiseView, StoryQueryInput, StoryQueryResult, StoryQueryScope, StorySourceStatus, KnowledgeQueryInput, KnowledgeQueryResult, KnowledgeQueryView, KnowledgeView, RelationshipQueryInput, RelationshipQueryResult, RelationshipQueryView, RelationshipWriterView, RelationshipCharacterView, PlotlineQueryInput, PlotlineQueryResult, PlotlineHit, CharacterProfileQueryInput, CharacterProfileQueryResult, CharacterProfileNoteView, PlotlineLedgerQueryInput, PlotlineLedgerResult, PlotlineLedgerRow, } from './application/writing-service.js';
