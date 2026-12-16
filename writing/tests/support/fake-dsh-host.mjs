/**
 * 测试用 DSH 宿主替身：按当前 Desktop 0.2.2-rc.5 的接口形状实现
 * `ctx.tools` / `ctx.fs` / `ctx.workingDirectory` / `ctx.userQuestions` / `ctx.sandboxPolicy`，
 * 让电脑版插件入口的注册、工具执行、作者问答与写入路径不依赖真实宿主即可验证。
 */

import { mkdir, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

function versionKey(absolute) {
  return absolute;
}

export function createFakeDshHost({ root }) {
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

  function versionOf(absolute) {
    return versions.get(versionKey(absolute)) ?? '0';
  }

  function bump(absolute) {
    const next = String(Number(versionOf(absolute)) + 1);
    versions.set(versionKey(absolute), next);
    return next;
  }

  function fsError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  const fsService = {
    async resolve(path, options = {}) {
      const absolute = resolve(options.cwd ?? rootPath, path);
      return { targetKey: absolute, displayPath: absolute };
    },
    async identityOf(relPath, options = {}) {
      const absolute = resolve(options.cwd ?? rootPath, relPath);
      let canonical = absolute;
      try {
        const { realpath } = await import('node:fs/promises');
        canonical = await realpath(absolute);
      } catch {
        try {
          const { realpath: realpathSync } = await import('node:fs/promises');
          const parent = dirname(absolute);
          canonical = `${await realpathSync(parent)}${sep}${absolute.slice(parent.length + 1)}`;
        } catch {
          canonical = absolute;
        }
      }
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
    get() {
      return rootPath;
    },
  };

  const sandboxPolicy = {
    resolve() {
      return undefined;
    },
  };

  const userQuestions = {
    async ask(request) {
      asks.push(request);
      const next = answerQueue.shift();
      if (next === undefined) {
        throw fsError('NO_PROVIDER', 'no user-questions answerer accepted the request');
      }
      if (next instanceof Error) throw next;
      const value = typeof next === 'function' ? await next(request) : next;
      const question = request.questions[0];
      return {
        answers: [{
          id: question.id,
          selected: [...(value.selected ?? [])],
          ...(value.custom === undefined ? {} : { custom: value.custom }),
        }],
      };
    },
  };

  const services = new Map([
    ['fs', fsService],
    ['workingDirectory', workingDirectory],
    ['sandboxPolicy', sandboxPolicy],
    ['userQuestions', userQuestions],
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
    exec(agent = { id: 'session-host-1', session: { id: 'session-host-1', header: { cwd: rootPath } } }) {
      return {
        callId: 'call-1',
        agent,
        signal: new AbortController().signal,
      };
    },
    dispose() {
      return rm(rootPath, { recursive: true, force: true });
    },
  };
}
