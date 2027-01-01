// Antigravity accepts only plugin-relative wallpaper assets. Both presets
// share this one small WebP. Never use a path supplied by the UI or Workshop.
import {lstat,realpath,readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {MAX_PREVIEW,posterData} from './poster.mjs';

async function verifyFolder(assets) {
  const info=await lstat(assets);
  if(!info.isDirectory() || info.isSymbolicLink() || relative(assets,await realpath(assets)))
    throw new Error('Invalid theme asset directory');
}
async function readAsset(file){
  const info=await lstat(file);
  if(!info.isFile() || info.isSymbolicLink() || info.size>MAX_PREVIEW)throw new Error('Invalid theme asset');
  return readFile(file);
}
export async function updateThemeFrame(assets,settings,item,cached){
  await verifyFolder(assets);
  const destination=join(assets,'agy-start.webp');
  const poster=settings.nativeFrame && posterData(cached,item,settings);
  const next=poster ? Buffer.from(poster.image,'base64') : await readAsset(join(assets,'agy-start-base.webp'));
  const state=poster?'linked':'default';
  const previous=await readAsset(destination).catch(error=>{
    if(error.code!=='ENOENT')throw error;
    return null;
  });
  // Avoid reloading watched plugin assets on every start, focus or slider.
  if(previous?.equals(next))return state;
  const temp=join(assets,'.agy-start-'+randomUUID()+'.tmp');
  try{
    await writeFile(temp,next,{mode:0o600,flag:'wx'});
    await rename(temp,destination);
  }catch(error){
    await unlink(temp).catch(()=>{});
    throw error;
  }
  return state;
}
