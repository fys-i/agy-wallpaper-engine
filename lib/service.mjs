import { readFile, writeFile, mkdir, rename, unlink, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import { normalize } from './options.mjs';
import { HOME, HOME_ID, Library } from './library.mjs';
import { describe, openMedia } from './media.mjs';
import { posterData, readPoster } from './poster.mjs';

export const dataPath = () => path.join(homedir(),'.gemini','antigravity','plugin_data','agy-wallpaper-engine');

export async function openService({directory=dataPath(), library = new Library(), initial, nativeTheme=false}={}) {
  let value = initial;
  const settingsFile = directory && path.join(directory, 'settings.json');
  const posterFile = directory && path.join(directory,'startup-frame.json');
  const themeAssets = directory && nativeTheme && (nativeTheme===true ?
    fileURLToPath(new URL('../assets',import.meta.url)) : nativeTheme);
  if (!value && directory) {
    try {
      const info = await lstat(settingsFile);
      if (info.isFile() && info.size < 128*1024) value = JSON.parse(await readFile(settingsFile,'utf8'));
    } catch {}
  }
  let current = normalize(value);
  let themeState=current.nativeFrame && current.enabled && current.motion?'pending':'default';
  let frameVersion=0;
  async function syncTheme(poster){
    if(!themeAssets)return;
    try{
      const {updateThemeFrame}=await import('./native-frame.mjs');
      themeState=await updateThemeFrame(themeAssets,current,library.entries.get(current.id),poster);
    }catch{
      themeState='failed';
    }
  }
  const result=()=>themeAssets ? {themeState} : true;
  let pipe = Promise.resolve();
  let opening;
  const media = () => opening ||= openMedia().catch(e=>{opening = undefined; throw e;});
  function enqueue(task) {
    if (!directory) return Promise.resolve();
    const work = pipe.then(task);
    pipe = work.catch(()=>{});
    return work;
  }
  async function commit(file,state) {
    await mkdir(directory,{recursive:true});
    const tmp = file+'.'+process.pid+'.tmp';
    try {
      await writeFile(tmp, JSON.stringify(state,null,2)+'\n',{mode:0o600,flag:'wx'});
      await rename(tmp,file);
    } catch (error) {
      await unlink(tmp).catch(()=>{});
      throw error;
    }
  }
  async function discardPoster() {
    if(posterFile)await unlink(posterFile).catch(()=>{});
    frameVersion++;
    if(opening)(await opening)?.clearPoster();
  }

  // Prepare one selection in parallel with the native page's shell. Keep
  // this handle on the Node side only. A failed or stale read is retried.
  function prepareSelection(){
    if(!current.enabled)return;
    const snapshot=current;
    const ready=Promise.all([
      library.find(snapshot.id),
      snapshot.id!==HOME_ID && snapshot.motion ? readPoster(posterFile) : null
    ]);
    ready.catch(()=>{});
    return {snapshot,ready,frameVersion};
  }
  async function call(method, payload, prepared) {
    if (method === 'ping') return true;
    if (method === 'themeStatus') {await pipe;return result();}
    if (method === 'initial') {
      if (!current.enabled) {
        const snapshot=current;
        if(themeAssets && snapshot.nativeFrame)void enqueue(()=>current===snapshot ? syncTheme(null) : undefined);
        return {settings:{...snapshot},home:describe(HOME),selected:null,warning:'',nativeTheme:!!themeAssets,themeState};
      }
      const snapshot=current;
      const version=frameVersion;
      const selectedFiles=prepared?.snapshot===snapshot && prepared.frameVersion===version ?
        prepared.ready.catch(()=>prepareSelection()?.ready || []) : prepareSelection().ready;
      const [[selected,cached],server] = await Promise.all([selectedFiles,media()]);
      if(current!==snapshot || version!==frameVersion) return call('initial');
      const unavailable = !selected || (snapshot.hideMature && selected.adult);
      const home = server.present(HOME);
      const poster=posterData(cached,selected,snapshot);
      if(poster)server.setPoster(poster);
      if((cached && !poster) || (themeAssets && snapshot.nativeFrame)){
        // A different window may have refreshed the cache while this one
        // was mounting. Never discard or publish the older copy over it.
        void enqueue(async()=>{
          if(current!==snapshot || version!==frameVersion)return;
          if(cached && !poster)await discardPoster();
          if(themeAssets && snapshot.nativeFrame && current===snapshot)await syncTheme(poster);
        }).catch(()=>{});
      }
      return {
        settings: {...snapshot, id:unavailable ? HOME_ID : snapshot.id},
        nativeTheme:!!themeAssets,themeState,
        selected: unavailable ? home : server.present(selected), home,
        warning:unavailable ? '上次的壁纸不可用，已显示内置壁纸。' : ''
      };
    }
    if (method === 'list') {
      const entries = await library.list(payload?.refresh === true);
      const server = await media();
      server.prune(library.entries);
      return entries.map(server.present);
    }
    if (method === 'poster') {
      if (!posterFile) return false;
      const data=posterData(payload,library.entries.get(current.id),current);
      if (!data) return false;
      return enqueue(async()=>{
        if(!posterData(data,library.entries.get(data.id),current))return false;
        await commit(posterFile,data);
        frameVersion++;
        if(opening)(await opening)?.setPoster(data);
        if(current.nativeFrame)await syncTheme(data);
        return result();
      });
    }
    if (method === 'save') {
      const next = normalize(payload);
      const known = library.entries.get(next.id);
      if (!known || (known.adult && next.hideMature)) throw new Error('Unknown wallpaper');
      const clear = next.id!==current.id || next.fit!==current.fit ||
        (current.enabled && !next.enabled) || (current.motion && !next.motion);
      const linkChanged=next.nativeFrame!==current.nativeFrame;
      current = next;
      await enqueue(async()=>{
        await commit(settingsFile,next);
        if(clear)await discardPoster();
        if(themeAssets && (linkChanged || (clear && next.nativeFrame))){
          const frame=!clear && next.nativeFrame ? await readPoster(posterFile) : null;
          await syncTheme(frame);
        }
      });
      return result();
    }
    throw new Error('Unknown wallpaper action');
  }
  return {call,prepareSelection,async close(){ await pipe; (await opening)?.close(); }};
}
