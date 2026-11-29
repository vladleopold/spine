import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { classifyFfmpegFailure, classifyRendererError, summarizeRendererLog, readRendererLogSample, sanitizeRuntimeDiagnostics, readRendererLogExcerpt } from "./renderer-failure-class.mjs";
import { lookupRuntimeAtlas, resolveRuntimeViewport } from "./lib/spine-runtime-diagnostics.mjs";

assert.equal(classifyFfmpegFailure("Unknown encoder 'libwebp'"), "FFMPEG_WEBP_ENCODER_UNAVAILABLE");
assert.equal(classifyFfmpegFailure("Unknown encoder 'libvpx-vp9'"), "FFMPEG_VP9_ENCODER_UNAVAILABLE");
assert.equal(classifyFfmpegFailure("No space left on device"), "FFMPEG_DISK_FULL");
assert.equal(classifyFfmpegFailure("Error while opening encoder for output stream"), "FFMPEG_OUTPUT_INITIALIZATION");
assert.equal(classifyFfmpegFailure("height not divisible by 2"), "FFMPEG_DIMENSION_CONSTRAINT");
assert.equal(classifyFfmpegFailure("Invalid data found when processing input"), "FFMPEG_INPUT_INVALID");
assert.equal(classifyFfmpegFailure("Resource temporarily unavailable"), "FFMPEG_RESOURCE_EXHAUSTED");
assert.equal(classifyFfmpegFailure("WebP is not the same first frame of its paired WebM"), "POSTER_FRAME_MISMATCH");
assert.equal(classifyFfmpegFailure("FFmpeg processing failed or skipped: Command failed"), "FFMPEG_UNCLASSIFIED");
assert.equal(classifyFfmpegFailure("ordinary render log"), "NONE");
const safeRuntimeDiagnostics=sanitizeRuntimeDiagnostics({
  selectedAnimation:"private-animation-name",trackAnimation:"private-animation-name",trackTime:1.25,
  defaultSkin:"private-skin-name",skinNames:["default","private-skin-name"],activeSkin:"private-skin-name",
  attachedSlots:[{slot:"private-slot",attachment:"private-attachment",worldVertices:[1,2,3,4]}],
  bounds:{x:1,y:2,width:300,height:400},bones:[{name:"private-bone"}],
  atlasPages:[{name:"private-atlas-page",textureLoaded:true}],assetErrors:["/private/source/secret.png"],
  gl:{error:0,contextLost:false},canvas:{width:960,height:720},viewport:{x:1,y:2,width:300,height:400},
});
assert.equal(safeRuntimeDiagnostics.selectedAnimationPresent,true);
assert.equal(safeRuntimeDiagnostics.attachedSlotCount,1);
assert.equal(safeRuntimeDiagnostics.canvas.width,960);
assert.doesNotMatch(JSON.stringify(safeRuntimeDiagnostics),/private-animation-name|private-skin-name|private-slot|private-attachment|private-bone|private-atlas-page|secret\.png/);

const hugeLogDir=fs.mkdtempSync(path.join(os.tmpdir(),"spine-renderer-log-"));
const hugeLogPath=path.join(hugeLogDir,"renderer.log");
const hugeFd=fs.openSync(hugeLogPath,"w");
const hugeSize=64*1024*1024;
const hugeHead=Buffer.from("Skeleton: fixture (v3.8.59)\\nPLAYER_READY=1\\n");
const hugeTail=Buffer.from("Error: No visible real-time Spine frames\\n");
fs.writeSync(hugeFd,hugeHead,0,hugeHead.length,0);
fs.ftruncateSync(hugeFd,hugeSize);
fs.writeSync(hugeFd,hugeTail,0,hugeTail.length,hugeSize-hugeTail.length);
fs.closeSync(hugeFd);
const boundedLog=readRendererLogSample(hugeLogPath);
assert.ok(boundedLog.length<3*1024*1024,"large renderer logs must be sampled, not loaded into one unbounded string");
assert.match(boundedLog,/Skeleton: fixture/);
assert.match(boundedLog,/No visible real-time Spine frames/);
assert.equal(summarizeRendererLog(boundedLog).distinctError,"COMPOSITED_FRAMES_NOT_VISIBLE");
fs.rmSync(hugeLogDir,{recursive:true,force:true});

assert.equal(classifyFfmpegFailure("Error: ENOENT: no such file or directory, open 'library_02/missing/source.json'"), "NONE",
  "a missing Spine source file is not an FFmpeg input failure");
assert.equal(classifyFfmpegFailure("ffmpeg: No such file or directory while opening input"), "FFMPEG_INPUT_MISSING");


const syntheticPrivateLog = [
  "FFmpeg command failed for /private/upload/secret-character/preview.webm",
  "Unknown encoder 'libwebp'",
  "FFmpeg processing failed or skipped",
].join("\n");
const safeCategory = classifyFfmpegFailure(syntheticPrivateLog);
assert.equal(safeCategory, "FFMPEG_WEBP_ENCODER_UNAVAILABLE");
assert.equal(JSON.stringify({ffmpegFailure:safeCategory}).includes("secret-character"), false);
console.log("PASS sanitized FFmpeg failure classification; no raw paths or asset names emitted");


const privateRenderLog=[
  "Skeleton: /private/source/secret-character/source.skel (v3.8.59)",
  "Animation: private-animation-name",
  "PLAYER_READY=1",
  "SOURCE_SKIN_MODE=default",
  "Skin (default): recorder recording",
  "RECORDER_STATE=recording",
  "CANVAS_FALLBACK_CAPTURE=started",
  "Error: No visible real-time Spine frames",
].join(String.fromCharCode(10));
const summary=summarizeRendererLog(privateRenderLog);
assert.equal(classifyRendererError(privateRenderLog),"NO_VISIBLE_PIXEL");
assert.equal(summary.reason,"NO_VISIBLE_PIXEL");
assert.equal(summary.distinctError,"COMPOSITED_FRAMES_NOT_VISIBLE");
assert.equal(summary.version,"3.8.59");
assert.equal(summary.attempts,1,"this diagnostic fixture contains one attempted source skin");
assert.equal(summary.skinSelectionMode,"source-default");
assert.equal(summary.stages.skeletonParsed,true);
assert.equal(summary.stages.playerReady,true,
  "a recording stage proves the player success callback completed");
assert.equal(summary.stages.recordingStarted,true);
assert.equal(summary.stages.canvasFallbackAttempted,true);
assert.equal(summary.stages.canvasFallbackPassed,false);
assert.equal(summary.sourceSignal,"CANVAS_FALLBACK_NO_VISIBLE_FRAMES");
assert.equal("selectedSkinCount" in summary,false,
  "do not report a fabricated zero when the exporter never enumerated skins");
assert.doesNotMatch(JSON.stringify(summary),/secret-character|private-animation-name|private\/source/,
  "sanitized diagnostics must not expose source paths or animation names");

const noVisibleSourceTrack=summarizeRendererLog(
  "Skeleton: source (v4.1.24)\\nPLAYER_READY=1\\nCapture failed: No source animation produced visible changing frames"
);
assert.equal(noVisibleSourceTrack.reason,"NO_VISIBLE_PIXEL");
assert.equal(noVisibleSourceTrack.distinctError,"COMPOSITED_FRAMES_NOT_VISIBLE",
  "source-track discovery with no visible moving animation must be a blocked preview, not an unclassified renderer failure");

const invalidAnimationLog="Error: Animation 'missing-track' not found in skeleton";
const invalidAnimation=summarizeRendererLog(invalidAnimationLog);
assert.equal(classifyRendererError(invalidAnimationLog),"ANIMATION_SELECTION");
assert.equal(invalidAnimation.distinctError,"ANIMATION_SELECTION");

const missingAnimationExistsLog="Capture with skin (default) failed: Player creation failed: Error: animation 'missing-track' does not exist in skeleton.";
const missingAnimationExists=summarizeRendererLog(missingAnimationExistsLog);
assert.equal(classifyRendererError(missingAnimationExistsLog),"ANIMATION_SELECTION");
assert.equal(missingAnimationExists.distinctError,"ANIMATION_SELECTION",
  "a source animation missing from the skeleton must be marked as an invalid selected track, not a generic runtime failure");

const betaRuntimeLog="Skeleton: Ranger.json (v3.8.11-beta)\\nPlayer creation failed: spine.SpinePlayer is not a function";
const betaRuntime=summarizeRendererLog(betaRuntimeLog);
assert.equal(betaRuntime.version,"3.8.11-beta","version diagnostics retain supported beta suffixes");
assert.equal(betaRuntime.reason,"SPINE_RUNTIME_INITIALIZATION");
assert.equal(betaRuntime.runtimeInitFailure,"SPINE_PLAYER_GLOBAL_MISSING");
const namedSkinFallback=summarizeRendererLog(
  "Skeleton: source (v3.8.99)\\nSOURCE_SKIN_MODE=default\\nSOURCE_DECLARED_SKIN_FALLBACK=default,hero"
);
assert.equal(namedSkinFallback.skinFallbackCount,2);
assert.equal(namedSkinFallback.attempts,3);
assert.equal(namedSkinFallback.skinSelectionMode,"source-default+named-fallback");

assert.equal(betaRuntime.distinctError,"SPINE_PLAYER_GLOBAL_MISSING",
  "player initialization failures must not be hidden as unclassified");

const incompleteSourceLog="Error: skeleton file not found while loading atlas source";
const incompleteSource=summarizeRendererLog(incompleteSourceLog);
assert.equal(classifyRendererError(incompleteSourceLog),"SOURCE_GRAPH_MISSING");
assert.equal(incompleteSource.distinctError,"SOURCE_GRAPH_MISSING");

const missingAtlasRegionLog="Capture with skin (default) failed: Player creation failed: Error: Region not set.";
const missingAtlasRegion=summarizeRendererLog(missingAtlasRegionLog);
assert.equal(classifyRendererError(missingAtlasRegionLog),"ATLAS_REGION_MISSING");
assert.equal(missingAtlasRegion.distinctError,"ATLAS_REGION_MISSING",
  "a missing atlas region is a source-bundle blocker, not an unclassified runtime failure");

const missingSourceLog="Error: ENOENT: no such file or directory, open 'library_02/missing/source.json'";
const missingSource=summarizeRendererLog(missingSourceLog);
assert.equal(classifyRendererError(missingSourceLog),"SOURCE_GRAPH_MISSING");
assert.equal(missingSource.distinctError,"SOURCE_GRAPH_MISSING",
  "a missing hydrated source file is an incomplete source bundle, not a generic renderer failure");
const ffmpegMissingInput=summarizeRendererLog("ffmpeg: error opening input: No such file or directory");
assert.equal(ffmpegMissingInput.distinctError,"FFMPEG_INPUT_MISSING",
  "missing FFmpeg input must remain distinct from a missing hydrated Spine source");

const unsupportedRuntimeLog="Error: unsupported Spine skeleton version";
const unsupportedRuntime=summarizeRendererLog(unsupportedRuntimeLog);
assert.equal(classifyRendererError(unsupportedRuntimeLog),"SKELETON_RUNTIME_VERSION");
assert.equal(unsupportedRuntime.distinctError,"SKELETON_RUNTIME_VERSION");
const unsupported37Log="UNSUPPORTED_SPINE_3_7_BINARY_SKELETON: Spine Player 3.7 requires jsonUrl; binary .skel cannot be loaded without a same-work JSON skeleton.";
const unsupported37=summarizeRendererLog(unsupported37Log);
assert.equal(classifyRendererError(unsupported37Log),"UNSUPPORTED_SPINE_3_7_BINARY_SKELETON");
assert.equal(unsupported37.distinctError,"UNSUPPORTED_SPINE_3_7_BINARY_SKELETON",
  'Spine 3.7 binary-only input must have a stable blocker classification, never UNCLASSIFIED');

const unsupportedWebPlayerLog="UNSUPPORTED_SPINE_WEB_PLAYER_VERSION: No bundled Spine Web Player runtime supports Spine 2.1.27; use a matching supported Spine runtime before browser preview generation.";
const unsupportedWebPlayer=summarizeRendererLog(unsupportedWebPlayerLog);
assert.equal(classifyRendererError(unsupportedWebPlayerLog),"SKELETON_RUNTIME_VERSION");
assert.equal(unsupportedWebPlayer.distinctError,"SKELETON_RUNTIME_VERSION",
  'a source version without a bundled Web Player runtime must be a stable unsupported-runtime blocker, never UNCLASSIFIED');

const startupFailure=summarizeRendererLog(
  "Skeleton: source (v3.8.59)\nCapture with skin (default) failed: Timed out waiting for player ready"
);
assert.equal(startupFailure.stages.playerReady,false);
assert.equal(startupFailure.stages.recordingStarted,false);
assert.equal(startupFailure.skinSelectionMode,"unknown");
assert.equal(startupFailure.reason,"PLAYER_INITIALIZATION_TIMEOUT");
assert.equal(startupFailure.secondary,"PLAYER_INITIALIZATION_TIMEOUT",
  "the exact skin-capture failure must be classified even when the player never reaches its ready marker");

const earlyNodeFailure=summarizeRendererLog(
  "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'playwright' imported from /home/runner/work/spine/spine/scripts/spine-export-webm.mjs"
);
assert.equal(earlyNodeFailure.startupErrorClass,"NODE_MODULE_MISSING",
  "pre-skeleton renderer startup failures must expose a safe, actionable class");
assert.equal(earlyNodeFailure.version,"unknown");
assert.doesNotMatch(JSON.stringify(earlyNodeFailure),/playwright|home\/runner|spine-export-webm/);
const earlyRangeFailure=summarizeRendererLog(
  "RangeError: Offset is outside the bounds of the DataView"
);
assert.equal(earlyRangeFailure.startupErrorClass,"RANGE_ERROR",
  "early binary parser failures must not collapse into an unclassified render failure");


const canvasPass=summarizeRendererLog(
  "PLAYER_READY=1\nSOURCE_SKIN_MODE=default\nCANVAS_FALLBACK_CAPTURE=started\nREALTIME_CANVAS_CAPTURE_PASS VISIBLE_FRAMES=12 DISTINCT=12"
);
assert.equal(canvasPass.stages.canvasFallbackAttempted,true);
assert.equal(canvasPass.stages.canvasFallbackPassed,true);

const exporter=fs.readFileSync(new URL("./spine-export-webm.mjs",import.meta.url),"utf8");
assert.match(exporter,/console\.error\('PLAYER_READY=1'\)/);
assert.match(exporter,/console\.error\(Array\.isArray\(skin\) \? 'SOURCE_SKIN_MODE=explicit-composite' : 'SOURCE_SKIN_MODE=default'\)/);
assert.match(exporter,/console\.error\('RECORDER_STATE=recording'\)/);
assert.match(exporter,/console\.error\('CANVAS_FALLBACK_CAPTURE=started'\)/);
assert.match(exporter,/console\.error\('CANVAS_FALLBACK_CAPTURE=passed'\)/);
assert.ok(exporter.includes("const png = await canvasHost.screenshot({ type: 'png', timeout: 15000 });"),
  'deterministic fallback must save the browser-composited canvas frame');
assert.ok(exporter.includes("if (hasVisibleScreenshotPixels(rgb)) visibleFrames++;"),
  'the exact PNG saved for encoding must pass the existing RGB visibility gate');
assert.ok(exporter.includes('DETERMINISTIC_CAPTURE_SOURCE=CHROMIUM_COMPOSITOR_SCREENSHOT'));
assert.ok(!exporter.includes('window.__captureSpineFrame'),
  'deterministic fallback must not depend on WebGL readPixels');
assert.ok(!exporter.includes('page.screenshot('),
  'capture only the player canvas, not the full page');
assert.doesNotMatch(exporter,/SPINE_SCREENSHOT_JPEG_BASE64|diagnosticScreenshot/,
  "private preview pixels must never be embedded in public GitHub Actions logs");
assert.ok(exporter.includes("window.__lookupRuntimeAtlas"), "atlas diagnostics must support the runtime-specific AssetManager lookup API");
assert.ok(exporter.includes("window.__applyDeclaredBoundsViewport"), "invalid runtime viewports must fall back to declared source bounds");
assert.ok(exporter.includes("SPINE_RUNTIME_READY_DIAGNOSTICS="), "successful player startup must emit sanitized atlas and viewport diagnostics");
assert.ok(exporter.includes("declaredBounds: window.__declaredSkeletonBounds"), "runtime diagnostics must preserve the source bounds separately from runtime-computed bounds");
assert.ok(exporter.includes("sanitizeRuntimeDiagnostics(runtimeDiagnostics)"),
  "runtime diagnostics must be reduced to safe counts and dimensions before logging");
assert.ok(exporter.includes("const skinCandidates = orderedPreviewSkinCandidates(skinConfig)"), "an explicitly configured preview skin is tried before the runtime default");
assert.ok(exporter.includes("orderedPreviewSkinCandidates(skinConfig)"), "use the configured preview skin order and preserve the runtime-default fallback");
assert.ok(exporter.includes("const runtimeSkinNames = await page.evaluate"), "binary-only skeletons expose source skin names from their loaded runtime");
assert.match(exporter,/skinCandidates\.push\(normalizedName\)/,
  "runtime skins are tried only after the default skin produces no visible frame");
assert.match(exporter,/normalizedName\.toLowerCase\(\) !== 'default'/);
assert.match(exporter,/if \(args\.allowVisibleTrackFallback\)/);
assert.match(exporter,/candidatePeak >= FRAME_PEAK_MIN && changing[\s\S]*?targetAnimation = candidate/,
  "alternate source tracks are accepted only after visible motion is detected");
console.log("PASS renderer stage diagnostics distinguish player-ready from invisible source-default canvas and keep runtime skin fallback source-bound");


{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"renderer-log-excerpt-"));
  try {
    const file=path.join(root,"renderer.log");
    fs.writeFileSync(file,"Skeleton: source (v4.3.26)\n"+"x".repeat(1024*1024)+"\nPRIVATE_MIDDLE_MARKER\n"+"x".repeat(1024*1024)+"\nError: No visible real-time Spine frames\n");
    const excerpt=readRendererLogExcerpt(file,256,64);
    assert.ok(Buffer.byteLength(excerpt)<=256,"diagnostic reader must cap bytes rather than materialize the full log");
    assert.ok(excerpt.includes("renderer log middle omitted"),"large logs must include an explicit truncation marker");
    assert.ok(excerpt.includes("Skeleton: source (v4.3.26)"),"the beginning of the log must retain the skeleton version");
    assert.match(excerpt,/No visible real-time Spine frames/,"the end of the log must retain the final failure");
    assert.doesNotMatch(excerpt,/PRIVATE_MIDDLE_MARKER/,"private middle content must not be copied into the diagnostic");
    const tinyExcerpt=readRendererLogExcerpt(file,16,16);
    assert.ok(Buffer.byteLength(tinyExcerpt)<=16,"small byte limits must never be exceeded by the truncation marker");
    const cli=spawnSync(process.execPath,[new URL("./renderer-failure-class.mjs",import.meta.url).pathname,file],{encoding:"utf8"});
    assert.equal(cli.status,0,cli.stderr);
    assert.match(cli.stdout,/SANITIZED_RENDER_RESULT=/,"the diagnostic CLI must use the bounded excerpt reader");
    assert.match(cli.stdout,/"reason":"NO_VISIBLE_PIXEL"/,"the CLI excerpt must retain the final actionable failure");
    assert.doesNotMatch(cli.stdout,/PRIVATE_MIDDLE_MARKER/,"the real CLI must not disclose private middle log content");
  } finally {
    fs.rmSync(root,{recursive:true,force:true});
  }
}



// Regression: Spine 3.8's AssetManager exposes get(), not require().
// Atlas diagnostics must not report a false missing texture page for legacy runtimes.
const rangerAtlas = {
  pages: [{
    name: "Ranger.png",
    texture: { _image: { naturalWidth: 898, naturalHeight: 898 }, texture: {} },
  }],
};
assert.deepEqual(
  lookupRuntimeAtlas({ get: (url) => url === "Ranger.atlas" ? rangerAtlas : null }, "Ranger.atlas"),
  { atlas: rangerAtlas, lookupMethod: "get" },
  "legacy Spine 3.8 AssetManager.get must resolve the atlas"
);
assert.deepEqual(
  lookupRuntimeAtlas({ require: (url) => url === "Ranger.atlas" ? rangerAtlas : null }, "Ranger.atlas"),
  { atlas: rangerAtlas, lookupMethod: "require" },
  "newer runtime AssetManager.require must remain supported"
);
assert.equal(
  lookupRuntimeAtlas({}, "Ranger.atlas").lookupMethod,
  "unavailable",
  "unsupported asset-manager APIs must be reported explicitly"
);

// Regression: Spine 3.8.11-beta produced a sentinel viewport (-200000000)
// even though the JSON skeleton declared valid dimensions.
const rangerViewport = resolveRuntimeViewport(
  { x: 0, y: 0, width: -200000000, height: -200000000, padLeft: 0, padRight: 0, padTop: 0, padBottom: 0 },
  { x: -304.64, y: -47, width: 614, height: 1342 }
);
assert.equal(rangerViewport.fallbackApplied, true);
assert.equal(rangerViewport.reason, "declared-skeleton-bounds");
assert.deepEqual(rangerViewport.viewport, {
  x: -304.64, y: -47, width: 614, height: 1342,
  padLeft: 0, padRight: 0, padTop: 0, padBottom: 0,
});
const validViewport = { x: 10, y: 20, width: 300, height: 400, padLeft: 1, padRight: 2, padTop: 3, padBottom: 4 };
assert.deepEqual(
  resolveRuntimeViewport(validViewport, { x: 0, y: 0, width: 614, height: 1342 }),
  { viewport: validViewport, fallbackApplied: false, reason: "current-viewport-valid" },
  "valid animation-specific viewports must not be replaced"
);
assert.deepEqual(
  resolveRuntimeViewport({ width: -200000000, height: -200000000 }, { width: 0, height: 0 }),
  { viewport: null, fallbackApplied: false, reason: "declared-bounds-unavailable" },
  "invalid viewport must remain blocked when source bounds are unavailable"
);

const slot35Diagnostics = sanitizeRuntimeDiagnostics({
  selectedAnimation: "IdleAnim",
  trackAnimation: "IdleAnim",
  defaultSkin: "default",
  activeSkin: "default",
  attachedSlots: [{
    slot: "BodySlot",
    attachment: "BodyAtt",
    attachmentType: "MeshAttachment",
    bone: "BodyBone",
    boneActive: true,
    isRegionAttachment: false,
    isMeshAttachment: true,
    worldVertices: [1, 2, Number.NaN, 4],
    worldVertexError: false,
    regionPresent: true,
    regionPageTexture: true,
    slotAlpha: 1,
    attachmentAlpha: 1,
  }],
  bones: [
    { name: "BodyBone", active: true, finite: true, matrixFinite: true, rotationFinite: true, shearXFinite: true, shearYFinite: true, localTransformFinite: true, transformMode: 0, transformModePresent: true, transformModeType: "number", transformModeMatchesNormal: true, normalEnumValue: 0, mathCosDeg0: 1, mathSinDeg0: 0, parentIndex: 0, parentMatrixFinite: true, matrixA: 1, matrixB: 0, matrixC: 0, matrixD: 1, localX: -23.45, localY: 438.26, worldX: 10, worldY: 20, rotation: 94.46, shearX: 0, shearY: 0, dataRotation: 94.46, dataShearX: 0, dataShearY: 0, scaleX: 1, scaleY: 1 },
    { name: "HeadBone", active: false, finite: false, worldX: Number.NaN, worldY: 0, scaleX: 1, scaleY: 1 },
    { name: "RootBone", active: true, finite: true, worldX: 0, worldY: 0, scaleX: 1, scaleY: 1 },
  ],
  bounds: { x: 0, y: 0, width: 0, height: 0 },
  boundsFinite: false,
  animationDuration: 4,
  timelineCount: 12,
  drawOrderCount: 19,
  skeletonScale: { x: 1, y: 1 },
  trackState: {
    alpha: 1, mixBlend: 0, animationLast: -1, animationTime: 0,
    animationStart: 0, animationEnd: 4, timeScale: 1,
    mixTime: 0, mixDuration: 0,
  },
  timelineDiagnostics: [{
    type: "RotateTimeline", boneIndex: 1, slotIndex: -1,
    frameCount: 6, frames: [0, 0, 2, -0.05, 4, 0], curves: [0.25, 0, 0.75, 1], curveSample: 0, framesFinite: true, curvesFinite: true, curveSampleFinite: true,
  }],
  noIkDiagnosticError: false,
  noIkPose: {
    bounds: { x: -304.64, y: -47, width: 614, height: 1342 },
    boundsFinite: true,
    updateCacheLength: 29, updateCacheBoneCount: 27, updateCacheIncludesFirstChild: true,
    updateCacheResetLength: 0, sortedBoneCount: 27,
    bones: [{ active: true, finite: true }, { active: true, finite: true }],
    attachedSlots: [{
      isRegionAttachment: true,
      isMeshAttachment: false,
      worldVertices: [1, 2, 3, 4],
      worldVertexError: false,
    }],
  },
  manualNoIkPose: {
    bounds: { x: -304.64, y: -47, width: 614, height: 1342 },
    boundsFinite: true,
    updateCacheLength: 29, updateCacheBoneCount: 27, updateCacheIncludesFirstChild: true,
    updateCacheResetLength: 0, sortedBoneCount: 27,
    bones: [{ active: true, finite: true }, { active: true, finite: true }],
    attachedSlots: [{
      isRegionAttachment: true,
      isMeshAttachment: false,
      worldVertices: [1, 2, 3, 4],
      worldVertexError: false,
    }],
  },
  setupPose: {
    bounds: { x: -304.64, y: -47, width: 614, height: 1342 },
    boundsFinite: true,
    updateCacheLength: 29, updateCacheBoneCount: 27, updateCacheIncludesFirstChild: true,
    updateCacheResetLength: 0, sortedBoneCount: 27,
    bones: [{ active: true, finite: true }, { active: true, finite: true }],
    attachedSlots: [{
      isRegionAttachment: true,
      isMeshAttachment: false,
      worldVertices: [1, 2, 3, 4],
      worldVertexError: false,
    }],
  },
  declaredBounds: { x: -304.64, y: -47, width: 614, height: 1342 },
  atlasPages: [{ width: 898, height: 898, textureLoaded: true, textureWidth: 898, textureHeight: 898, glTextureCreated: true }],
  atlasLookupMethod: "get",
  assetErrors: { "/private/source/path.png": "load failed" },
  assetManager: { toLoad: 0, loaded: 3, loadingComplete: true },
  viewport: { x: -304.64, y: -47, width: 614, height: 1342 },
  viewportFallbackApplied: true,
  viewportFallbackReason: "declared-skeleton-bounds",
});
assert.equal(slot35Diagnostics.boneCount, 3,
  "bone diagnostics must count the complete skeleton, not a hard-coded sample of bone names");
assert.equal(slot35Diagnostics.activeBoneCount, 2);

assert.equal(slot35Diagnostics.nonFiniteBoneCount, 1);
assert.equal(slot35Diagnostics.nonFiniteWorldVertexCount, 1);
assert.equal(slot35Diagnostics.worldVertexErrorCount, 0);
assert.equal(slot35Diagnostics.boundsFinite, false);
assert.deepEqual(slot35Diagnostics.noIkPose, slot35Diagnostics.setupPose);
assert.deepEqual(slot35Diagnostics.manualNoIkPose, slot35Diagnostics.setupPose);
assert.equal(slot35Diagnostics.noIkDiagnosticError, false);
assert.deepEqual(slot35Diagnostics.setupPose, {
  bounds: { x: -304.64, y: -47, width: 614, height: 1342 },
  boundsFinite: true,
  updateCacheLength: 29,
  updateCacheBoneCount: 27,
  updateCacheIncludesFirstChild: true,
  updateCacheResetLength: 0,
  sortedBoneCount: 27,
  boneCount: 2,
  activeBoneCount: 2,
  nonFiniteBoneCount: 0,
  attachedSlotCount: 1,
  nonFiniteWorldVertexCount: 0,
  worldVertexErrorCount: 0,
});
assert.equal(slot35Diagnostics.animationDuration, 4);
assert.equal(slot35Diagnostics.timelineCount, 12);
assert.equal(slot35Diagnostics.drawOrderCount, 19);
assert.deepEqual(slot35Diagnostics.skeletonScale, { x: 1, y: 1 });
assert.equal(slot35Diagnostics.boneDiagnostics[1].index, 1);
assert.equal(slot35Diagnostics.boneDiagnostics[0].rotation, 94.46);
assert.equal(slot35Diagnostics.boneDiagnostics[0].dataRotation, 94.46);
assert.equal(slot35Diagnostics.boneDiagnostics[0].matrixFinite, true);
assert.equal(slot35Diagnostics.boneDiagnostics[0].rotationFinite, true);
assert.equal(slot35Diagnostics.boneDiagnostics[0].shearXFinite, true);
assert.equal(slot35Diagnostics.boneDiagnostics[0].shearYFinite, true);
assert.equal(slot35Diagnostics.boneDiagnostics[0].localTransformFinite, true);
assert.equal(slot35Diagnostics.boneDiagnostics[0].transformMode, 0);
assert.equal(slot35Diagnostics.boneDiagnostics[0].transformModePresent, true);
assert.equal(slot35Diagnostics.boneDiagnostics[0].transformModeType, "number");
assert.equal(slot35Diagnostics.boneDiagnostics[0].transformModeMatchesNormal, true);
assert.equal(slot35Diagnostics.boneDiagnostics[0].normalEnumValue, 0);
assert.equal(slot35Diagnostics.boneDiagnostics[0].mathCosDeg0, 1);
assert.equal(slot35Diagnostics.boneDiagnostics[0].mathSinDeg0, 0);
assert.equal(slot35Diagnostics.boneDiagnostics[0].parentMatrixFinite, true);
assert.equal(slot35Diagnostics.trackState.alpha, 1);
assert.equal(slot35Diagnostics.trackState.animationTime, 0);
assert.equal(slot35Diagnostics.timelineDiagnostics[0].type, "RotateTimeline");
assert.deepEqual(slot35Diagnostics.timelineDiagnostics[0].frames, [0, 0, 2, -0.05, 4, 0]);
assert.deepEqual(slot35Diagnostics.timelineDiagnostics[0].curves, [0.25, 0, 0.75, 1]);
assert.equal(slot35Diagnostics.timelineDiagnostics[0].curveSample, 0);
assert.equal(slot35Diagnostics.timelineDiagnostics[0].framesFinite, true);
assert.equal(slot35Diagnostics.timelineDiagnostics[0].curvesFinite, true);
assert.equal(slot35Diagnostics.timelineDiagnostics[0].curveSampleFinite, true);
assert.equal(slot35Diagnostics.attachmentDiagnostics[0].attachmentType, "MeshAttachment");
assert.equal(slot35Diagnostics.attachmentDiagnostics[0].regionPageTexture, true);

assert.equal(slot35Diagnostics.activeAttachedSlotCount, 1);
assert.equal(slot35Diagnostics.renderableAttachmentCount, 1);
assert.equal(slot35Diagnostics.atlasLookupMethod, "get");
assert.equal(slot35Diagnostics.atlasPageCount, 1);
assert.equal(slot35Diagnostics.loadedAtlasPageCount, 1);
assert.deepEqual(slot35Diagnostics.atlasPages[0], {
  width: 898, height: 898, textureLoaded: true,
  textureWidth: 898, textureHeight: 898, glTextureCreated: true,
});
assert.equal(slot35Diagnostics.assetErrorCount, 1,
  "AssetManager.getErrors() is an object map, not an array");
assert.equal(slot35Diagnostics.assetManager.loadingComplete, true);
assert.equal(slot35Diagnostics.declaredBounds.width, 614);
assert.equal(slot35Diagnostics.viewport.valid, true);
assert.equal(slot35Diagnostics.viewportFallbackApplied, true);
assert.equal(slot35Diagnostics.viewportFallbackReason, "declared-skeleton-bounds");
assert.doesNotMatch(JSON.stringify(slot35Diagnostics), /private\/source\/path/,
  "runtime diagnostics must continue to redact source paths");

console.log("PASS legacy atlas lookup and declared-bounds viewport fallback");

const fallbackFromNullViewport = resolveRuntimeViewport(
  null,
  { x: -304.64, y: -47, width: 614, height: 1342 }
);
assert.equal(fallbackFromNullViewport.fallbackApplied, true,
  "declared skeleton bounds must also recover a runtime that never initializes currentViewport");
assert.equal(
  lookupRuntimeAtlas({
    require: () => null,
    get: () => rangerAtlas,
  }, "Ranger.atlas").lookupMethod,
  "get",
  "fall back to AssetManager.get when require exists but has no matching atlas"
);
