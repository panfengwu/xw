import { stageSceneSight } from '../domain/actor-stage.js';
/** 只接收已核实、按本人经历时间正序排列的角色视图，不读取作者记录或猜测台词中的人名。 */
export function selectActorRelationships(rows, scene, actor, limit) {
    const present = new Set(scene.participants
        .filter(p => p.holder !== actor && stageSceneSight(scene, p.holder, actor))
        .map(p => p.holder));
    const newest = [...rows].reverse();
    const perPerson = new Map();
    const perAspect = new Map();
    const firstOwn = new Map();
    for (const row of newest) {
        const person = row.direction === 'self' ? row.target : row.holder;
        if (!present.has(person))
            continue;
        if (!perPerson.has(person))
            perPerson.set(person, row);
        // 自己分方面；反向只知感知片段，不能用对方的私有标签左右取舍。
        const key = `${row.direction === 'self' ? row.aspect : 'incoming'}:${person}`;
        if (!perAspect.has(key))
            perAspect.set(key, row);
        if (row.direction === 'self')
            firstOwn.set(person, row);
    }
    // 每个可见对象先保一条，再保各方面近变。还有余量才留早年的自身缘由、按近期补足。
    const chosen = new Set();
    for (const group of [perPerson.values(), perAspect.values(), firstOwn.values(), newest]) {
        for (const row of group) {
            if (chosen.size === limit)
                break;
            chosen.add(row);
        }
    }
    return rows.filter(row => chosen.has(row));
}
