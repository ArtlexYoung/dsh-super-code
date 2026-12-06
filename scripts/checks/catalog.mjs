import { filesUnder } from './identity.mjs';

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
