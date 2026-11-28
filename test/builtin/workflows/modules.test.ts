import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { workflows, skillPackages } from '../../../builtin/workflows/definitions.js';
import { workspacePages } from '../../../builtin/ui/workspace-navigation.js';

test('each built-in workflow has a registered view, a scoped theme and one enable setting', async () => {
  const result = await build({ entryPoints: [new URL('../../../builtin/workflows/modules/index.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', loader: { '.css': 'text' } });
  const module = { exports: {} as { workflowModules: Record<string, { Component: unknown; stylesheet: string }> } };
  runInNewContext(`(function(require,module,exports){${result.outputFiles[0].text}\n})`, {})(createRequire(import.meta.url), module, module.exports);
  assert.deepEqual(Object.keys(module.exports.workflowModules).sort(), workflows.map(workflow => workflow.id).sort());
  for (const workflow of workflows) {
    const view = module.exports.workflowModules[workflow.id];
    assert.equal(typeof view.Component, 'function', workflow.id);
    assert.ok(view.stylesheet.includes(`.sc-flows[data-page=${workflow.id}]`), workflow.id);
    assert.equal(skillPackages[workflow.id], workflow.setting);
    assert.deepEqual(workspacePages([workflow.id], false).map(page => page.view), [workflow.view, 'super-code-skills']);
    assert.equal(workflow.description.length, 2);
    assert.ok(workflow.description.every(value => value.trim().length > 0));
  }
  assert.equal('oil-ui' in module.exports.workflowModules, false);
});
