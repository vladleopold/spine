#!/usr/bin/env node
// Release-gate diagnostic: emits no source names, archive paths, image pixels
// or raw browser console messages. Only stable error categories and counts.
import fs from "node:fs";

// Read a bounded head-and-tail excerpt for diagnostics. Renderer logs can
// contain huge data-URI lines and proprietary source paths; never materialize
// the complete file when only the version context and final failure are needed.
export function readRendererLogExcerpt(filePath, maxBytes = 64 * 1024, headBytes = Math.floor(maxBytes / 2)) {
  const limit = Number(maxBytes);
  const headLimit = Number(headBytes);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1024 * 1024 ||
      !Number.isSafeInteger(headLimit) || headLimit < 0 || headLimit > limit) {
    throw new RangeError("Renderer log excerpt limits must be valid byte counts no greater than 1048576");
  }
  const fd = fs.openSync(filePath, "r");
  try {
    const size = fs.fstatSync(fd).size;
    if (size <= limit) {
      const whole = Buffer.alloc(size);
      if (size > 0) fs.readSync(fd, whole, 0, size, 0);
      return whole.toString("utf8");
    }
    const separator = "\n[... renderer log middle omitted ...]\n";
    const separatorBytes = Buffer.byteLength(separator);
    if (limit <= separatorBytes) {
      const tail = Buffer.alloc(limit);
      fs.readSync(fd, tail, 0, limit, size - limit);
      return tail.toString("utf8");
    }
    const firstLength = Math.min(size, headLimit, limit - separatorBytes - 1);
    const lastLength = Math.min(size - firstLength, limit - separatorBytes - firstLength);
    const first = Buffer.alloc(firstLength);
    const last = Buffer.alloc(lastLength);
    if (firstLength > 0) fs.readSync(fd, first, 0, firstLength, 0);
    if (lastLength > 0) fs.readSync(fd, last, 0, lastLength, size - lastLength);
    return first.toString("utf8") + separator + last.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}


export function sanitizePageLifecycleDiagnostics(lifecycle={}) {
  const count=value=>Number.isFinite(Number(value))
    ? Math.min(100000,Math.max(0,Math.floor(Number(value)))):0;
  return {
    closeCount:count(lifecycle.closeCount),
    crashCount:count(lifecycle.crashCount),
    mainFrameNavigationCount:count(lifecycle.mainFrameNavigationCount),
    domContentLoadedCount:count(lifecycle.domContentLoadedCount),
    pageClosed:Boolean(lifecycle.pageClosed),
    contextPageCount:count(lifecycle.contextPageCount),
  };
}

export function sanitizeRuntimeDiagnostics(diagnostics={}) {
  const list=value=>Array.isArray(value)?value:[];
  const numeric=value=>Number.isFinite(Number(value))?Number(value):0;
  const dimensions=value=>value?{
    width:numeric(value.width),
    height:numeric(value.height),
    ...(typeof value.originalWidth!=="undefined"?{originalWidth:numeric(value.originalWidth)}:{}),
    ...(typeof value.originalHeight!=="undefined"?{originalHeight:numeric(value.originalHeight)}:{}),
  }:null;
  const slots=list(diagnostics.attachedSlots);
  const pages=list(diagnostics.atlasPages);
  const bones=list(diagnostics.bones);
  const slotGeometry=slots.slice(0,64).map((slot,index)=>{
    const vertices=list(slot?.worldVertices);
    const finiteVertices=vertices.length>=4 && vertices.length%2===0 && vertices.every(Number.isFinite);
    let worldBounds=null;
    if(finiteVertices&&vertices.length>=2){
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(let i=0;i<vertices.length;i+=2){
        minX=Math.min(minX,vertices[i]);minY=Math.min(minY,vertices[i+1]);
        maxX=Math.max(maxX,vertices[i]);maxY=Math.max(maxY,vertices[i+1]);
      }
      worldBounds={minX,minY,maxX,maxY,width:maxX-minX,height:maxY-minY};
    }
    return {
      slotIndex:Number.isInteger(slot?.slotIndex)?slot.slotIndex:index,
      attachmentType:["mesh","region","vertex"].includes(slot?.attachmentType)?slot.attachmentType:"other",
      attachmentSize:dimensions(slot?.attachmentSize),
      regionUV:slot?.regionUV?{u:numeric(slot.regionUV.u),v:numeric(slot.regionUV.v),u2:numeric(slot.regionUV.u2),v2:numeric(slot.regionUV.v2)}:null,
      vertexCount:Math.floor(vertices.length/2),
      finiteVertices,
      worldBounds,
      slotAlpha:slot?.slotColor?numeric(slot.slotColor.a):null,
      attachmentAlpha:slot?.attachmentColor?numeric(slot.attachmentColor.a):null,
      regionSize:dimensions(slot?.regionSize),
      imageSize:slot?.image?{width:numeric(slot.image.width),height:numeric(slot.image.height)}:null,
      pageLoaded:Boolean(slot?.pageLoaded),
    };
  });
  const boneGeometry=bones.slice(0,256).map((bone,boneIndex)=>{
    const matrix=bone?.matrix&&typeof bone.matrix==="object"?bone.matrix:{};
    const local=bone?.local&&typeof bone.local==="object"?bone.local:{};
    const matrixValues=[matrix.a,matrix.b,matrix.c,matrix.d];
    const matrixFinite=matrixValues.every(Number.isFinite);
    return {
      boneIndex,
      x:Number.isFinite(bone?.x)?bone.x:null,
      y:Number.isFinite(bone?.y)?bone.y:null,
      scaleX:Number.isFinite(bone?.scaleX)?bone.scaleX:null,
      scaleY:Number.isFinite(bone?.scaleY)?bone.scaleY:null,
      matrixFinite,
      matrix: {
        a:Number.isFinite(matrix.a)?matrix.a:null,
        b:Number.isFinite(matrix.b)?matrix.b:null,
        c:Number.isFinite(matrix.c)?matrix.c:null,
        d:Number.isFinite(matrix.d)?matrix.d:null,
      },
      matrixDeterminant:matrixFinite?matrix.a*matrix.d-matrix.b*matrix.c:null,
      local: {
        x:Number.isFinite(local.x)?local.x:null,
        y:Number.isFinite(local.y)?local.y:null,
        rotation:Number.isFinite(local.rotation)?local.rotation:null,
        scaleX:Number.isFinite(local.scaleX)?local.scaleX:null,
        scaleY:Number.isFinite(local.scaleY)?local.scaleY:null,
      },
      parentIndex:Number.isInteger(bone?.parentIndex)?bone.parentIndex:null,
      active:Boolean(bone?.active),
      appliedValid:Boolean(bone?.appliedValid),
    };
  });
  const invalidBoneMatrixCount=boneGeometry.filter(bone=>!bone.matrixFinite).length;
  const bonePoints=bones.filter(bone=>Number.isFinite(bone?.x)&&Number.isFinite(bone?.y));
  let boneWorldBounds=null;
  if(bonePoints.length){
    const bounds={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
    for(const bone of bonePoints){
      bounds.minX=Math.min(bounds.minX,bone.x);bounds.minY=Math.min(bounds.minY,bone.y);
      bounds.maxX=Math.max(bounds.maxX,bone.x);bounds.maxY=Math.max(bounds.maxY,bone.y);
    }
    boneWorldBounds=bounds;
  }
  const ready=diagnostics.playerReadySnapshot&&typeof diagnostics.playerReadySnapshot==='object'?diagnostics.playerReadySnapshot:{};
  return {
    pageLifecycle:sanitizePageLifecycleDiagnostics(diagnostics.pageLifecycle),
    readySnapshotCurrentDocument:
      Number.isFinite(Number(diagnostics.playerReadySnapshotGeneration))
      && Number.isFinite(Number(diagnostics.currentDocumentGeneration))
        ? Number(diagnostics.playerReadySnapshotGeneration) === Number(diagnostics.currentDocumentGeneration)
        : Boolean(diagnostics.readySnapshotCurrentDocument),
    playerReadySnapshotPresent:Boolean(diagnostics.playerReadySnapshot),
    playerReadySnapshotGeneration:Number.isFinite(Number(diagnostics.playerReadySnapshotGeneration))?Number(diagnostics.playerReadySnapshotGeneration):null,
    currentDocumentGeneration:Number.isFinite(Number(diagnostics.currentDocumentGeneration))?Number(diagnostics.currentDocumentGeneration):null,
    playerPresent:Boolean(diagnostics.playerPresent),
    readyPlayerPresent:Boolean(ready.playerPresent),
    readySkeletonPresent:Boolean(ready.playerSkeletonPresent),
    readySkeletonDataPresent:Boolean(ready.playerSkeletonDataPresent),
    readyCanvasPresent:Boolean(ready.playerCanvasPresent),
    readyAssetManagerPresent:Boolean(ready.playerAssetManagerPresent),
    readyAnimationCount:numeric(ready.runtimeAnimationCount),
    readyBoneCount:numeric(ready.runtimeBoneCount),
    readySlotCount:numeric(ready.runtimeSlotCount),
    readySkinCount:numeric(ready.runtimeSkinCount),
    spineRuntimePresent:Boolean(diagnostics.spineRuntimePresent),
    playerElementPresent:Boolean(diagnostics.playerElementPresent),
    captureCanvasPresent:Boolean(diagnostics.captureCanvasPresent),
    canvasElementCount:Math.min(64,Math.max(0,Math.floor(numeric(diagnostics.canvasElementCount)))),
    captureErrorPresent:Boolean(diagnostics.captureErrorPresent),
    warmupPlayerPresent:Boolean(diagnostics.warmupPlayerPresent),
    warmupErrorPresent:Boolean(diagnostics.warmupErrorPresent),
    playerSkeletonPresent:Boolean(diagnostics.playerSkeletonPresent),
    playerSkeletonDataPresent:Boolean(diagnostics.playerSkeletonDataPresent),
    playerCanvasPresent:Boolean(diagnostics.playerCanvasPresent),
    playerAssetManagerPresent:Boolean(diagnostics.playerAssetManagerPresent),
    runtimeAnimationCount:list(diagnostics.runtimeAnimationNames).length,
    runtimeBoneCount:numeric(diagnostics.runtimeBoneCount),
    runtimeSlotCount:numeric(diagnostics.runtimeSlotCount),
    runtimeSkinCount:numeric(diagnostics.runtimeSkinCount),
    selectedAnimationPresent:Boolean(diagnostics.selectedAnimation),
    trackAnimationPresent:Boolean(diagnostics.trackAnimation),
    trackTime:numeric(diagnostics.trackTime),
    defaultSkinPresent:Boolean(diagnostics.defaultSkin),
    skinCount:list(diagnostics.skinNames).length,
    activeSkinPresent:Boolean(diagnostics.activeSkin),
    attachedSlotCount:slots.length,
    attachedSlotWithWorldVerticesCount:slots.filter(slot=>{
      const vertices=list(slot?.worldVertices);
      return vertices.length>=4&&vertices.length%2===0&&vertices.every(Number.isFinite);
    }).length,
    slotGeometry,
    slotGeometryTruncated:slots.length>slotGeometry.length,
    bounds:diagnostics.bounds?{
      x:numeric(diagnostics.bounds.x),y:numeric(diagnostics.bounds.y),
      width:numeric(diagnostics.bounds.width),height:numeric(diagnostics.bounds.height),
    }:null,
    boneCount:bones.length,
    invalidBoneMatrixCount,
    boneWorldBounds,
    boneGeometry,
    boneGeometryTruncated:bones.length>boneGeometry.length,
    atlasPageCount:pages.length,
    loadedAtlasPageCount:pages.filter(page=>Boolean(page?.textureLoaded)).length,
    atlasPages:pages.slice(0,16).map((page,pageIndex)=>({
      pageIndex,
      textureLoaded:Boolean(page?.textureLoaded),
      textureWidth:numeric(page?.textureWidth),
      textureHeight:numeric(page?.textureHeight),
    })),
    assetErrorCount:list(diagnostics.assetErrors).length,
    gl:diagnostics.gl?{error:numeric(diagnostics.gl.error),contextLost:Boolean(diagnostics.gl.contextLost)}:null,
    canvas:diagnostics.canvas?{width:numeric(diagnostics.canvas.width),height:numeric(diagnostics.canvas.height)}:null,
    viewport:diagnostics.viewport?{
      x:numeric(diagnostics.viewport.x),y:numeric(diagnostics.viewport.y),
      width:numeric(diagnostics.viewport.width),height:numeric(diagnostics.viewport.height),
    }:null,
  };
}

// Public runner logs can contain large browser diagnostics. Read a bounded
// head/tail sample so one oversized line can never exceed V8's string limit.
export function readRendererLogSample(filePath,{headBytes=256*1024,tailBytes=2*1024*1024}={}) {
  const fd=fs.openSync(filePath,"r");
  try {
    const size=fs.fstatSync(fd).size;
    const headLength=Math.min(size,Math.max(0,headBytes));
    const head=Buffer.alloc(headLength);
    if(headLength)fs.readSync(fd,head,0,headLength,0);
    const tailStart=Math.max(headLength,size-Math.max(0,tailBytes));
    const tailLength=Math.max(0,size-tailStart);
    const tail=Buffer.alloc(tailLength);
    if(tailLength)fs.readSync(fd,tail,0,tailLength,tailStart);
    const omitted=Math.max(0,size-headLength-tailLength);
    return head.toString("utf8")+"\n[RENDERER_LOG_SAMPLE omitted_bytes="+omitted+"]\n"+tail.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

export function classifyRendererStartupError(text) {
  const x=String(text||"");
  if (/ERR_MODULE_NOT_FOUND|Cannot find package|Cannot find module/i.test(x)) return "NODE_MODULE_MISSING";
  if (/ERR_PACKAGE_PATH_NOT_EXPORTED|ERR_PACKAGE_IMPORT_NOT_DEFINED/i.test(x)) return "NODE_PACKAGE_EXPORT_MISMATCH";
  if (/ENOENT|no such file or directory/i.test(x)) return "FILE_NOT_FOUND";
  if (/EACCES|EPERM|permission denied/i.test(x)) return "PERMISSION_DENIED";
  if (/Invalid URL|ERR_INVALID_URL/i.test(x)) return "INVALID_URL";
  if (/TimeoutError|timed out/i.test(x)) return "STARTUP_TIMEOUT";
  if (/SyntaxError/i.test(x)) return "SYNTAX_ERROR";
  if (/ReferenceError/i.test(x)) return "REFERENCE_ERROR";
  if (/TypeError/i.test(x)) return "TYPE_ERROR";
  if (/RangeError/i.test(x)) return "RANGE_ERROR";
  if (/(?:^|\n)(?:Error|AssertionError)(?: \[ERR_[A-Z0-9_]+\])?:/i.test(x)) return "GENERIC_ERROR";
  return "NONE";
}

export function classifyRendererError(text) {
  const x=String(text||"").toLowerCase();
  if(x.includes("unsupported_spine_3_7_binary_skeleton")||x.includes("spine player 3.7 requires jsonurl"))return "UNSUPPORTED_SPINE_3_7_BINARY_SKELETON";
  if(x.includes("unsupported_spine_export_3_8_75"))return "UNSUPPORTED_SPINE_EXPORT_VERSION";
  if(x.includes("unsupported_spine_web_player_version")||x.includes("no bundled spine web player runtime supports"))return "SKELETON_RUNTIME_VERSION";
  if (x.includes("couldn't load texture atlas page")||x.includes("couldn't load image")||x.includes("assets could not be loaded")||x.includes("could not load atlas")||x.includes("failed to fetch atlas")||x.includes("texture atlas page")) return "ATLAS_TEXTURE_LOAD";
  if (x.includes("region not set")||x.includes("could not find atlas region")) return "ATLAS_REGION_MISSING";
  if ((x.includes("enoent")||x.includes("no such file or directory")||x.includes("file not found")) &&
      /library(?:_\d+)?\/[^'"]+\.(?:json|skel|atlas(?:\.txt)?|png|jpe?g|webp|dds|astc|ktx2?)(?=['"\s]|$)/i.test(x)) return "SOURCE_GRAPH_MISSING";
  if (x.includes("unknown format")||x.includes("unsupported skeleton")||x.includes("unsupported spine")) return "SKELETON_RUNTIME_VERSION";
  if (x.includes("animation")&&(x.includes("not found")||x.includes("invalid")||x.includes("does not exist"))) return "ANIMATION_SELECTION";
  if (x.includes("skeleton")&&x.includes("not found")||x.includes("no spine sets found")||x.includes("missing required files")||x.includes("atlas file missing")) return "SOURCE_GRAPH_MISSING";
  if (x.includes("net::err_")||x.includes("failed to load resource")||x.includes("networkidle")||x.includes("could not resolve host")) return "NETWORK_ASSET";
  if (x.includes("timed out waiting for player ready")||x.includes("waiting for player ready")||x.includes("waitforfunction")&&x.includes("timeout")) return "PLAYER_INITIALIZATION_TIMEOUT";
  if (x.includes("no source animation produced visible changing frames")||
      x.includes("no skin produced visible content")||x.includes("no visible real-time spine frames")||
      x.includes("no visible pixels from the selected default spine skin")||
      x.includes("frame peak=0")||x.includes("rendered no visible content")) return "NO_VISIBLE_PIXEL";
  if (x.includes("no video data captured")||x.includes("mediarecorder failed")||x.includes("recorder")&&x.includes("error")) return "BROWSER_MEDIA_RECORDER";
  if (x.includes("webp generation failed")||x.includes("ffmpeg processing failed")||x.includes("invalid rendered video")) return "MEDIA_ENCODING";
  if (x.includes("spineplayer is not a function")||x.includes("player creation failed")) return "SPINE_RUNTIME_INITIALIZATION";
  if (x.includes("syntaxerror")||x.includes("unexpected token")||x.includes("referenceerror")||x.includes("typeerror")||x.includes("cannot read properties")) return "SCRIPT_RUNTIME";
  return "OTHER_RENDER_FAILURE";
}

// Parse only a fixed allow-list of FFmpeg failure classes. Never echo stderr:
// it may contain private source paths or asset names from a proprietary upload.
export function classifyFfmpegFailure(text) {
  const x=String(text||"").toLowerCase();
  if (x.includes("unknown encoder 'libwebp'")||x.includes('unknown encoder "libwebp"')||x.includes("libwebp encoder not found")||x.includes("libwebp not supported")) return "FFMPEG_WEBP_ENCODER_UNAVAILABLE";
  if (x.includes("unknown encoder 'libvpx-vp9'")||x.includes('unknown encoder "libvpx-vp9"')||x.includes("libvpx-vp9 encoder not found")||x.includes("libvpx-vp9 not supported")) return "FFMPEG_VP9_ENCODER_UNAVAILABLE";
  if (x.includes("no space left on device")||x.includes("disk quota exceeded")) return "FFMPEG_DISK_FULL";
  if (x.includes("cannot allocate memory")||x.includes("out of memory")||x.includes("resource temporarily unavailable")) return "FFMPEG_RESOURCE_EXHAUSTED";
  if (x.includes("width not divisible by 2")||x.includes("height not divisible by 2")||x.includes("not divisible by 2")) return "FFMPEG_DIMENSION_CONSTRAINT";
  if (x.includes("error while opening encoder")||x.includes("error initializing output stream")||x.includes("failed to initialize encoder")||x.includes("could not write header")) return "FFMPEG_OUTPUT_INITIALIZATION";
  if (x.includes("invalid data found when processing input")||x.includes("ebml header parsing failed")||x.includes("could not find codec parameters")) return "FFMPEG_INPUT_INVALID";
  if (x.includes("broken pipe")||x.includes("error writing trailer")||x.includes("error writing output")||x.includes("av_interleaved_write_frame")) return "FFMPEG_OUTPUT_WRITE";
  if (x.includes("cannot open input")||x.includes("error opening input")||(x.includes("no such file or directory")&&x.includes("ffmpeg"))) return "FFMPEG_INPUT_MISSING";
  if (x.includes("webp is not the same first frame")) return "POSTER_FRAME_MISMATCH";
  if (x.includes("webp generation failed")) return "WEBP_POSTER_FAILURE";
  if (x.includes("ffmpeg processing failed")||x.includes("command failed: ffmpeg")||x.includes("conversion failed")) return "FFMPEG_UNCLASSIFIED";
  return "NONE";
}

export function summarizeRendererLog(text) {
  const log=String(text||"");
  const lastCause=[...log.matchAll(/Capture(?: with skin [^\r\n]+)? failed:\s*([^\r\n]+)/g)].at(-1)?.[1]||"";
  const secondary=lastCause?classifyRendererError(lastCause):"NONE";
  const classifiedLog=classifyRendererError(log);
  const reason=classifiedLog==="OTHER_RENDER_FAILURE"&&secondary!=="NONE"?secondary:classifiedLog;
  const version=log.match(/Skeleton:\s*.*?\s+\(v(\d+\.\d+(?:\.\d+)?(?:-[a-z0-9.-]+)?)\)/i)?.[1]||"unknown";
  const sourceDefaultSkin=/SOURCE_SKIN_MODE=default|Skin \(default\):/i.test(log);
  const skinFallbackLine=log.match(/SOURCE_DECLARED_SKIN_FALLBACK=([^\\r\\n]*)/i)?.[1]||"";
  const skinFallbackCount=skinFallbackLine.split(",").map(x=>x.trim()).filter(Boolean).length;
  const recordingStarted=/RECORDER_STATE=recording|recorder recording/i.test(log);
  const attempts=sourceDefaultSkin?1+skinFallbackCount:(log.match(/Skin candidates:/g)||[]).length;
  const stages={
    skeletonParsed:/Skeleton:/i.test(log),
    // Recording starts only after the player success callback has completed.
    playerReady:/PLAYER_READY=1|Skin candidates:/i.test(log)||recordingStarted,
    recordingStarted,
    webmWritten:/WebM saved:/i.test(log),
    qualityLadder:/Quality ladder:/i.test(log),
    posterGeneration:/Poster:|WebP \(high\)|WebP generation failed/i.test(log),
    canvasFallbackAttempted:/CANVAS_FALLBACK_CAPTURE=started|REALTIME_CANVAS_CAPTURE_PASS|No visible real-time Spine frames/i.test(log),
    canvasFallbackPassed:/CANVAS_FALLBACK_CAPTURE=passed|REALTIME_CANVAS_CAPTURE_PASS/i.test(log),
  };
  const sourceGraphMissing=/ENOENT:\s*no such file or directory,\s*open\s+/i.test(log)||
    /missing required files|no spine sets found|atlas file missing/i.test(log);
  const ffmpegFailure=sourceGraphMissing?"NONE":classifyFfmpegFailure(log);
  // Source-graph and atlas blockers take precedence over FFmpeg's generic
  // ENOENT classification. A missing hydrated skeleton/atlas is not an
  // encoder failure, even when FFmpeg is the component that notices it.
  const sourceBlocker=new Set(["SOURCE_GRAPH_MISSING","ATLAS_TEXTURE_LOAD","ATLAS_REGION_MISSING",
    "SKELETON_RUNTIME_VERSION","UNSUPPORTED_SPINE_EXPORT_VERSION",
    "UNSUPPORTED_SPINE_3_7_BINARY_SKELETON"]).has(reason) &&
    !(ffmpegFailure==="FFMPEG_INPUT_MISSING" && /ffmpeg/i.test(log));
  const runtimeInitFailure=/spineplayer is not a function/i.test(log)?"SPINE_PLAYER_GLOBAL_MISSING":
    /player creation failed/i.test(log)?"PLAYER_CREATION_FAILED":"NONE";
  const distinctError=sourceBlocker?reason:ffmpegFailure!=="NONE"?ffmpegFailure:
    /no frame with visible content in the clip/i.test(log)?"POSTER_NO_VISIBLE_FRAMES":
    /could not.*(file|path)|no such file/i.test(log)?"MISSING_RENDER_INPUT":
    /timeout|timed out/i.test(log)?"RENDER_TIMEOUT":
    /No visible real-time Spine frames/i.test(log)?"COMPOSITED_FRAMES_NOT_VISIBLE":
    /Selected animation has no changing canvas frames/i.test(log)?"COMPOSITED_FRAMES_IDENTICAL":
    /Spine runtime generated blank deterministic frames/i.test(log)?"DETERMINISTIC_WEBM_BLANK":
    /Recovered canvas animation is missing encoded frames/i.test(log)?"DETERMINISTIC_WEBM_TRUNCATED":
    /No video data captured by MediaRecorder/i.test(log)?"MEDIARECORDER_NO_BLOB":
    /No visible pixels from any available Spine skin/i.test(log)?"RUNTIME_ALL_SKINS_INVISIBLE":
    /Cannot establish playable animation duration/i.test(log)?"UNKNOWN_ANIMATION_DURATION":
    /No frame with visible content/i.test(log)?"DECODED_FRAMES_INVISIBLE":
    reason==="SPINE_RUNTIME_INITIALIZATION"?(runtimeInitFailure!=="NONE"?runtimeInitFailure:"SPINE_RUNTIME_INITIALIZATION"):
    reason==="ANIMATION_SELECTION"?"ANIMATION_SELECTION":
    reason==="SOURCE_GRAPH_MISSING"?"SOURCE_GRAPH_MISSING":
    reason==="SKELETON_RUNTIME_VERSION"?"SKELETON_RUNTIME_VERSION":
    reason==="UNSUPPORTED_SPINE_EXPORT_VERSION"?"UNSUPPORTED_SPINE_EXPORT_VERSION":
    reason==="UNSUPPORTED_SPINE_3_7_BINARY_SKELETON"?"UNSUPPORTED_SPINE_3_7_BINARY_SKELETON":
    reason==="ATLAS_TEXTURE_LOAD"?"ATLAS_TEXTURE_LOAD":
    reason==="ATLAS_REGION_MISSING"?"ATLAS_REGION_MISSING":
    reason==="NO_VISIBLE_PIXEL"?"COMPOSITED_FRAMES_NOT_VISIBLE":
    "UNCLASSIFIED";
  const peaks=[...log.matchAll(/frame peak=([0-9.-]+)/gi)].map(x=>Number(x[1])).filter(Number.isFinite);
  const canvasSizes=[...log.matchAll(/canvas=(\d+)x(\d+)/gi)]
    .map(x=>[Number(x[1]),Number(x[2])]).slice(-8);
  const capturedVp9Bytes=[...log.matchAll(/MediaRecorder recording:\s*[^\n]*\((\d+) bytes\)/gi)]
    .map(x=>Number(x[1])).at(-1)||0;
  const skinSelectionMode=sourceDefaultSkin?(skinFallbackCount>0?"source-default+named-fallback":"source-default"):"unknown";
  const sourceSignal=log.includes("NO_VISIBLE_SPINE_FRAME")?"NO_RENDERED_SPINE_PIXELS":
    /No visible real-time Spine frames/i.test(log)?"CANVAS_FALLBACK_NO_VISIBLE_FRAMES":
    log.includes("High quality uses original VP9 recording")?"WEBM_SOURCE_AVAILABLE":"UNKNOWN";
  const startupErrorClass=stages.skeletonParsed?"NONE":classifyRendererStartupError(log);
  return {ok:false,reason,secondary,version,attempts,stages,distinctError,ffmpegFailure,runtimeInitFailure,skinFallbackCount,startupErrorClass,
    peaks:peaks.slice(-8),canvasSizes,skinSelectionMode,capturedVp9Bytes,sourceSignal};
}


const SAFE_RENDER_STAGES = new Set([
  "startup",
  "opaque-preview-render",
  "opaque-media-publish",
  "alpha-preview-render",
  "alpha-media-encode",
  "alpha-media-publish",
  "index-publish",
  "full-export-dispatch",
]);

/**
 * Return only bounded, allow-listed failure metadata. Never copy error messages,
 * commands, stderr, source paths, upload IDs, animation names or asset names.
 */
export function safeRenderFailureDetails({stage, error={}, log=""}={}) {
  const safeStage = SAFE_RENDER_STAGES.has(stage) ? stage : "startup";
  const summary = String(log || "").trim() ? summarizeRendererLog(log) : null;
  let failureClass = "RENDER_FAILED";
  if (summary && summary.distinctError && summary.distinctError !== "UNCLASSIFIED") {
    failureClass = summary.distinctError;
  } else if (summary && summary.startupErrorClass && summary.startupErrorClass !== "NONE") {
    failureClass = summary.startupErrorClass;
  } else if (error?.timedOut === true || error?.code === "COMMAND_TIMEOUT") {
    failureClass = "COMMAND_TIMEOUT";
  } else if (typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code)) {
    failureClass = error.code;
  } else if (Number.isInteger(error?.status) && error.status !== 0) {
    failureClass = "COMMAND_EXIT_NONZERO";
  }
  const signal = typeof error?.signal === "string" && /^SIG[A-Z0-9]{1,16}$/.test(error.signal)
    ? error.signal : null;
  return {
    stage: safeStage,
    failureClass,
    exitCode: Number.isInteger(error?.status) ? error.status : null,
    signal,
    timedOut: error?.timedOut === true || error?.code === "COMMAND_TIMEOUT",
  };
}

if(process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()) && process.argv.length>2){
  const log=readRendererLogExcerpt(process.argv[2]);
  console.log("SANITIZED_RENDER_RESULT="+JSON.stringify(summarizeRendererLog(log)));
}
