/**
 * 随包 skills 的加载器。
 *
 * DSH 的 skill 注册表接受运行时 skill（`ctx.skills.register`），因此安装后的包
 * 不需要让 `@deepseek-ai/dsh-skill-filesystem` 去猜一个进程 cwd 相对的目录。
 * 这里从本模块所在的包清单反查包根，再从包内 skills/<name>/SKILL.md 读取正文；
 * 打包解到任意临时目录后，路径都跟着包本身走。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const PACKAGE_NAME = '@local/dsh-writing';
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
/** 找到模块所属包的根目录；不依赖进程 cwd，也不写死 dist 的层级。 */
export function packageRootOf(moduleUrl) {
    let directory = dirname(fileURLToPath(moduleUrl));
    for (;;) {
        const manifest = join(directory, 'package.json');
        try {
            const value = JSON.parse(readFileSync(manifest, 'utf8'));
            if (value.name === PACKAGE_NAME)
                return directory;
        }
        catch {
            // 这个目录没有可读的 package.json，继续向上找。
        }
        const parent = dirname(directory);
        if (parent === directory)
            throw new Error(`找不到 ${PACKAGE_NAME} 的包根：${moduleUrl}`);
        directory = parent;
    }
}
/** 读取并校验一条 SKILL.md；frontmatter 只留在注册元数据里，不进入正文。 */
function readSkill(skillDirectory) {
    const path = join(skillDirectory, 'SKILL.md');
    const text = readFileSync(path, 'utf8').replace(/\r\n/gu, '\n');
    if (!text.startsWith('---\n'))
        throw new Error(`SKILL.md 缺少 frontmatter：${path}`);
    const end = text.indexOf('\n---\n', 4);
    if (end < 0)
        throw new Error(`SKILL.md frontmatter 未闭合：${path}`);
    const fields = new Map();
    for (const line of text.slice(4, end).split('\n')) {
        const match = /^([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line);
        if (match === null || match[1] === undefined || match[2] === undefined)
            continue;
        let value = match[2].trim();
        if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"'))
            || (value.startsWith("'") && value.endsWith("'"))))
            value = value.slice(1, -1);
        fields.set(match[1], value);
    }
    const name = fields.get('name');
    const description = fields.get('description');
    if (name === undefined || !SKILL_NAME.test(name) || name !== requireSkillDirectoryName(skillDirectory)) {
        throw new Error(`SKILL.md 名称无效或与目录不一致：${path}`);
    }
    if (description === undefined || description.length === 0)
        throw new Error(`SKILL.md 缺少 description：${path}`);
    const content = text.slice(end + 5).trim();
    if (content.length === 0)
        throw new Error(`SKILL.md 正文为空：${path}`);
    return {
        name,
        description,
        content,
        path,
        resourceBase: { kind: 'directory', path: skillDirectory },
        source: 'bundled',
        provider: PACKAGE_NAME,
    };
}
function requireSkillDirectoryName(skillDirectory) {
    const normalized = skillDirectory.endsWith(sep) ? skillDirectory.slice(0, -1) : skillDirectory;
    return normalized.slice(normalized.lastIndexOf(sep) + 1);
}
/** 列出包内全部 skills；发现嵌套或空目录时明确失败，不静默丢掉。 */
export function loadBundledSkills(moduleUrl = import.meta.url) {
    const root = join(packageRootOf(moduleUrl), 'skills');
    const entries = readdirSync(root, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name));
    const skills = [];
    for (const entry of entries) {
        if (!entry.isDirectory())
            continue;
        const directory = join(root, entry.name);
        if (!statSync(directory).isDirectory())
            continue;
        skills.push(readSkill(directory));
    }
    if (skills.length === 0)
        throw new Error(`包内没有可注册的 skills：${root}`);
    return skills;
}
/** 把随包 skills 注册进当前作用域的 skill 注册表；没有 skills 服务时保持可用。 */
export function registerBundledSkills(ctx, moduleUrl = import.meta.url) {
    const skills = ctx.get('skills');
    if (skills === undefined || typeof skills.register !== 'function')
        return;
    for (const skill of loadBundledSkills(moduleUrl)) {
        const register = () => skills.register(skill);
        if (typeof ctx.effect === 'function')
            ctx.effect(register, `writing-core:skill:${skill.name}`);
        else
            register();
    }
}
