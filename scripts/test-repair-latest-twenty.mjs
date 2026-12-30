#!/usr/bin/env node
// Pure fixture test: no network, proprietary sources, ffmpeg or content uploads.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {previewSourceFingerprint} from './repair-manifest-guard.mjs';
const script=fileURLToPath(new URL('./repair-latest-twenty-previews.mjs',import.meta.url));
const repairSource=fs.readFileSync(script,'utf8');
const liveVerifySource=fs.readFileSync(new URL('./verify-latest-twenty-live.mjs',import.meta.url),'utf8');
assert.ok(liveVerifySource.includes('UNSUPPORTED_SPINE_3_7_BINARY_SKELETON'),
  'known unsupported Spine 3.7 binary sources must remain blocked, not fail the production gate');
assert.ok(liveVerifySource.includes("'blocked-deterministic-capture'"),
  'blank deterministic WebM captures must remain a verified blocker, not a production audit failure');
const workflowSource=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../.github/workflows/repair-latest-twenty-previews.yml'),'utf8');
const referenceIndexWorkflowSource=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../.github/workflows/build-sa-reference-index.yml'),'utf8');
assert.match(referenceIndexWorkflowSource,/\.github\/workflows\/repair-latest-twenty-previews\.yml/,
  'the index builder must bootstrap on changes to the publishing workflow');
assert.match(workflowSource,/actions:\s*write/,
  'the publisher needs Actions write permission to dispatch the index builder');
assert.match(workflowSource,/if: steps\.publish\.outputs\.changed == 'true'/,
  'the index builder runs only when a library shard was actually published');
assert.match(workflowSource,/actions\/workflows\/build-sa-reference-index\.yml\/dispatches/,
  'a GITHUB_TOKEN push must explicitly dispatch the Reference Library rebuild');
assert.match(workflowSource,/echo "changed=false" >> "\$GITHUB_OUTPUT"/,
  'no-op batches must not trigger an unnecessary index rebuild');
assert.match(workflowSource,/echo "changed=true" >> "\$GITHUB_OUTPUT"/,
  'successful shard publication must signal the rebuild step');
const singleWorkflowSource=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../.github/workflows/spine-export-webm.yml'),'utf8');
const exportAllWorkflowSource=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../.github/workflows/spine-export-all.yml'),'utf8');
const exportFullWorkflowSource=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../.github/workflows/spine-export-full.yml'),'utf8');
const lastTenWorkflowSource=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../.github/workflows/repair-last-ten-previews.yml'),'utf8');
const reportedWorkflowSource=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../.github/workflows/repair-reported-previews.yml'),'utf8');
const syntheticRenderWorkflowSource=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../.github/workflows/synthetic-webm-render-gate.yml'),'utf8');
const publicRunner='runs-on: ubuntu-24.04';
function jobUsesPublicRunner(source,jobName){
  const marker=`  ${jobName}:\n`;
  const start=source.indexOf(marker);
  if(start<0)return false;
  const next=/\n  [A-Za-z0-9_-]+:\n/g;
  next.lastIndex=start+marker.length;
  const match=next.exec(source);
  const block=source.slice(start,match?match.index:source.length);
  return block.includes(publicRunner) && !block.includes('self-hosted');
}
assert.ok(!repairSource.includes('record.defaultAnimation=animation'),
  'publishing a preview must never rewrite the source index default animation');
assert.match(repairSource,/const sourcePaths=latest\.map\(entry=>[\s\S]*?normalizedPreviewPath\(entry\.basePath,entry\.previewPath,entry\.id\)/,
  'production inventory hydrates every selected source directory before inspecting source completeness');
assert.ok(!repairSource.includes('const sourcePaths=latest.filter(entry=>'),
  'optional legacy index.files metadata must not hide existing source bundles from sparse checkout');
const liveAudit=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'verify-latest-twenty-live.mjs'),'utf8');
assert.doesNotMatch(liveAudit,/async function exactMediaFilesExist/,
  'production verification must not assume all six media assets are stored in the preview root; animation previews are nested');
assert.doesNotMatch(liveAudit,/if\(!await exactMediaFilesExist\(work\)\)/,
  'the root-only GitHub Contents listing must not reject valid nested animation media before byte verification');
assert.match(liveAudit,/checkMedia\(record\[key\],type,prefix\)/,
  'each exact public media URL must be verified by fetching and validating its actual bytes');

assert.match(liveAudit,/publishedSha=String\(process\.env\.PUBLISHED_SHA\|\|''\)/);
assert.match(liveAudit,/raw\.githubusercontent\.com\/['"]\+repo\+['"]\/['"]\+publishedSha/);
assert.match(workflowSource,/published_sha: \$\{\{ steps\.publish\.outputs\.published_sha \}\}/);
assert.match(workflowSource,/PUBLISHED_SHA: \$\{\{ needs\.publish\.outputs\.published_sha \}\}/);
assert.match(workflowSource,/echo "published_sha=\$\(git rev-parse HEAD\)" >> "\$GITHUB_OUTPUT"/);
assert.match(liveAudit,/const expectedBlockedAnimation=String\(work\.animation\|\|record\.defaultAnimation\|\|''\)/);
assert.match(liveAudit,/const blockedAnimationMatches=expectedBlockedAnimation==='__SPINE_AUTO__'[\s\S]*?Boolean\(String\(record\.previewBlockedAnimation\|\|''\)\.trim\(\)\)/);
assert.match(liveAudit,/blockedAnimationMatches[\s\S]*?previewBlockedSourceFingerprint===work\.sourceFingerprint/);
assert.match(liveAudit,/renderableCandidates=snapshot\.filter\(work=>work\.ready===true\)\.length/);
assert.match(liveAudit,/let ready=0,blocked=0,failed=0,verifiedMedia=0,verifiedPages=0,mutatedSource=0,claimedReady=0/);
  assert.match(liveAudit,/verifiedPages!==claimedReady/);
assert.match(liveAudit,/const expectedMedia=claimedReady\*fields\.length/);
assert.match(liveAudit,/expectedMedia,pagesVerified:verifiedPages,pageAudit,mutatedSource/,
  'public page failures must be emitted as explicit aggregate diagnostic classes');
assert.match(liveAudit,/if\(mutatedSource\|\|verifiedMedia!==expectedMedia\|\|verifiedPages!==claimedReady\|\|ready\+blocked\+failed!==snapshot\.length\)process\.exitCode=1/,
  'every ready media set and its published page must be independently verified without halting later archive offsets');
assert.ok(!liveAudit.includes('if(failed||blocked||ready!==snapshot.length'),
  'a source-blocked record must not prevent later batches from being repaired');
const blockedAnimationMatches=(expected,actual)=>expected==='__SPINE_AUTO__'?Boolean(String(actual||'').trim()):actual===expected;
assert.equal(blockedAnimationMatches('__SPINE_AUTO__','Idle'),true,
  'automatic selection may record the actual resolved track name');
assert.equal(blockedAnimationMatches('__SPINE_AUTO__',''),false,
  'automatic selection still requires a recorded blocked track');
assert.equal(blockedAnimationMatches('Walk','Walk'),true);
assert.equal(blockedAnimationMatches('Walk','Idle'),false);
assert.ok(!repairSource.includes('record.animations=meta.animations'),
  'publishing a preview must never rewrite source animation names');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'spine-latest20-'));
try{
  const shard=path.join(root,'library_02');fs.mkdirSync(shard,{recursive:true});
  const records=Array.from({length:24},(_,i)=>{
    const id='fixture-'+String(i).padStart(2,'0');
    const date=new Date(Date.UTC(2026,10,17,0,i,0)).toISOString();
    return {id,uploadedAt:date,previewPath:'library_02/'+id,
      webmStatus:'failed',defaultAnimation:i===22?undefined:'idle',animations:['Idle','Walk'],
      files:['test.json','test.atlas','test.png']};
  });
  // These historical records have no explicit default. Their source-declared
  // animation names are used only for preview rendering, never written back.
  records[23].id='Spine-animation-2026-11-17T18-44-12-762Z';
  records[23].previewPath='library_02/'+records[23].id;
  records[23].defaultAnimation=undefined;
  records[22].id='Spine-animation-2026-11-17T18-45-14-132Z';
  records[22].previewPath='library_02/'+records[22].id;
  records[22].defaultAnimation=undefined;
  // Legacy indexes may store only an ID; it is normalized to the collection path.
  records[4].previewPath=records[4].id;
  // Binary-only Spine 3.7 source: Player 3.7 requires a same-work JSON sibling.
  records[18].skeleton='hero.skel';
  records[18].atlas='hero.atlas';
  records[18].files=['hero.skel','hero.atlas','hero.png'];
  const versionString=value=>Buffer.concat([Buffer.from([value.length+1]),Buffer.from(value)]);
  const legacy37=Buffer.concat([versionString('legacy-hash'),versionString('3.7.93'),Buffer.alloc(32)]);
  const supportedBinary42=Buffer.concat([versionString('fixture-hash'),versionString('4.2.34'),Buffer.alloc(32)]);
  const legacyDirectory=path.join(root,'library_02','fixture-18');
  fs.mkdirSync(legacyDirectory,{recursive:true});
  fs.writeFileSync(path.join(legacyDirectory,'hero.skel'),legacy37);
  fs.writeFileSync(path.join(legacyDirectory,'hero.atlas'),'hero.png\nsize: 1,1\nformat: RGBA8888\n');
  fs.writeFileSync(path.join(legacyDirectory,'hero.png'),Buffer.alloc(24));
  records[21].files=['test.skel'];
  const blockedRecord=records[19];
  blockedRecord.webmStatus='blocked-invisible-default-skin';
  blockedRecord.previewBlockedAnimation=blockedRecord.defaultAnimation;
  blockedRecord.previewBlockedSourceFingerprint=previewSourceFingerprint(blockedRecord);
  blockedRecord.previewBlockedRendererRevision='visibility-contrast-v2';
  blockedRecord.previewBlockedSkin='';
  records[20].defaultAnimation=' Walk ';
  records[4].webmStatus='ready';
  records[4].previewStatus='failed';
  records[4].webmPreview='https://example.test/preview.webm';
  records[4].webpPoster='https://example.test/preview.webp';
  records[4].previewFrameCount=12;
  records[4].previewDuration=2;
  // A previously accepted preview whose status was metadata-blocked can be
  // restored without rerendering only when the exact selected track and media
  // set remain present; the production job additionally verifies bytes/motion.
  records[5].webmStatus='blocked-missing-animation-selection';
  records[5].previewStatus='blocked';
  records[5].previewAnimation='Idle';
  records[5].allAnimationPreviews={Idle:{webmPreview:'https://example.test/preview.webm'}};
  records[5].webmPreview='https://example.test/preview.webm';
  records[5].webpPoster='https://example.test/preview.webp';
  records[5].previewFrameCount=120;
  records[5].previewDuration=2;
  records[5].previewFps=60;
  // A ready-looking legacy preview at 15fps must be regenerated after the
  // renderer contract changes to 60fps, even if it has enough frames/motion.
  records[8].webmStatus='ready';
  records[8].previewStatus='ready';
  records[8].previewAnimation='Idle';
  records[8].allAnimationPreviews={Idle:{webmPreview:'https://example.test/preview.webm',
    webpPoster:'https://example.test/preview.webp'}};
  records[8].webmPreview='https://example.test/preview.webm';
  records[8].webpPoster='https://example.test/preview.webp';
  records[8].previewFrameCount=30;
  records[8].previewDuration=2;
  records[8].previewFps=15;
  // A failed frame-zero poster refresh must force a fresh render even when
  // the previous WebM/metadata set still passes the lightweight reuse check.
  records[6].webmStatus='failed';
  records[6].previewStatus='failed';
  records[6].previewAnimation='Idle';
  records[6].allAnimationPreviews={Idle:{webmPreview:'https://example.test/preview.webm',
    webpPoster:'https://example.test/preview.webp'}};
  records[6].webmPreview='https://example.test/preview.webm';
  records[6].webpPoster='https://example.test/preview.webp';
  records[6].previewFrameCount=12;
  records[6].previewDuration=2;
  records[6].previewError='Existing WebM could not produce its exact first-frame WebP poster';
  records.push({id:'synthetic-hidden',uploadedAt:'2026-11-19T06:00:00Z',
    previewPath:'library_02/synthetic-hidden',testOnly:true,hiddenFromPublicLibrary:true,
    files:['test.skel','test.atlas','test.png']});
  // Add older entries so the same fixture proves the configurable 50-item window
  // without changing which records belong to the default newest-20 window.
  for(let i=0;i<36;i++){
    const id='older-fixture-'+String(i).padStart(2,'0');
    records.push({id,uploadedAt:new Date(Date.UTC(2026,10,16,0,i,0)).toISOString(),
      previewPath:'library_02/'+id,webmStatus:'failed',
      ...(i===35?{}:{defaultAnimation:'idle'}),
      // Use a valid JSON skeleton for ordinary older fixtures. Keep only the
      // final record binary-only to exercise runtime-deferred animation choice.
      files:i===35?['test.skel','test.atlas','test.png']:['test.json','test.atlas','test.png']});
  }
  // Materialize source triads for every fixture. The production inventory
  // now inspects real files rather than trusting index.files alone.
  const pngHeader=Buffer.alloc(24);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(pngHeader,0);
  pngHeader.writeUInt32BE(1,16);
  pngHeader.writeUInt32BE(1,20);
  for(const record of records){
    const directory=path.join(root,'library_02',record.id);
    fs.mkdirSync(directory,{recursive:true});
    const names=Array.isArray(record.files)?record.files:[];
    const skeleton=names.find(name=>/\.(json|skel)$/i.test(name));
    const atlas=names.find(name=>/\.atlas(?:\.txt|\.docx)?$/i.test(name));
    const texture=names.find(name=>/\.(png|jpe?g|webp|dds)$/i.test(name));
    if(skeleton){
      const target=path.join(directory,skeleton);
      if(!fs.existsSync(target)){
        if(/\.json$/i.test(skeleton)){
          fs.writeFileSync(target,JSON.stringify({skeleton:{spine:'4.2'},bones:[{name:'root'}],
            animations:{Idle:{bones:{root:{translate:[{time:0,x:0,y:0},{time:1,x:1,y:0}]}}}}}));
        }else fs.writeFileSync(target,supportedBinary42);
      }
    }
    if(atlas&&!fs.existsSync(path.join(directory,atlas))){
      fs.writeFileSync(path.join(directory,atlas),texture
        ?texture+'\nsize: 1,1\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n'
        :'');
    }
    if(texture&&!fs.existsSync(path.join(directory,texture)))fs.writeFileSync(path.join(directory,texture),pngHeader);
  }
  fs.writeFileSync(path.join(shard,'index.json'),JSON.stringify(records));
  const result=spawnSync(process.execPath,[script,'matrix'],{
    cwd:root,encoding:'utf8',env:{...process.env,SPINE_REPAIR_INDEX_ONLY:'1',
      SPINE_REPAIR_SKIP_LIVE:'1',SPINE_REPAIR_LIMIT:'20',SPINE_REPAIR_OFFSET:'0'}});
  assert.equal(result.status,0,result.stderr);
  const output=Object.fromEntries(result.stdout.split('\n').filter(x=>x.includes('='))
    .map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)]));
  const all=JSON.parse(fs.readFileSync(path.join(root,'repair-manifest.json'),'utf8'));
  const matrix=JSON.parse(output.matrix);
  assert.equal(all.length,20);
  if(matrix.length!==17)console.log('FIXTURE_MATRIX_DIAGNOSTICS='+JSON.stringify(all.map(x=>({id:x.id,ready:x.ready,needsRender:x.needsRender,posterRefreshFailed:x.posterRefreshFailed,blockedReason:x.blockedReason,animation:x.animation}))));
  assert.equal(matrix.length,17,
    'only source-complete, supported fixtures with a renderable preview should enter the render matrix');
  assert.equal(Number(output.renderCount),17);
  assert.ok(all.every(x=>x.id!=='synthetic-hidden'));
  assert.equal(all[0].id,'Spine-animation-2026-11-17T18-44-12-762Z');
  assert.equal(all[1].id,'Spine-animation-2026-11-17T18-45-14-132Z');
  assert.equal(all[19].id,'fixture-04');
  assert.equal(all[19].previewPath,'library_02/fixture-04',
    'legacy ID-only previewPath values must be normalized to their source collection');
  assert.equal(all[19].needsRender,true,'a failed preview status must force rerender even when old WebM metadata exists');
  for(const id of [
    'Spine-animation-2026-11-17T18-44-12-762Z',
    'Spine-animation-2026-11-17T18-45-14-132Z',
  ]){
    const item=all.find(x=>x.id===id);
    assert.ok(item);
    assert.match(item.animation,/^idle$/i,'missing default should use the source-declared Idle track');
    assert.equal(item.ready,true);
    assert.equal(item.needsRender,true);
    assert.equal(item.blockedReason,'');
    assert.ok(matrix.some(x=>x.id===id),'source-declared animation fallback should enter render matrix');
  }
  assert.equal(all[2].ready,false);
  assert.equal(all[2].needsRender,false);
  assert.equal(all[2].blockedReason,'MISSING_SOURCE_TRIAD');
  const legacyBinary=all.find(x=>x.id==='fixture-18');
  assert.equal(legacyBinary.ready,false);
  assert.equal(legacyBinary.needsRender,false);
  assert.equal(legacyBinary.blockedReason,'UNSUPPORTED_SPINE_3_7_BINARY_SKELETON',
    'Spine 3.7 binary-only source is blocked until a same-work JSON export is available');
  assert.ok(!matrix.some(x=>x.id==='fixture-18'),'unsupported Spine 3.7 binary must not enter the render matrix');
  assert.ok(all.slice(3).filter(x=>!['fixture-19','fixture-18','fixture-05'].includes(x.id)).every(x=>x.ready&&x.needsRender));
  const posterFailure=all.find(x=>x.id==='fixture-06');
  assert.equal(posterFailure.posterRefreshFailed,true,
    'the indexed poster-refresh error must survive inventory normalization');
  assert.equal(posterFailure.needsRender,true,
    'a failed exact first-frame WebP recovery must force a fresh render even when old media passes reuse checks');
  assert.ok(matrix.some(x=>x.id==='fixture-06'));
  const reusable=all.find(x=>x.id==='fixture-05');
  assert.equal(reusable.ready,true);
  assert.equal(reusable.needsRender,false,'previously accepted exact preview media should be restored after live verification rather than rerendered');
  assert.ok(!matrix.some(x=>x.id==='fixture-05'));
  const lowFps=all.find(x=>x.id==='fixture-08');
  assert.equal(lowFps.ready,true);
  assert.equal(lowFps.needsRender,true,
    'an otherwise reusable 15fps preview must be rerendered to meet the 60fps contract');
  assert.ok(matrix.some(x=>x.id==='fixture-08'));
  const formerlyBlocked=all.find(x=>x.id==='fixture-19');
  assert.equal(formerlyBlocked.ready,true,'new renderer revision must retry previously blocked default skin');
  assert.equal(formerlyBlocked.needsRender,true);
  assert.equal(formerlyBlocked.blockedReason,'');
  assert.match(all[3].animation,/^idle$/i,'an unavailable indexed track falls back to a real source track');
  assert.ok(all.slice(4).every(x=>/^idle$/i.test(x.animation)));
  assert.doesNotMatch(repairSource,/record\.defaultAnimation\.trim\(\)/,
    'selection presence must not normalize the exact animation name');
  assert.match(repairSource,/readSourceAnimationNames\(e,record\)/);
  assert.doesNotMatch(repairSource,/indexedAnimation\s*\|\|\s*\(/,
    'no hard-coded animation name may replace a missing default');
  assert.match(repairSource,/blocked-missing-animation-selection/);
  assert.match(repairSource,/downloaded-latest50/);
assert.match(repairSource,/latest50-/);
assert.match(workflowSource,/animation:m\.animation/);
assert.match(workflowSource,/hasExistingAcceptedMedia[\s\S]*?item\.indexedWebmStatus==='ready'[\s\S]*?item\.indexedPreviewStatus==='ready'[\s\S]*?item\.ready!==true && !hasExistingAcceptedMedia/);
assert.ok(repairSource.includes('import { acceptPreviewRender } from "./lib/preview-ready-state.mjs"'),
  'verified archive recovery must use the same accepted-preview state transition as new uploads');
assert.ok(repairSource.includes('acceptPreviewRender(record,'),
  'successfully recovered previews must clear stale blocked/error metadata');
assert.match(repairSource,/rendererRevision:PREVIEW_RENDERER_REVISION[\s\S]*?itemRendererRevision=typeof item\.rendererRevision==="string"[\s\S]*?previewBlockedRendererRevision===itemRendererRevision[\s\S]*?previewBlockedRendererRevision=itemRendererRevision/,
    'the renderer revision must be frozen in the manifest so a newer publisher checkout cannot falsely mark an older render as current');
  assert.match(repairSource,/meta\.animationFallbackUsed===true/,
    'a preview may use another source-declared animation only after visible motion is verified');
  assert.match(repairSource,/previewAnimation:animation/,
    'the exact rendered track is stored separately from the source default');
  assert.match(repairSource,/function existingPreviewAnimationName\(record\)[\s\S]*?current!=="__SPINE_AUTO__"[\s\S]*?item\?\.webmPreview===record\?\.webmPreview/,
    "an automatic-selection sentinel must not overwrite the exact animation identity of existing media");
  assert.match(repairSource,/if\(!sourceCheck\.complete\)\{[\s\S]*?if\(record\.webmPreview\s*&&\s*record\.webpPoster\s*&&[\s\S]*?existingMediaOk\(entryInfo\)[\s\S]*?await liveMediaOk\(entryInfo\)[\s\S]*?await originalMediaFilesOk\(entryInfo\)[\s\S]*?acceptPreviewRender\(record,[\s\S]*?summary\.ready\+\+/,
    "previously accepted media can be restored from exact six-file proof even when optional dispatch metadata is absent");
  assert.doesNotMatch(repairSource,/record\.dispatchStatus==="rendered"/,
    "a missing dispatchStatus must never downgrade an independently verified existing preview");
  assert.match(repairSource,/PREVIEW_RENDERER_REVISION="auto-track-recovery-v22-webgl-canvas-capture"/);

  const failedRenderBranch=repairSource.slice(
    repairSource.indexOf("if(!complete) {"),
    repairSource.indexOf("const destination=",repairSource.indexOf("if(!complete) {"))
  );
  assert.ok(failedRenderBranch.includes("existingMediaOk(entryInfo)") &&
    failedRenderBranch.includes("await liveMediaOk(entryInfo)") &&
    failedRenderBranch.includes("await originalMediaFilesOk(entryInfo)") &&
    failedRenderBranch.includes("existingPreviewAnimationName(record)") &&
    failedRenderBranch.includes("summary.ready++"),
    "a failed replacement render must retain an independently verified previous preview");
  assert.doesNotMatch(failedRenderBranch,/record\\.webmStatus==="ready"/,
    "verified previous media must not be hidden just because its metadata status was already downgraded");
  assert.match(workflowSource,/--allow-visible-track-fallback/);
  assert.match(workflowSource,/ALLOW_VISIBLE_TRACK_FALLBACK: "true"/);
  const missingSelectionBranch=repairSource.match(
    /if\(!selectedAnimation\)\{([\s\S]*?)\n\s*\}/
  )?.[1]||"";
  assert.match(missingSelectionBranch,/record\.webmStatus="blocked-missing-animation-selection"/,
    "a source with no discoverable animation must remain blocked");
  assert.match(missingSelectionBranch,/record\.previewStatus="blocked"/);
  assert.doesNotMatch(missingSelectionBranch,/existingMediaOk|refreshStoredPostersAndTimestamp/,
    "unattributed old media cannot be reaccepted or used to regenerate a poster");
  assert.ok(all.every(x=>/^[a-f0-9]{64}$/.test(x.sourceFingerprint)));

  const fiftyResult=spawnSync(process.execPath,[script,'matrix'],{
    cwd:root,encoding:'utf8',env:{...process.env,SPINE_REPAIR_INDEX_ONLY:'1',
      SPINE_REPAIR_SKIP_LIVE:'1',SPINE_REPAIR_LIMIT:'50',SPINE_REPAIR_OFFSET:'0'}});
  assert.equal(fiftyResult.status,0,fiftyResult.stderr);
  const fiftyOutput=Object.fromEntries(fiftyResult.stdout.split('\n').filter(x=>x.includes('='))
    .map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)]));
  const allFifty=JSON.parse(fs.readFileSync(path.join(root,'repair-manifest.json'),'utf8'));
  const matrixFifty=JSON.parse(fiftyOutput.matrix);
  assert.equal(allFifty.length,50,'the requested 50 newest public works must be inventoried');
  assert.equal(matrixFifty.length,47,'unsupported Spine 3.7 binary and incomplete sources stay blocked; one verified reusable preview is not rerendered');
  assert.equal(Number(fiftyOutput.renderCount),47);
  assert.ok(allFifty.slice(24).every(x=>x.ready&&x.needsRender),
    'the additional 26 older-but-in-window fixtures must remain eligible');
  assert.ok(allFifty.some(x=>x.id==='Spine-animation-2026-11-17T18-44-12-762Z'&&/^idle$/i.test(x.animation)&&x.needsRender));
  assert.ok(allFifty.some(x=>x.id==='Spine-animation-2026-11-17T18-45-14-132Z'&&x.animation==='Idle'&&x.needsRender));
  assert.ok(allFifty.some(x=>x.id==='older-fixture-35'&&x.animation==='__SPINE_AUTO__'&&x.ready&&x.needsRender),
    'binary-only skeletons defer animation selection to the pinned Spine runtime');
  assert.ok(allFifty.some(x=>x.id==='fixture-19'&&x.ready&&x.needsRender));
  assert.ok(allFifty.every(x=>/^[a-f0-9]{64}$/.test(x.sourceFingerprint)));
  assert.equal(Number(fiftyOutput.totalCount),60,'the inventory must report the full public archive size');
  assert.equal(Number(fiftyOutput.nextOffset),50,'the first batch must expose the next archive offset');

  const olderResult=spawnSync(process.execPath,[script,'matrix'],{
    cwd:root,encoding:'utf8',env:{...process.env,SPINE_REPAIR_INDEX_ONLY:'1',
      SPINE_REPAIR_SKIP_LIVE:'1',SPINE_REPAIR_LIMIT:'10',SPINE_REPAIR_OFFSET:'50'}});
  assert.equal(olderResult.status,0,olderResult.stderr);
  const olderOutput=Object.fromEntries(olderResult.stdout.split('\n').filter(x=>x.includes('='))
    .map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)]));
  const olderBatch=JSON.parse(fs.readFileSync(path.join(root,'repair-manifest.json'),'utf8'));
  assert.equal(olderBatch.length,10,'the final partial archive batch must be selectable');
  assert.equal(Number(olderOutput.offset),50);
  assert.equal(Number(olderOutput.totalCount),60);
  assert.equal(Number(olderOutput.nextOffset),60,'the final batch must stop exactly at the archive end');
  assert.notEqual(olderBatch[0].id,allFifty[0].id,'offset 50 must not repeat the newest batch');
  assert.ok(olderBatch.every(x=>x.id.startsWith('older-fixture-')),'the older batch must contain older public records');

  const partialResult=spawnSync(process.execPath,[script,'matrix'],{
    cwd:root,encoding:'utf8',env:{...process.env,SPINE_REPAIR_INDEX_ONLY:'1',
      SPINE_REPAIR_SKIP_LIVE:'1',SPINE_REPAIR_LIMIT:'10',SPINE_REPAIR_OFFSET:'55'}});
  assert.equal(partialResult.status,0,partialResult.stderr);
  const partialOutput=Object.fromEntries(partialResult.stdout.split('\n').filter(x=>x.includes('='))
    .map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)]));
  const partialBatch=JSON.parse(fs.readFileSync(path.join(root,'repair-manifest.json'),'utf8'));
  assert.equal(partialBatch.length,5,'the final archive batch may contain fewer than the configured maximum');
  assert.equal(Number(partialOutput.offset),55);
  assert.equal(Number(partialOutput.totalCount),60);
  assert.equal(Number(partialOutput.nextOffset),60,'a partial final batch must stop exactly at archive end');
  assert.ok(partialBatch.every(x=>x.id.startsWith('older-fixture-')),'partial batch must retain the exact older records');
  const publishJobBlock=workflowSource.split('  publish:\n')[1]?.split('\n  verify-production:')[0]||'';
  assert.match(publishJobBlock,/if:.*always\(\).*needs\.inventory\.result == 'success'/,
    'the publisher must run after a partial render failure so verified artifacts can still be published');
  assert.doesNotMatch(publishJobBlock,/needs\.render\.result == 'success'/,
    'a failed item must not suppress publication of other independently verified previews');
  assert.ok(publishJobBlock.includes("node scripts/repair-latest-twenty-previews.mjs merge") &&
    repairSource.includes("meta?.ok===true") &&
    repairSource.includes("meta?.animationMatches===true"),
    'the publisher must merge only artifacts with explicit successful and animation-matched acceptance metadata');
  assert.ok(repairSource.includes('meta?.distinctError==="DETERMINISTIC_WEBM_BLANK"') &&
    repairSource.includes('"blocked-deterministic-capture"'),
    'blank deterministic captures must be blocked for native inspection, not retried indefinitely');

  assert.match(workflowSource,/dispatch-next-batch/,'successful publication must queue the next archive batch');
  // The scheduled full-archive recovery must render only on the dedicated Ubuntu worker.
  assert.match(workflowSource,/render:\s+name: validate-latest50-[\s\S]*?runs-on: ubuntu-24\.04/,
    'actual Spine rendering must use public GitHub-hosted Ubuntu runners');
  assert.ok(workflowSource.includes("group: spine-preview-latest-twenty-${{ github.ref }}-${{ github.event.schedule == '*/15 * * * *' && 'quick' || github.event_name == 'push' && 'quick' || 'archive' }}"),
    'the 15-minute schedule and all automation pushes must share the quick queue, separate from archive batches');
  assert.ok(workflowSource.includes("github.event.schedule != '*/15 * * * *'"),
    'the quick sweep must never cancel a running full-archive sweep');
  assert.ok(workflowSource.includes('cancel-hosted-batches:') &&
    workflowSource.includes('actions: write') &&
    workflowSource.includes('actions/runs/${run_id}/cancel'),
    'the first main-branch batch must cancel legacy GitHub-hosted render batches');
  assert.ok(workflowSource.includes('actions/runs?per_page=100') &&
    !workflowSource.includes('gh api --paginate'),
    'legacy batch cancellation must inspect only the latest 100 runs without unbounded pagination');
  assert.ok(workflowSource.includes('select(.event == "workflow_dispatch")'),
    'archive cancellation must never cancel the independent 15-minute schedule or explicit quick-push sweep');
  assert.ok(workflowSource.includes('jq -r --arg current_run "$GITHUB_RUN_ID"') &&
    !workflowSource.includes('env.GITHUB_RUN_ID') &&
    workflowSource.includes('select(.head_branch == "main")'),
    'the cancellation filter must explicitly exclude this run and only cancel older main-branch batches');
  assert.ok(workflowSource.includes("if: always() && github.ref == 'refs/heads/main' && needs.inventory.result == 'success' && needs.runtime-package-smoke.result == 'success' && (needs.cancel-hosted-batches.result == 'success' || needs.cancel-hosted-batches.result == 'skipped')"),
    'the render matrix must still run on quick sweeps when the cancellation job is intentionally skipped');
  assert.ok(workflowSource.includes('needs: [inventory, runtime-package-smoke, cancel-hosted-batches]'),
    'real rendering must wait until legacy hosted batches have been cancelled');
  assert.ok(workflowSource.includes('cancel-in-progress: false'),
    'a verified archive sweep must not be cancelled while its next batch is queued');
  assert.ok(workflowSource.includes('fromJSON(needs.inventory.outputs.nextOffset) < fromJSON(needs.inventory.outputs.totalCount)'),
    'automatic recovery must sweep the complete archive, not stop at a fixed recent window');
  assert.ok(workflowSource.includes('remaining=$(( TOTAL_COUNT - NEXT_OFFSET ))'),
    'automatic recovery must continue until the final archive entry');
  assert.ok(workflowSource.includes("needs.publish.result == 'success'") &&
    !workflowSource.includes("needs.verify-production.result == 'success'") &&
    !workflowSource.includes("needs.render.result == 'success'"),
    'later batches must continue after an item-level or live-audit failure once verified-only publication succeeded');
  const verifyJobBlock=workflowSource.slice(workflowSource.indexOf('  verify-production:'));
  assert.ok(verifyJobBlock.includes("if: always()") &&
    verifyJobBlock.includes("needs.publish.result == 'success'"),
    'the production audit must run when publication succeeded even if one render matrix item failed');
  assert.ok(verifyJobBlock.includes('/scripts/lib/public-preview-target.mjs'),
    'the production audit sparse checkout must include the exact preview target helper imported by its hydrated page regression test');

  const dispatchJobBlock=workflowSource.slice(workflowSource.indexOf('  dispatch-next-batch:'));
  assert.ok(dispatchJobBlock.includes("if: always() &&") &&
    dispatchJobBlock.includes("needs.publish.result == 'success'") &&
    !dispatchJobBlock.includes("needs.verify-production.result == 'success'") &&
    !dispatchJobBlock.includes("needs.render.result == 'success'"),
    'next archive batch must continue after a failed per-batch live audit when publication itself succeeded');

  const exactPrHeadRef='ref: ${{ github.event.pull_request.head.sha || github.sha }}';
  for(const [name,source] of [
    ['latest-twenty repair',workflowSource],
    ['synthetic WebM gate',syntheticRenderWorkflowSource],
    ['full export',exportFullWorkflowSource],
  ]){
    assert.ok(source.includes(exactPrHeadRef),
      `${name} must test the exact PR head, not a stale base/merge ref`);
  }
  for(const [name,source] of [
    ['latest-twenty repair',workflowSource],
    ['synthetic WebM gate',syntheticRenderWorkflowSource],
    ['full export',exportFullWorkflowSource],
  ]){
    assert.ok(source.includes('/.github/workflows/synthetic-webm-render-gate.yml'),
      `${name} sparse checkout must include the workflow source inspected by the regression test`);
  }

  const pushTriggerBlock = workflowSource.split('  push:')[1]?.split('  pull_request:')[0] || '';
  assert.ok(pushTriggerBlock.includes('- scripts/spine-export-webm.mjs'),
    'a changed renderer must immediately enqueue the automated latest-preview recovery sweep');

  assert.ok(workflowSource.includes('scripts/repair-latest-70-trigger.json'),
    'the explicit repair marker must remain a supported recovery trigger');
  assert.match(repairSource,/PREVIEW_RENDERER_REVISION="auto-track-recovery-v22-webgl-canvas-capture"/,
    'a runtime compatibility change must invalidate previous blocked-preview decisions');

  assert.ok(workflowSource.includes("cron: '*/15 * * * *'"),
    'the newest archive batch must be checked automatically every 15 minutes');
  assert.ok(workflowSource.includes("github.event.schedule != '*/15 * * * *'"),
    'the 15-minute quick sweep must not recursively trigger a full archive scan');
  const quickQueueGroup = "group: spine-preview-latest-twenty-${{ github.ref }}-${{ github.event.schedule == '*/15 * * * *' && 'quick' || github.event_name == 'push' && 'quick' || 'archive' }}";
  assert.ok(workflowSource.includes(quickQueueGroup),
    '15-minute sweeps and explicit latest-preview marker pushes must use the independent quick queue');

  assert.ok(workflowSource.includes("cancel-hosted-batches:") &&
    workflowSource.includes("github.event_name != 'push'"),
    'push-triggered quick sweeps must not cancel an active full-archive batch');
  const dispatchBlock=workflowSource.slice(workflowSource.indexOf('  dispatch-next-batch:'));
  assert.ok(dispatchBlock.includes("github.event_name != 'push'"),
    'a quick marker push must not recursively enqueue a full-archive batch');
  assert.ok(workflowSource.includes("github.event.schedule != '*/15 * * * *'"),
    'scheduled quick and full sweeps must be explicitly distinguished');
  assert.ok(workflowSource.includes("cron: '17 3 * * *'"),
    'archive recovery must run unattended on a recurring schedule');
  assert.ok(!workflowSource.includes("github.event_name != 'schedule'"),
    'scheduled archive recovery must continue through verified batches');
  assert.ok(workflowSource.includes('.github/workflows/repair-latest-twenty-previews.yml'),
    'merging an automation change must start the initial archive recovery sweep');
  assert.ok(workflowSource.includes(quickQueueGroup) &&
    !workflowSource.includes('group: spine-preview-latest-twenty-${{ github.ref }}-${{ github.event_name }}'),
    'quick preview repairs and archive batches must use stable, distinct concurrency groups');
  assert.ok(workflowSource.includes('cancel-in-progress: false'),
    'an active verified archive sweep must not be cancelled by its next batch');

  assert.ok(singleWorkflowSource.includes('  export:') &&
    singleWorkflowSource.includes('runs-on: ubuntu-24.04'),
    'single-item WebM rendering must also use public ubuntu-24.04');
  assert.ok(singleWorkflowSource.includes("- 'scripts/render-check.json'") &&
    !singleWorkflowSource.includes("- 'scripts/spine-export-webm.mjs'"),
    'renderer code changes must not launch a new one-off export');

  assert.ok(jobUsesPublicRunner(exportAllWorkflowSource,'export'),
    'full archive export rendering must use public ubuntu-24.04');
  assert.ok(jobUsesPublicRunner(exportFullWorkflowSource,'export-opaque') &&
    jobUsesPublicRunner(exportFullWorkflowSource,'export-alpha'),
    'both full-export render lanes must use public ubuntu-24.04');
  assert.ok(jobUsesPublicRunner(lastTenWorkflowSource,'render'),
    'last-ten recovery rendering must use public ubuntu-24.04');
  assert.ok(jobUsesPublicRunner(reportedWorkflowSource,'render'),
    'reported-project recovery rendering must use public ubuntu-24.04');

  console.log('PASS latest50: source-track fallback, skin retry, frozen source, public runner, no fake media');
}finally{fs.rmSync(root,{recursive:true,force:true});}
