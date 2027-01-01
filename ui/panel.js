function buildPanel(host,css,model,options) {
  const shadow = host.attachShadow({mode:'open'});
  const scope = new AbortController();
  const signal = scope.signal;
  let filter = 'all', query='', lastDrawn, currentCover=null, page=0, shown=[], observer, releasePeek;
  const types={image:'图片',video:'视频',scene:'场景',preview:'封面'};
  const sourceName={builtin:'内置',workshop:'创意工坊',mine:'我的项目',default:'Steam 自带',local:'本地文件'};
  const sheet = element('style','',css);
  const root = element('section','pane');
  root.setAttribute('aria-label','agy-wallpaper-engine 壁纸设置');
  const top = element('header','toolbar',element('h2','','agy-wallpaper-engine'));
  const switchers = [];
  function toggle(label,key,hasText=true) {
    const button = action(label,'toggle',null,()=>model.change({[key]:!model.prefs[key]}));
    button.setAttribute('role','switch');
    button.replaceChildren(element('span','track'));
    if (hasText) button.prepend(element('span','',label));
    switchers.push({button,key});
    return button;
  }
  const close=action('关闭壁纸设置','glyph close','close',options.close,20);
  top.append(toggle('启用壁纸','enabled'),close);
  const scroll=element('div','scroll');
  const current=element('div','current');
  const covers=element('div','covers');
  const currentName=element('span','current-name');
  const currentInfo=element('span','current-detail');
  const preview=action('按住预览主页','peek','eye',null,16);
  preview.append('按住预览');
  function startPeek(e) {
    if (releasePeek || !model.prefs.enabled || e.button>0) return;
    e.preventDefault();
    const controller = new AbortController();
    const stop=event=>{
      // Hiding the panel blurs its focused control, not the browser window.
      if (event?.type==='blur' && event.target!==window) return;
      if (event?.type==='keyup' && event.key!==e.key) return;
      controller.abort();options.peek(false);model.previewing(false);releasePeek=null;
    };
    releasePeek=stop;
    for (const evt of ['pointerup','pointercancel','keyup','blur','pagehide']) window.addEventListener(evt,stop,{signal:controller.signal,capture:true});
    options.peek(true);model.previewing(true);
  }
  preview.addEventListener('pointerdown',startPeek);
  preview.addEventListener('keydown',e=>{if(!e.repeat && [' ','Enter'].includes(e.key)) startPeek(e);});
  const activeThumb=element('div','active-thumb',covers,preview);
  const nowInfo=element('div','now-info',currentName,currentInfo);
  const currentBox=element('div','current-box',activeThumb,nowInfo);
  const tune=element('div','tune');
  const sliderList=[];
  function slider(label,key,max,min=0,unit='%') {
    const input = element('input');
    input.type='range'; input.min=min; input.max=max; input.step=1; input.setAttribute('aria-label',label);
    const out=element('output');
    input.addEventListener('input',()=>model.change({[key]:Number(input.value)},true));
    tune.append(element('label','range',element('span','',label),input,out));
    sliderList.push({input,out,key,unit});
  }
  slider('背景暗度','dim',90);
  slider('背景模糊','blur',20,0,' px');
  slider('面板不透明度','glass',96,30);
  function selectControl(label,key,values) {
    const sel=element('select');
    sel.setAttribute('aria-label',label);
    for(const [v,name] of values) sel.append(new Option(name,v));
    sel.addEventListener('change',()=>model.change({[key]:key==='fps'?Number(sel.value):sel.value}));
    return sel;
  }
  const fit=selectControl('画面适配','fit',[['cover','铺满'],['contain','完整显示']]);
  const fps=selectControl('场景帧率','fps',SCENE_FPS.map(n=>[n,n+' FPS']));
  const fpsNote=element('p','fps-note');
  fpsNote.id='fps-note';
  fps.setAttribute('aria-describedby',fpsNote.id);
  const reset=action('恢复默认外观','link reset','reset',()=>{
    const {dim,blur,glass,fit,fps,pauseOnBlur,motion}=normalize();
    model.change({dim,blur,glass,fit,fps,pauseOnBlur,motion});
  },15);
  reset.append('重置外观');
  const extra=element('div','extra');
  extra.hidden=true;
  const advanced=action('播放设置','link','tune',()=>{
    extra.hidden=!extra.hidden;advanced.setAttribute('aria-expanded',String(!extra.hidden));
  },16);
  advanced.setAttribute('aria-expanded','false');advanced.append('播放设置',icon('down',13));
  tune.append(element('div','adjust',fit,advanced,reset));
  current.append(currentBox,tune);
  extra.append(toggle('动态播放','motion'),toggle('失去焦点时暂停','pauseOnBlur'),
    element('label','select-row','场景帧率上限',fps),toggle('隐藏成人分级','hideMature'),fpsNote);
  const launch=element('div','launch-theme');
  const follow=toggle('同步场景静帧到启动主题','nativeFrame');
  const instruction=element('p','','在「设置 → 外观」中应用「Agy 启动壁纸」，让首页和会话先显示背景。');
  const permission=element('p','','开启后会将一张场景静帧复制到插件目录。分享或同步插件前请关闭此项。');
  const state=element('p','launch-state');
  state.setAttribute('role','status');
  permission.id='launch-privacy';
  follow.setAttribute('aria-describedby',permission.id);
  launch.append(follow,instruction,permission,state);
  extra.append(launch);
  function renderLaunch(){
    launch.hidden=!model.nativeTheme && !model.demo;
    const active=model.prefs.nativeFrame;
    state.toggleAttribute('data-error',model.themeState==='failed');
    state.textContent=model.demo ? '浏览器预览仅演示开关，不会写入桌面插件。':
      model.themeState==='failed'?'启动图更新失败。请检查插件目录的写入权限，旧图可能仍在。':
      model.themeState==='pending'?'正在核对启动图…':
      !active?'启动主题使用内置渐变。':
      model.themeState==='linked'?'已同步静帧。下次加载主题时生效。':
      '当前使用内置渐变。可缓存的场景开始播放后会自动同步。';
  }
  const timing=element('details','startup');
  timing.hidden=true;
  extra.append(timing);
  function renderTiming(){
    if(!model.startup)return;
    const {source,mounted,backend,ready,live,alreadyLoaded}=model.startup;
    const first=performance.getEntriesByName('first-contentful-paint','paint')[0]?.startTime;
    const known=Number.isFinite(first);
    const early=known && first>=mounted;
    const begin=known ? Math.min(mounted,first) : mounted;
    const started=Math.max(begin,Math.min(backend,mounted));
    const joined=Math.max(started,mounted);
    const ms=n=>n>=1000?(n/1000).toFixed(2)+' 秒':Math.round(n)+' 毫秒';
    const kind={cache:'缓存静帧',live:'动态首帧',static:'静态图片'}[source];
    const head=element('summary','',element('span','','本次启动耗时'),
      element('span','startup-value',kind+' · '+ms(ready-begin)),icon('down',15));
    const rows=element('dl');
    const row=(name,n)=>rows.append(element('dt','',name),element('dd','',ms(n)));
    if(known && !early){
      row('等待插件后台启动',started-begin);
      row('查找并接入窗口',joined-started);
    }
    row('准备壁纸画面',ready-joined);
    const note=early?(first>=ready?'首屏显示前壁纸已就绪。':'首屏显示前插件已接入。')+'这里统计接入到壁纸就绪的用时。':
      known?'从页面首次显示内容算到壁纸就绪。后台提前启动时，等待为零。':
      '当前窗口没有首屏时间记录，仅统计插件接入到壁纸就绪的用时。';
    const native=alreadyLoaded ? element('p','startup-native','接入时原生壁纸已加载。上方计时包含原生背景已可用的时间。') : null;
    const playing=live ? element('p','startup-motion','静帧就绪后 '+ms(live-ready)+' 开始动态播放。') : null;
    timing.replaceChildren(head,rows,native,playing,element('p','',note));
    timing.hidden=false;
  }
  const notice=element('div','notice');
  notice.setAttribute('role','status');
  const header=element('div','library-head');
  const count=element('span','count');
  const search=element('input');
  search.type='search';search.placeholder=host.clientWidth<390?'搜索壁纸':'搜索名称或工坊 ID';search.title='搜索名称或工坊 ID';search.setAttribute('aria-label','搜索壁纸');
  search.addEventListener('input',()=>{query=search.value.trim().toLowerCase(); renderGrid();});
  search.addEventListener('keydown',e=>{if(e.key==='Escape' && search.value) {
    e.preventDefault();e.stopPropagation();search.value='';query='';renderGrid();
  }});
  const reload=action('刷新壁纸库','glyph','refresh',()=>model.list(true),17);
  const searchBox=element('label','search',icon('search',16),search);
  header.append(element('h3','','壁纸库',count),searchBox);
  if (model.demo?.chooseFolder) header.append(action('读取本机壁纸文件夹','glyph','folderAdd',()=>model.demo.chooseFolder(),18));
  header.append(reload);
  const tabs=element('div','tabs');
  const filters=[['all','全部'],['scene','场景'],['video','视频'],['image','图片'],['favorites','收藏']];
  const buttons=[];
  for(const [v,label] of filters) {
    const b=action(label,'tab',v==='favorites'?'heart':null,()=>{filter=v;renderGrid();},15);
    if (v==='favorites') b.append(label);
    b.dataset.filter=v;tabs.append(b);buttons.push(b);
  }
  const grid=element('div','grid');
  const footer=element('div','footnote');
  footer.textContent=model.demo?.note || '自动识别本机 Steam 创意工坊和 Wallpaper Engine 项目。';
  const more=action('显示更多壁纸','load-more',null,()=>appendPage());
  more.hidden=true;
  const hint=element('div','hint');
  scroll.append(current,extra,notice,header,tabs,grid,more,hint,footer);
  root.append(top,scroll);shadow.append(sheet,root);

  function cover(box,item,maxWidth=420,now=false) {
    const src=item.preview || (item.kind==='image' ? item.url : '');
    box.replaceChildren(icon(item.kind,26));
    if (!src) return;
    const img = new Image();
    img.alt='';img.decoding='async';img.referrerPolicy='no-referrer';
    img.onload=()=>{
      if (!img.isConnected) return;
      box.classList.add('loaded');
      freezeThumbnail(img,maxWidth);
    };
    img.onerror=()=>{img.remove();box.classList.remove('loaded');};
    box.classList.remove('loaded');box.append(img);
    if(!now && observer){img.dataset.url=src;observer.observe(img);}
    else img.src=src;
  }
  function card(item) {
    const tile=element('div','tile');
    const artwork=element('span','thumbnail');
    cover(artwork,item);
    const meta=element('span','kind',icon(item.kind,13),types[item.kind]);
    const active=element('span','selected',icon('check',14));
    const label=element('span','title',item.title);
    const choice=action(item.title,'choose',null,()=>model.select(item));
    choice.dataset.item=item.id;choice.dataset.kind=item.kind;
    choice.title=[item.title,sourceName[item.source],item.workshopId,item.isPreset?'预设素材':''].filter(Boolean).join(' · ');
    choice.replaceChildren(artwork,meta,active,label);
    choice.setAttribute('aria-pressed',String(model.prefs.id===item.id));
    const fav=action('收藏 '+item.title,'favorite','heart',()=>{
      const set=new Set(model.prefs.favorites);
      if(set.has(item.id)) set.delete(item.id);else set.add(item.id);
      model.change({favorites:[...set]});
    },15);
    fav.setAttribute('aria-pressed',String(model.prefs.favorites.includes(item.id)));
    tile.append(choice,fav);
    return tile;
  }
  function appendPage() {
    const start=page*36;page++;
    const batch=shown.slice(start,start+36);
    grid.append(...batch.map(card));
    more.hidden=page*36>=shown.length;
  }
  function renderGrid() {
    const items=model.items || [];
    for(const b of buttons) b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
    const usable=items.filter(i=>!model.prefs.hideMature || !i.adult);
    const favorites = new Set(model.prefs.favorites);
    shown=usable.filter(i=>(filter==='all'||filter===i.kind||filter==='favorites'&&favorites.has(i.id)) &&
      (!query || [i.title,i.workshopId,sourceName[i.source],types[i.kind]].join(' ').toLowerCase().includes(query)));
    count.textContent=String(shown.length);
    observer?.disconnect();
    if (typeof IntersectionObserver!=='undefined') {
      observer = new IntersectionObserver(entries=>{
        for (const entry of entries) if (entry.isIntersecting) {
          const img=entry.target;if(img.dataset.url) {img.src=img.dataset.url;delete img.dataset.url;}
          observer.unobserve(img);
        }
      },{root:scroll,rootMargin:'110px 0px'});
    }
    page=0; grid.replaceChildren();appendPage();
    hint.hidden=!!shown.length;
    hint.textContent=model.loading?'正在读取本机壁纸…':!usable.length?'未找到可用的壁纸。':
      query?'没有匹配的壁纸，试试其他名称或编号。':filter==='favorites'?'点壁纸右上角的爱心，把喜欢的壁纸放到这里。':'当前分类没有壁纸。';
    if(!model.loading && usable.length===1 && filter==='all' && !query) {
      hint.hidden=false;hint.textContent='还没有识别到其他壁纸。请确认 Steam 已下载壁纸，再刷新壁纸库。';
    }
    lastDrawn=model.revision;
  }
  function renderStatus(){
    const item=model.selected;if(!item)return;
    const s=model.playback;
    const content= [sourceName[item.source],item.isPreset?'预设素材':types[item.kind]];
    if(s.kind==='live') content.push('播放中');
    if(s.kind==='paused') content.push('已暂停');
    if(s.kind==='loading') content.push('加载中');
    if(s.kind==='off') content.push('已关闭');
    if(s.kind==='static' && item.kind!=='image') content.push('静态');
    currentInfo.textContent=content.join(' · ');
    const msg=model.error || model.message || (['fallback','large','missing','poster'].includes(s.kind)?s.message:'');
    notice.replaceChildren(msg); notice.hidden=!msg;
    if (!model.error && !model.message && s.kind==='large') {
      notice.append(action('本次仍然播放','link',null,()=>model.large()));
    } else if (!model.error && !model.message && s.kind==='poster' && model.demo?.chooseFolder) {
      notice.append(action('选择 431960 文件夹以播放','link',null,model.demo.chooseFolder));
    }
  }
  function update(reason) {
    const p=model.prefs;
    if(reason==='theme'){renderLaunch();return;}
    if(reason==='startup'){renderTiming();return;}
    if(reason==='initial')renderTiming();
    if (reason==='playback' || reason==='error') {renderStatus();return;}
    for(const {key,input,out,unit} of sliderList) {
      const v=p[key];input.value=v;out.textContent=v+unit;
      const percent=(v-Number(input.min))/(Number(input.max)-Number(input.min))*100;
      input.style.setProperty('--progress',percent+'%');
    }
    if (reason==='slider') return;
    renderLaunch();
    for(const {button,key} of switchers) button.setAttribute('aria-checked',String(p[key]));
    fit.value=p.fit;fps.value=p.fps;
    fpsNote.textContent=(p.fps>60?'高帧率需要高刷新率屏幕，显卡负载也会增加。':
      p.fps>30?'较高帧率会增加显卡负载。':'较低帧率更省电。')+'视频按片源帧率播放。';
    preview.disabled=!p.enabled;
    if (model.selected) {
      const sel=model.selected;
      if (currentCover!==sel.preview || reason==='library') {
        currentCover=sel.preview; cover(covers,sel,560,true);
      }
      currentName.textContent=sel.title;currentName.title=sel.title;
    }
    renderStatus();
    reload.disabled=!!model.loading;
    if (reason==='filter' && filter!=='favorites' && model.prefs.hideMature===root.hasAttribute('data-hide-mature')) {
      for(const b of grid.querySelectorAll('.favorite')) {
        b.setAttribute('aria-pressed',String(p.favorites.includes(b.previousElementSibling.dataset.item)));
      }
    } else if (lastDrawn!==model.revision || reason==='filter' || reason==='library' || reason==='loading') {
      renderGrid();
    }
    root.toggleAttribute('data-hide-mature',p.hideMature);
    for(const c of grid.querySelectorAll('.choose')) c.setAttribute('aria-pressed',String(c.dataset.item===p.id));
  }
  const unsub=model.listen(update);
  update('initial');
  root.addEventListener('keydown',e=>{if (e.key!=='Escape') e.stopPropagation();},{signal});
  root.addEventListener('click',e=>e.stopPropagation(),{signal});
  return {destroy(){releasePeek?.();scope.abort();observer?.disconnect();unsub();}};
}
