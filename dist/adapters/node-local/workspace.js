/**
 * Node 本地文件工作区适配器：离线夹具、离线端到端测试与将来无宿主运行的实现。
 *
 * DSH 电脑版插件不使用这一实现（它必须走 ctx.fs 的沙箱与包含关系）；两者实现同一个
 * `WorkspacePort`，业务规则完全在上面的应用层。
 */
import { createHash } from 'node:crypto';
import { mkdir, open, readdir, readFile, realpath, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
/** 本地工作区根目录内的一个工作区。 */
export class NodeFsWorkspace {
    rootDisplay;
    root;
    constructor(root) {
        this.root = resolve(root);
        this.rootDisplay = this.root;
    }
    toAbsolute(relPath) {
        const absolute = resolve(this.root, ...relPath.split('/'));
        if (absolute !== this.root && !absolute.startsWith(`${this.root}${sep}`)) {
            throw new Error(`路径越出工作区：${relPath}`);
        }
        return absolute;
    }
    async versionOf(absolute) {
        try {
            const info = await stat(absolute);
            return `${String(info.mtimeMs)}:${String(info.size)}:${String(info.ino)}`;
        }
        catch {
            return undefined;
        }
    }
    /** 规范化文件身份：真实路径（符号链接已解析），Windows 下大小写折叠。 */
    async identityOf(relPath) {
        try {
            const absolute = this.toAbsolute(relPath);
            let canonical = absolute;
            try {
                canonical = await realpath(absolute);
            }
            catch {
                const parent = dirname(absolute);
                let parentCanonical;
                try {
                    parentCanonical = await realpath(parent);
                }
                catch {
                    parentCanonical = parent;
                }
                canonical = join(parentCanonical, absolute.slice(parent.length + 1));
            }
            const normalized = canonical.replace(/\\/gu, '/');
            const identity = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
            return { ok: true, identity, canonicalPath: normalized };
        }
        catch (error) {
            return { ok: false, code: 'io', message: String(error) };
        }
    }
    async readText(relPath) {
        try {
            const absolute = this.toAbsolute(relPath);
            const info = await stat(absolute);
            if (!info.isFile())
                return { ok: false, code: 'not_a_file', message: `${relPath} 不是普通文件` };
            const text = await readFile(absolute, 'utf8');
            return { ok: true, text, version: `${String(info.mtimeMs)}:${String(info.size)}:${String(info.ino)}` };
        }
        catch (error) {
            const code = error.code;
            if (code === 'ENOENT')
                return { ok: false, code: 'not_found', message: `${relPath} 不存在` };
            if (code === 'EISDIR')
                return { ok: false, code: 'not_a_file', message: `${relPath} 是目录` };
            return { ok: false, code: 'io', message: String(error) };
        }
    }
    async stat(relPath) {
        try {
            const absolute = this.toAbsolute(relPath);
            const info = await stat(absolute);
            const kind = info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other';
            return { ok: true, exists: true, kind, version: `${String(info.mtimeMs)}:${String(info.size)}:${String(info.ino)}` };
        }
        catch (error) {
            const code = error.code;
            if (code === 'ENOENT')
                return { ok: true, exists: false };
            return { ok: false, code: 'io', message: String(error) };
        }
    }
    async list(relDir) {
        try {
            const absolute = this.toAbsolute(relDir);
            const entries = await readdir(absolute, { withFileTypes: true });
            // 空串与 `.` 都表示工作区根：根目录条目就是 `name`，不能再拼成 `/name`。
            const atRoot = relDir === '.' || relDir === '';
            const mapped = entries
                .sort((left, right) => left.name.localeCompare(right.name))
                .map(entry => {
                const kind = entry.isFile() ? 'file' : entry.isDirectory() ? 'directory' : 'other';
                return {
                    name: entry.name,
                    relPath: atRoot ? entry.name : `${relDir}/${entry.name}`,
                    kind,
                };
            });
            return { ok: true, entries: mapped };
        }
        catch (error) {
            const code = error.code;
            if (code === 'ENOENT')
                return { ok: false, code: 'not_found', message: `${relDir} 不存在` };
            if (code === 'ENOTDIR')
                return { ok: false, code: 'not_a_directory', message: `${relDir} 不是目录` };
            return { ok: false, code: 'io', message: String(error) };
        }
    }
    async createFile(relPath, text) {
        const absolute = this.toAbsolute(relPath);
        try {
            await mkdir(dirname(absolute), { recursive: true });
        }
        catch (error) {
            return { ok: false, code: 'io', message: String(error) };
        }
        let handle;
        try {
            handle = await open(absolute, 'wx');
            await handle.writeFile(text, 'utf8');
            await handle.sync();
            await handle.close();
            handle = undefined;
            const createdVersion = await this.versionOf(absolute);
            return createdVersion === undefined ? { ok: true } : { ok: true, version: createdVersion };
        }
        catch (error) {
            if (handle !== undefined)
                await handle.close().catch(() => undefined);
            const code = error.code;
            if (code === 'EEXIST')
                return { ok: false, code: 'already_exists', message: `${relPath} 已存在` };
            return { ok: false, code: 'io', message: String(error) };
        }
    }
    async replaceFile(relPath, text, expectedVersion) {
        const absolute = this.toAbsolute(relPath);
        try {
            if (expectedVersion !== undefined) {
                const current = await this.versionOf(absolute);
                if (current !== expectedVersion) {
                    return { ok: false, code: 'stale', message: `${relPath} 已被其他写入改动` };
                }
            }
            await mkdir(dirname(absolute), { recursive: true });
            const temporary = `${absolute}.dsh-tmp-${String(process.pid)}-${String(Date.now())}`;
            const handle = await open(temporary, 'wx');
            try {
                await handle.writeFile(text, 'utf8');
                await handle.sync();
            }
            finally {
                await handle.close();
            }
            await rename(temporary, absolute);
            const replacedVersion = await this.versionOf(absolute);
            return replacedVersion === undefined ? { ok: true } : { ok: true, version: replacedVersion };
        }
        catch (error) {
            return { ok: false, code: 'io', message: String(error) };
        }
    }
    async deleteFile(relPath) {
        try {
            await unlink(this.toAbsolute(relPath));
            return { ok: true };
        }
        catch (error) {
            const code = error.code;
            // 回滚删除：目标已不存在同样视为回滚完成。
            if (code === 'ENOENT')
                return { ok: true };
            return { ok: false, code: 'io', message: String(error) };
        }
    }
}
/**
 * 创建 Node 本地端口组合。
 * @param options 工作区根与可选的时钟/id 覆盖。
 * @returns 可直接交给 `WritingService` 的端口。
 */
export function createNodeLocalBackend(options) {
    let counter = options.idSeed ?? 0;
    return {
        workspace: new NodeFsWorkspace(options.root),
        hasher: {
            async sha256(text) {
                return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
            },
        },
        clock: {
            nowIso() {
                return options.now?.() ?? new Date().toISOString();
            },
        },
        ids: {
            next(prefix) {
                counter += 1;
                return `${prefix}-${String(counter)}`;
            },
        },
    };
}
/** 工作区内的绝对路径（测试与诊断用）。 */
export function absoluteIn(root, relPath) {
    return join(resolve(root), ...relPath.split('/'));
}
