import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseAtlasPages, summarizeSkeleton, buildProjectEntry } from '../scripts/build-sa-reference-index.mjs';
const skeleton={skeleton:{spine:'4.3.26'},bones:[{name:'root'}],slots:[{name:'body',bone:'root'}],
 skins:[{name:'default',attachments:{body:{body:{type:'mesh',bones:[1,0,0,1],vertices:[0,0,1,1],triangles:[0,0,0]}}}}],
 ik:[{name:'leg'}],transform:[],path:[],physics:[],animations:{idle:{bones:{root:{rotate:[{time:0,angle:0},{time:1,angle:90}]}}}}};
test('atlas parser reads page names only from page headers',()=>{
 assert.deepEqual(parseAtlasPages('page.png\nsize: 128, 128\nformat: RGBA8888\n\nregion\n  rotate: false\nother.webp\nsize: 64, 64'),['page.png','other.webp']);
});
test('skeleton summary captures rig, constraints, attachments and clips',()=>{
 const x=summarizeSkeleton(skeleton);assert.equal(x.spineVersion,'4.3.26');assert.equal(x.boneCount,1);
 assert.equal(x.slotCount,1);assert.equal(x.ikConstraintCount,1);assert.equal(x.meshCount,1);
 assert.equal(x.weightedMeshCount,1);assert.deepEqual(x.animations,['idle']);assert.equal(x.keyframeCount,2);
});
test('reference entry never exports uploader identity and never assumes training rights',()=>{
 const files=['library_01/demo-2026-01-01T00-00-00-000Z/skeleton.json',
  'library_01/demo-2026-01-01T00-00-00-000Z/skeleton.atlas',
  'library_01/demo-2026-01-01T00-00-00-000Z/images/body.png',
  'library_01/demo-2026-01-01T00-00-00-000Z/preview.webm',
  'library_01/demo-2026-01-01T00-00-00-000Z/source-proof.json',
  'library_01/demo-2026-01-01T00-00-00-000Z/blockchain-anchor.json'];
 const values={
  [files[0]]:JSON.stringify(skeleton),[files[1]]:'images/body.png\nsize: 64, 64\nformat: RGBA8888',
  [files[4]]:JSON.stringify({title:'Demo character',uploadedAt:'2026-01-01T00:00:00.000Z',uploader:{anonymousAccountId:'secret-user'}})
 };
 const entry=buildProjectEntry({collection:'library_01',id:'demo-2026-01-01T00-00-00-000Z',
  files,commit:'a'.repeat(40),readFile:p=>values[p]||null});
 assert.equal(entry.title,'demo');assert.equal(entry.summary.boneCount,1);
 assert.equal(entry.projectCompleteness,'complete');assert.equal(entry.previewUrl.includes('preview.webm'),true);
 assert.equal(entry.rights.trainingEligible,false);assert.equal(entry.rights.sourceReuseAllowed,false);
 assert.equal(JSON.stringify(entry).includes('secret-user'),false);
});

test('reference index publisher commits only the generated index from a clean sparse tree',()=>{
 const workflow=fs.readFileSync(new URL('../.github/workflows/build-sa-reference-index.yml',import.meta.url),'utf8');
 assert.match(workflow,/git read-tree --empty/);
 assert.match(workflow,/git add --sparse -f sa-reference-index\.json/);
 assert.match(workflow,/git -c http\.version=HTTP\/1\.1 push --force/);
 assert.doesNotMatch(workflow,/git rm -rf \\./);
});


test('compact search index preserves animation lookup fields without exporting artwork paths or heavy preview metadata',async()=>{
 const {buildSearchIndex}=await import('../scripts/build-sa-reference-index.mjs');
 const source=buildProjectEntry({
  collection:'library_01',id:'demo-2026-01-01T00-00-00-000Z',
  files:['library_01/demo-2026-01-01T00-00-00-000Z/skeleton.json',
   'library_01/demo-2026-01-01T00-00-00-000Z/skeleton.atlas',
   'library_01/demo-2026-01-01T00-00-00-000Z/images/body.png'],
  commit:'a'.repeat(40),
  readFile:file=>file.endsWith('.json')?JSON.stringify(skeleton):'images/body.png\\nsize: 64, 64\\nformat: RGBA8888'
 });
 source.projectCompleteness='complete';
 const full={
  schema:'sa.reference-library-index',version:1,generatedAt:'2026-12-30T00:00:00Z',
  sourceRepository:'vladleopold/spine',sourceCommit:'a'.repeat(40),
  summary:{projectCount:1,skeletonProjectCount:1,completeProjectCount:1,previewProjectCount:0,animationClipCount:1},
  projects:[source]
 };
 const compact=buildSearchIndex(full);
 assert.equal(compact.schema,'sa.reference-library-search-index');
 assert.equal(compact.version,1);
 assert.equal(compact.projects[0].id,source.id);
 assert.deepEqual(compact.projects[0].summary.animations,['idle']);
 assert.equal(compact.projects[0].summary.boneCount,1);
 assert.equal(compact.projects[0].projectCompleteness,'complete');
 assert.equal('texturePaths' in compact.projects[0],false);
 assert.equal('skeletonPath' in compact.projects[0],false);
 assert.equal('atlasPath' in compact.projects[0],false);
 assert.equal(JSON.stringify(compact).length<2500,true);
});

test('reference index publisher commits both the full and compact generated indexes',()=>{
 const workflow=fs.readFileSync(new URL('../.github/workflows/build-sa-reference-index.yml',import.meta.url),'utf8');
 assert.match(workflow,/sa-reference-search-index\.json/);
 assert.match(workflow,/git add --sparse -f sa-reference-index\.json sa-reference-search-index\.json/);
});
