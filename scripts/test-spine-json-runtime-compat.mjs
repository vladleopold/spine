import assert from 'node:assert/strict';
import { normalizeSpineJsonForLegacy38Runtime, normalizeSpine38CurveArrays } from './lib/spine-json-runtime-compat.mjs';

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
  animations: {
    IdleAnim: {
      bones: {
        BodyBone: {
          rotate: [
            { time: 0, angle: 0, curve: [0.25, 0, 0.75, 1] },
            { time: 2, angle: -0.05, curve: 'stepped' },
          ],
          translate: [{ time: 0, x: 0, y: 0, curve: [0, 0, 1, 1] }],
        },
      },
      slots: {
        EyeSlot: { color: [{ time: 0, color: 'ffffffff', curve: [0.2, 0.1, 0.8, 0.9] }] },
      },
      ik: {
        ArmIK: { mix: [{ time: 0, mix: 1, curve: [0.1, 0, 0.9, 1] }] },
      },
    },
  },
};
const curveSourceText = JSON.stringify(curveSource);
const curveSourceBuffer = Buffer.from(curveSourceText);
const curveResult = normalizeSpine38CurveArrays(curveSourceBuffer, '3.8.11-beta');
const normalizedCurves = JSON.parse(curveResult.json);
assert.equal(curveResult.normalizedCount, 4,
  'all legacy Spine 3.8 curve arrays across bone, slot and constraint timelines must be normalized');
assert.deepEqual(normalizedCurves.animations.IdleAnim.bones.BodyBone.rotate[0], {
  time: 0, angle: 0, curve: 0.25, c2: 0, c3: 0.75, c4: 1,
});
assert.equal(normalizedCurves.animations.IdleAnim.bones.BodyBone.rotate[1].curve, 'stepped',
  'stepped curves must remain unchanged');
assert.deepEqual(normalizedCurves.animations.IdleAnim.bones.BodyBone.translate[0], {
  time: 0, x: 0, y: 0, curve: 0, c2: 0, c3: 1, c4: 1,
});
assert.equal(normalizedCurves.animations.IdleAnim.slots.EyeSlot.color[0].c2, 0.1);
assert.equal(normalizedCurves.animations.IdleAnim.ik.ArmIK.mix[0].c4, 1);
assert.equal(curveSourceBuffer.toString('utf8'), curveSourceText,
  'curve normalization must not mutate the uploaded source buffer');

const modernCurveSource = JSON.stringify({
  skeleton: { spine: '4.3.0' },
  animations: {
    Idle: {
      bones: {
        root: {
          rotate: [{ time: 0, angle: 0, curve: [0.25, 0, 0.75, 1] }],
        },
      },
    },
  },
});
const modernCurveResult = normalizeSpine38CurveArrays(modernCurveSource, '4.3.0');
assert.equal(modernCurveResult.normalizedCount, 0);
assert.equal(modernCurveResult.json, modernCurveSource,
  'non-3.8 runtimes must receive curve data unchanged');

console.log('SPINE_JSON_RUNTIME_COMPAT_TESTS_PASSED');
