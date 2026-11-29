import assert from 'node:assert/strict';
import {resolveSourceProofBundle} from './lib/source-proof-bundle.mjs';

const cases=[
  {
    id:'ari-2026-11-25T03-22-30-920Z',
    expected:['ari/Ari.atlas','ari/Ari.json','ari/Ari.png'],
  },
  {
    id:'ranger-2026-11-25T03-20-33-422Z',
    expected:['ranger/Ranger.atlas','ranger/Ranger.json','ranger/Ranger.png'],
  },
];

for(const item of cases){
  const result=resolveSourceProofBundle(process.cwd(),{
    id:item.id,
    // Deliberately use the indexed library path. The proof's own verified
    // previewPath must discover the original upload folder at repository root.
    previewPath:`library_02/${item.id}`,
  });
  assert.equal(result.complete,true,`${item.id}: ${result.reason}`);
  assert.equal(result.previewPath,item.id);
  assert.deepEqual(result.files.map(file=>file.relativePath).sort(),[...item.expected].sort());
  console.log(`SOURCE_PROOF_REAL_BUNDLE_PASS files=${result.files.length}`);
}
