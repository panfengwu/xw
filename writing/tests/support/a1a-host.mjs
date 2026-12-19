/**
 * A1a 黑盒测试宿主替身：沿用 fake-dsh-host 的 ctx.tools / ctx.fs / workingDirectory /
 * sandboxPolicy 形状，再补上本次试读进度所需的宿主服务：
 * - storageDomain：per-record 领域、打开时逐条严格 parse、同宿主二开报 already-open、
 *   串行写队列、put/update/delete 不做二次校验、读取返回不可变快照；
 * - workspaceRegistry：resolveByPath 解析 {id,path,status()}，同路径重建换新 ID；
 * - sessionProjections：register（真实 apply 安装的投影）+ 同步 getProjections；
 * - userQuestions：可编程阻塞单选；回答只由测试按题面转达，替身不做任何选版判断。
 * 后端（backend）模拟持久盘：存储行、工作区登记、故障开关跨“进程重启”仍在。
 * 替身绝不代做选版、校验、许可、恢复、清除，也不预写选定内容或返回期望答案。
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

function versionKey(absolute) {
  return absolute;
}

/** 规范路径：realpath 优先，父级回退。 */
async function canonicalOf(absolute) {
  try {
    return await realpath(absolute);
  } catch {
    try {
      const parent = dirname(absolute);
      return `${await realpath(parent)}${sep}${absolute.slice(parent.length + 1)}`;
    } catch {
      return absolute;
    }
  }
}

function canonicalKey(absolute) {
  const normalized = String(absolute).replace(/\\/gu, '/');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

async function dirExists(absolute) {
  try {
    const info = await stat(absolute);
    return info.isDirectory();
  } catch {
    return false;
  }
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function fsError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** 模拟持久后端：存储行、工作区登记与故障开关；跨宿主重建仍然存在。 */
export function createA1aBackend() {
  const domains = new Map();
  const workspaces = new Map();
  const faults = {};
  const opens = { count: 0, names: [] };
  return {
    domains,
    workspaces,
    faults,
    opens,
    rowsOf(name) {
      let rows = domains.get(name);
      if (rows === undefined) {
        rows = new Map();
        domains.set(name, rows);
      }
      return rows;
    },
    async workspaceIdOf(dir) {
      const entry = workspaces.get(canonicalKey(await canonicalOf(resolve(dir))));
      return entry === undefined ? undefined : entry.id;
    },
    async dropWorkspaceAt(dir) {
      workspaces.delete(canonicalKey(await canonicalOf(resolve(dir))));
    },
    faultDomainOpen(error) {
      faults.open = error;
    },
    faultDomainGet(error) {
      faults.domainGet = error;
    },
    clearFaults() {
      delete faults.open;
      delete faults.domainGet;
    },
    corruptRow(name, key, mutator) {
      const rows = this.rowsOf(name);
      const row = structuredClone(rows.get(key));
      if (row === undefined) throw new Error(`corruptRow：记录不存在 ${name}/${key}`);
      mutator(row);
      rows.set(key, row);
    },
  };
}

/**
 * 创建一个“进程”：真实临时目录为项目目录，backend 为持久盘。
 * 同一 root + 同一 backend 再建一个宿主即模拟重启；插件内存态（暂存、注册、投影）
 * 随旧宿主作废，存储与工作区登记随 backend 保留。
 */
export function createA1aHost({ root, backend }) {
  const rootPath = resolve(root);
  const versions = new Map();
  const registered = new Map();
  const globalDefinitions = [
    { name: 'read', description: 'global fs read', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
    { name: 'write', description: 'global fs write', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
    { name: 'edit', description: 'global fs edit', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
    { name: 'bash', description: 'global shell', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
    { name: 'ask_user_question', description: 'global ask', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
  ];
  const restrictions = [];
  const guards = new Set();
  const disposers = [];
  const asks = [];
  const answerQueue = [];
  const sessions = new Map();
  const projections = new Map();
  const openDomains = new Map();
  const pendingCommitFailures = new Map();

  function versionOf(absolute) {
    return versions.get(versionKey(absolute)) ?? '0';
  }

  function bump(absolute) {
    const next = String(Number(versionOf(absolute)) + 1);
    versions.set(versionKey(absolute), next);
    return next;
  }

  const fsService = {
    async resolve(path, options = {}) {
      const absolute = resolve(options.cwd ?? rootPath, path);
      return { targetKey: absolute, displayPath: absolute };
    },
    async identityOf(relPath, options = {}) {
      const absolute = resolve(options.cwd ?? rootPath, relPath);
      const canonical = await canonicalOf(absolute);
      const normalized = canonical.replace(/\\/gu, '/');
      const identity = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
      return { ok: true, identity, canonicalPath: normalized };
    },
    async stat(target) {
      try {
        const info = await stat(target.targetKey);
        const type = info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other';
        return { version: versionOf(target.targetKey), type, size: info.size };
      } catch (error) {
        if (error && error.code === 'ENOENT') return undefined;
        throw error;
      }
    },
    async readText(target) {
      try {
        return await readFile(target.targetKey, 'utf8');
      } catch (error) {
        if (error && error.code === 'ENOENT') throw fsError('FS_NOT_FOUND', `${target.displayPath} 不存在`);
        throw error;
      }
    },
    async listDir(target) {
      const entries = await readdir(target.targetKey, { withFileTypes: true });
      return entries.map(entry => ({
        name: entry.name,
        type: entry.isFile() ? 'file' : entry.isDirectory() ? 'directory' : 'other',
        target: { targetKey: resolve(target.targetKey, entry.name), displayPath: `${target.displayPath}${sep}${entry.name}` },
      }));
    },
    async writeText(target, content, expected) {
      let exists = false;
      try {
        await stat(target.targetKey);
        exists = true;
      } catch {
        exists = false;
      }
      if (expected?.kind === 'createIfAbsent' && exists) {
        throw fsError('FS_NOT_OBSERVED', `${target.displayPath} 已存在`);
      }
      if (expected?.kind === 'replaceIfVersion' && versionOf(target.targetKey) !== expected.version) {
        throw fsError('FS_STALE_VERSION', `${target.displayPath} 已被改动`);
      }
      await mkdir(dirname(target.targetKey), { recursive: true });
      await writeFile(target.targetKey, content, 'utf8');
      return { operation: exists ? 'update' : 'create', version: bump(target.targetKey), before: null, after: content };
    },
    async deleteFile(target) {
      await unlink(target.targetKey);
      versions.delete(versionKey(target.targetKey));
      return { before: null };
    },
    contains(parent, child) {
      return child.targetKey === parent.targetKey || child.targetKey.startsWith(`${parent.targetKey}${sep}`);
    },
    processPath(target) {
      return target.targetKey;
    },
  };

  const workingDirectory = {
    get(session) {
      const id = session?.id;
      const entry = sessions.get(id);
      return entry === undefined ? rootPath : entry.cwd;
    },
  };

  const sandboxPolicy = {
    resolve() {
      return undefined;
    },
  };

  const userQuestions = {
    async ask(request) {
      const questions = request?.questions;
      const question = Array.isArray(questions) ? questions[0] : undefined;
      asks.push(request);
      if (question === undefined || typeof question.id !== 'string' || question.id.length === 0) {
        const error = new Error('宿主收到的作者问题结构无效');
        error.code = 'INVALID_QUESTION';
        throw error;
      }
      const next = answerQueue.shift();
      if (next === undefined) {
        const error = new Error('没有作者问答应答方接受这次提问');
        error.code = 'NO_PROVIDER';
        throw error;
      }
      const value = typeof next === 'function' ? await next(request) : next;
      const record = value !== null && typeof value === 'object'
        ? value
        : value === undefined ? { selected: [] } : { selected: [String(value)] };
      return {
        answers: [{
          id: typeof record.id === 'string' && record.id.length > 0 ? record.id : question.id,
          selected: record.selected,
          ...(record.custom === undefined ? {} : { custom: record.custom }),
        }],
      };
    },
  };

  function traceOf(id) {
    let entry = sessions.get(id);
    if (entry === undefined) {
      entry = {
        id, cwd: rootPath, turn: 1, step: 0, seq: 0, events: [],
        states: new Map(), signal: new AbortController().signal,
      };
      sessions.set(id, entry);
    }
    return entry;
  }

  function emit(id, event) {
    const entry = traceOf(id);
    entry.events.push(event);
    for (const def of projections.values()) {
      const state = entry.states.get(def) ?? def.init({ id });
      entry.states.set(def, def.apply(state, event));
    }
  }

  const sessionProjections = {
    register(def) {
      projections.set(def.key, def);
      return () => projections.delete(def.key);
    },
    getProjections(session, keys) {
      const id = session?.id ?? 's1';
      const entry = traceOf(id);
      const values = {};
      for (const key of keys) {
        const def = projections.get(key);
        if (def === undefined) {
          values[key] = undefined;
          continue;
        }
        let state = entry.states.get(def);
        if (state === undefined) {
          state = def.init({ id });
          entry.states.set(def, state);
        }
        values[key] = def.wire.view(state);
      }
      return { snapshot: { values } };
    },
  };

  const storageDomain = {
    async open(request) {
      const name = request?.name;
      const version = request?.version;
      const layout = request?.layout;
      const parse = request?.tables?.books?.valueSchema?.parse;
      if (typeof name !== 'string' || name.length === 0 || !Number.isSafeInteger(version)
        || layout !== 'per-record' || typeof parse !== 'function') {
        const error = new Error('存储打开请求结构无效');
        error.code = 'INVALID_OPEN';
        throw error;
      }
      if (openDomains.has(name)) {
        const error = new Error(`同一宿主不得重复打开存储域：${name}`);
        error.code = 'already-open';
        throw error;
      }
      if (backend.faults.open) throw backend.faults.open;
      const rows = backend.rowsOf(name);
      for (const [, row] of rows) parse(structuredClone(row));
      backend.opens.count += 1;
      backend.opens.names.push({ name, version, layout });
      let closed = false;
      let chain = Promise.resolve();
      const enqueue = task => {
        const run = chain.then(task, task);
        chain = run.catch(() => {});
        return run;
      };
      const ensureOpen = () => {
        if (closed) {
          const error = new Error('存储句柄已关闭');
          error.code = 'closed';
          throw error;
        }
      };
      const snapshot = row => deepFreeze(structuredClone(row));
      const table = tableName => {
        if (tableName !== 'books') {
          const error = new Error(`未知存储表：${tableName}`);
          error.code = 'UNKNOWN_TABLE';
          throw error;
        }
        return {
          get(key) {
            ensureOpen();
            if (backend.faults.domainGet) throw backend.faults.domainGet;
            const row = rows.get(key);
            return row === undefined ? undefined : snapshot(row);
          },
          entries() {
            ensureOpen();
            if (backend.faults.domainGet) throw backend.faults.domainGet;
            return [...rows.entries()].map(([key, row]) => [key, snapshot(row)]);
          },
          put(key, row) {
            return enqueue(async () => {
              ensureOpen();
              if (backend.faults.domainGet) throw backend.faults.domainGet;
              rows.set(key, structuredClone(row));
            });
          },
          update(key, fn) {
            return enqueue(async () => {
              ensureOpen();
              if (backend.faults.domainGet) throw backend.faults.domainGet;
              if (!rows.has(key)) {
                const error = new Error('missing-key');
                error.code = 'missing-key';
                throw error;
              }
              const next = await fn(snapshot(rows.get(key)));
              if (next !== undefined) rows.set(key, structuredClone(next));
            });
          },
          delete(key) {
            return enqueue(async () => {
              ensureOpen();
              if (backend.faults.domainGet) throw backend.faults.domainGet;
              rows.delete(key);
            });
          },
        };
      };
      const handle = {
        table,
        async close() {
          await chain.catch(() => {});
          if (closed) return;
          closed = true;
          openDomains.delete(name);
        },
      };
      openDomains.set(name, handle);
      return handle;
    },
  };

  const workspaceRegistry = {
    async resolveByPath(dir) {
      const canonical = await canonicalOf(resolve(dir));
      const key = canonicalKey(canonical);
      const found = backend.workspaces.get(key);
      if (found !== undefined) {
        return { ...found, status: async () => (await dirExists(found.path)) ? 'ok' : 'missing-dir' };
      }
      let current = canonical;
      for (;;) {
        const parent = dirname(current);
        if (parent === current) break;
        const ancestor = backend.workspaces.get(canonicalKey(parent));
        if (ancestor !== undefined) {
          return { ...ancestor, status: async () => (await dirExists(ancestor.path)) ? 'ok' : 'missing-dir' };
        }
        current = parent;
      }
      if (await dirExists(canonical)) {
        const entry = { id: randomUUID(), path: canonical };
        backend.workspaces.set(key, entry);
        return { ...entry, status: async () => (await dirExists(canonical)) ? 'ok' : 'missing-dir' };
      }
      return undefined;
    },
  };

  const services = new Map([
    ['fs', fsService],
    ['workingDirectory', workingDirectory],
    ['sandboxPolicy', sandboxPolicy],
    ['userQuestions', userQuestions],
    ['sessionProjections', sessionProjections],
    ['storageDomain', storageDomain],
    ['workspaceRegistry', workspaceRegistry],
  ]);

  const ctx = {
    tools: {
      register(definition) {
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
      definitions() {
        return [...globalDefinitions];
      },
      restrict(filter) {
        restrictions.push(filter);
        return () => undefined;
      },
      guard(check) {
        guards.add(check);
        return () => guards.delete(check);
      },
    },
    get(name) {
      return services.get(name);
    },
    effect(callback) {
      const disposer = callback();
      if (typeof disposer === 'function') disposers.push(disposer);
    },
  };

  const agentOf = (id = 's1', cwd = rootPath) => {
    const entry = traceOf(id);
    entry.cwd = cwd;
    return { id, session: { id, header: { cwd } } };
  };

  async function call(name, args, agentOrId = 's1') {
    const agent = typeof agentOrId === 'string' ? agentOf(agentOrId) : agentOrId;
    const definition = registered.get(name);
    if (definition === undefined) throw fsError('TOOL_NOT_REGISTERED', `工具未注册：${name}`);
    const id = agent.session.id;
    const entry = traceOf(id);
    const turn = entry.turn;
    const step = entry.step + 1;
    entry.step = step;
    const callId = `call-${entry.seq}`;
    entry.seq += 1;
    emit(id, { type: 'tool/call', seq: entry.events.length, data: { turn, step, callId, name, arguments: JSON.stringify(args) } });
    const exec = { agent, signal: entry.signal, callId, log: { turn, step } };
    let result;
    try {
      result = await definition.execute(args, exec);
    } catch (error) {
      emit(id, { type: 'tool/result', seq: entry.events.length, data: { turn, step, message: { toolCallId: callId, isError: true } } });
      throw error;
    }
    const star = pendingCommitFailures.get('*') ?? 0;
    const named = pendingCommitFailures.get(name) ?? 0;
    let commitFailed = false;
    if (star > 0) {
      commitFailed = true;
      pendingCommitFailures.set('*', star - 1);
    } else if (named > 0) {
      commitFailed = true;
      pendingCommitFailures.set(name, named - 1);
    }
    emit(id, { type: 'tool/result', seq: entry.events.length, data: {
      turn, step,
      message: commitFailed
        ? { toolCallId: callId, isError: true }
        : { toolCallId: callId, isError: false, content: definition.output.render(args, result) },
      ...(commitFailed || typeof definition.output.presentationMeta !== 'function'
        ? {}
        : { meta: definition.output.presentationMeta(args, result) }),
    } });
    return result;
  }

  return {
    ctx,
    root: rootPath,
    registered,
    globalDefinitions,
    restrictions,
    guards,
    disposers,
    asks,
    answerQueue,
    services,
    backend,
    agent: agentOf,
    call,
    turnEnd(id = 's1') {
      const entry = traceOf(id);
      emit(id, { type: 'turn/end', seq: entry.events.length, data: { turn: entry.turn } });
      entry.turn += 1;
      entry.step = 0;
      emit(id, { type: 'turn/start', seq: entry.events.length, data: { turn: entry.turn } });
    },
    answer(value) {
      answerQueue.push(value);
    },
    failNextCommit(name) {
      const key = name ?? '*';
      pendingCommitFailures.set(key, (pendingCommitFailures.get(key) ?? 0) + 1);
    },
    async dispose() {
      for (const disposer of [...disposers].reverse()) {
        try {
          disposer();
        } catch {
          // 清理错误不掩盖测试结果
        }
      }
      for (const handle of [...openDomains.values()]) {
        try {
          await handle.close();
        } catch {
          // 关闭失败忽略
        }
      }
      await rm(rootPath, { recursive: true, force: true });
    },
  };
}
