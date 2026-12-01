export * as git from 'isomorphic-git';
import { diffLines } from 'diff';
export const diff = { diffLines };
export { default as http } from 'isomorphic-git/http/node';
export { GitIndexManager } from 'isomorphic-git/managers';
export { FileSystem } from 'isomorphic-git/models';
