// Runs only inside the sandboxed wallpaper frame. Never runs Workshop JavaScript.
(() => {
  'use strict';
  // In an opaque frame Chromium can throw even on "typeof caches".
  // Mark storage unavailable so the renderer uses its in-memory backend.
  try { void window.caches; } catch {
    Object.defineProperty(window,'caches',{value:undefined});
  }
  const stage = document.getElementById('stage');
  const send = event => parent.postMessage({source:'agy-we-player',event},'*');
  let scene, started = false, playing = true, fit = 'cover', fps = 30;
  const fail = () => send('error');
  let wantPoster=false, captured='', posterJob=0, idleJob=0;
  // Only the scene's own canvas is accessible in this opaque frame. Encode
  // once, off the startup path. No capturing of the desktop or other UI.
  async function remember(){
    idleJob=posterJob=0;
    if(!scene || !playing || !wantPoster || captured===fit || document.hidden)return;
    const canvas=stage.querySelector('canvas[data-webwallgl-gl]') || stage.querySelector('canvas');
    if(!canvas?.width || !canvas.height)return;
    const view=fit;
    captured=view;
    try {
      const copy=document.createElement('canvas');
      const ctx=copy.getContext('2d',{alpha:false});
      // Keep the scene canvas resolution. Only use a smaller encode if
      // the high-detail WebP cannot fit in the single-frame cache.
      for(const [limit,quality] of [[1600,.91],[1600,.80],[1280,.72]]) {
        const scale=Math.min(1,limit/Math.max(canvas.width,canvas.height));
        copy.width=Math.round(canvas.width*scale);copy.height=Math.round(canvas.height*scale);
        ctx.drawImage(canvas,0,0,copy.width,copy.height);
        const blob=await new Promise(ok=>copy.toBlob(ok,'image/webp',quality));
        if(!blob || !scene || view!==fit || !wantPoster)return;
        if(blob.size>192*1024)continue;
        const reader=new FileReader();
        reader.onload=()=>{
          if(scene && view===fit && wantPoster && reader.result.startsWith('data:image/webp;base64,'))
            parent.postMessage({source:'agy-we-player',event:'poster',fit:view,image:reader.result.split(',')[1]},'*');
        };
        reader.readAsDataURL(blob);return;
      }
    }catch{} // The preview is optional.
  }
  function planPoster(){
    if(!wantPoster){captured='';return;}
    if(!playing || !scene || captured===fit || posterJob || idleJob)return;
    posterJob=setTimeout(()=>{
      posterJob=0;
      if(window.requestIdleCallback)idleJob=requestIdleCallback(remember,{timeout:1600});
      else void remember();
    },900);
  }
  // The standalone HTML can also receive user-selected File objects. These are
  // read lazily by the sandbox, never through a file:// network request.
  function localSource(data) {
    const project = {type:'scene',file:data.entry,general:data.general || {}};
    if (data.pkg) return WebWallGL.fileSource(data.pkg,project);
    const assets = new Map(data.files);
    const read = async name=>{
      const source=assets.get(name.toLowerCase().replaceAll('\\','/'));
      return source ? new Uint8Array(await source.arrayBuffer()) : null;
    };
    return {project:async()=>project,sceneDir:async()=>({entry:data.entry,read}),
      scenePkg:async()=>{throw new Error('No scene package');}};
  }
  async function load(local) {
    if (!window.WebWallGL || started) return;
    started = true;
    try {
      const source = local ? localSource(local) : WebWallGL.httpSource(stage.dataset.base.replace(/\/$/,''), {credentials:'omit',referrerPolicy:'no-referrer'});
      const initialFit=fit,initialFps=fps;
      scene = await WebWallGL.mount(stage, {
        source, fit, fps, renderDpr:Math.min(1,1600 / Math.max(1,innerWidth,innerHeight)), videoTexScale:.5,
        volume:0, scriptTrust:'off', webSandbox:'strict', audio:null, media:null,
        localAssets:'off', autoQuality:true, quality:{particles:'medium'}, autoRecover:false,
        onError:fail
      });
      if(initialFit!==fit)scene.setFit(fit);
      if(initialFps!==fps)scene.setFps(fps);
      if (!playing) scene.pause();
      send('ready');planPoster();
    } catch { fail(); }
  }
  addEventListener('message',e=>{
    if (e.source !== parent || e.data?.source !== 'agy-we-control') return;
    const v = e.data;
    const priorFit=fit,priorFps=fps,wasPlaying=playing;
    fit = v.fit === 'contain' ? 'contain' : 'cover';
    fps = [20,24,30,45,60,90,120].includes(v.fps) ? v.fps : 30;
    playing = !!v.playing;
    wantPoster=!!v.wantPoster;
    if (scene) {
      if(priorFit!==fit)scene.setFit(fit);
      if(priorFps!==fps)scene.setFps(fps);
      if(playing!==wasPlaying){if(playing)scene.resume();else scene.pause();}
      planPoster();
    } else if (playing && (v.files || stage.dataset.base)) load(v.files);
  });
  addEventListener('pagehide',event=>{
    if(event.persisted)return;
    clearTimeout(posterJob);
    if(idleJob)window.cancelIdleCallback?.(idleJob);
    scene?.destroy(); scene = null;
  });
  if (window.WebWallGL) send('waiting'); else fail();
})();
