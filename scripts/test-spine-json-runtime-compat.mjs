import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeSpineJsonForLegacy38Runtime } from './lib/spine-json-runtime-compat.mjs';

const source = {
  skeleton: { spine: '3.8.75' },
  bones: [{ name: 'root' }],
  skins: {
    default: {
      attachments: {
        slot: {
          region: { type: 'region', path: 'body', width: 24, height: 32 },
        },
      },
    },
    custom: {
      name: 'custom-visible',
      attachments: {
        slot: {
          region: { type: 'region', path: 'custom-body', width: 12, height: 16 },
        },
      },
    },
  },
};
const sourceText = JSON.stringify(source);
const sourceBuffer = Buffer.from(sourceText);
const normalized = normalizeSpineJsonForLegacy38Runtime(sourceBuffer, '3.8.75');
const parsed = JSON.parse(normalized);

assert.ok(Array.isArray(parsed.skins),
  'Spine 3.8 object-map skins must be converted to the legacy runtime array format');
assert.deepEqual(parsed.skins.map((skin) => skin.name), ['default', 'custom-visible']);
assert.deepEqual(parsed.skins[0].attachments, source.skins.default.attachments,
  'normalization must preserve attachment payloads');
assert.deepEqual(parsed.skins[1].attachments, source.skins.custom.attachments,
  'normalization must preserve named skin attachments');
assert.equal(sourceBuffer.toString('utf8'), sourceText,
  'normalization must not mutate the uploaded source buffer');

const directSlotMapSource = {
  skeleton: { spine: '3.8.97' },
  skins: {
    default: {
      body: { region: { type: 'region', path: 'body', width: 24, height: 32 } },
      head: { mesh: { type: 'mesh', uvs: [0, 0], vertices: [1, 2], triangles: [0] } },
    },
  },
};
const directSlotMap = JSON.parse(normalizeSpineJsonForLegacy38Runtime(
  JSON.stringify(directSlotMapSource),
  '3.8.97',
));
assert.deepEqual(Object.keys(directSlotMap.skins[0].attachments), ['body', 'head'],
  'legacy object-map slot attachments must be nested under the official attachments property');
assert.deepEqual(directSlotMap.skins[0].attachments, directSlotMapSource.skins.default,
  'normalization must preserve every slot attachment');

const arraySource = JSON.stringify({
  skeleton: { spine: '3.8.75' },
  skins: [{ name: 'default', attachments: {} }],
});
assert.equal(normalizeSpineJsonForLegacy38Runtime(arraySource, '3.8.75'), arraySource,
  'already compatible skin arrays must remain byte-for-byte unchanged');

const modernSource = '{ "skeleton": { "spine": "4.2.00" }, "skins": { "default": {} } }';
assert.equal(normalizeSpineJsonForLegacy38Runtime(modernSource, '4.2.00'), modernSource,
  'modern runtimes must receive the original JSON unchanged');

assert.throws(
  () => normalizeSpineJsonForLegacy38Runtime('not-json', '3.8.75'),
  SyntaxError,
  'malformed 3.8 JSON must fail closed',
);
assert.throws(
  () => normalizeSpineJsonForLegacy38Runtime(JSON.stringify({ skins: { broken: null } }), '3.8.75'),
  /Invalid Spine 3.8 skin map entry/,
  'invalid skin-map values must fail closed rather than produce a partial skeleton',
);

const curveSource = {
  skeleton: { spine: '3.8.11-beta' },
  skins: [{ name: 'default', attachments: {} }],
  animations: {
    IdleAnim: {
      bones: {
        BodyBone: {
          rotate: [
            { time: 0, angle: 0, curve: [0.25, 0, 0.75, 1] },
            { time: 2, angle: -0.05, curve: [0.313, 0, 0.648, 0.35] },
            { time: 4, angle: 0 },
          ],
        },
      },
      slots: {
        BodySlot: {
          color: [
            { time: 0, color: 'ffffffff', curve: [0.25, 0, 0.75, 1] },
          ],
        },
      },
    },
  },
};
const curveSourceText = JSON.stringify(curveSource);
const normalizedCurves = JSON.parse(normalizeSpineJsonForLegacy38Runtime(
  curveSourceText,
  '3.8.11-beta',
));
const rotateFrames = normalizedCurves.animations.IdleAnim.bones.BodyBone.rotate;
assert.deepEqual(
  rotateFrames[0],
  { time: 0, angle: 0, curve: 0.25, c2: 0, c3: 0.75, c4: 1 },
  'Spine 3.8 cubic curve arrays must be expanded into the legacy numeric curve/c2/c3/c4 fields',
);
assert.deepEqual(
  rotateFrames[1],
  { time: 2, angle: -0.05, curve: 0.313, c2: 0, c3: 0.648, c4: 0.35 },
  'non-symmetric cubic control points must retain their exact values',
);
assert.deepEqual(
  normalizedCurves.animations.IdleAnim.bones.BodyBone.rotate[2],
  { time: 4, angle: 0 },
  'linear timeline keys must remain unchanged',
);
assert.deepEqual(
  normalizedCurves.animations.IdleAnim.slots.BodySlot.color[0],
  { time: 0, color: 'ffffffff', curve: 0.25, c2: 0, c3: 0.75, c4: 1 },
  'curve normalization must cover slot timelines as well as bone timelines',
);
assert.equal(curveSourceText, JSON.stringify(curveSource),
  'curve normalization must not mutate the original source text');

assert.throws(
  () => normalizeSpineJsonForLegacy38Runtime(JSON.stringify({
    skeleton: { spine: '3.8.75' },
    animations: { IdleAnim: { bones: { root: { rotate: [{ time: 0, angle: 0, curve: [0.25, 1] }] } } } },
  }), '3.8.75'),
  /Invalid Spine 3.8 animation curve/,
  'malformed cubic curves must fail closed rather than inject NaN into runtime rotations',
);

const rangerPath = new URL('../library_02/Ranger-2026-11-23T21-19-55-600Z/Ranger.json', import.meta.url);
const rangerSourceText = readFileSync(rangerPath, 'utf8');
const rangerNormalized = JSON.parse(normalizeSpineJsonForLegacy38Runtime(
  rangerSourceText,
  '3.8.11-beta',
));
let rangerCurveArrays = 0;
let rangerRemainingCurveArrays = 0;
function countRangerCurveArrays(value) {
  if (Array.isArray(value)) {
    value.forEach(countRangerCurveArrays);
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value.curve)) rangerRemainingCurveArrays++;
  if (typeof value.curve === 'number') rangerCurveArrays++;
  Object.values(value).forEach(countRangerCurveArrays);
}
countRangerCurveArrays(rangerNormalized.animations);
assert.equal(rangerRemainingCurveArrays, 0,
  'the real Ranger 3.8 animation must not retain unsupported curve arrays');
assert.ok(rangerCurveArrays >= 100,
  'the real Ranger fixture must exercise the full set of cubic timeline conversions');
const rangerBodyRotation = rangerNormalized.animations.IdleAnim.bones.BodyBone.rotate[0];
assert.equal(rangerBodyRotation.curve, 0.25);
assert.equal(rangerBodyRotation.c2, 0);
assert.equal(rangerBodyRotation.c3, 0.75);
assert.equal(rangerBodyRotation.c4, 1);
assert.equal(readFileSync(rangerPath, 'utf8'), rangerSourceText,
  'the original Ranger JSON fixture must remain byte-identical');

console.log('SPINE_JSON_RUNTIME_COMPAT_TESTS_PASSED');
