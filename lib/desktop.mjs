// Opt-in integration for Antigravity Desktop only. Never open a debugging port,
// restart a process, edit Electron files, or attach to another browser profile.
import { readFile, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { MAX_POSTER_MESSAGE } from './poster.mjs';

const loopback = u => u && ['localhost','127.0.0.1','[::1]'].includes(u.hostname) && !u.username && !u.password;
const localDocument = u => loopback(u) && (u.protocol === 'https:' || (u.protocol === 'http:' && Number(u.port)>0));

export function portFile() {
  const env = process.env;
  const user = env.ANTIGRAVITY_USER_DATA_DIR || join(env.APPDATA || join(homedir(),'AppData','Roaming'),'Antigravity');
  return env.ANTIGRAVITY_CDP_PORT_FILE || env.AGY_BROWSER_ACTIVE_PORT_FILE || join(user,'DevToolsActivePort');
}
// DevToolsActivePort may have only a port, or also a local window-event
// endpoint. Never trust a host name, query string or full URL from the file.
export async function readEndpoint(file) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > 300) throw new Error('Invalid endpoint');
  const raw = await readFile(file,'utf8');
  const [number,path] = raw.split(/\r?\n/);
  const port = Number(number);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid port');
  const events = /^\/devtools\/browser\/[a-z0-9_-]{1,128}$/i.test(path || '') ?
    'ws://127.0.0.1:'+port+path : null;
  return {port,events};
}
export async function readPort(file) { return (await readEndpoint(file)).port; }
function localPage(target) {
  if (target?.type !== 'page') return false;
  const doc = URL.parse(target.url);
  if (!localDocument(doc)) return false;
  if (/^\/(?:login|welcome|auth|signin|onboarding|oauth)(\/|$)/i.test(doc.pathname)) return false;
  return doc;
}
function appDocument(target) {
  const doc=localPage(target);
  if(!doc)return false;
  return /(?:^|[\s-])Antigravity(?:$| \(.+\)$| \[.+\]$)/.test(target.title || '') ||
    /^\/(?:c\/[\w+~-]+|powertools|customizations|automations)(?:\/|$)/.test(doc.pathname);
}
export function matchTarget(target, port) {
  if (!appDocument(target) || !/^[a-z0-9_-]{1,128}$/i.test(target.id)) return false;
  const ws = URL.parse(target.webSocketDebuggerUrl);
  return !!(loopback(ws) && ws.protocol === 'ws:' && Number(ws.port) === port &&
    ws.pathname === '/devtools/page/'+target.id && !ws.search && !ws.hash);
}

async function inspectWindows(port) {
  const response = await fetch('http://127.0.0.1:'+port+'/json/list',{
    signal:AbortSignal.timeout(1900),redirect:'error',credentials:'omit',cache:'no-store'
  });
  if (!response.ok || Number(response.headers.get('content-length')) > 1_000_000) throw new Error('Invalid window list');
  const entries = await response.json();
  if(!Array.isArray(entries))throw new Error('Invalid window list');
  return {
    targets:entries.filter(t=>matchTarget(t,port)).slice(0,8),
    // Chromium can publish the local URL before the app title. Some builds
    // send no further targetInfoChanged when only document.title changes.
    waiting:entries.some(t=>localPage(t) && !appDocument(t))
  };
}
export async function listTargets(port) { return (await inspectWindows(port)).targets; }

function connection(endpoint,signal) {
  signal?.throwIfAborted();
  const socket = new WebSocket(endpoint);
  const stop=()=>socket.close();
  signal?.addEventListener('abort',stop,{once:true});
  const pending = new Map();
  let next = 0;
  const channel = {
    onEvent:null,onClose:null,
    get alive(){ return socket.readyState === WebSocket.OPEN; },
    call(method,params={},timeout=7000) {
      return new Promise((resolve,reject)=>{
        if (!channel.alive) return reject(new Error('Disconnected'));
        const id = ++next;
        const timer = setTimeout(()=>{pending.delete(id); reject(new Error('Interface timed out'));},timeout);
        pending.set(id,{resolve,reject,timer});
        socket.send(JSON.stringify({id,method,params}));
      });
    },
    close(){channel.onEvent = null; socket.close();}
  };
  return new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>{socket.close();reject(new Error('Connection timed out'));},2800);
    socket.onopen = ()=>{ clearTimeout(timer); resolve(channel); };
    socket.onerror = ()=>{ clearTimeout(timer); reject(new Error('Interface unavailable')); };
    socket.onclose = ()=>{
      signal?.removeEventListener('abort',stop);
      clearTimeout(timer);
      for (const request of pending.values()) {
        clearTimeout(request.timer);
        request.reject(new Error('Interface closed'));
      }
      pending.clear();
      channel.onClose?.();
      reject(new Error('Interface closed'));
    };
    socket.onmessage = e=>{
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (!m.id) { channel.onEvent?.(m.method,m.params); return; }
      const request = pending.get(m.id);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(m.id);
      if (m.error) request.reject(new Error('Interface call failed'));
      else request.resolve(m.result);
    };
  });
}

// The page receives only this narrow binding, in a named isolated world. No Node,
// CDP client, absolute paths, host data or arbitrary filesystem API enter the page.
function installBridge(bindingName) {
  const pending = new Map();
  let sequence = 0;
  globalThis.__agyWEReply = (id,ok,data)=>{
    const pair = pending.get(id);
    if (!pair) return;
    pending.delete(id);
    clearTimeout(pair.timer);
    if (ok) pair.resolve(data);
    else pair.reject(new Error('本地壁纸服务暂不可用'));
  };
  return (method,payload)=>new Promise((resolve,reject)=>{
    const id = ++sequence;
    const timer = setTimeout(()=>{pending.delete(id); reject(new Error('壁纸服务响应超时'));},method==='list' ? 35000 : 6500);
    pending.set(id,{resolve,reject,timer});
    globalThis[bindingName](JSON.stringify({id,method,payload}));
  });
}

// This executes in the isolated world. During a cold start the page may exist
// well before its navigation and composer mount. Wait for that exact event
// instead of disconnecting and missing the next second of startup.
function waitForApp(origin) {
  const marker='[data-testid="settings-button"],[data-testid="sidebar-navigation-items"],[data-testid="home-screen"],[data-testid="home-view"],[data-testid="chat-pane"],[data-testid="conversation-view"],[data-testid="agent-input-box"]';
  const valid=()=>location.origin===origin && !/^\/(login|auth|signin|welcome|onboarding|oauth)(?:\/|$)/i.test(location.pathname);
  if (!valid()) return false;
  if (document.body?.querySelector(marker)) return true;
  return new Promise(done=>{
    const finish=value=>{observer.disconnect();clearTimeout(timer);done(value);};
    const observer=new MutationObserver(()=>{
      if(!valid()) finish(false);
      else if(document.body?.querySelector(marker)) finish(true);
    });
    const timer=setTimeout(()=>finish(false),2600);
    observer.observe(document,{childList:true,subtree:true});
  });
}

export async function attachTarget(target,port,service,ui,onDisconnect,signal) {
  if (!matchTarget(target,port)) throw new Error('Unsupported target');
  const client = await connection(target.webSocketDebuggerUrl,signal);
  const origin = new URL(target.url).origin;
  const world = 'agy-wallpaper-engine';
  const binding = '__agyWallpaper_'+randomBytes(8).toString('hex');
  let contextId = 0, stale = false, busy = 0, selection;
  async function invoke(args,ctx) {
    let request;
    try {
      if (typeof args!=='string' || args.length > MAX_POSTER_MESSAGE) return;
      request = JSON.parse(args);
      if (args.length>131072 && request?.method!=='poster')return;
    } catch { return; }
    if (!Number.isSafeInteger(request?.id) || !['initial','ping','save','list','poster','themeStatus'].includes(request.method) || busy >= 8) return;
    busy++;
    try {
      const prepared=request.method==='initial' ? selection : undefined;
      if(prepared)selection=undefined;
      const response = await service.call(request.method, request.payload, prepared);
      if (!stale && contextId === ctx) await client.call('Runtime.callFunctionOn',{
        executionContextId:ctx, functionDeclaration:'function(id,data){globalThis.__agyWEReply(id,true,data)}',
        arguments:[{value:request.id},{value:response}],silent:true
      });
    } catch {
      if (!stale && contextId === ctx) await client.call('Runtime.callFunctionOn',{
        executionContextId:ctx,functionDeclaration:'function(id){globalThis.__agyWEReply(id,false)}',
        arguments:[{value:request.id}],silent:true
      }).catch(()=>{});
    } finally { busy--; }
  }
  try {
    const [,{frameTree:{frame}}] = await Promise.all([client.call('Page.enable'),client.call('Page.getFrameTree')]);
    if (new URL(frame.url).origin !== origin) throw new Error('Unexpected document');
    selection=service.prepareSelection?.();
    client.onEvent = (name,params)=>{
      if (name === 'Page.frameNavigated' && !params.frame.parentId) {
        stale=true; client.close();
      } else if (name === 'Runtime.bindingCalled' && !stale &&
          params.name === binding && params.executionContextId === contextId) {
        void invoke(params.payload,contextId);
      }
    };
    const context = await client.call('Page.createIsolatedWorld',{frameId:frame.id,worldName:world});
    contextId = context.executionContextId;
    const probe = await client.call('Runtime.evaluate',{
      contextId,returnByValue:true,awaitPromise:true,
      expression:'('+waitForApp.toString()+')('+JSON.stringify(origin)+')'
    });
    if (!probe.result?.value) throw new Error('App UI is not ready');
    await client.call('Runtime.addBinding',{name:binding,executionContextId:contextId});
    const expression = '(()=>{"use strict"; globalThis.__agyWE?.destroy();\n' + ui +
      '\n const call = ('+installBridge.toString()+')('+JSON.stringify(binding)+');' +
      ' globalThis.__agyWE = mountWallpaper({call, css:agyCSS, desktop:true, started:'+performance.timeOrigin+'}); return true;})()';
    const response = await client.call('Runtime.evaluate',{contextId, expression,returnByValue:true});
    if (response.result?.value !== true || !client.alive || stale) throw new Error('Unable to mount wallpaper');
    client.onClose=onDisconnect;
    return {
      endpoint:target.webSocketDebuggerUrl,origin,
      get alive(){return !stale && client.alive;},
      async close(){
        client.onClose=null;
        stale=true;
        if (client.alive) {
          await client.call('Runtime.evaluate',{contextId, expression:'globalThis.__agyWE?.destroy();delete globalThis.__agyWE'}).catch(()=>{});
          await client.call('Runtime.removeBinding',{name:binding}).catch(()=>{});
        }
        client.close();
      }
    };
  } catch (e) {client.close(); throw e;}
}

// Window creation and title changes are wake-up signals only. Never issue a
// page operation on this connection. Re-check /json/list, the page's own
// endpoint, origin and app markers before installing anything.
async function watchWindows(url,signal,wake) {
  const feed=await connection(url,signal);
  const known=new Map();
  feed.onEvent=(name,params)=>{
    if(name==='Target.targetDestroyed' || name==='Target.targetCrashed'){
      if(known.delete(params.targetId))wake();
      return;
    }
    if(name!=='Target.targetCreated' && name!=='Target.targetInfoChanged')return;
    const page=params.targetInfo;
    if(page?.type!=='page')return;
    const id=page.targetId;
    if(!localPage(page)){
      if(known.delete(id))wake();
    }else if(known.get(id)!==appDocument(page)){
      known.set(id,appDocument(page));
      wake();
    }
  };
  try{
    await feed.call('Target.setDiscoverTargets',{discover:true,filter:[{type:'page'}]},1600);
    if(!feed.alive)throw new Error('Window events unavailable');
    return feed;
  }catch(error){feed.close();throw error;}
}

export function runDesktop({file=portFile(), initialDelay=0}={}) {
  const windows=new Map(),jobs=new Set();
  let active=true,timer,due=Infinity,syncing=false,misses=0,attempts=0,waitingForTitle=0,assets,watch;
  const backoff=[50,85,140,230,375,550];
  const titleChecks=[22,36,54,80,125,180,240];
  // Coalesce bursts without pushing a pending wake-up farther into the future.
  function schedule(ms=0){
    if(!active)return;
    const time=performance.now()+ms;
    if(time>=due)return;
    due=time;
    if(!syncing)arm();
  }
  function arm(){
    clearTimeout(timer);
    timer=setTimeout(tick,Math.max(0,Math.ceil(due-performance.now())));
  }
  function track(job){
    jobs.add(job);
    job.finally(()=>jobs.delete(job)).catch(()=>{});
  }
  function updateWatch(url){
    if((watch?.url || null)===url){
      if(!watch || !watch.retryAt || watch.retryAt>performance.now())return;
    }
    watch?.controller.abort();
    watch=null;
    if(!url || !active)return;
    const entry=watch={url,controller:new AbortController()};
    const wake=()=>{if(watch===entry){waitingForTitle=0;schedule(8);}};
    track(watchWindows(url,entry.controller.signal,wake).then(feed=>{
      if(watch!==entry || !active){feed.close();return;}
      entry.feed=feed;
      feed.onClose=()=>{
        if(watch!==entry)return;
        watch=null;attempts=0;schedule(35);
      };
    }).catch(()=>{
      if(watch!==entry || !active)return;
      entry.retryAt=performance.now()+30000;
      schedule(80);
    }));
  }
  function prepare(){
    return assets ||= Promise.all([
      import('./ui-source.mjs').then(m=>m.uiSource()),
      import('./service.mjs').then(m=>m.openService({nativeTheme:true}))
    ]).catch(error=>{assets=null;throw error;});
  }
  function detach(key,entry){
    windows.delete(key);
    if(entry.client)track(entry.client.close());
    else entry.controller.abort();
  }
  function attach(target,port){
    const key=target.id;
    const entry={endpoint:target.webSocketDebuggerUrl,origin:new URL(target.url).origin,controller:new AbortController()};
    windows.set(key,entry);
    const lost=()=>{
      if(windows.get(key)!==entry)return;
      windows.delete(key);
      schedule(25);
    };
    // One pending job per window. A slow secondary window must not hold the
    // foreground window behind its DOM readiness timeout.
    track((async()=>{
      try{
        const [ui,service]=await prepare();
        if(!active || windows.get(key)!==entry)return;
        const client=await attachTarget(target,port,service,ui,lost,entry.controller.signal);
        if(!active || windows.get(key)!==entry){await client.close();return;}
        entry.client=client;
        attempts=0;
      }catch{
        if(windows.get(key)!==entry)return;
        windows.delete(key);
        schedule(backoff[attempts++] ?? 1000);
      }
    })());
  }
  async function tick(){
    syncing=true;due=Infinity;
    try{
      const {port,events}=await readEndpoint(file);
      if(!active)return;
      // Load only our small UI and preferences while the host is finding
      // its windows. Steam lookup and media still require a verified page.
      if(!assets)void prepare().catch(()=>{});
      updateWatch(events);
      const {targets,waiting}=await inspectWindows(port);
      if(!active)return;
      misses=0;
      for(const [key,entry] of windows){
        if((!entry.client || entry.client.alive) && targets.some(t=>t.id===key &&
          t.webSocketDebuggerUrl===entry.endpoint && new URL(t.url).origin===entry.origin))continue;
        detach(key,entry);
      }
      for(const target of targets)if(!windows.has(target.id))attach(target,port);
      // A healthy event stream can stay idle even with all windows closed.
      // One-line port files still work with a bounded fallback.
      if(waiting){
        schedule(titleChecks[waitingForTitle] ?? (waitingForTitle<20 ? 225 : waitingForTitle<40 ? 450 : 900));
        waitingForTitle++;
      }else waitingForTitle=0;
      schedule(watch?.feed?.alive ? 12000 : watch && !watch.retryAt ? 140 : windows.size ? 1100 : 550);
    }catch(error){
      if(++misses===10)console.warn('[agy-wallpaper-engine] 未检测到 Antigravity 本机界面连接。等待已启用的调试接口，不会启动或重启应用。');
      // A missing file is a single stat call. Retry that cheaply at startup,
      // then back off. Never spin on a stale socket or an unavailable server.
      if(error.code==='ENOENT' && misses<105)schedule(misses<5?backoff[misses-1]:180);
      else schedule(backoff[misses-1] ?? 650);
    }finally{
      syncing=false;
      if(active)arm();
    }
  }
  schedule(initialDelay);
  return {async close(){
    active=false;
    clearTimeout(timer);
    watch?.controller.abort();watch=null;
    for(const [key,entry] of windows)detach(key,entry);
    await Promise.allSettled([...jobs]);
    if(assets)await assets.then(([,service])=>service.close(),()=>{});
  }};
}
