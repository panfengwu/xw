/**
 * 电脑版作者决定适配：唯一可信的作者渠道是宿主的 `ctx.userQuestions`。
 *
 * 问题内容和选项都由插件生成，作者的回答直接回到这一次工具调用；模型的工具参数
 * 不能替代、改写或伪造这条授权。没有作者渠道（无界面、子代理、无应答）时一律
 * 返回“不可用”，应用层随即拒绝采用，不猜授权。
 */

import {
  ADOPT_APPROVE_LABEL,
  ADOPT_DECLINE_LABEL,
  TRIAL_PREVIEW_CANCEL_LABEL,
  candidateLabel,
} from '../../domain/continuation.js';
import type {
  AdoptionAuthorization,
  PredecessorCandidate,
} from '../../domain/continuation.js';
import type {
  AuthorAuthorityPort,
  AdoptionConfirmationRequest,
  BranchChoiceOutcome,
  BranchChoiceRequest,
  TrialPreviewBindChoiceOutcome,
  TrialPreviewBindChoiceRequest,
  TrialPreviewChoiceOutcome,
  TrialPreviewChoiceRequest,
  UnregisteredWriteRequest,
  UnregisteredWriteDecision,
} from '../../application/ports.js';
import type {
  DshAgent,
  DshHostContext,
  DshUserQuestion,
  DshUserQuestionAnswerItem,
  DshUserQuestions,
} from './dsh-types.js';

interface AskFailure {
  readonly code?: string;
  readonly message?: string;
}

function askFailure(error: unknown): { readonly code: string; readonly message: string } {
  const code = typeof error === 'object' && error !== null
    ? (error as AskFailure).code
    : undefined;
  const message = error instanceof Error ? error.message : String(error);
  return { code: typeof code === 'string' ? code : 'ASK_FAILED', message };
}

function signalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function answerOf(
  answers: readonly DshUserQuestionAnswerItem[],
  questionId: string,
): DshUserQuestionAnswerItem | undefined {
  return answers.find(answer => answer.id === questionId);
}

/** 用真实作者问答渠道完成接点选择与采用确认。 */
export class DshAuthorAuthority implements AuthorAuthorityPort {
  constructor(
    private readonly ctx: DshHostContext,
    private readonly agent: DshAgent | undefined,
  ) {}

  private questions(): DshUserQuestions | undefined {
    const service = this.ctx.get('userQuestions');
    if (typeof service !== 'object' || service === null) return undefined;
    const ask = (service as { ask?: unknown }).ask;
    return typeof ask === 'function' ? service as DshUserQuestions : undefined;
  }

  private unavailable(message: string, code = 'NO_AUTHOR_CHANNEL'): BranchChoiceOutcome {
    return { kind: 'unavailable', code, message };
  }

  async choosePredecessor(request: BranchChoiceRequest, signal?: AbortSignal): Promise<BranchChoiceOutcome> {
    const service = this.questions();
    if (service === undefined) return this.unavailable('当前宿主没有作者问答渠道，不能替作者选接点');
    if (this.agent === undefined) return this.unavailable('当前调用没有可用的作者会话');

    const labelToChapter = new Map<string, string>();
    const options = request.candidates.map(candidate => {
      const label = candidateLabel(candidate);
      labelToChapter.set(label, candidate.chapterId);
      return {
        label,
        description: `第 ${String(candidate.order)} 章 · ${candidate.revisionId.slice(0, 12)}…`,
      };
    });
    const detail = request.candidates
      .map(candidate => `- ${candidateLabel(candidate)}（${candidate.file}）`)
      .join('\n');
    const question: DshUserQuestion = {
      id: 'predecessor',
      header: '选择接点',
      question: `《${request.projectTitle}》有多条有效支线，从哪一条接着写？`,
      detail: `每一行是一个当前接点；插件不会替你选。\n${detail}`,
      options,
    };
    let answers: readonly DshUserQuestionAnswerItem[];
    try {
      const result = await service.ask({
        questions: [question],
        agent: this.agent,
        ...signal === undefined ? {} : { signal },
      });
      answers = result.answers;
    } catch (error) {
      const failure = askFailure(error);
      return this.unavailable(failure.message, failure.code);
    }
    const answer = answerOf(answers, 'predecessor');
    if (answer === undefined) return { kind: 'declined', reason: 'no_answer' };
    const selected = answer.selected.filter(label => labelToChapter.has(label));
    if (selected.length === 1) {
      const chapterId = labelToChapter.get(selected[0] as string);
      if (chapterId !== undefined) return { kind: 'chosen', chapterId };
    }
    const custom = answer.custom?.trim() ?? '';
    if (custom.length > 0) {
      const matches = request.candidates.filter(candidate =>
        custom.includes(candidate.branchTitle)
        || custom.includes(candidate.chapterTitle)
        || custom.includes(candidate.chapterId));
      if (matches.length === 1) {
        const only = matches[0];
        if (only !== undefined) return { kind: 'chosen', chapterId: only.chapterId };
      }
      return { kind: 'declined', reason: 'custom_answer_unmapped' };
    }
    return { kind: 'declined', reason: 'no_selection' };
  }

  async chooseTrialPreview(request: TrialPreviewChoiceRequest): Promise<TrialPreviewChoiceOutcome> {
    const service = this.questions();
    if (service === undefined) {
      return { kind: 'unavailable', code: 'NO_AUTHOR_CHANNEL', message: '当前宿主没有作者问答渠道，不能替作者选试读版本' };
    }
    if (this.agent === undefined) {
      return { kind: 'unavailable', code: 'NO_AGENT', message: '当前调用没有可用的作者会话' };
    }
    const labelToKey = new Map<string, string>();
    for (const candidate of request.candidates) {
      if (labelToKey.has(candidate.label)) {
        return { kind: 'unavailable', code: 'TRIAL_PREVIEW_OPTIONS_CONFLICT', message: '试读选项无法唯一对应到卡片，未让作者选择' };
      }
      labelToKey.set(candidate.label, candidate.candidateKey);
    }
    const question: DshUserQuestion = {
      id: 'trial-preview-source',
      header: '选择试读版本',
      question: `要接着《${request.projectTitle}》的哪一版试读往下写？`,
      detail: [
        '这里只选择试读来源，不是采用、正式登记或授权改写；不会默认选最新，也不会退回正式前章。',
        '选择后只做只读预检并读回该版原文；本轮尚未具备逐人经历快照，不能把人物当作已经续接。',
        '来源任务、卡尾等只是区分信息；不需要手动填写编号。',
      ].join('\n'),
      options: [
        ...request.candidates.map(candidate => ({ label: candidate.label, description: candidate.description })),
        { label: TRIAL_PREVIEW_CANCEL_LABEL, description: '不选择任何试读来源，停止本次预检' },
      ],
      multiSelect: false,
    };
    let answers: readonly DshUserQuestionAnswerItem[];
    try {
      const result = await service.ask({ questions: [question], agent: this.agent });
      answers = result.answers;
    } catch (error) {
      const failure = askFailure(error);
      if (failure.code === 'ASK_ABORTED') return { kind: 'declined', reason: 'aborted' };
      return { kind: 'unavailable', code: failure.code, message: failure.message };
    }
    const matchingAnswers = answers.filter(answer => answer.id === 'trial-preview-source');
    if (matchingAnswers.length === 0) return { kind: 'declined', reason: 'no_answer' };
    if (matchingAnswers.length > 1) return { kind: 'declined', reason: 'duplicate_answer' };
    const answer = matchingAnswers[0];
    if (answer === undefined || !Array.isArray(answer.selected)) {
      return { kind: 'declined', reason: 'invalid_answer' };
    }
    if (answer.selected.length > 1) return { kind: 'declined', reason: 'multiple_selection' };
    if (answer.selected.length === 1) {
      const selected = answer.selected[0] as string;
      if (selected === TRIAL_PREVIEW_CANCEL_LABEL) return { kind: 'declined', reason: 'cancelled' };
      const key = labelToKey.get(selected);
      if (key !== undefined) return { kind: 'chosen', candidateKey: key };
      return { kind: 'declined', reason: 'unknown_selection' };
    }
    if (answer.custom !== undefined && answer.custom.trim().length > 0) {
      return { kind: 'declined', reason: 'custom_only' };
    }
    return { kind: 'declined', reason: 'no_selection' };
  }

  async chooseTrialPreviewBind(
    request: TrialPreviewBindChoiceRequest,
    signal?: AbortSignal,
  ): Promise<TrialPreviewBindChoiceOutcome> {
    const service = this.questions();
    if (service === undefined) {
      return { kind: 'unavailable', code: 'NO_AUTHOR_CHANNEL', message: '当前宿主没有作者问答渠道，不能替作者选择试读底稿' };
    }
    if (this.agent === undefined) {
      return { kind: 'unavailable', code: 'NO_AGENT', message: '当前调用没有可用的作者会话' };
    }
    if (signalAborted(signal)) return { kind: 'declined', reason: 'aborted' };
    const labelToKey = new Map<string, string>();
    for (const candidate of request.candidates) {
      if (labelToKey.has(candidate.label)) {
        return { kind: 'unavailable', code: 'TRIAL_PREVIEW_OPTIONS_CONFLICT', message: '试读底稿选项无法唯一对应到卡片，未让作者选择' };
      }
      labelToKey.set(candidate.label, candidate.candidateKey);
    }
    const questionId = 'trial-preview-bind';
    const question: DshUserQuestion = {
      id: questionId,
      header: '选择接续试读底稿',
      question: `要接《${request.projectTitle}》的哪一版试读作为后续试读的底稿？`,
      detail: [
        '将新建一份独立试读记录，不采用，不登记；本步只接原文，人物尚不能接戏。',
        '同开头异文优先显示各自差异附近的原文短摘；短摘只是辨认，不是摘要或指令，选中后会逐字读回完整原文。',
        '不会默认选最新，也不会退回正式前章或旧交接。取消则不创建。',
      ].join('\n'),
      options: [
        ...request.candidates.map(candidate => ({ label: candidate.label, description: candidate.description })),
        { label: TRIAL_PREVIEW_CANCEL_LABEL, description: '不选择任何试读底稿，停止本次绑定，不创建任务' },
      ],
      multiSelect: false,
    };
    let answers: unknown;
    try {
      const result = await service.ask({
        questions: [question],
        agent: this.agent,
        ...signal === undefined ? {} : { signal },
      }) as unknown;
      answers = typeof result === 'object' && result !== null
        ? (result as { readonly answers?: unknown }).answers
        : undefined;
    } catch (error) {
      const failure = askFailure(error);
      if (failure.code === 'ASK_ABORTED' || signalAborted(signal)) return { kind: 'declined', reason: 'aborted' };
      return { kind: 'unavailable', code: failure.code, message: failure.message };
    }
    if (signalAborted(signal)) return { kind: 'declined', reason: 'aborted' };
    if (!Array.isArray(answers)) return { kind: 'declined', reason: 'invalid_answer' };
    if (answers.length === 0) return { kind: 'declined', reason: 'no_answer' };
    if (answers.length > 1) return { kind: 'declined', reason: 'duplicate_answer' };
    const answer = answers[0];
    if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) {
      return { kind: 'declined', reason: 'invalid_answer' };
    }
    const answerRecord = answer as Record<string, unknown>;
    if (answerRecord.id !== questionId) return { kind: 'declined', reason: 'wrong_question' };
    const selectedRaw = answerRecord.selected;
    if (!Array.isArray(selectedRaw)) return { kind: 'declined', reason: 'invalid_answer' };
    if (!selectedRaw.every(item => typeof item === 'string')) {
      return { kind: 'declined', reason: 'invalid_answer' };
    }
    const selected = selectedRaw as readonly string[];
    if (selected.length > 1) return { kind: 'declined', reason: 'multiple_selection' };
    const customRaw = answerRecord.custom;
    if (customRaw !== undefined && typeof customRaw !== 'string') {
      return { kind: 'declined', reason: 'invalid_answer' };
    }
    const custom = customRaw === undefined ? '' : customRaw.trim();
    if (selected.length === 1) {
      if (custom.length > 0) return { kind: 'declined', reason: 'conflicting_free_text' };
      const choice = selected[0] as string;
      if (choice === TRIAL_PREVIEW_CANCEL_LABEL) return { kind: 'declined', reason: 'cancelled' };
      const key = labelToKey.get(choice);
      if (key !== undefined) return { kind: 'chosen', candidateKey: key };
      return { kind: 'declined', reason: 'unknown_selection' };
    }
    if (custom.length > 0) return { kind: 'declined', reason: 'custom_only' };
    return { kind: 'declined', reason: 'no_selection' };
  }

  async confirmUnregisteredWrite(request: UnregisteredWriteRequest, signal?: AbortSignal): Promise<UnregisteredWriteDecision> {
    const service = this.questions();
    if (service === undefined || this.agent === undefined) return 'unavailable';
    if (signal?.aborted) return 'declined';
    const confirm = request.kind === 'save_opening' ? '保存首章并登记'
      : request.kind === 'register' ? '确认登记'
      : request.kind === 'material_delete' ? '确认删除文件' : '确认修改文件';
    const question: DshUserQuestion = {
      id: 'unregistered-write', header: confirm, question: request.summary,
      detail: [`项目：${request.projectDir}`, `目标：${request.path}`, request.detail ?? '',
        '只确认本次列出的操作；如果你只是要求试稿或重写，请取消。'].filter(Boolean).join('\n'),
      options: [{ label: confirm, description: '允许本次指定操作' }, { label: '取消', description: '不写入' }],
    };
    try {
      const result = await service.ask({ questions: [question], agent: this.agent, ...signal === undefined ? {} : { signal } });
      const selected = answerOf(result.answers, question.id)?.selected ?? [];
      return !signal?.aborted && selected.length === 1 && selected[0] === confirm ? 'confirmed' : 'declined';
    } catch (error) {
      return signal?.aborted || askFailure(error).code === 'ASK_ABORTED' ? 'declined' : 'unavailable';
    }
  }

  async confirmAdoption(
    request: AdoptionConfirmationRequest,
    signal?: AbortSignal,
  ): Promise<AdoptionAuthorization> {
    const service = this.questions();
    if (service === undefined) {
      return { kind: 'unavailable', code: 'NO_AUTHOR_CHANNEL', message: '当前宿主没有作者问答渠道，不能取得真实作者授权' };
    }
    if (this.agent === undefined) {
      return { kind: 'unavailable', code: 'NO_AGENT', message: '当前调用没有可用的作者会话' };
    }
    const excerpt = request.draft.text.replace(/\s+/gu, ' ').slice(0, 120);
    const question: DshUserQuestion = {
      id: 'adoption',
      header: '确认采用',
      question: `是否这《${request.projectTitle}》（${request.branchTitle}）的新章《${request.chapterTitle}》正式采用为正文？`,
      detail: [
        `拟采用版本：${request.draft.draftId}（第 ${String(request.draft.version)} 版，${String(request.draft.text.length)} 字）`,
        `正文版本：${request.draft.textSha256}`,
        `同版审核：${request.reviewId}（已通过）`,
        '审核通过只是程序核对，不是质量批准；这一章的定稿与保存由你决定。',
        `试稿交付：${request.previewed ? '本会话生成过这一版的试稿；插件无法确认它是否已完整展示给你（工具结果可能折叠、模型也可能重抄）' : '本会话还没有生成过这一版的试稿；这里只给开头'}`,
        `承接前章：《${request.predecessor.title}》第 ${String(request.predecessor.order)} 章（${request.predecessor.revisionId}）`,
        `开头预览：${excerpt}…`,
        '只有这一版会被写入正式正文并登记作品索引；取消不会写入任何正式内容，只保留冻结草稿。',
      ].join('\n'),
      options: [
        { label: ADOPT_APPROVE_LABEL, description: '把这一版写为正式新章，并提交它带来的故事记录' },
        { label: ADOPT_DECLINE_LABEL, description: '不写入任何正式内容，只保留冻结草稿' },
      ],
    };
    let answers: readonly DshUserQuestionAnswerItem[];
    try {
      const result = await service.ask({
        questions: [question],
        agent: this.agent,
        ...signal === undefined ? {} : { signal },
      });
      answers = result.answers;
    } catch (error) {
      const failure = askFailure(error);
      if (failure.code === 'ASK_ABORTED') {
        return { kind: 'declined', reason: 'aborted' };
      }
      return { kind: 'unavailable', code: failure.code, message: failure.message };
    }
    const answer = answerOf(answers, 'adoption');
    if (answer === undefined) return { kind: 'declined', reason: 'skipped' };
    const custom = answer.custom?.trim();
    const approved = answer.selected.includes(ADOPT_APPROVE_LABEL);
    const declined = answer.selected.includes(ADOPT_DECLINE_LABEL);
    if (approved && !declined) {
      return {
        kind: 'confirmed',
        askedDraftId: request.draft.draftId,
        askedTextSha256: request.draft.textSha256,
        question: {
          questionId: 'adoption',
          selected: [...answer.selected],
          ...answer.custom === undefined ? {} : { custom: answer.custom },
        },
      };
    }
    if (declined) {
      return { kind: 'declined', reason: 'selected_decline', ...custom ? { custom } : {} };
    }
    if (custom !== undefined && custom.length > 0) return { kind: 'declined', reason: 'custom_only', custom };
    return { kind: 'declined', reason: 'skipped' };
  }
}

/** 给候选问题用的说明（测试与诊断）。 */
export function candidateOptions(candidates: readonly PredecessorCandidate[]): readonly string[] {
  return candidates.map(candidate => candidateLabel(candidate));
}
