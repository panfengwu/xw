window.__ModuleLoader__.load({
  id: '@local/dsh-writing',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const ACTION = 'writing-formal-adopt';

    const PHASE_STATUS = {
      author_adopted: 'adopted',
      author_declined: 'declined',
      dismissed: 'declined',
    };

    /** 与 Host formal-card 选择逻辑等价：决定优先，再看预览；缺计划不启用。 */
    function selectFormalSlot(cards, previews, results) {
      const proposals = cards !== null && typeof cards === 'object' && typeof cards.proposals === 'object' && cards.proposals !== null
        ? cards.proposals : {};
      const decisions = cards !== null && typeof cards === 'object' && typeof cards.decisions === 'object' && cards.decisions !== null
        ? cards.decisions : {};
      const list = previews !== null && typeof previews === 'object' && Array.isArray(previews.previews) ? previews.previews : [];
      const byId = new Map(list.map(preview => [preview.previewId, preview]));
      const latestByContinuation = new Map();
      for (const preview of list) {
        if (preview === null || typeof preview !== 'object') continue;
        const key = typeof preview.continuationId === 'string' ? preview.continuationId : '';
        latestByContinuation.set(key, preview.previewId);
      }
      const latestDraftByContinuation = new Map();
      const drafts = previews !== null && typeof previews === 'object' && Array.isArray(previews.latestDrafts) ? previews.latestDrafts : [];
      for (const draft of drafts) {
        if (draft !== null && typeof draft === 'object' && typeof draft.continuationId === 'string' && typeof draft.draftId === 'string') {
          latestDraftByContinuation.set(draft.continuationId, draft.draftId);
        }
      }
      const latestReviewByDraft = new Map();
      const reviews = previews !== null && typeof previews === 'object' && Array.isArray(previews.latestReviews) ? previews.latestReviews : [];
      for (const review of reviews) {
        if (review !== null && typeof review === 'object'
          && typeof review.continuationId === 'string' && typeof review.draftId === 'string' && typeof review.reviewId === 'string') {
          latestReviewByDraft.set(`${review.continuationId}\u0000${review.draftId}`, review.reviewId);
        }
      }
      const items = [];
      for (const callId of Object.keys(proposals)) {
        const proposal = proposals[callId];
        if (proposal === null || typeof proposal !== 'object' || proposal.action !== ACTION) continue;
        const previewId = proposal.details !== null && typeof proposal.details === 'object' ? proposal.details.previewId : undefined;
        const preview = typeof previewId === 'string' ? byId.get(previewId) : undefined;
        const decision = decisions[callId];
        const decidedStatus = decision !== undefined && typeof decision.phase === 'string' ? PHASE_STATUS[decision.phase] : undefined;
        const replaced = decision !== undefined && decision.phase === 'replaced';
        const plan = preview !== undefined && preview.plan !== null && typeof preview.plan === 'object' ? preview.plan : undefined;
        // A known read-only preview is not an adoption card, even if an old or
        // unguarded proposal names it. Its own preview renders below.
        if (preview !== undefined && plan === undefined) continue;
        const base = { callId, previewId, ...(preview !== undefined && typeof preview.text === 'string' ? { text: preview.text } : {}) };
        if (decidedStatus !== undefined) { items.push({ ...base, status: decidedStatus }); continue; }
        // 已被替换/不可用：只显示状态，不重复展示正文或计划。
        if (replaced) { items.push({ callId, previewId, status: 'none', reason: '这张卡已被新卡替换，不能提交' }); continue; }
        if (preview === undefined) { items.push({ callId, previewId, status: 'none', reason: '预览不存在或不属于当前会话', canRecover: true }); continue; }
        const continuationId = typeof preview.continuationId === 'string' ? preview.continuationId : '';
        const latestDraft = latestDraftByContinuation.get(continuationId);
        const latestReview = latestReviewByDraft.get(`${continuationId}\u0000${preview.draftId}`);
        const latestPreview = latestByContinuation.get(continuationId);
        const stalePlan = (latestDraft !== undefined && latestDraft !== preview.draftId)
          || (latestReview !== undefined && latestReview !== preview.reviewId)
          || (latestPreview !== undefined && latestPreview !== preview.previewId);
        const local = results !== undefined && results[callId] !== undefined ? results[callId] : undefined;
        const view = localResultView(local);
        if (stalePlan) {
          // 旧卡不能再显示可点击的「采用」；已进入结果待核对的原卡仍保留「核对结果」。
          if (view !== undefined && view.status === 'unconfirmed') {
            items.push({ ...base, ...view, canRecover: true });
          } else {
            items.push({ ...base, status: 'none', reason: '这张卡对应的草稿、审核或试稿已更新，不能采用' });
          }
          continue;
        }
        if (view !== undefined) {
          items.push({ ...base, ...view, ...(view.status === 'unconfirmed' ? { canRecover: true } : {}) });
          continue;
        }
        items.push({
          ...base,
          text: preview.text,
          chapterTitle: plan.chapterTitle,
          predecessorChapterId: plan.predecessorChapterId,
          predecessorRevisionId: plan.predecessorRevisionId,
          stateChanges: Array.isArray(plan.stateChanges) ? plan.stateChanges : [],
          knowledgeChanges: Array.isArray(plan.knowledgeChanges) ? plan.knowledgeChanges : [],
          relationshipChanges: Array.isArray(plan.relationshipChanges) ? plan.relationshipChanges : [],
          status: 'pending',
        });
      }
      // 仅试读：没有采用计划的最新预览直接显示，不受误提卡影响。
      const staleContinuations = new Set();
      for (const preview of list) {
        if (preview === null || typeof preview !== 'object') continue;
        const hasPlan = preview.plan !== null && typeof preview.plan === 'object';
        if (hasPlan) continue; // 有采用计划只走卡片流程，不重复显示正文
        const key = typeof preview.continuationId === 'string' ? preview.continuationId : '';
        if (latestByContinuation.get(key) !== preview.previewId) continue; // 换稿后旧试读不冒充当前版
        const latestDraft = latestDraftByContinuation.get(key);
        if (latestDraft !== undefined && latestDraft !== preview.draftId) {
          staleContinuations.add(key); // 已冻结新版，旧试读立即失效
          continue;
        }
        if (typeof preview.text !== 'string') continue;
        items.push({
          previewId: preview.previewId,
          continuationId: preview.continuationId,
          text: preview.text,
          draftId: preview.draftId,
          textSha256: preview.textSha256,
          status: 'preview',
        });
      }
      // 旧试读已因新版冻结而隐藏时，给出状态提示；不展示未审核的新版。
      for (const continuationId of staleContinuations) {
        const latestDraft = latestDraftByContinuation.get(continuationId);
        if (latestDraft === undefined) continue;
        const currentPreview = list.some(preview => preview !== null && typeof preview === 'object'
          && preview.continuationId === continuationId && preview.draftId === latestDraft && preview.plan === undefined);
        if (!currentPreview) items.push({ continuationId, status: 'stale' });
      }
      return items;
    }

    /** 先按会话级最新版本选卡，再限定只读试稿的轮尾，避免旧版因分轮筛选而复活。 */
    function placeReadOnlyItems(items, chain, turn) {
      const list = Array.isArray(chain?.previews) ? chain.previews : [];
      const byId = new Map();
      const latestByContinuation = new Map();
      for (const preview of list) {
        if (preview === null || typeof preview !== 'object') continue;
        byId.set(preview.previewId, preview);
        latestByContinuation.set(typeof preview.continuationId === 'string' ? preview.continuationId : '', preview);
      }
      return items.filter(item => {
        if (item.status !== 'preview' && item.status !== 'stale') return true;
        if (!Number.isSafeInteger(turn) || turn < 1) return false;
        const source = item.status === 'preview' ? byId.get(item.previewId) : latestByContinuation.get(item.continuationId);
        return source?.turn === turn;
      });
    }

    function formalStatusLabel(status) {
      switch (status) {
        case 'adopted': return '已采用';
        case 'declined': return '未采用';
        case 'replaced': return '已被替换';
        case 'refused': return '已拒绝';
        case 'preview': return '仅试读';
        case 'stale': return '已有新版，尚未生成试读';
        case 'unconfirmed': return '结果待核对';
        case 'pending': return '待作者确认';
        default: return '不可用';
      }
    }

    /** 一条故事记录候选的卡片文案；旧版 key/value 仍按原样显示。 */
    function describeStateChange(change) {
      const quote = change.basisQuote === undefined ? '' : String(change.basisQuote);
      if (change.kind === 'promise') {
        const kind = change.promiseKind === 'assignment' ? '待办' : '承诺';
        const status = change.status === 'fulfilled' ? '已兑现'
          : change.status === 'broken' ? '已食言'
            : change.status === 'waived' ? '已免除'
              : change.status === undefined ? '未了结' : change.status;
        const who = change.promiseKind === 'assignment'
          ? `${String(change.promisee ?? '')} 交代 ${String(change.promisor ?? '')}`
          : `${String(change.promisor ?? '')} 对 ${String(change.promisee ?? '')}`;
        const terms = change.terms === undefined ? '' : `（期限/条件：${String(change.terms)}）`;
        const content = change.content ?? change.note ?? change.recordId ?? '';
        if (change.promisor === undefined && change.promisee === undefined) {
          return `故事记录·${kind}：${String(change.recordId ?? '')} → ${status}${terms}（依据：${quote}）`;
        }
        return `故事记录·${kind}：${who}：${String(content)}${terms} [${status}]（依据：${quote}）`;
      }
      if (change.kind === 'holding') {
        const parts = [];
        if (change.owner !== undefined) parts.push(`归 ${String(change.owner)}`);
        if (change.holder !== undefined) parts.push(`在 ${String(change.holder)} 手里`);
        if (change.usable !== undefined) {
          const usable = change.usable === 'yes' ? '可用'
            : change.usable === 'no' ? '不可用'
              : change.usable === 'conditional' ? '有条件可用' : '未说明';
          parts.push(usable);
        }
        if (change.condition !== undefined) parts.push(`条件：${String(change.condition)}`);
        return `故事记录·${change.newIdentity === true ? '新物件' : String(change.subjectKind ?? '物件')}：${String(change.subject ?? change.recordId ?? '')} → ${String(change.state ?? '')}`
          + (parts.length === 0 ? '' : `（${parts.join('；')}）`)
          + `（依据：${quote}）`;
      }
      return `故事状态：${String(change.key ?? change.recordId ?? '')} → ${String(change.value ?? change.state ?? '')}（依据：${quote}）`;
    }

    function describeKnowledgeChange(change) {
      const acquisition = change.acquisition === 'witnessed' ? '亲见'
        : change.acquisition === 'heard' ? '亲耳听见'
          : change.acquisition === 'told' ? '被告知'
            : change.acquisition === 'guessed' ? '猜到'
              : change.acquisition === 'misbelieved' ? '误信'
                : '怎么知道未说明';
      const belief = change.belief === 'believes' ? '相信'
        : change.belief === 'doubts' ? '存疑'
          : change.belief === 'rejects' ? '不信'
            : '信不信未说明';
      const memory = change.memory === 'remembers' ? '记得'
        : change.memory === 'forgot' ? '忘了'
          : change.memory === 'uncertain' ? '记不确切'
            : '记不记得未说明';
      const quote = change.basisQuote === undefined ? '' : String(change.basisQuote);
      return `人物所知：${String(change.holder ?? '')} —— ${String(change.content ?? '')}（${acquisition}；${belief}；${memory}）（依据：${quote}）`;
    }

    function describeRelationshipChange(change) {
      const aspect = change.aspect === 'trust' ? '信任'
        : change.aspect === 'respect' ? '敬重'
          : change.aspect === 'affection' ? '亲近'
            : change.aspect === 'fear' ? '畏惧'
              : change.aspect === 'resentment' ? '怨恨'
                : change.aspect === 'obligation' ? '亏欠'
                  : '其他';
      const known = change.knownByTarget === 'yes' ? '目标知道这一次变化'
        : change.knownByTarget === 'no' ? '目标不知道'
          : '目标是否知道未说明';
      const quote = change.basisQuote === undefined ? '' : String(change.basisQuote);
      return `关系变化：${String(change.holder ?? '')} → ${String(change.target ?? '')}（${aspect}）${String(change.change ?? '')}；原因：${String(change.cause ?? '')}；${known}（依据：${quote}）`;
    }

    /** 只生成展示文案：正文、实际章名、承接前章、状态变化。 */
    function describeFormalItem(item) {
      const lines = [];
      if (item.chapterTitle !== undefined) lines.push(`章名：${item.chapterTitle}`);
      if (item.predecessorChapterId !== undefined) {
        lines.push(`承接前章：${item.predecessorChapterId}（${String(item.predecessorRevisionId ?? '')}）`);
      }
      if (Array.isArray(item.stateChanges) && item.stateChanges.length > 0) {
        for (const change of item.stateChanges) {
          lines.push(describeStateChange(change));
        }
      } else {
        lines.push('故事记录：本次不更新');
      }
      if (Array.isArray(item.knowledgeChanges) && item.knowledgeChanges.length > 0) {
        for (const change of item.knowledgeChanges) {
          lines.push(describeKnowledgeChange(change));
        }
      } else {
        lines.push('人物所知：本次不更新');
      }
      if (Array.isArray(item.relationshipChanges) && item.relationshipChanges.length > 0) {
        for (const change of item.relationshipChanges) {
          lines.push(describeRelationshipChange(change));
        }
      } else {
        lines.push('关系变化：本次不更新');
      }
      return lines;
    }

    /** 点击只发这张卡的 callId + 动作；不回传正文或采用计划。 */
    function actArgsFor(sessionId, callId, verb) {
      return [sessionId, callId, verb === undefined ? 'verify_adopt' : verb, undefined];
    }
    /** 已知结果待核对、且没有持久化决定时，当场提供「核对结果」；它只发 recover_result。 */
    function recoveryArgsFor(sessionId, callId) {
      return actArgsFor(sessionId, callId, 'recover_result');
    }

    /** 官方 Client remote 返回 {ok:true,value}；只保留 Host 的状态和决定阶段，不自行推断采用。 */
    function normalizeActResult(result) {
      if (result === null || typeof result !== 'object') return { status: 'unconfirmed', reason: '响应丢失' };
      if (result.ok === false) return { status: 'refused', reason: String(result.message ?? '动作被拒绝') };
      const value = result.ok === true && result.value !== null && typeof result.value === 'object' ? result.value : result;
      if (value.status === 'unconfirmed') return { status: 'unconfirmed', reason: String(value.reason ?? '结果待核对') };
      if (value.status === 'settled') return { status: 'settled', decisionPhase: value.decision !== null && typeof value.decision === 'object' ? value.decision.phase : undefined, decision: value.decision };
      if (value.status === 'refused') return { status: 'refused', reason: String(value.reason ?? '未通过') };
      return { status: 'unconfirmed', reason: '未知返回结构' };
    }

    /** 投影未更新前，本地只能展示 Host 实际返回的状态；settled 不等于采用成功。 */
    function localResultView(result) {
      if (result === undefined) return undefined;
      if (result.status === 'unconfirmed') return { status: 'unconfirmed', reason: result.reason };
      if (result.status === 'refused') return { status: 'refused', reason: result.reason };
      if (result.status === 'settled') {
        switch (result.decisionPhase) {
          case 'author_adopted': return { status: 'adopted' };
          case 'author_declined': return { status: 'declined' };
          case 'replaced': return { status: 'replaced', reason: '这张卡已被新卡替换，不能提交' };
          default: return { status: 'none', reason: 'Host 返回了决定，但阶段无法确认；结果待核对' };
        }
      }
      return undefined;
    }

    let actionCardsRemote;
    let sessionRemote;

    /**
     * 官方 Client `remote.session.projections` 拉取入口：按 session 读取当前
     * writingPreviewChain projection。只用于页面重新获得焦点时复核，不推送、
     * 不修改标题历史；返回 null/迁移提示时保持原投影。
     */
    async function refreshFormalProjection(remote, sessionId) {
      try {
        const raw = await remote?.session?.projections?.({ sessionId });
        const value = raw !== null && typeof raw === 'object' && raw.ok === true && raw.value !== undefined ? raw.value : raw;
        if (value === null || typeof value !== 'object' || value.kind !== 'sequenced'
          || value.values === null || typeof value.values !== 'object') return undefined;
        const chain = value.values.writingPreviewChain;
        if (chain === null || typeof chain !== 'object' || !Array.isArray(chain.previews)) return undefined;
        return chain;
      } catch {
        return undefined;
      }
    }

    function FormalSlot(props) {
      const cards = props.useProjection('actionCards');
      const projection = props.useProjection('writingPreviewChain');
      const [results, setResults] = React.useState({});
      const [refreshed, setRefreshed] = React.useState(undefined);
      const projectionRef = React.useRef(projection);
      const requestSeq = React.useRef(0);
      const appliedSeq = React.useRef(0);
      // 官方投影已更新时以实时投影为准；同时作废请求开始时看到的旧投影。
      React.useEffect(() => {
        projectionRef.current = projection;
        requestSeq.current += 1;
        setRefreshed(undefined);
      }, [projection]);
      React.useEffect(() => {
        const win = globalThis.window;
        const doc = globalThis.document;
        if (win === undefined || doc === undefined) return undefined;
        let cancelled = false;
        const recheck = () => {
          const seq = ++requestSeq.current;
          const startedAt = projectionRef.current;
          void refreshFormalProjection(sessionRemote, props.sessionId).then(value => {
            if (cancelled || value === undefined) return;
            // 先发出的请求晚回来，不能覆盖后发请求或已经到达的新 Host 投影。
            if (projectionRef.current !== startedAt) return;
            if (seq <= appliedSeq.current) return;
            appliedSeq.current = seq;
            setRefreshed(value);
          });
        };
        const visibility = () => {
          if (doc.visibilityState === 'visible') recheck();
        };
        win.addEventListener('focus', recheck);
        doc.addEventListener('visibilitychange', visibility);
        recheck();
        return () => {
          cancelled = true;
          win.removeEventListener('focus', recheck);
          doc.removeEventListener('visibilitychange', visibility);
        };
      }, [props.sessionId]);
      const previews = refreshed ?? projection;
      const items = placeReadOnlyItems(selectFormalSlot(cards, previews, results), previews, props.turn?.turn);
      if (items.length === 0) return null;
      const click = async (item, verb) => {
        if (actionCardsRemote === undefined || typeof actionCardsRemote.act !== 'function') {
          setResults(current => ({ ...current, [item.callId]: { status: 'unconfirmed' } }));
          return;
        }
        try {
          const result = await actionCardsRemote.act(...actArgsFor(props.sessionId, item.callId, verb));
          const normalized = normalizeActResult(result);
          setResults(current => ({
            ...current,
            [item.callId]: {
              status: normalized.status,
              decisionPhase: normalized.decisionPhase,
              decision: normalized.decision,
              reason: normalized.reason,
            },
          }));
        } catch (error) {
          setResults(current => ({ ...current, [item.callId]: { status: 'unconfirmed', reason: String(error instanceof Error ? error.message : error) } }));
        }
      };
      return h('div', {
        'data-formal-adopt': 'slot',
        style: { padding: '10px 12px', border: '1px solid var(--dsw-alias-border-color)', borderRadius: '8px', margin: '8px 0' },
      }, items.map(item => h('div', { key: item.callId ?? item.previewId ?? item.continuationId, 'data-formal-adopt': 'item' },
        h('div', { style: { fontSize: '12px', opacity: 0.75, marginBottom: '6px' } }, `${formalStatusLabel(item.status)}${item.previewId === undefined ? '' : ` · ${String(item.previewId)}`}`),
        item.text === undefined ? null : h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '0 0 8px' } }, item.text),
        item.status === 'preview' && item.textSha256 !== undefined
          ? h('div', { style: { fontSize: '12px', opacity: 0.75, marginBottom: '6px' } }, `版本：${String(item.textSha256)}`)
          : null,
        item.chapterTitle === undefined ? null : describeFormalItem(item).map((line, index) => h('div', { key: index, style: { fontSize: '12px' } }, line)),
        item.reason === undefined ? null : h('div', { style: { fontSize: '12px', opacity: 0.75 } }, item.reason),
        item.status === 'pending'
          ? h('button', {
            type: 'button',
            'data-formal-adopt': 'verify',
            onClick: () => { void click(item, 'verify_adopt'); },
            style: { padding: '4px 10px', marginTop: '6px' },
          }, '采用（已审稿）')
          : (item.canRecover === true
            ? h('button', {
              type: 'button',
              'data-formal-adopt': 'recover',
              onClick: () => { void click(item, 'recover_result'); },
              style: { padding: '4px 10px', marginTop: '6px' },
            }, '核对结果')
            : null))));
    }

    function OpeningTrialSlot(props) {
      // turnTail supplies a DSH TurnLocation, not the latest turn of the session.
      const turn = props.turn?.turn;
      const previews = props.useProjection('writingOpeningTrial', view =>
        Number.isSafeInteger(turn) && turn > 0 ? view?.byTurn?.[String(turn)] : undefined);
      if (!Array.isArray(previews) || previews.length === 0) return null;
      return h(React.Fragment, null, previews.map(draft => h('div', {
        'data-opening-trial': 'preview', 'data-opening-draft-id': draft.draftId, key: draft.callId,
        style: { padding: '10px 12px', border: '1px solid var(--dsw-alias-border-color)', borderRadius: '8px', margin: '8px 0' },
      },
      h('div', { style: { fontSize: '12px', opacity: 0.75, marginBottom: '6px' } }, `首章试稿 · ${draft.chapterTitle}`),
      h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '0' } }, draft.text))));
    }

    function StageTrialSlot(props) {
      // 独立只读展示：没有投影（默认写作模式）时直接不显示，不影响旧页面。
      const turn = props.turn?.turn;
      const previews = props.useProjection('writingStageTrial', view =>
        Number.isSafeInteger(turn) && turn > 0 ? view?.byTurn?.[String(turn)] : undefined);
      if (!Array.isArray(previews) || previews.length === 0) return null;
      return h(React.Fragment, null, previews.map(preview => h('div', {
        'data-stage-trial': 'preview', 'data-stage-preview-id': preview.previewId, key: preview.previewId,
        style: { padding: '10px 12px', border: '1px solid var(--dsw-alias-border-color)', borderRadius: '8px', margin: '8px 0' },
      },
      h('div', { style: { fontSize: '12px', opacity: 0.75, marginBottom: '6px' } }, '续章试读 · 同版已审核'),
      h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '0' } }, preview.text))));
    }

    function ChapterTrialSlot(props) {
      // 普通“写作”的续章试读只读展示：只认已提交投影，不触发任何采用动作。
      const turn = props.turn?.turn;
      const previews = props.useProjection('writingChapterTrial', view =>
        Number.isSafeInteger(turn) && turn > 0 ? view?.byTurn?.[String(turn)] : undefined);
      if (!Array.isArray(previews) || previews.length === 0) return null;
      return h(React.Fragment, null, previews.map(preview => h('div', {
        'data-chapter-trial': 'preview', 'data-chapter-trial-draft-id': preview.draftId,
        'data-chapter-trial-order': preview.order, key: preview.callId,
        style: { padding: '10px 12px', border: '1px solid var(--dsw-alias-border-color)', borderRadius: '8px', margin: '8px 0' },
      },
      h('div', { style: { fontSize: '12px', opacity: 0.75, marginBottom: '6px' } },
        `续章试读 · 第${String(preview.order)}章 · ${preview.chapterTitle}`),
      h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '0' } }, preview.text))));
    }

    return {
      inject: ['slots', 'remote'],
      action: ACTION,
      selectFormalSlot,
      formalStatusLabel,
      describeFormalItem,
      actArgsFor,
      recoveryArgsFor,
      normalizeActResult,
      localResultView,
      refreshFormalProjection,
      FormalSlot,
      OpeningTrialSlot,
      StageTrialSlot,
      ChapterTrialSlot,
      apply(ctx) {
        ctx.inject(['remote.actionCards'], inner => {
          actionCardsRemote = inner.remote.actionCards;
        });
        ctx.inject(['remote.session'], inner => {
          sessionRemote = inner.remote;
        });
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: '@local/dsh-writing:formal-adopt',
          order: 90,
        }, FormalSlot));
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: '@local/dsh-writing:opening-trial', order: 89,
        }, OpeningTrialSlot));
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: '@local/dsh-writing:stage-trial', order: 88,
        }, StageTrialSlot));
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: '@local/dsh-writing:chapter-trial', order: 87,
        }, ChapterTrialSlot));
      },
    };
  },
});
