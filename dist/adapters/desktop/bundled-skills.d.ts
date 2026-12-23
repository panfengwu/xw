/** 一条随包 skill 的注册输入。 */
export interface BundledSkill {
    readonly name: string;
    readonly description: string;
    readonly content: string;
    readonly path: string;
    readonly resourceBase: {
        readonly kind: 'directory';
        readonly path: string;
    };
    readonly source: 'bundled';
    readonly provider: string;
}
/** `ctx.skills` 里本插件使用的最小注册面。 */
export interface BundledSkillsRegistry {
    register(skill: BundledSkill): () => void;
}
/** 找到模块所属包的根目录；不依赖进程 cwd，也不写死 dist 的层级。 */
export declare function packageRootOf(moduleUrl: string): string;
/** 列出包内全部 skills；发现嵌套或空目录时明确失败，不静默丢掉。 */
export declare function loadBundledSkills(moduleUrl?: string): readonly BundledSkill[];
/** 把随包 skills 注册进当前作用域的 skill 注册表；没有 skills 服务时保持可用。 */
export declare function registerBundledSkills(ctx: {
    readonly get: (name: string) => unknown;
    readonly effect?: (callback: () => (() => void) | undefined, label?: string) => void;
}, moduleUrl?: string): void;
