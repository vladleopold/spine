import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

function safeRelativePath(value){
  const raw=String(value||'').replace(/\\\\/g,'/');
  if(!raw||raw.startsWith('/')||/^[a-zA-Z]:/.test(raw))return '';
  const parts=raw.split('/');
  if(parts.some(part=>!part||part==='.'||part==='..'))return '';
  return parts.join('/');
}

function inside(root,relative){
  const safe=safeRelativePath(relative);
  if(!safe)return '';
  const absolute=path.resolve(root,...safe.split('/'));
  return absolute.startsWith(path.resolve(root)+path.sep)?absolute:'';
}

function result(reason,extra={}){
  return {complete:false,reason,proofPath:'',previewPath:'',files:[],...extra};
}

/**
 * Resolve and verify a source bundle using the upload's own immutable proof.
 * This function only reads files. It never copies, rewrites, or repairs them.
 */
export function resolveSourceProofBundle(repoRoot,entry){
  const id=String(entry?.id||'');
  if(!/^[a-zA-Z0-9._-]{1,220}$/.test(id)||id.includes('..'))
    return result('SOURCE_PROOF_ENTRY_INVALID');

  const candidates=[
    entry?.sourceProofPath,
    entry?.sourceProof?.proofPath,
    entry?.blockchainAnchor?.sourceProofPath,
    entry?.blockchainAnchor?.proofPath,
    entry?.previewPath?path.posix.join(String(entry.previewPath),'source-proof.json'):'',
    path.posix.join(id,'source-proof.json'),
  ].map(safeRelativePath).filter(Boolean);
  let selected='';
  let proof;
  for(const candidate of [...new Set(candidates)]){
    const filename=inside(repoRoot,candidate);
    if(!filename||!fs.existsSync(filename))continue;
    try{
      const parsed=JSON.parse(fs.readFileSync(filename,'utf8'));
      if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){
        selected=candidate;
        proof=parsed;
        break;
      }
    }catch{}
  }
  if(!selected)return result('SOURCE_PROOF_NOT_FOUND');
  if(proof.type!=='SpineLinkSourceProof'||proof.version!==1||
      proof.hashAlgorithm!=='SHA-256')
    return result('SOURCE_PROOF_FORMAT_UNSUPPORTED',{proofPath:selected});
  if(String(proof.entryId||'')!==id)
    return result('SOURCE_PROOF_ENTRY_MISMATCH',{proofPath:selected});

  const previewPath=safeRelativePath(proof.github?.previewPath);
  if(!previewPath)return result('SOURCE_PROOF_PATH_UNSAFE',{proofPath:selected});
  const previewRoot=inside(repoRoot,previewPath);
  if(!previewRoot||!fs.existsSync(previewRoot)||!fs.statSync(previewRoot).isDirectory())
    return result('SOURCE_PROOF_BUNDLE_MISSING',{proofPath:selected,previewPath});

  if(!Array.isArray(proof.files)||proof.files.length===0)
    return result('SOURCE_PROOF_FILES_INVALID',{proofPath:selected,previewPath});
  const verified=[];
  for(const item of proof.files){
    const relativePath=safeRelativePath(item?.name||item?.path||item?.relativePath);
    if(!relativePath)return result('SOURCE_PROOF_PATH_UNSAFE',{proofPath:selected,previewPath});
    const filename=inside(previewRoot,relativePath);
    if(!filename)return result('SOURCE_PROOF_PATH_UNSAFE',{proofPath:selected,previewPath});
    try{
      const realRoot=fs.realpathSync(previewRoot);
      const realFile=fs.realpathSync(filename);
      if(!realFile.startsWith(realRoot+path.sep)||!fs.statSync(realFile).isFile())
        return result('SOURCE_PROOF_PATH_UNSAFE',{proofPath:selected,previewPath});
      const bytes=fs.readFileSync(realFile);
      if(Number.isFinite(Number(item.bytes))&&Number(item.bytes)!==bytes.length)
        return result('SOURCE_PROOF_SIZE_MISMATCH',{proofPath:selected,previewPath});
      const expected=String(item.sha256||'').toLowerCase();
      if(!/^[a-f0-9]{64}$/.test(expected))
        return result('SOURCE_PROOF_HASH_INVALID',{proofPath:selected,previewPath});
      const actual=createHash('sha256').update(bytes).digest('hex');
      if(actual!==expected)
        return result('SOURCE_PROOF_HASH_MISMATCH',{proofPath:selected,previewPath});
      verified.push({relativePath,bytes:bytes.length,sha256:actual});
    }catch{
      return result('SOURCE_PROOF_FILE_MISSING',{proofPath:selected,previewPath});
    }
  }
  return {complete:true,reason:'COMPLETE',proofPath:selected,previewPath,files:verified};
}
