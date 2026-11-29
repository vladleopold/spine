import assert from 'node:assert/strict';
import {classifyRuntimeDiagnostics} from './renderer-failure-class.mjs';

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
  atlasPages:[],assetErrors:[],
}),'ATLAS_DIAGNOSTICS_UNAVAILABLE','missing telemetry must not be misreported as a successful load');

assert.equal(classifyRuntimeDiagnostics({
  atlasPages:[{textureLoaded:true}],assetErrors:['image decode failed'],
}),'ATLAS_TEXTURE_LOAD','asset-manager errors must be retained even if a page texture object exists');

console.log('PASS runtime atlas diagnostics distinguish page-load failure from invisible animation');
