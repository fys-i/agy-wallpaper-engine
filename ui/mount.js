function mountWallpaper({call,css,demo,desktop=false,started}) {
  // Only relative milestones for this document, kept in memory. The first
  // contentful paint is the browser's first content, not an OS launch time.
  const mounted=performance.now(), backend=started-performance.timeOrigin;
  let measuring=desktop && !document.hidden && Number.isFinite(backend), awaitingMotion=false;
  // Read only readiness of a native background, never its source or pixels.
  const alreadyLoaded=measuring && Array.from(document.querySelectorAll(
    '[data-plugin-theme-wallpaper] img:is([data-testid="plugin-theme-home-wallpaper"],[data-testid="plugin-theme-chat-wallpaper"])'
  )).some(img=>img.complete && img.naturalWidth>0);
  const abort = new AbortController();
  const {signal} = abort;
  const style = element('style','',css.wallpaper);
  style.id='agy-wallpaper-style';document.head.append(style);
  const listeners = new Set();
  let visible=false, activePanel=null, saved, saveTimer, appReady=false, destroyed=false;
  let heartbeat, misses=0, epoch=0, hasPixels=!desktop, frozen=false;
  const model = {
    warn(text){model.error=text;emit('error');},
    prefs:normalize(), selected:null, home:null, items:null, loading:false, error:'', message:'',
    playback:{kind:'off',message:''}, revision:0, demo, startup:null, nativeTheme:desktop, themeState:'default',
    listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
    change, list, select,
    large(){engine.playLarge();},
    previewing(value){engine.allowPreview(value);}
  };
  function emit(reason) {
    for (const fn of listeners) fn(reason);
    demo?.update?.(model,reason);
  }
  function reportTheme(reply){
    if(reply?.themeState && !destroyed && model.themeState!==reply.themeState){
      model.themeState=reply.themeState;
      emit('theme');
    }
    return reply;
  }
  const engine = createWallpaper({signal,sceneDocument:demo?.sceneDocument,
    savePoster:desktop ? data=>call('poster',data).then(reportTheme) : null,
    // Reveal the client surfaces together with a decoded still or live frame.
    // Do not flash a blank tint while the first media request is outstanding.
    present(source){
      if(destroyed)return;
      if(!hasPixels){hasPixels=true;refresh();}
      if(measuring && visible){
        measuring=false;
        awaitingMotion=source==='cache';
        model.startup={source,mounted,backend,alreadyLoaded,ready:performance.now()};
        emit('startup');
      }else if(awaitingMotion && visible && source==='live'){
        awaitingMotion=false;
        model.startup.live=performance.now();
        emit('startup');
      }
    },
    status(kind,message){
    if (model.playback.kind===kind && model.playback.message===message) return;
    model.playback={kind,message};emit('playback');
  }});
  const ui=integrate({signal,enabled:()=>appReady && model.prefs.enabled && hasPixels,refresh, demo,
    openPanel(host,options){
      activePanel=buildPanel(host,css.controls,model,options);
      if(model.nativeTheme)void call('themeStatus').then(reportTheme).catch(()=>{});
      void list();
      return ()=>{activePanel?.destroy();activePanel=null;};
    }
  });
  function refresh() {
    if (destroyed || !document.body || !document.head) return;
    if(!style.isConnected)document.head.append(style);
    engine.repair();
    if(desktop && !engine.hasPicture())hasPixels=false;
    visible=ui.markViews();
    if (appReady) {
      const transient=desktop && !visible && ui.betweenViews();
      engine.paint(model.selected,model.prefs,visible,transient);
      if(!visible && desktop && !transient)hasPixels=false;
    }
  }
  function flush() {
    clearTimeout(saveTimer);
    if (!saved) return;
    const snapshot=saved;saved=null;
    return call('save',snapshot).then(reportTheme).catch(()=>{
      model.error='本次设置未保存，请检查本机壁纸服务。'; emit('error');
    });
  }
  function change(patch, isSlider=false) {
    const before = model.prefs;
    const next=normalize({...before,...patch});
    if(next.nativeFrame!==before.nativeFrame && desktop)model.themeState='pending';
    if(next.id!==before.id || !next.enabled || next.motion!==before.motion)measuring=awaitingMotion=false;
    if (next.hideMature && model.selected?.adult) next.id=model.home.id;
    if(next.id!==before.id) model.selected=model.items?.find(x=>x.id===next.id) || model.home;
    model.prefs = next;
    if(!next.enabled && desktop)hasPixels=false;
    model.message = ''; model.error='';
    if (before.enabled!==next.enabled) refresh();
    else if(appReady) engine.paint(model.selected,next,visible);
    saved=next;
    clearTimeout(saveTimer);
    // Do not leave a privacy choice waiting behind a debounced slider.
    if(next.nativeFrame!==before.nativeFrame)void flush();
    else saveTimer=setTimeout(flush,isSlider?320:80);
    emit(isSlider?'slider':patch.favorites || before.hideMature!==next.hideMature ?'filter':
      next.id!==before.id?'selection':'settings');
  }
  function select(item) {
    if (!item || item.adult && model.prefs.hideMature) return;
    change({id:item.id,enabled:true});
  }
  let request = null;
  async function list(reload=false) {
    if (!appReady) {await initialized; if(!appReady || destroyed) return [];}
    if (request) return request;
    if (!reload && model.items) return model.items;
    model.loading=true;model.error='';emit('loading');
    request = call('list',{refresh:reload}).then(items=>{
      if (destroyed) return [];
      model.items=items; model.revision++;
      model.home=items.find(i=>i.id==='seaside') || model.home;
      const next = items.find(i=>i.id===model.prefs.id);
      if (!next) {
        model.selected=model.home; model.prefs.id=model.home.id;
        model.message='这张壁纸已移除，暂用内置壁纸。';
      } else model.selected=next;
      engine.paint(model.selected,model.prefs,visible);
      return items;
    }).catch(()=>{model.error='读取失败，请刷新壁纸库。';return [];}).finally(()=>{
      model.loading=false;request=null;emit('library');
    });
    return request;
  }
  const initialized=call('initial').then(data=>{
    if (destroyed) return;
    Object.assign(model,{home:data.home,selected:data.selected,prefs:normalize(data.settings),message:data.warning || '',
      nativeTheme:desktop && !!data.nativeTheme,themeState:data.themeState || 'default'});
    if(!model.prefs.enabled)measuring=false;
    appReady=true;refresh();emit('ready');
    demo?.ready?.(api);
  }).catch(()=>{
    model.error='无法连接本机壁纸服务。'; emit('error');
  });
  function destroy() {
    if (destroyed) return;
    destroyed=true; void flush();
    clearInterval(heartbeat);
    abort.abort(); engine.destroy(); style.remove();listeners.clear();
  }
  function hide(){
    epoch++;misses=0;measuring=awaitingMotion=false;
    engine.suspend();
  }
  function show(){
    if(document.hidden || frozen || destroyed || !document.body)return;
    // A host may replace the shell or reset its attributes in the tray.
    // Restore styles before unpausing a retained player or starting GL.
    refresh();
    engine.resume();
  }
  document.addEventListener('visibilitychange',()=>document.hidden?hide():show(),{signal});
  document.addEventListener('freeze',()=>{frozen=true;hide();},{signal});
  document.addEventListener('resume',()=>{frozen=false;show();},{signal});
  window.addEventListener('focus',show,{signal});
  window.addEventListener('blur',engine.sync,{signal});
  window.addEventListener('pageshow',()=>{frozen=false;show();},{signal});
  window.addEventListener('pagehide',e=>{
    if(e.persisted){frozen=true;hide();}else destroy();
  },{signal});
  if (desktop) {
    // A hard stop on Windows can end a sidecar without SIGTERM. Restore the original
    // UI on loss of the host binding, even if the Electron page itself stays open.
    heartbeat=setInterval(async()=>{
      if(document.hidden || frozen)return;
      const id=epoch;
      try {await call('ping');if(id===epoch)misses=0;}
      catch {if(id===epoch && ++misses>=2)destroy();}
    },25000);
  }
  const api={model,initialized,destroy,refresh,flush,
    openSettings:ui.open, dismiss:ui.dismiss, clearNavigation:ui.clearNavigation,check:ui.check};
  return api;
}
