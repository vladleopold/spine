import assert from 'node:assert/strict';
import fs from 'node:fs';
import {classifyRuntimeDiagnostics,sanitizeRuntimeDiagnostics,summarizeRendererLog} from './renderer-failure-class.mjs';

// Reproduce the observed slot-35 state: skeleton parsed, player ready,
// but its only atlas page never acquired a texture.
const slot35={
  atlasPages:[{name:'private-page.png',width:396,height:396,textureLoaded:false}],
  assetErrors:[],
};
assert.equal(classifyRuntimeDiagnostics(slot35),'ATLAS_TEXTURE_LOAD');

assert.equal(classifyRuntimeDiagnostics({
  atlasPages:[{textureLoaded:true},{textureLoaded:false},{textureLoaded:true}],
  assetErrors:[],
}),'ATLAS_TEXTURE_LOAD','partial multi-page loading is still a hard source failure');

assert.equal(classifyRuntimeDiagnostics({
  atlasPages:[{textureLoaded:true}],assetErrors:[],
}),'NONE','do not label a fully loaded atlas as a texture-load failure');
assert.equal(classifyRuntimeDiagnostics({
  atlasPages:[{textureLoaded:false,rendererObjectPresent:true}],assetErrors:[],
}),'NONE','Spine runtimes may attach the page texture through rendererObject');

assert.equal(classifyRuntimeDiagnostics({
  atlasPages:[],assetErrors:[],
}),'ATLAS_DIAGNOSTICS_UNAVAILABLE','missing telemetry must not be misreported as a successful load');

assert.equal(classifyRuntimeDiagnostics({
  atlasPages:[{textureLoaded:true}],assetErrors:['image decode failed'],
}),'ATLAS_TEXTURE_LOAD','asset-manager errors must be retained even if a page texture object exists');

const sanitized=sanitizeRuntimeDiagnostics({
  atlasInspectionAvailable:true,
  atlasInspectionError:false,
  atlasPages:[{textureLoaded:false,textureFieldPresent:true,rendererObjectPresent:false,rendererObjectType:'undefined',textureType:'undefined'}],
  atlasImageNetwork:{requests:1,responses:[404],failed:0,routeHits:0},
  privateUrl:'https://private.invalid/source.png',
});
assert.deepEqual(sanitized.atlasImageNetwork,{
  requestCount:1,responseStatuses:[404],failedCount:0,routeHitCount:0,
});
assert.equal(sanitized.atlasInspectionAvailable,true);
assert.equal(sanitized.atlasInspectionError,false);
assert.equal(sanitized.atlasPageTextureFieldCount,1);
assert.equal(sanitized.atlasPageRendererObjectCount,0);
assert.deepEqual(sanitized.atlasPageRendererObjectTypes,['undefined']);
assert.equal(JSON.stringify(sanitized).includes('private.invalid'),false,
  'runtime diagnostics must expose counters, never private asset URLs');

const summarized=summarizeRendererLog([
  'Skeleton: source (v3.8.99)',
  'PLAYER_READY=1',
  'SPINE_RUNTIME_DIAGNOSTIC_CLASS=ATLAS_TEXTURE_LOAD',
  'Capture failed: No source animation produced visible changing frames',
].join(String.fromCharCode(10)));
assert.equal(summarized.reason,'ATLAS_TEXTURE_LOAD');
assert.equal(summarized.distinctError,'ATLAS_TEXTURE_LOAD',
  'atlas load failure must take precedence over the downstream no-visible-pixels symptom');

const exporterSource=fs.readFileSync(new URL('./spine-export-webm.mjs',import.meta.url),'utf8');
assert.ok(exporterSource.includes('classifyRuntimeDiagnostics(runtimeDiagnostics)'));
assert.ok(exporterSource.includes('SPINE_RUNTIME_DIAGNOSTIC_CLASS='));
assert.ok(exporterSource.includes('atlasImageNetwork.routeHits += 1'));
assert.ok(exporterSource.includes("page.on('requestfailed'"));
assert.ok(exporterSource.includes('if (!args.allowVisibleTrackFallback && framePeak < FRAME_PEAK_MIN)'),
  'diagnostics must run for the exact requested animation when fallback is disabled');
assert.ok(exporterSource.includes('await emitRuntimeDiagnostics();'));
assert.ok(exporterSource.includes('p.assetManager.get(p.config.atlasUrl)'),
  'Spine 3.8 atlas inspection must use AssetManager.get');
assert.ok(!exporterSource.includes('p.assetManager.require(p.config.atlasUrl)'),
  'unsupported require() must not fabricate an atlas page failure');

console.log('PASS runtime atlas diagnostics distinguish page-load failure from invisible animation');
