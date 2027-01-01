// Keep at most one player. A wallpaper frame is never a desktop screenshot.
function createWallpaper({status,sceneDocument,signal,savePoster,present}) {
  const layer = element('div');
  layer.id = 'agy-we-background';
  layer.hidden = true;
  if(savePoster)layer.dataset.aweDesktop='';
  layer.setAttribute('aria-hidden','true');
  layer.setAttribute('data-agy-ext-root','');
  layer.inert = true;
  const surface = element('div','awe-picture');
  layer.append(surface);
  document.body.prepend(layer);
  let state=normalize(), item, video, frame, sourceKey, generation=0, readyTimer, mayStart, isVisible=false;
  let largeID='', override=false, pendingFiles;
  let playerReady=false, frameStarted=false, lastControl='';
  let raf=0, idle=0, timer=0, retireTimer=0, cover, decoding;
  let hasPoster=false, queued=false, activity;
  let suspended=document.hidden, waking=0, parked=0;
  const playing=()=>isVisible && state.enabled && state.motion && !document.hidden && !suspended && !waking &&
    (override || !state.pauseOnBlur || document.hasFocus());
  const current=()=>state.enabled && isVisible;
  function dropCover(){
    if(decoding){
      decoding.onload=decoding.onerror=null;
      decoding.removeAttribute('src');decoding=null;
    }
    cover?.remove();cover=null;
  }
  function release() {
    ++generation;
    mayStart=null;pendingFiles=null;
    playerReady=false;frameStarted=false;lastControl='';
    hasPoster=false;queued=false;
    clearTimeout(readyTimer);clearTimeout(retireTimer);clearTimeout(timer);
    clearTimeout(parked);parked=readyTimer=0;
    cancelAnimationFrame(waking);waking=0;
    activity?.abort();activity=null;
    cancelAnimationFrame(raf);
    if(idle)window.cancelIdleCallback?.(idle);
    idle=raf=timer=0;
    dropCover();
    if (video) {
      video.onloadeddata=video.onerror=null;
      video.pause();video.removeAttribute('src');video.load();video.remove();video=null;
    }
    if (frame) {frame.remove();frame=null;}
  }
  function post(files) {
    if (files)pendingFiles=files;
    const play=playing();
    if (!frameStarted || !frame?.contentWindow) return;
    const wantPoster=!!(savePoster && !hasPoster && !item.adult && item.mediaModified && item.size<=256*1024*1024);
    const control=state.fit+'/'+state.fps+'/'+play+'/'+wantPoster;
    if (control===lastControl && !pendingFiles)return;
    lastControl=control;
    frame.contentWindow.postMessage({source:'agy-we-control',fit:state.fit,fps:state.fps,playing:play,
      wantPoster,files:play?pendingFiles:null},'*');
    if (play) pendingFiles=null;
  }
  function fallback(msg) {
    release();
    status('fallback',msg);
    showCover(item.preview,generation,false,false,true);
  }
  // Never present mismatched Workshop crops as a full-window placeholder.
  function showCover(src,rev,canPlay,cached=false,failed=false) {
    if (!src) {
      if (!canPlay && !failed)status('fallback','此项目没有可用封面，请换一张壁纸。');
      return;
    }
    const img=decoding=new Image();
    img.alt='';img.decoding='async';img.referrerPolicy='no-referrer';
    img.fetchPriority=cached || !canPlay ? 'high' : 'low';
    img.onload=async()=>{
      if(rev!==generation || decoding!==img || playerReady)return;
      const ratio=(img.naturalWidth/img.naturalHeight)/(Math.max(1,innerWidth)/Math.max(1,innerHeight));
      // A minimized window can report a tiny or zero viewport. A validated
      // frame from the current scene still fits when the window is restored.
      const wrongShape=canPlay && !cached && Math.abs(Math.log(ratio))>.23;
      if(wrongShape){
        decoding=null;
        return;
      }
      try {await img.decode();}catch{img.onerror?.();return;}
      if(rev!==generation || decoding!==img || playerReady)return;
      decoding=null;
      if(cached)img.dataset.awePoster='';
      surface.prepend(img);
      cover=img;
      if(!cached && (item.previewGif || item.gif || /\.gif(?:$|[?#])/i.test(src))) {
        cover=freezeThumbnail(img,1900) || img;
      }
      present(cached?'cache':'static');
      if(!canPlay && !failed && !(state.motion && ['scene','video'].includes(item.kind))) status(item.kind==='preview'?'fallback':'static',
        item.kind==='preview'?'仅使用封面，不执行网页或应用。':'静态显示');
    };
    img.onerror=()=>{
      if(rev!==generation || decoding!==img)return;
      decoding=null;
      if(cached){
        hasPoster=false;sync();
      } else if(!canPlay && !failed)status('missing','文件不可用，请重新选择壁纸。');
    };
    img.src=src;
  }
  function reveal(node,rev) {
    if(rev!==generation || playerReady)return;
    clearTimeout(readyTimer);readyTimer=0;
    playerReady=true;
    // A cached frame and a live frame may have different animation times.
    // Blending them visibly doubles moving edges for the entire transition.
    if(savePoster)node.style.transition='none';
    node.style.opacity='1';
    if(savePoster)dropCover();
    else retireTimer=setTimeout(()=>{if(rev===generation)dropCover();},300);
    present('live');
    sync();
  }
  function startVideo(rev) {
    const v=video=document.createElement('video');
    v.muted=true;v.defaultMuted=true;v.volume=0;v.loop=true;v.playsInline=true;
    v.preload='metadata';v.disablePictureInPicture=true;v.disableRemotePlayback=true;
    v.style.opacity='0';v.tabIndex=-1;
    v.onloadeddata=()=>reveal(v,rev);
    v.onerror=()=>{if(rev===generation)fallback('当前无法解码视频，已使用封面。');};
    surface.append(v);v.src=item.url;
  }
  async function startScene(rev) {
    const f=frame=document.createElement('iframe');
    f.setAttribute('sandbox','allow-scripts');
    f.setAttribute('allow',"camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; autoplay 'none'");
    f.tabIndex=-1;f.referrerPolicy='no-referrer';f.title='场景壁纸';
    f.style.opacity='0';
    try {
      if(item.scene)f.src=item.scene;
      else if(sceneDocument){
        const html=await sceneDocument(item);
        if(rev!==generation)return;
        f.srcdoc=html;
      }else throw new Error('No scene');
      if(rev===generation)surface.append(f);
    }catch{if(rev===generation)fallback('场景不可用，已使用封面。');}
  }
  // Let the desktop commit a frame first. The idle timeout is an upper
  // bound for a busy app, not a mandatory pause on an idle machine.
  function queuePlayer(){
    if(queued || !mayStart)return;
    const rev=generation;
    queued=true;
    const now=performance.now(), latest=now+1200, settleDeadline=now+230;
    // Leave room for a second input event even on fast displays. This
    // applies to GL only, after the client and still image are available.
    let quietUntil=savePoster && item.kind==='scene' ? now+105 : 0;
    const run=()=>{
      if(rev!==generation)return;
      idle=0;
      const wait=Math.min(quietUntil,latest)-performance.now();
      if(wait>1 && playing()){
        timer=setTimeout(whenIdle,Math.ceil(wait));return;
      }
      activity?.abort();activity=null;
      queued=false;
      if(!playing() || !mayStart)return;
      const start=mayStart;
      mayStart=null;pendingFiles=null;
      status('loading',item.kind==='scene'?'正在加载场景…':'正在加载视频…');
      start();
      checkTimeout();
    };
    if(item.kind==='video'){run();return;}
    // Only during startup, prefer the user's input over GL initialization.
    // The handlers only move a deadline; they never access event contents.
    if(savePoster){
      activity=new AbortController();
      const busy=()=>{quietUntil=performance.now()+210;};
      for(const name of ['beforeinput','wheel','pointerdown'])
        window.addEventListener(name,busy,{passive:true,capture:true,signal:activity.signal});
    }
    const whenIdle=()=>{
      if(rev!==generation)return;
      const remaining=latest-performance.now();
      if(window.requestIdleCallback && remaining>1)idle=requestIdleCallback(run,{timeout:Math.min(180,Math.ceil(remaining))});
      else run();
    };
    let last=performance.now(),stable=0;
    const settle=()=>{
      if(rev!==generation)return;
      const now=performance.now();
      stable=now-last<50?stable+1:0;
      last=now;
      if(savePoster && stable<3 && now<settleDeadline) {
        raf=requestAnimationFrame(settle);return;
      }
      whenIdle();
    };
    raf=requestAnimationFrame(settle);
  }
  // Sleeping or waiting for focus must not consume the player's load budget.
  function checkTimeout(){
    if(playerReady || !playing() || !(video || frame)){
      clearTimeout(readyTimer);readyTimer=0;
    }else if(!readyTimer){
      const rev=generation;
      readyTimer=setTimeout(()=>{
        readyTimer=0;
        if(rev===generation && !playerReady && playing())fallback('加载超时，已使用封面。');
      },30000);
    }
  }
  function sync() {
    if (!sourceKey)return;
    checkTimeout();
    if (playing() && mayStart)queuePlayer();
    if(video) {
      if(playing() && video.paused) {
        const v=video;
        v.play().catch(e=>{
          if(v===video && e.name!=='AbortError' && playing())fallback('当前无法播放视频，已使用封面。');
        });
      } else if(!playing())video.pause();
    }
    if(frame)post();
    if(playerReady)status(playing()?'live':'paused',playing()?
      item.kind==='scene'?'场景播放中':'视频播放中':'已自动暂停');
    if(mayStart && !playing())status('paused','已暂停，返回窗口后播放。');
  }
  function paint(next,prefs,visible,transient=false){
    const previous=item, priorFit=state.fit;
    state=prefs;item=next;isVisible=visible;
    if(previous?.id!==next?.id)largeID='';
    if(priorFit!==state.fit)hasPoster=false;
    const body=document.body;
    const candidate=state.enabled && item ? [item.id,item.modified,item.mediaModified,item.localScene,
      ['video','scene'].includes(item.kind) && state.motion,largeID].join('|'):'';
    // A brief shell remount should not throw away a ready GPU canvas. Keep
    // it paused and invisible, with its dimensions intact. A real departure
    // releases it. Never retain across a selection change or an explicit off.
    if(!visible && transient && candidate && candidate===sourceKey){
      layer.style.visibility='hidden';
      body.style.removeProperty('--awe-glass');
      if(!suspended && !document.hidden && !parked)parked=setTimeout(()=>{
        parked=0;
        if(!isVisible && !suspended && !document.hidden)paint(item,state,false);
      },800);
      sync();return;
    }
    clearTimeout(parked);parked=0;
    layer.style.removeProperty('visibility');
    const key=current()?candidate:'';
    layer.hidden=!key;
    if(key){
      body.style.setProperty('--awe-glass',String(state.glass/100));
      const min=body.dataset.aweMode==='light' ? .22 : 0;
      layer.style.setProperty('--awe-dim',String(min+(1-min)*state.dim/100));
      layer.style.setProperty('--awe-filter',state.blur?'blur('+state.blur+'px)':'none');
      layer.style.setProperty('--awe-margin',state.blur*2+'px');
      layer.style.setProperty('--awe-fit',state.fit);
    }else body.style.removeProperty('--awe-glass');
    if(key===sourceKey && previous?.url===item?.url && previous?.scene===item?.scene &&
      previous?.preview===item?.preview){sync();return;}
    sourceKey=key;
    release();surface.replaceChildren();
    if(!key){status('off',state.enabled?'离开会话时暂停':'壁纸已关闭');return;}
    const rev=generation;
    const dynamic=state.motion && ['video','scene'].includes(item.kind);
    const playable=dynamic && (item.kind==='scene'?item.scene || item.localScene:item.url);
    const large=item.kind==='scene' && item.size>256*1024*1024 && largeID!==item.id;
    const use=!!(playable && !large);
    const cached=!!(use && item.poster && item.posterFit===state.fit);
    const src=cached?item.poster:item.kind==='image'?item.url||item.preview:item.preview;
    status('loading','正在载入…');
    // An old frame can bridge the first upgrade. Refresh it once, in idle
    // time, after the actual canvas is available. Decode and settle in parallel.
    hasPoster=cached && item.posterVersion===2;
    if(!savePoster || !use || cached)showCover(src,rev,use,cached);
    if(use)mayStart=()=>item.kind==='video'?startVideo(rev):startScene(rev);
    else if(large && playable)status('large','大型场景默认显示封面');
    else if(dynamic && !playable)status('poster',item.kind==='scene'?'当前使用场景封面':'当前使用视频封面');
    sync();
  }
  window.addEventListener('message',e=>{
    if(!frame || e.source!==frame.contentWindow || e.data?.source!=='agy-we-player')return;
    if(e.data.event==='waiting'){
      frameStarted=true;lastControl='';post(item.scene?undefined:item.files);
    }
    if(e.data.event==='ready')reveal(frame,generation);
    if(e.data.event==='poster' && savePoster && !hasPoster && playerReady && state.fit===e.data.fit &&
       !item.adult && typeof e.data.image==='string' && e.data.image.length<=262144) {
      const rev=generation, fit=state.fit;
      savePoster({version:2,id:item.id,size:item.size,modified:item.modified,mediaModified:item.mediaModified,
        fit,image:e.data.image}).then(saved=>{
          if(saved && rev===generation && fit===state.fit)hasPoster=true;
        }).catch(()=>{});
    }
    if(e.data.event==='error')fallback('场景渲染失败，已使用封面。');
  },{signal});
  function suspend(){
    suspended=true;
    cancelAnimationFrame(waking);waking=0;
    clearTimeout(parked);parked=0;
    sync();
  }
  function resume(){
    if(document.hidden)return;
    if(!suspended){sync();return;}
    suspended=false;
    if(!isVisible){paint(item,state,false,true);return;}
    // Preserve the paused frame for the first compositor pass. No new player,
    // thumbnail or readback is needed on an ordinary tray return.
    if(playerReady && (frame || video)){
      waking=requestAnimationFrame(()=>{
        waking=requestAnimationFrame(()=>{waking=0;sync();});
      });
    }else sync();
  }
  function repair(){
    if(layer.isConnected && surface.isConnected && (!frame || frame.isConnected || (sceneDocument && !frameStarted)) &&
       (!video || video.isConnected) && (!cover || cover.isConnected))return false;
    release();sourceKey=undefined;layer.hidden=true;
    surface.replaceChildren();layer.replaceChildren(surface);
    document.body.prepend(layer);
    return true;
  }
  return {
    paint,repair,suspend,resume,sync,hasPicture:()=>!!cover || playerReady,
    playLarge(){largeID=item.id;paint(item,state,isVisible);},
    allowPreview(value){override=value;sync();},
    destroy(){release();layer.remove();document.body?.style.removeProperty('--awe-glass');}
  };
}

// Replace animated Workshop thumbnails with a single downscaled frame. Never read pixels
// from a cross-origin image. drawImage works for display without making the canvas readable.
function freezeThumbnail(image,maxWidth) {
  if (!image.naturalWidth || !image.parentNode) return;
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,maxWidth/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width = Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
    canvas.className = image.className;
    canvas.setAttribute('aria-hidden','true');
    canvas.getContext('2d',{alpha:true}).drawImage(image,0,0,canvas.width,canvas.height);
    image.replaceWith(canvas);
    image.removeAttribute('src');
    return canvas;
  } catch { /* The original image remains usable when canvas is unavailable. */ }
}
