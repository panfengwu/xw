import type { StageScene } from '../domain/actor-stage.js';
import type { RelationshipCharacterView } from './writing-service.js';
/** 只接收已核实、按本人经历时间正序排列的角色视图，不读取作者记录或猜测台词中的人名。 */
export declare function selectActorRelationships(rows: readonly RelationshipCharacterView[], scene: StageScene, actor: string, limit: number): readonly RelationshipCharacterView[];
