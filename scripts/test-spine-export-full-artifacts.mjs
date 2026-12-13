import fs from 'node:fs';
import assert from 'node:assert/strict';

const workflow = fs.readFileSync('.github/workflows/spine-export-full.yml', 'utf8');

assert.match(workflow, /Collect alpha artifacts[\s\S]*?Upload alpha artifact/);
const alphaCollection = workflow.split('      - name: Collect alpha artifacts')[1]?.split('      - name: Upload alpha artifact')[0] || '';
assert.match(alphaCollection, /alpha\$\{suffix\}\.webm/);
assert.doesNotMatch(alphaCollection, /prores_ks|palettegen|pngseq|\.png\.zip|\.mov|\.gif/);

const commitStep = workflow.split('      - name: Commit and push atomically')[1] || '';
assert.match(commitStep, /webmAlpha/);
assert.doesNotMatch(commitStep, /movAlpha|gifAlpha|pngAlpha/);

console.log('PASS: full export stores compact alpha WebM renditions only');
