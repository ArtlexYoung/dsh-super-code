import { filesUnder } from './identity.mjs';

const dependencies = {
  architecture: { paths: ['src/'], reason: 'All source imports and runtime cycles' },
  types: { paths: ['src/', 'tsconfig.json', 'package.json', 'package-lock.json'], reason: 'The TypeScript project and dependency declarations' },
  'skills-pstack': { paths: ['builtin/skills/pstack/', 'scripts/skills/pstack/', 'package.json', 'package-lock.json'], reason: 'Vendored source, conversion overrides and compiler dependencies' },
  'skills-catalog': { paths: ['builtin/skills/', 'builtin/workflows/', 'scripts/skills/', 'package.json', 'package-lock.json'], reason: 'Catalog metadata and Skill frontmatter' },
  'skills-resources': { paths: ['builtin/skills/', 'scripts/skills/', 'package.json', 'package-lock.json'], reason: 'All distributed resource bytes, modes and exclusion rules' },
  'fast-tests': {
    paths: ['src/', 'client/', 'builtin/', 'runtime/', 'presets/', 'locales/', 'scripts/', 'test/core/', 'test/validation-root.ts', 'package.json', 'package-lock.json', 'tsconfig.json', 'cordis.patch.yml'],
    reason: 'Core tests, shared fixtures and all product code/resources; audited core tests do not consume documentation or other test suites',
  },
  'storage-tests': { paths: ['runtime/storage/'], reason: 'Python staging tool, tests and copied runtime templates' },
};

export function checkDependencies(check) {
  return {
    ...(dependencies[check.id] ?? { paths: ['*'], reason: 'Dynamic inputs have not been isolated; retain the complete inventory' }),
    execution: ['scripts/checks/'],
    prerequisites: [...(check.build ? ['build'] : []), ...(check.candidate ? ['candidate'] : [])],
    reuse: check.candidate ? 'always-run' : 'matching-inputs-and-evidence',
  };
}

export const checkCatalog = [
  { id: 'architecture', modes: ['fast', 'full'], command: ['node', 'scripts/checks/architecture.mjs'] },
  { id: 'types', modes: ['fast', 'full'], command: ['typescript', 'bin/tsc', '-p', 'tsconfig.json', '--noEmit'] },
  { id: 'skills-pstack', modes: ['fast', 'full'], command: ['node', 'scripts/skills/pstack/convert.mjs', '--check'] },
  { id: 'skills-catalog', modes: ['fast', 'full'], command: ['node', 'scripts/skills/catalog.mjs', '--check'] },
  { id: 'skills-resources', modes: ['fast', 'full'], command: ['node', 'scripts/skills/resources.mjs', '--check'] },
  { id: 'fast-tests', modes: ['fast'], suite: 'fast' },
  { id: 'source-tests', modes: ['full'], suite: 'source', build: true },
  { id: 'script-tests', modes: ['fast', 'full'], suite: 'scripts' },
  { id: 'storage-tests', modes: ['full'], command: ['python', 'runtime/storage/test_stage_evaluation_storage.py'] },
  { id: 'package-tests', modes: ['package', 'full'], suite: 'package', candidate: true },
  { id: 'browser-tests', modes: ['browser'], suite: 'browser', build: true },
];

export async function discoverTests(root) {
  const files = await filesUnder(root, 'test');
  const runtime = await filesUnder(root, 'runtime');
  const suites = {
    source: files.filter(path => path.endsWith('.test.ts') && !path.startsWith('test/package/')),
    fast: files.filter(path => path.startsWith('test/core/') && path.endsWith('.test.ts')),
    package: files.filter(path => path.startsWith('test/package/') && path.endsWith('.test.ts')),
    scripts: [...files, ...runtime].filter(path => /\.test\.(?:mjs|js)$/.test(path)),
    browser: files.filter(path => path.endsWith('.browser.mjs')),
    python: runtime.filter(path => /(?:^|\/)test_[^/]+\.py$/.test(path)),
  };
  return suites;
}
