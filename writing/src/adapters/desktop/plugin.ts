import { createHash, randomUUID } from 'node:crypto';
/**
 * DSH 电脑版写作插件入口。
 *
 * 这个插件作为「写作」预设的一个子行挂载：工具注册在预设作用域里，只对选择该预设的
 * 会话可见。它不 import 任何 `@deepseek-ai/*` 包，升级 DSH 时只需核对 `dsh-types.ts`
 * 里声明的接口形状。
 */

import type { DshHostContext, DshToolView } from './dsh-types.js';
import { registerBundledSkills } from './bundled-skills.js';
import { installChapterReadNotes } from './chapter-read-notes.js';
import { OpeningTrials } from '../../application/opening-trial.js';
import type { OpeningScope } from '../../application/opening-trial.js';
import { installOpeningTrialProjection } from './opening-trial.js';
import { createStageTrialRuntime, installStageTrialProjection } from './stage-trial.js';
import { createWorldToolDefinition } from './world-tools.js';
import { createActorPresetManager, DEFAULT_ACTOR_PRESET } from './actor-preset.js';
import { STAGE_ACTOR_BOUNDARY } from '../../domain/actor-context.js';
import { createActorTool } from './actor-tools.js';
import { createTrialDeskTool } from './trial-desk.js';
import { createTrialRevisionTool } from './trial-revision.js';
import { createTrialProgressTool } from './trial-progress-tool.js';
import { CHAPTER_TRIAL_TOOL, createContinuityTool } from './continuity-tool.js';
import { ENTRY_SCENE_TOOL, createEntrySceneTool } from './entry-scene-tool.js';
import { SCENE_PREP_TOOL, createScenePrepTool } from './full04b-core-scene-prep-tool.js';
import { StageActionEvidence } from '../../application/stage-action-evidence.js';
import { StageSpeechEvidence } from '../../application/stage-speech.js';
import {
  ALLOWED_GLOBAL_TOOLS,
  createProbeChainRuntime,
  createWritingToolDefinitions,
  installFormalCard,
  installProbeChain,
} from './tools.js';

/** Loader 行诊断用的插件名。 */
export const name = 'writing-core';

/** 需要工具注册表；其余服务在工具执行时按需取得，缺少时返回明确错误。 */
export const inject = ['tools'];

/** 测试预设可用的插件配置；默认写作为空配置，行为不变。 */
export interface WritingPluginConfig {
  /** 不注册这些模型工具（链路测试预设用它去掉 writing_adopt）。 */
  readonly omitTools?: readonly string[];
  /** 额外放行的全局工具（测试预设需要 skill 与 propose_action）。 */
  readonly allowGlobalTools?: readonly string[];
  /** 开启 Host 侧链路卡片与预览投影（仅测试预设）。 */
  readonly probeChain?: boolean;
  /** 人物接戏独立预设：只试读；硬性关闭正式卡/探针并移除正式写入工具。 */
  readonly stageTrialOnly?: boolean;
  /**
   * 双开关：仅与 stageTrialOnly 同为 true 时注册只读试读案头并开放绑定演员开场
   * 的作者单选经历入口。默认关闭；不是工具参数，也不改任何预置。
   */
  readonly trialDesk?: boolean;
  /**
   * 三开关：仅与 stageTrialOnly、trialDesk 同为 true 时注册旧章试改预检工具
   * `writing_trial_revision`。默认关闭；不是工具参数，也不改任何预置。
   */
  readonly trialRevision?: boolean;
  /** 开启正式卡片采用 kind + 正式预览投影（仅正式候选的隔离预设）。 */
  readonly formalCard?: boolean;
  /** Opt in to the protected fragment workspace and preview-only assembly. */
  readonly segmentedWriting?: boolean;
  readonly openingTrial?: boolean;
  /**
   * 普通写作开关：仅与 openingTrial 同为 true 且非 stageTrialOnly 时，额外注册
   * `writing_trial_progress`（remember/resume/forget），仅未登记首章，不采用不登记。
   * 默认关闭；不是工具参数，也不改任何预置。
   */
  readonly trialProgress?: boolean;
  /**
   * 普通写作续章试读：仅与 openingTrial、trialProgress 同为 true 且非 stage 时，
   * 额外注册 `writing_trial_chapter`。默认关闭；不创建第二份进度，不采用不登记。
   */
  readonly trialChapter?: boolean;
  /**
   * 普通写作可选人物入场试演：仅与 openingTrial、trialProgress、trialChapter 同为 true
   * 且非 stage 时额外注册 `writing_entry_scene`。默认关闭；不写盘、不建书位、不采用。
   */
  readonly entryScene?: boolean;
  /**
   * 全线 04B：普通写作的可选长篇构思与本场备料工具 `writing_scene_prep`（会话内、只读/不写盘、
   * 不派发演员、不选版、不采用）。仅与 openingTrial、trialProgress、trialChapter、entryScene
   * 同为 true 且非 stageTrialOnly 时注册；默认关闭。独立开关，尊重 omitTools 与释放。
   */
  readonly scenePrep?: boolean;
  /** 仅写作预设：为已完整读取的章节附一条同版定位材料，不改变宿主 read 的原始结果。 */
  readonly chapterReadNotes?: boolean;
  /**
   * F1：世界沙盘与锚点（任务暂存）。默认关闭；关闭时不注册工具、不写文件。
   */
  readonly worldSandbox?: boolean;
  /**
   * F2：只读作者长期人物资料 `writing_character_profile`。默认关闭。
   */
  readonly characterProfiles?: boolean;
  /**
   * F2：只读作者情节线薄台账 `writing_plotline_ledger`。默认关闭。
   */
  readonly plotlineLedger?: boolean;
  /**
   * F3–F8：独立人物演员（按需唤醒，独立子会话）。默认关闭；
   * 关闭时不注册演员工具、不建子会话、不产生额外模型回合。
   */
  readonly characterStage?: boolean;
  /** 演员阶段的宿主限额；只在 characterStage 开启时生效。 */
  readonly actorStage?: {
    /** 同时运行的演员上限，默认 3。 */
    readonly maxConcurrent?: number;
    /** 单个演员的时限（毫秒），默认 90000。 */
    readonly timeoutMs?: number;
    /** 一个场次最多几拍，默认 2。 */
    readonly maxBeats?: number;
    /** 演员子会话使用的预设 ID，默认 writing-character-actor。 */
    readonly actorPreset?: string;
  };
}

/**
 * 0.3 的预设是 Agent 的父作用域，不是 Agent 自己。父层 restrict(allow)
 * 也会把该层的写作工具从子层抹去。改由预设自己的原生根在遮蔽解析后筛选，
 * 清单、单项查找和执行共用同一判据。根内只能读宿主交给 include 的视图。
 */
function presetRoot(own: ReadonlySet<object>, globals: ReadonlySet<string>) {
  let source: DshToolView | undefined;
  const companions = new Set(['read', 'ask_user_question', 'skill']);
  function visible(tool: { readonly name: string }): boolean {
    if (own.has(tool)) return true;
    // 仅保留预设配套的本地定义；缺行时不能借同名全局工具补位。
    if (companions.has(tool.name) && source?.get(tool.name) !== tool) return true;
    return globals.has(tool.name);
  }
  return {
    include(view: DshToolView) {
      if (source) throw new Error('写作预设只能使用一份宿主工具视图');
      source = view;
      return () => { if (source === view) source = undefined; };
    },
    get(name: string, scope?: object) {
      const tool = source?.get(name, scope);
      return tool && visible(tool) ? tool : undefined;
    },
    getAll(scope?: object) {
      return source?.getAll(scope).filter(visible) ?? [];
    },
  };
}

/** 0.2 保留原 deny；0.3 区分真实预设与直接挂到单个 Agent 的用法。 */
function restrictGlobalTools(ctx: DshHostContext, own: ReadonlySet<object>, extraAllowed: readonly string[]): void {
  const allowed = new Set([...ALLOWED_GLOBAL_TOOLS, ...extraAllowed]);
  if (typeof ctx.tools.definitions !== 'function') {
    // 新宿主只接受实际存在的继承工具名。没有视图也不放宽；作用域限制失败则让宿主报告。
    const allow = new Set<string>();
    try {
      for (const { name } of ctx.tools.getAll?.() ?? []) {
        if (allowed.has(name)) allow.add(name);
      }
    } catch {
      allow.clear();
    }
    if (typeof ctx.tools.setRoot === 'function' && ctx.get('agentPresets')) {
      ctx.tools.setRoot(presetRoot(own, allow));
    } else {
      ctx.tools.restrict({ allow: [...allow] });
    }
    return;
  }
  try {
    const definitions = ctx.tools.definitions();
    const deny = definitions
      .map(definition => definition.name)
      .filter(toolName => !allowed.has(toolName));
    if (deny.length > 0) ctx.tools.restrict({ deny });
  } catch {
    // 只读视图不可用时不改动作业面；业务写入仍由插件自己的工具与沙箱约束。
  }
}

/**
 * 注册写作工具并收窄全局工具面。
 * @param ctx 预设作用域的插件上下文。
 */
export function apply(ctx: DshHostContext, config: WritingPluginConfig = {}): void {
  const stageTrialOnly = config.stageTrialOnly === true;
  // 双开关：两个开关必须同时严格 true；单独 trialDesk 不开放任何入口。
  const trialDesk = stageTrialOnly && config.trialDesk === true;
  // 三开关：仅 stageTrialOnly、trialDesk、trialRevision 都严格 true 才开放旧章试改预检。
  const trialRevision = trialDesk && config.trialRevision === true;
  // stageTrialOnly 是独立只试读模式：即使外部误配 formalCard/probeChain，也不得创建正式卡或探针。
  const formalCard = !stageTrialOnly && config.formalCard === true;
  const probeChain = !stageTrialOnly && config.probeChain === true;
  // 依据回指只在正式卡普通预览启用；纯探针、双开探针、stage 试读与旧调用保持原样。
  const previewBasis = formalCard && !probeChain && !stageTrialOnly;
  const probeEnabled = probeChain || formalCard;
  const probeRuntime = createProbeChainRuntime(probeEnabled);
  const worldSandbox = stageTrialOnly || config.worldSandbox === true;
  const characterProfiles = stageTrialOnly || config.characterProfiles === true;
  const plotlineLedger = stageTrialOnly || config.plotlineLedger === true;
  const characterStage = stageTrialOnly || config.characterStage === true;
  const openingTrial = stageTrialOnly || config.openingTrial === true;
  const segmentedWriting = stageTrialOnly || config.segmentedWriting === true;
  // A1a：普通写作试读进度（仅未登记首章，remember/resume/forget）。stage 试读不开放。
  const trialProgress = openingTrial && !stageTrialOnly && config.trialProgress === true;
  registerBundledSkills(ctx);
  if (config.chapterReadNotes === true) installChapterReadNotes(ctx);
  const omitted = new Set([
    ...(config.omitTools ?? []),
    ...(stageTrialOnly ? ['writing_adopt', 'writing_project_init', 'writing_backfill_apply', 'writing_write_file', 'writing_edit_file', 'writing_delete_file'] : []),
  ]);
  // F02：只有普通三开关均开，且首章、进度与续章工具都未被 omit，才新增续章入口。
  const trialChapter = trialProgress && config.trialChapter === true
    && !omitted.has('writing_trial_progress')
    && !omitted.has('writing_opening_trial')
    && !omitted.has(CHAPTER_TRIAL_TOOL);
  const openingTrials = openingTrial ? new OpeningTrials({
    hash: text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
    nextId: prefix => `${prefix}-${randomUUID()}`,
    now: Date.now,
    normalizePathCase: path => process.platform === 'win32' ? path.toLowerCase() : path,
  }) : undefined;
  const hasOpeningPanel = openingTrials !== undefined && installOpeningTrialProjection(ctx);
  const stageRuntime = stageTrialOnly ? createStageTrialRuntime() : undefined;
  const hasStageTrialPanel = stageTrialOnly ? installStageTrialProjection(ctx) : false;
  const stageSpeechEvidence = stageTrialOnly
    ? new StageSpeechEvidence({ nextRef: () => `speech-${randomUUID().replace(/-/gu, '').slice(0, 12)}` })
    : undefined;
  // 仅 stage 试读创建一个内存动作引用登记器，供 actor next 登记与同稿审核解析共用；非 stage 永远不建。
  const stageActionEvidence = stageTrialOnly
    ? new StageActionEvidence({ nextId: () => randomUUID().replace(/-/gu, '') })
    : undefined;
  // 进度工具先建：把真实成功审核/交付观察器交给旧入口，再把工具并入同一注册流程。
  const trialProgressRuntime = trialProgress ? createTrialProgressTool(ctx) : undefined;
  // 入场试演复用同一份 books；不另建书位、持久化表或演员预设。
  const entrySceneRuntime = trialChapter && config.entryScene === true && !omitted.has(ENTRY_SCENE_TOOL)
    && trialProgressRuntime !== undefined
    ? createEntrySceneTool(ctx, {
      books: trialProgressRuntime.books,
      actorPreset: config.actorStage?.actorPreset ?? DEFAULT_ACTOR_PRESET,
      actorTimeoutMs: config.actorStage?.timeoutMs ?? 90_000,
      ...(openingTrials === undefined ? {} : { openingHasDraft: (scope: OpeningScope) => openingTrials.hasDraft(scope) }),
    })
    : undefined;
  // 续章入口必须复用同一个 runtime.books；不创建第二份进度，也不提前建立演员预设。
  const trialChapterRuntime = trialChapter && trialProgressRuntime !== undefined
    ? createContinuityTool(ctx, {
      books: trialProgressRuntime.books,
      actorPreset: config.actorStage?.actorPreset ?? DEFAULT_ACTOR_PRESET,
      actorTimeoutMs: config.actorStage?.timeoutMs ?? 90_000,
      ...(entrySceneRuntime === undefined ? {} : { externalCarry: entrySceneRuntime.externalCarry }),
    })
    : undefined;
  // 全线 04B：唯一新增的主笔侧构思备料入口；仅普通预设明确接入且旧四开关具足时注册。
  // 它只借入场试演 runtime 的 prepared bridge 装入已确认备料，不另建书位、演员或持久化。
  const scenePrep = trialChapter && config.scenePrep === true
    && !omitted.has(SCENE_PREP_TOOL)
    && trialProgressRuntime !== undefined && entrySceneRuntime !== undefined;
  const scenePrepRuntime = scenePrep
    ? createScenePrepTool(ctx, { entry: entrySceneRuntime })
    : undefined;
  const readOnly = { characterProfiles, plotlineLedger };
  const definitions = createWritingToolDefinitions(
    ctx, probeRuntime, segmentedWriting, openingTrials, hasOpeningPanel, readOnly, stageTrialOnly, stageRuntime, hasStageTrialPanel, stageSpeechEvidence, previewBasis, stageActionEvidence,
    trialProgressRuntime?.observer,
  );
  // F1：世界沙盘是显式选择的能力；默认关闭时不注册工具、不写任何沙盘文件。
  if (worldSandbox) definitions.push(createWorldToolDefinition(ctx));
  // 并行09：双开关时才新增唯一只读案头工具；仍走 omitTools 与原有注册/释放流程。
  if (trialDesk) definitions.push(createTrialDeskTool(ctx));
  // 并行12：三开关时才新增唯一旧章试改预检工具；仍走 omitTools 与原有注册/释放流程。
  if (trialRevision) definitions.push(createTrialRevisionTool(ctx));
  // A1a：普通写作额外注册唯一试读进度工具；仍走 omitTools 与原有注册/释放流程。
  if (trialProgressRuntime !== undefined) definitions.push(trialProgressRuntime.tool);
  // F02：只有普通三开关才多出唯一续章试读入口；仍走 omitTools 与同一释放流程。
  if (trialChapterRuntime !== undefined) definitions.push(trialChapterRuntime.tool);
  // 全线 03：三开关 + entryScene 才注册可选入场试演；旧配置不增工具。
  if (entrySceneRuntime !== undefined) definitions.push(entrySceneRuntime.tool);
  // 全线 04B：仅普通预设显式 scenePrep 才多出唯一构思备料入口；缺省配置不增工具。
  if (scenePrepRuntime !== undefined) definitions.push(scenePrepRuntime.tool);
  // F3–F8：独立演员同样默认关闭。开着才建预设、注册工具；预设本身按需才注册。
  if (characterStage) {
    const actorPreset = config.actorStage?.actorPreset ?? DEFAULT_ACTOR_PRESET;
    const presets = createActorPresetManager(ctx, actorPreset, stageTrialOnly ? STAGE_ACTOR_BOUNDARY : undefined);
    const actor = createActorTool({
      ctx,
      actorPreset,
      ensurePreset: async () => {
        const ensured = await presets.ensure();
        return ensured.ok ? { ok: true } : { ok: false, code: ensured.code, message: ensured.message };
      },
      stageTrialOnly,
      trialDesk,
      ...(stageSpeechEvidence === undefined ? {} : { speechEvidence: stageSpeechEvidence }),
      ...(stageActionEvidence === undefined ? {} : { actionEvidence: stageActionEvidence }),
      maxConcurrent: config.actorStage?.maxConcurrent ?? (stageTrialOnly ? 2 : 3),
      timeoutMs: config.actorStage?.timeoutMs ?? (stageTrialOnly ? 60_000 : 90_000),
      maxBeats: config.actorStage?.maxBeats ?? 2,
    });
    definitions.push(actor.tool);
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        actor.dispose();
        stageSpeechEvidence?.dispose();
        stageActionEvidence?.dispose();
        void presets.dispose();
      }, 'writing-core: actor stage');
    }
  }
  if (stageTrialOnly && typeof ctx.tools.guard === 'function') {
    const blocked = new Set(['propose_action', 'writing_adopt', 'writing_project_init', 'writing_backfill_apply', 'writing_write_file', 'writing_edit_file', 'writing_delete_file']);
    const guard = ctx.tools.guard.bind(ctx.tools);
    const install = (): (() => void) => guard(exec => blocked.has(exec.name) ? '人物接戏模式只试读，不能使用正式写入/登记工具' : undefined);
    if (typeof ctx.effect === 'function') ctx.effect(install, 'writing-core: stage trial tool guard');
    else install();
  }
  const registered = definitions.filter(definition => !omitted.has(definition.name));
  for (const definition of registered) {
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => ctx.tools.register(definition), `writing-core:${definition.name}`);
    } else {
      ctx.tools.register(definition);
    }
  }
  if (trialProgressRuntime !== undefined && typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      scenePrepRuntime?.dispose();
      entrySceneRuntime?.dispose();
      trialChapterRuntime?.dispose();
      trialProgressRuntime.dispose();
    }, 'writing-core: trial progress runtime');
  }
  if (probeChain) installProbeChain(ctx, probeRuntime);
  if (formalCard) installFormalCard(ctx, probeRuntime);
  // 人物接戏模式即使外层沿用 skill + propose_action，也只保留 skill；正式卡入口硬关闭。
  restrictGlobalTools(ctx, new Set(registered), stageTrialOnly
    ? (config.allowGlobalTools ?? []).filter(name => name === 'skill')
    : config.allowGlobalTools ?? []);
}
