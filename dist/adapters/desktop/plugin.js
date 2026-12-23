import { createHash, randomUUID } from 'node:crypto';
import { registerBundledSkills } from './bundled-skills.js';
import { installChapterReadNotes } from './chapter-read-notes.js';
import { OpeningTrials } from '../../application/opening-trial.js';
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
import { ALLOWED_GLOBAL_TOOLS, createProbeChainRuntime, createWritingToolDefinitions, installFormalCard, installProbeChain, } from './tools.js';
/** Loader 行诊断用的插件名。 */
export const name = 'writing-core';
/** 需要工具注册表；其余服务在工具执行时按需取得，缺少时返回明确错误。 */
export const inject = ['tools'];
/**
 * 0.3 的预设是 Agent 的父作用域，不是 Agent 自己。父层 restrict(allow)
 * 也会把该层的写作工具从子层抹去。改由预设自己的原生根在遮蔽解析后筛选，
 * 清单、单项查找和执行共用同一判据。根内只能读宿主交给 include 的视图。
 */
function presetRoot(own, globals) {
    let source;
    const companions = new Set(['read', 'ask_user_question', 'skill']);
    function visible(tool) {
        if (own.has(tool))
            return true;
        // 仅保留预设配套的本地定义；缺行时不能借同名全局工具补位。
        if (companions.has(tool.name) && source?.get(tool.name) !== tool)
            return true;
        return globals.has(tool.name);
    }
    return {
        include(view) {
            if (source)
                throw new Error('写作预设只能使用一份宿主工具视图');
            source = view;
            return () => { if (source === view)
                source = undefined; };
        },
        get(name, scope) {
            const tool = source?.get(name, scope);
            return tool && visible(tool) ? tool : undefined;
        },
        getAll(scope) {
            return source?.getAll(scope).filter(visible) ?? [];
        },
    };
}
/** 0.2 保留原 deny；0.3 区分真实预设与直接挂到单个 Agent 的用法。 */
function restrictGlobalTools(ctx, own, extraAllowed) {
    const allowed = new Set([...ALLOWED_GLOBAL_TOOLS, ...extraAllowed]);
    if (typeof ctx.tools.definitions !== 'function') {
        // 新宿主只接受实际存在的继承工具名。没有视图也不放宽；作用域限制失败则让宿主报告。
        const allow = new Set();
        try {
            for (const { name } of ctx.tools.getAll?.() ?? []) {
                if (allowed.has(name))
                    allow.add(name);
            }
        }
        catch {
            allow.clear();
        }
        if (typeof ctx.tools.setRoot === 'function' && ctx.get('agentPresets')) {
            ctx.tools.setRoot(presetRoot(own, allow));
        }
        else {
            ctx.tools.restrict({ allow: [...allow] });
        }
        return;
    }
    try {
        const definitions = ctx.tools.definitions();
        const deny = definitions
            .map(definition => definition.name)
            .filter(toolName => !allowed.has(toolName));
        if (deny.length > 0)
            ctx.tools.restrict({ deny });
    }
    catch {
        // 只读视图不可用时不改动作业面；业务写入仍由插件自己的工具与沙箱约束。
    }
}
/**
 * 注册写作工具并收窄全局工具面。
 * @param ctx 预设作用域的插件上下文。
 */
export function apply(ctx, config = {}) {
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
    if (config.chapterReadNotes === true)
        installChapterReadNotes(ctx);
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
    const fullCastDialogue = !stageTrialOnly && openingTrial && trialChapter
        && config.entryScene === true && config.fullCastDialogue === true;
    const entrySceneRuntime = trialChapter && config.entryScene === true && !omitted.has(ENTRY_SCENE_TOOL)
        && trialProgressRuntime !== undefined
        ? createEntrySceneTool(ctx, {
            books: trialProgressRuntime.books,
            entryRelay: config.entryRelay === true,
            actorPreset: config.actorStage?.actorPreset ?? DEFAULT_ACTOR_PRESET,
            actorTimeoutMs: config.actorStage?.timeoutMs ?? 90_000,
            fullCastDialogue,
            ...(openingTrials === undefined ? {} : { openingHasDraft: (scope) => openingTrials.hasDraft(scope) }),
        })
        : undefined;
    // 续章入口必须复用同一个 runtime.books；不创建第二份进度，也不提前建立演员预设。
    const trialChapterRuntime = trialChapter && trialProgressRuntime !== undefined
        ? createContinuityTool(ctx, {
            books: trialProgressRuntime.books,
            actorPreset: config.actorStage?.actorPreset ?? DEFAULT_ACTOR_PRESET,
            actorTimeoutMs: config.actorStage?.timeoutMs ?? 90_000,
            ...(fullCastDialogue && entrySceneRuntime !== undefined ? { resolveDialogue: entrySceneRuntime.resolveDialogue } : {}),
            ...(entrySceneRuntime === undefined ? {} : { externalCarry: entrySceneRuntime.externalCarry }),
        })
        : undefined;
    // 全线 04B：唯一新增的主笔侧构思备料入口；仅普通预设明确接入且旧四开关具足时注册。
    // 它只借入场试演 runtime 的 prepared bridge 装入已确认备料，不另建书位、演员或持久化。
    const scenePrep = trialChapter && config.scenePrep === true
        && !omitted.has(SCENE_PREP_TOOL)
        && trialProgressRuntime !== undefined && entrySceneRuntime !== undefined;
    const scenePrepRuntime = scenePrep
        ? createScenePrepTool(ctx, { entry: entrySceneRuntime, fullCastDialogue })
        : undefined;
    const readOnly = { characterProfiles, plotlineLedger };
    const definitions = createWritingToolDefinitions(ctx, probeRuntime, segmentedWriting, openingTrials, hasOpeningPanel, readOnly, stageTrialOnly, stageRuntime, hasStageTrialPanel, stageSpeechEvidence, previewBasis, stageActionEvidence, trialProgressRuntime?.observer, entrySceneRuntime === undefined ? undefined : {
        hasScene: entrySceneRuntime.hasOpeningScene,
        ...(fullCastDialogue ? { resolve: entrySceneRuntime.resolveDialogue } : {}),
    });
    // F1：世界沙盘是显式选择的能力；默认关闭时不注册工具、不写任何沙盘文件。
    if (worldSandbox)
        definitions.push(createWorldToolDefinition(ctx));
    // 并行09：双开关时才新增唯一只读案头工具；仍走 omitTools 与原有注册/释放流程。
    if (trialDesk)
        definitions.push(createTrialDeskTool(ctx));
    // 并行12：三开关时才新增唯一旧章试改预检工具；仍走 omitTools 与原有注册/释放流程。
    if (trialRevision)
        definitions.push(createTrialRevisionTool(ctx));
    // A1a：普通写作额外注册唯一试读进度工具；仍走 omitTools 与原有注册/释放流程。
    if (trialProgressRuntime !== undefined)
        definitions.push(trialProgressRuntime.tool);
    // F02：只有普通三开关才多出唯一续章试读入口；仍走 omitTools 与同一释放流程。
    if (trialChapterRuntime !== undefined)
        definitions.push(trialChapterRuntime.tool);
    // 全线 03：三开关 + entryScene 才注册可选入场试演；旧配置不增工具。
    if (entrySceneRuntime !== undefined)
        definitions.push(entrySceneRuntime.tool);
    // 全线 04B：仅普通预设显式 scenePrep 才多出唯一构思备料入口；缺省配置不增工具。
    if (scenePrepRuntime !== undefined)
        definitions.push(scenePrepRuntime.tool);
    // F3–F8：独立演员同样默认关闭。开着才建预设、注册工具；预设本身按需才注册。
    if (characterStage) {
        const presets = createActorPresetManager(ctx, config.actorStage?.actorPreset, stageTrialOnly ? STAGE_ACTOR_BOUNDARY : undefined);
        const actor = createActorTool({
            ctx,
            actorPreset: presets.presetId,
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
        const install = () => guard(exec => blocked.has(exec.name) ? '人物接戏模式只试读，不能使用正式写入/登记工具' : undefined);
        if (typeof ctx.effect === 'function')
            ctx.effect(install, 'writing-core: stage trial tool guard');
        else
            install();
    }
    const registered = definitions.filter(definition => !omitted.has(definition.name));
    for (const definition of registered) {
        if (typeof ctx.effect === 'function') {
            ctx.effect(() => ctx.tools.register(definition), `writing-core:${definition.name}`);
        }
        else {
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
    if (probeChain)
        installProbeChain(ctx, probeRuntime);
    if (formalCard)
        installFormalCard(ctx, probeRuntime);
    // 人物接戏模式即使外层沿用 skill + propose_action，也只保留 skill；正式卡入口硬关闭。
    restrictGlobalTools(ctx, new Set(registered), stageTrialOnly
        ? (config.allowGlobalTools ?? []).filter(name => name === 'skill')
        : config.allowGlobalTools ?? []);
}
