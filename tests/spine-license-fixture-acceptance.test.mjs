import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateSpineExport } from '../scripts/spine-license-fixture-acceptance.mjs';

test('accepts a real 4.3 skeleton, atlas and packed texture page', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-fixture-acceptance-'));
  try {
    fs.writeFileSync(path.join(root, 'spineboy.json'), JSON.stringify({
      skeleton: { spine: '4.3.26' },
      animations: { run: {}, idle: {} },
    }));
    fs.writeFileSync(path.join(root, 'spineboy.atlas'), 'page.png\nsize: 64,64\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n');
    fs.writeFileSync(path.join(root, 'page.png'), Buffer.from([137,80,78,71,13,10,26,10]));
    const report = validateSpineExport(root);
    assert.equal(report.spineVersion, '4.3.26');
    assert.deepEqual(report.animations, ['run', 'idle']);
    assert.deepEqual(report.texturePages, ['page.png']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects exports without a Spine 4.3 skeleton', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-fixture-invalid-'));
  try {
    fs.writeFileSync(path.join(root, 'skeleton.json'), JSON.stringify({
      skeleton: { spine: '4.2.00' }, animations: { run: {} },
    }));
    fs.writeFileSync(path.join(root, 'skeleton.atlas'), 'page.png\nsize: 1,1\n');
    fs.writeFileSync(path.join(root, 'page.png'), 'png');
    assert.throws(() => validateSpineExport(root), /Spine 4\.3/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects exports without animation data or packed texture pages', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-fixture-incomplete-'));
  try {
    fs.writeFileSync(path.join(root, 'skeleton.json'), JSON.stringify({
      skeleton: { spine: '4.3.26' }, animations: {},
    }));
    fs.writeFileSync(path.join(root, 'skeleton.atlas'), 'page.png\nsize: 1,1\n');
    assert.throws(() => validateSpineExport(root), /animation/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('rejects a packed texture page with an invalid image signature', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-fixture-invalid-texture-'));
  try {
    fs.writeFileSync(path.join(root, 'skeleton.json'), JSON.stringify({
      skeleton: { spine: '4.3.26' }, animations: { idle: {} },
    }));
    fs.writeFileSync(path.join(root, 'skeleton.atlas'), 'page.png\\nsize: 1,1\\n');
    fs.writeFileSync(path.join(root, 'page.png'), Buffer.from('not-a-png'));
    assert.throws(() => validateSpineExport(root), /invalid image signature/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('workflow exposes a separate repository-dispatch fixture route without production writes', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/spine-link-project-export.yml', import.meta.url), 'utf8');
  assert.match(workflow, /spine-license-fixture-acceptance/);
  const match = workflow.match(/  licensed_fixture_acceptance:([\s\S]*?)(?=\n  [a-z_]+:|$)/);
  const job = match?.[1] || '';
  assert.match(job, /id-token:\s*write/);
  assert.match(job, /contents:\s*read/);
  assert.doesNotMatch(job, /contents:\s*write|SPINE_UPLOAD_PATH|spine-link-project-cloud-export/);
  assert.match(job, /spine-license-fixture-acceptance\.mjs/);
  assert.match(job, /Deactivate licensed Spine Editor/);
  assert.match(job, /25f3ffa397a126df957a0b50b5648f6f50831a41/);
  assert.ok(job.includes('git ls-tree -r --name-only FETCH_HEAD -- examples/spineboy/images'));
  assert.match(job, /PNG_BASE64=/);
  assert.doesNotMatch(job, /git clone --depth 1 --branch 4\\.3/);
});
