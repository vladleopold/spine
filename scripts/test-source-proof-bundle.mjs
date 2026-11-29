import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {resolveSourceProofBundle} from './lib/source-proof-bundle.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'spine-source-proof-'));
const id='ari-2026-11-25T03-22-30-920Z';
const previewPath=id;
const proofPath=path.join(root,id,'source-proof.json');
const filePath=path.join(root,id,'ari','Ari.json');
const payload=Buffer.from('{"bones":[],"skeleton":{"spine":"4.3.00"}}');
const sha256=createHash('sha256').update(payload).digest('hex');
try{
  fs.mkdirSync(path.dirname(filePath),{recursive:true});
  fs.writeFileSync(filePath,payload);
  const proof={
    type:'SpineLinkSourceProof',version:1,hashAlgorithm:'SHA-256',entryId:id,
    github:{owner:'vladleopold',repo:'spine',branch:'main',previewPath},
    files:[{name:'ari/Ari.json',bytes:payload.length,sha256}],
  };
  fs.writeFileSync(proofPath,JSON.stringify(proof));
  const entry={id,previewPath:'library_02/'+id};
  const found=resolveSourceProofBundle(root,entry);
  assert.equal(found.complete,true);
  assert.equal(found.reason,'COMPLETE');
  assert.equal(found.previewPath,previewPath);
  assert.equal(found.proofPath,id+'/source-proof.json');
  assert.deepEqual(found.files.map(file=>file.relativePath),['ari/Ari.json']);
  proof.files[0].name='ari\\\\Ari.json';
  fs.writeFileSync(proofPath,JSON.stringify(proof));
  const windowsPath=resolveSourceProofBundle(root,entry);
  assert.equal(windowsPath.complete,true,'single Windows separators normalize safely');
  proof.files[0].name='ari/Ari.json';
  fs.writeFileSync(proofPath,JSON.stringify(proof));

  // The proof is evidence, not permission to trust absent or altered bytes.
  fs.writeFileSync(filePath,Buffer.from('short'));
  const wrongSize=resolveSourceProofBundle(root,entry);
  assert.equal(wrongSize.complete,false);
  assert.equal(wrongSize.reason,'SOURCE_PROOF_SIZE_MISMATCH');
  const sameSizeTamper=Buffer.from(payload);
  sameSizeTamper[sameSizeTamper.length-2]^=1;
  fs.writeFileSync(filePath,sameSizeTamper);
  const tampered=resolveSourceProofBundle(root,entry);
  assert.equal(tampered.complete,false);
  assert.equal(tampered.reason,'SOURCE_PROOF_HASH_MISMATCH');

  proof.files[0].name='../outside.json';
  fs.writeFileSync(proofPath,JSON.stringify(proof));
  const traversal=resolveSourceProofBundle(root,entry);
  assert.equal(traversal.complete,false);
  assert.equal(traversal.reason,'SOURCE_PROOF_PATH_UNSAFE');

  proof.files[0].name='ari/Ari.json';
  proof.entryId='another-upload';
  fs.writeFileSync(proofPath,JSON.stringify(proof));
  const wrongEntry=resolveSourceProofBundle(root,entry);
  assert.equal(wrongEntry.complete,false);
  assert.equal(wrongEntry.reason,'SOURCE_PROOF_ENTRY_MISMATCH');

  const exporter=fs.readFileSync(new URL('./spine-export-webm.mjs',import.meta.url),'utf8');
  const prepare=fs.readFileSync(new URL('./prepare-render.mjs',import.meta.url),'utf8');
  assert.ok(exporter.includes('resolveSourceProofBundle(repoRoot, entry)'),
    'the renderer must use the proof-verified bundle as its source root');
  assert.ok(prepare.includes('source-proof.json'),
    'the render checkout must include the proof directory before resolving the bundle');

  console.log('PASS source-proof bundle discovery: isolated path, SHA-256, entry binding, traversal rejection');
}finally{
  fs.rmSync(root,{recursive:true,force:true});
}
