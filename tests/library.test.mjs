import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink, realpath, readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { Library, parseSteamLibraries, safeRelative, inFolder, HOME, discoverRoots } from '../lib/library.mjs';
import { openService } from '../lib/service.mjs';
import { openMedia, byteRange } from '../lib/media.mjs';
import { normalize } from '../lib/options.mjs';
import { MAX_PREVIEW, MAX_POSTER_MESSAGE, posterData, readPoster } from '../lib/poster.mjs';
import { matchTarget, readPort,readEndpoint } from '../lib/desktop.mjs';
import { uiSource } from '../lib/ui-source.mjs';

async function fixture(t) {
  const temp=await realpath(tmpdir());
  const base=await mkdtemp(join(temp,'agy-wallpaper-test-'));
  t.after(async()=>{
    const actual=await realpath(base);
    const rel=relative(temp,actual);
    if(actual===resolve(base) && !isAbsolute(rel) && /^agy-wallpaper-test-[a-zA-Z0-9]+$/.test(rel))
      await rm(actual,{recursive:true,force:true,maxRetries:3});
  });
  const steam=join(base,'Steam a');
  const secondary=join(base,'分区 b');
  const root=join(secondary,'steamapps','workshop','content','431960');
  const stock=join(secondary,'steamapps','common','wallpaper_engine','projects','defaultprojects');
  await Promise.all([mkdir(join(steam,'steamapps'),{recursive:true}),mkdir(root,{recursive:true}),mkdir(stock,{recursive:true})]);
  await writeFile(join(steam,'steamapps','libraryfolders.vdf'),'"libraryfolders"\n{\n"0"\n{\n"path"  '+JSON.stringify(secondary)+'\n}\n}');
  async function project(id,body,files={},folder=root) {
    const dir=join(folder,id);await mkdir(dir,{recursive:true});
    await writeFile(join(dir,'project.json'),'\uFEFF'+(typeof body==='string'?body:JSON.stringify(body)));
    for(const [name,data] of Object.entries(files)) {
      const file=join(dir,name);
      await mkdir(join(file,'..'),{recursive:true});
      await writeFile(file,data);
    }
    return dir;
  }
  return {steam,root,stock,base,project,library:new Library({steam,workshop:root})};
}

test('old and current Steam library formats, spaces and escaped Windows paths',()=>{
  assert.deepEqual(parseSteamLibraries('"1" "D:\\\\Games"\n "path"  "D:\\\\Steam Apps"\n "2" "321"\n"path" "/mnt/Games"\n"431960" "1234567"'),
    ['D:\\Games','D:\\Steam Apps','/mnt/Games']);
});
test('only plain project-relative asset paths are eligible',()=>{
  for(const s of ['../secret','/etc/f','a\\..\\b','x/../y','C:\\temp\\x','CON.jpg','x:ads','\\\\other\\video','./x','f. /a','a//b',null])
    assert.equal(safeRelative(s),false,String(s));
  for(const s of ['media/电影 02.mp4','models\\sky.json','图 #1.png'])assert.equal(safeRelative(s),true);
});
test('multiple Steam libraries, Unicode, mixed case types, bad metadata and project presets',async t=>{
  const {project,steam,root,stock,library}=await fixture(t);
  await project('101',{title:'海岸　#01',type:'ViDeO',file:'影片/Moon 01.mp4',preview:'preview.png'},
    {'影片/Moon 01.mp4':'video','preview.png':'png'});
  await project('102',{title:'Scene',type:'SCENE',file:'scene.json'}, {'scene.pkg':'package'});
  await project('103',{type:'web',file:'index.html',preview:'preview.jpg'}, {'index.html':'no script','preview.jpg':'jpg'});
  await project('104',{type:'application',file:'program.exe'}, {'program.exe':'no execute'});
  await project('105',{type:'video',file:'../secret.mp4'}, {});
  await project('106','{"bad":');
  await project('107',{preset:{background:'files/bg.mp4',logo:'files/a.png'},dependency:'102'}, {'files/bg.mp4':'movie','files/a.png':'logo'});
  await project('108',{type:'image',file:'a.jpg',contentrating:'Mature'}, {'a.jpg':'image'});
  await project('109',{type:'scene',file:'scene.json',preview:'preview.gif'},{'preview.gif':'gif'});
  await project('sky',{file:'sky.json'},{'sky.json':'{}'},stock);
  await project('not-an-id',{type:'image',file:'x.jpg'},{'x.jpg':'ignored'});
  const roots=await discoverRoots({steam});
  assert.deepEqual(roots.map(r=>r.dir).sort(),[root,stock].sort());
  const [one,two]=await Promise.all([library.list(),library.list()]);
  assert.equal(one,two);
  assert.equal(one[0],HOME);
  assert.deepEqual(one.filter(i=>i.workshopId).map(i=>i.workshopId+' '+i.kind).sort(),
    ['101 video','102 scene','103 preview','107 video','108 image','109 preview']);
  assert.equal(one.find(x=>x.workshopId==='107').isPreset,true);
  assert.equal(one.find(x=>x.workshopId==='108').adult,true);
  assert.equal(one.find(x=>x.source==='default').kind,'scene');
  assert.equal(one.find(x=>x.workshopId==='101').title,'海岸　#01');
  await project('110',{type:'video',file:'film.mp4'},{'film.mp4':'added'});
  assert.equal((await library.list()).length,one.length);
  assert.equal((await library.list(true)).length,one.length+1);
});
test('junctions outside a wallpaper directory are rejected',async t=>{
  const {base,project}=await fixture(t);
  const dir=await project('260',{type:'scene',file:'scene.json'},{'scene.json':'{}'});
  const outside=join(base,'other');await mkdir(outside);await writeFile(join(outside,'secret.png'),'not wallpaper');
  await symlink(outside,join(dir,'redirect'),process.platform==='win32'?'junction':'dir');
  assert.equal(await inFolder(dir,'redirect/secret.png'),null);
});
test('large and invalid JSON files do not prevent indexing other projects',async t=>{
  const {library,project}=await fixture(t);
  await project('151',' '.repeat(5*1024*1024));
  await project('152','undefined');
  await project('153',{type:'image',file:'1.png',title:'ab\u202ecd\u0000'},{'1.png':'abc'});
  const rows=await library.list();
  assert.equal(rows.length,2);
  assert.equal(rows[1].title,'ab cd');
});
test('initialization and one-project restore do not scan the whole library, no disk writes until save',async t=>{
  const {base,project,library,steam,root}=await fixture(t);
  await project('123',{type:'video',file:'mini.mp4'},{'mini.mp4':'1234567890'});
  const dir=join(base,'data');
  const service=await openService({directory:dir,library});t.after(()=>service.close());
  const initial=await service.call('initial');
  assert.equal(initial.selected.id,'seaside');
  assert.equal(library.locations,undefined);
  assert.equal(library.loaded,false);
  await assert.rejects(readFile(join(dir,'settings.json')));
  const rows=await service.call('list');
  const video=rows.find(x=>x.workshopId==='123');
  assert.ok(video.url.startsWith('http://127.0.0.1:'));
  assert.ok(!JSON.stringify(rows).includes(base));
  await assert.rejects(service.call('save',{id:'../../file'}));
  await assert.rejects(service.call('execute',{anything:'x'}));
  await Promise.all([10,30,50].map(dim=>service.call('save',{id:video.id,dim,blur:9,extra:'unknown'})));
  const file=JSON.parse(await readFile(join(dir,'settings.json'),'utf8'));
  assert.equal(file.dim,50);
  assert.equal(file.extra,undefined);
  assert.deepEqual(await readdir(dir),['settings.json']);
  const fresh=new Library({steam,workshop:root});
  const restore=await openService({directory:dir,library:fresh});t.after(()=>restore.close());
  assert.equal((await restore.call('initial')).selected.id,video.id);
  assert.equal(fresh.loaded,false);
});
test('Windows first checks known library paths and falls back to Steam registry discovery when needed',
    {skip:process.platform!=='win32'||!!process.env.AGY_WALLPAPER_STEAM},async t=>{
  const {root,steam,project,library}=await fixture(t);
  await project('812',{type:'scene',file:'scene.pkg'},{'scene.pkg':'test'});
  const item=(await library.list())[1];
  let calls=0;
  const registry=()=>{calls++;return steam;};
  const standard=new Library({workshop:root,registry});
  assert.equal((await standard.find(item.id)).id,item.id);
  assert.equal(calls,0);
  assert.equal(standard.loaded,false);
  await standard.roots();assert.equal(calls,1);
  const secondary=new Library({registry});
  assert.equal((await secondary.find(item.id)).id,item.id);
  assert.equal(calls,2);
  assert.equal(secondary.loaded,false);
});
test('disabled startup leaves the last project and Steam locations untouched',async t=>{
  const {library}=await fixture(t);
  const svc=await openService({directory:null,library,initial:{id:'bbbbbbbbbbbb:10',enabled:false}});t.after(()=>svc.close());
  assert.equal(svc.prepareSelection(),undefined);
  const view=await svc.call('initial');
  assert.equal(view.selected,null);
  assert.equal(view.settings.id,'bbbbbbbbbbbb:10');
  assert.equal(library.loaded,false);
  assert.equal(library.locations,undefined);
  assert.equal(view.home.preview,undefined);
});
test('invalid, removed and hidden selections fall back to the built-in artwork',async t=>{
  const {library,project}=await fixture(t);
  await project('101',{type:'image',file:'img.jpg',contentrating:'Adult'},{'img.jpg':'jpg'});
  const item=(await library.list())[1];
  for(const id of [item.id,'unknown']) {
    const svc=await openService({directory:null,library,initial:{id}});t.after(()=>svc.close());
    const view=await svc.call('initial');
    assert.equal(view.selected.id,'seaside');assert.ok(view.warning);
    await assert.rejects(svc.call('save',{id:item.id,hideMature:true}));
  }
});
// A 96 x 64 solid-colour WebP generated on a test canvas.
const still='UklGRlAAAABXRUJQVlA4IEQAAAAQBACdASpgAEAAPqVSpk6mJKOiIWgAwBSJaQAADCuzZs2bOGdmzZseAAD+pNf/4c+2P3slf/1VT1+CJiOg8wyohQEAAA==';
const frameFor=({id,modified,mediaModified,size})=>({id,modified,mediaModified,size,fit:'cover',image:still});
test('parallel startup uses one project and discards stale picks and stale frame versions',async t=>{
  const {base,library,project}=await fixture(t);
  await project('71',{type:'scene',file:'scene.pkg'},{'scene.pkg':'scene'});
  const scene=(await library.list())[1];
  const find=library.find.bind(library);
  let reads=0;
  library.find=id=>{reads++;return find(id);};
  const svc=await openService({directory:join(base,'prefs'),library,initial:{id:scene.id}});
  t.after(()=>svc.close());
  const first=svc.prepareSelection();
  assert.equal(reads,1);
  assert.equal((await svc.call('initial',null,first)).selected.id,scene.id);
  assert.equal(reads,1,'initial should reuse a matching prepared scene');
  const old=svc.prepareSelection();
  await old.ready;
  await svc.call('poster',{...frameFor(scene),version:2});
  assert.equal((await svc.call('initial',null,old)).selected.posterVersion,2);
  const obsolete=svc.prepareSelection();
  await svc.call('save',{id:HOME.id});
  assert.equal((await svc.call('initial',null,obsolete)).selected.id,HOME.id);
  library.find=async id=>{library.find=find;throw new Error('transient read failure');};
  assert.equal((await svc.call('initial',null,svc.prepareSelection())).selected.id,HOME.id);
});
test('disabled startup clears a previously linked theme without contacting Steam',async t=>{
  const {base,library}=await fixture(t);
  const work=join(base,'assets');
  await mkdir(work);
  const neutral=await readFile(new URL('../assets/agy-start-base.webp',import.meta.url));
  await writeFile(join(work,'agy-start-base.webp'),neutral);
  const dest=join(work,'agy-start.webp');
  await writeFile(dest,Buffer.from(still,'base64'));
  const svc=await openService({directory:join(base,'prefs'),library,nativeTheme:work,initial:{enabled:false,nativeFrame:true,id:'bbbbbbbbbbbb:10'}});
  t.after(()=>svc.close());
  assert.equal(svc.prepareSelection(),undefined);
  assert.equal((await svc.call('initial')).themeState,'default');
  assert.equal((await svc.call('themeStatus')).themeState,'default');
  assert.deepEqual(await readFile(dest),neutral);
  assert.equal(library.locations,undefined);
});
test('only a small still of the current eligible scene is accepted',async t=>{
  const {base}=await fixture(t);
  const item={id:'aaaaaaaaaaaa:123',kind:'scene',modified:42,mediaModified:43,size:750};
  const settings=normalize({id:item.id});
  const data=frameFor(item);
  assert.deepEqual(posterData({...data,extra:'ignored'},item,settings),data);
  for(const patch of [{id:'unknown'},{fit:'contain'},{modified:0},{size:749},{mediaModified:123},
    {version:3},{image:'A'.repeat(MAX_PREVIEW*4/3+4)},{image:still.slice(4)},{image:still+'#'},{image:null}]){
    assert.equal(posterData({...data,...patch},item,settings),null);
  }
  for(const [offset,value] of [[0,0xd2],[4,0],[12,0],[23,0],[26,1],[29,10]]){
    const buffer=Buffer.from(still,'base64');buffer[offset]=value;
    assert.equal(posterData({...data,image:buffer.toString('base64')},item,settings),null);
  }
  for(const patch of [{adult:true},{kind:'video'},{size:256*1024*1024+1},{mediaModified:0}]){
    const other={...item,...patch};
    assert.equal(posterData(frameFor(other),other,settings),null);
  }
  for(const patch of [{enabled:false},{motion:false},{fit:'contain'},{id:'other'}]){
    assert.equal(posterData(data,item,{...settings,...patch}),null);
  }
  const file=join(base,'startup-frame.json');
  for(const body of ['{"broken":',' '.repeat(MAX_POSTER_MESSAGE)+JSON.stringify(data)]){
    await writeFile(file,body);assert.equal(await readPoster(file),null);
  }
});
test('warm launch restores just one wallpaper, drops stale data and rejects late frames',async t=>{
  const {base,project,library,steam,root}=await fixture(t);
  await project('804',{type:'scene',file:'scene.pkg'},{'scene.pkg':'example'});
  const item=(await library.list())[1],payload=frameFor(item);
  const directory=join(base,'data'),file=join(directory,'startup-frame.json');
  const initial={id:item.id};
  const ephemeral=await openService({directory:null,library,initial});t.after(()=>ephemeral.close());
  assert.equal(await ephemeral.call('poster',payload),false);
  const first=await openService({directory,library,initial});t.after(()=>first.close());
  assert.equal((await first.call('initial')).selected.poster,undefined);
  await first.call('save',initial);
  assert.equal(await first.call('poster',payload),true);
  assert.deepEqual(await readPoster(file),payload);
  const fresh=new Library({steam,workshop:root});
  const svc=await openService({directory,library:fresh});t.after(()=>svc.close());
  const {selected}=await svc.call('initial');
  assert.equal(fresh.loaded,false);
  assert.equal(selected.posterFit,'cover');
  assert.equal(selected.posterVersion,1);
  assert.equal(await svc.call('poster',{...payload,version:2}),true);
  assert.equal((await svc.call('initial')).selected.posterVersion,2);
  assert.deepEqual(await readPoster(file),{...payload,version:2});
  assert.ok(!JSON.stringify(selected).includes(base));
  const response=await fetch(selected.poster);
  assert.equal(response.headers.get('content-type'),'image/webp');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from(still,'base64'));
  const partial=await fetch(selected.poster,{headers:{Range:'bytes=0-3'}});
  assert.equal(partial.status,206);assert.equal(await partial.text(),'RIFF');
  await svc.call('save',{...initial,dim:42});
  assert.deepEqual(await readPoster(file),{...payload,version:2});
  for(const patch of [{motion:false},{enabled:false},{fit:'contain'},{id:HOME.id}]){
    await svc.call('save',{...initial,...patch});
    assert.equal(await readPoster(file),null);
    assert.equal((await fetch(selected.poster)).status,404);
    assert.equal(await svc.call('poster',payload),false);
    await svc.call('save',initial);
    assert.equal(await svc.call('poster',payload),true);
  }
  await writeFile(join(root,'804','scene.pkg'),'changed scene file');
  const afterEdit=await openService({directory,library:new Library({steam,workshop:root})});
  t.after(()=>afterEdit.close());
  assert.equal((await afterEdit.call('initial')).selected.poster,undefined);
  assert.equal(await afterEdit.call('poster',payload),false);
  await afterEdit.call('save',initial);
  assert.deepEqual(await readdir(directory),['settings.json']);
});
test('two native presets share one neutral asset and preserve legibility',async()=>{
  for(const mode of ['dark','light']){
    const theme=JSON.parse(await readFile(new URL('../themes/agy-start-'+mode+'.json',import.meta.url),'utf8'));
    assert.equal(theme.mode,mode);assert.equal(theme.label,'Agy 启动壁纸');
    assert.equal(theme.id,'agy-start-'+mode);
    const {home,chat}=theme.wallpapers;
    assert.equal(home.src,'assets/agy-start.webp');assert.equal(chat.src,home.src);
    assert.ok(home.opacity<=1 && home.opacity>chat.opacity && chat.opacity<=.25);
    assert.equal(home.rendering,'auto');
  }
  assert.equal(normalize({}).nativeFrame,false);
  assert.equal(normalize({nativeFrame:'true'}).nativeFrame,false);
});
test('native start image requires consent, matches one validated scene and resets on opt-out and source changes',async t=>{
  const {base,library,project}=await fixture(t);
  const work=join(base,'plugin','assets');await mkdir(work,{recursive:true});
  const neutral=await readFile(new URL('../assets/agy-start-base.webp',import.meta.url));
  const image=join(work,'agy-start.webp');
  await writeFile(join(work,'agy-start-base.webp'),neutral);
  await writeFile(image,neutral);
  const dir=join(base,'plugin-data');
  await project('2030',{type:'scene',file:'scene.pkg'},{'scene.pkg':'scene'});
  const scene=(await library.list())[1],settings={id:scene.id,fps:60};
  const service=await openService({directory:dir,library,initial:settings,nativeTheme:work});
  t.after(()=>service.close());
  const payload={...frameFor(scene),version:2};
  assert.equal((await service.call('initial')).nativeTheme,true);
  await service.call('poster',payload);
  assert.deepEqual(await readFile(image),neutral);
  const sync={...settings,nativeFrame:true};
  assert.equal((await service.call('save',sync)).themeState,'linked');
  assert.deepEqual(await readFile(image),Buffer.from(still,'base64'));
  const time=(await stat(image)).mtimeMs;
  await service.call('save',{...sync,dim:53});await service.call('initial');
  assert.equal((await service.call('themeStatus')).themeState,'linked');
  assert.equal((await stat(image)).mtimeMs,time,'unchanged image should not trigger a plugin refresh');
  await service.call('save',settings);
  assert.deepEqual(await readFile(image),neutral);
  for(const change of [{enabled:false},{motion:false},{fit:'contain'},{id:HOME.id}]){
    await service.call('save',sync);await service.call('poster',payload);
    assert.deepEqual(await readFile(image),Buffer.from(still,'base64'));
    assert.equal((await service.call('save',{...sync,...change})).themeState,'default');
    assert.deepEqual(await readFile(image),neutral);
    assert.equal(await service.call('poster',payload),false);
  }
  await service.call('save',sync);
  await service.call('poster',payload);
  await writeFile(join(dir,'startup-frame.json'),JSON.stringify({...payload,mediaModified:0}));
  await service.call('initial');assert.equal((await service.call('themeStatus')).themeState,'default');
  assert.deepEqual(await readFile(image),neutral);
  assert.deepEqual((await readdir(work)).sort(),['agy-start-base.webp','agy-start.webp']);
});
test('native preset does not follow junctions or affect ordinary playback on failure',async t=>{
  const {base,library}=await fixture(t);
  const folder=join(base,'outside');await mkdir(folder);
  const link=join(base,'assets');
  await symlink(folder,link,process.platform==='win32'?'junction':'dir');
  await writeFile(join(folder,'agy-start-base.webp'),'other');
  const svc=await openService({directory:join(base,'user'),library,nativeTheme:link});
  t.after(()=>svc.close());
  const answer=await svc.call('save',{id:HOME.id,nativeFrame:true});
  assert.equal(answer.themeState,'failed');
  assert.deepEqual(await readdir(folder),['agy-start-base.webp']);
  assert.equal((await svc.call('initial')).selected.id,HOME.id);
});
test('single byte ranges, suffixes, bounds and unsupported multi-ranges',()=>{
  assert.deepEqual(byteRange('bytes=4-7',10),{start:4,end:7,status:206});
  assert.deepEqual(byteRange('bytes=8-100',10),{start:8,end:9,status:206});
  assert.deepEqual(byteRange('bytes=-3',10),{start:7,end:9,status:206});
  assert.deepEqual(byteRange('bytes=0-',10),{start:0,end:9,status:206});
  for(const bad of ['bytes=-','bytes=12-13','bytes=7-4','bytes=3-5,8-9','bytes=-0','x'])assert.equal(byteRange(bad,10),null);
});
test('the loopback media service accepts only scoped, known resources, HEAD and ranges',async t=>{
  const {library,project}=await fixture(t);
  await project('706',{type:'video',file:'clip #1.mp4'},{'clip #1.mp4':'0123456789'});
  await project('707',{type:'scene',file:'scene.json'},{'scene.pkg':'mypkg','secret.txt':'never','unused.json':'private'});
  const items=await library.list();
  const server=await openMedia();t.after(()=>server.close());
  const video=server.present(items.find(i=>i.kind==='video'));
  const scene=server.present(items.find(i=>i.kind==='scene'));
  const get=await fetch(video.url,{headers:{Range:'bytes=3-5'}});
  assert.equal(get.status,206);assert.equal(await get.text(),'345');
  assert.equal(get.headers.get('content-range'),'bytes 3-5/10');
  const head=await fetch(video.url,{method:'HEAD'});assert.equal(head.headers.get('content-length'),'10');
  assert.equal(await head.text(),'');
  assert.equal((await fetch(video.url,{headers:{Range:'bytes=55-'}})).status,416);
  assert.equal((await fetch(video.url,{method:'POST'})).status,404);
  const url=new URL(video.url);url.pathname='/';
  assert.equal((await fetch(url)).status,404);
  const html=await fetch(scene.scene);
  assert.match(html.headers.get('content-security-policy'),/default-src 'none'/);
  const asset=scene.scene.replace(/scene$/,'data/');
  assert.equal(await (await fetch(asset+'scene.pkg')).text(),'mypkg');
  assert.equal((await fetch(asset+'unused.json')).status,404);
  assert.equal((await fetch(asset+'secret.txt')).status,404);
  assert.equal((await fetch(asset+'%2E%2E%5Cfoo.png')).status,404);
  assert.deepEqual(await (await fetch(asset+'project.json')).json(),{type:'scene',file:'scene.pkg',general:{}});
  server.prune(new Set());
  assert.equal((await fetch(video.url)).status,404);
});
test('preference boundary and safe defaults',()=>{
  const v=normalize({id:'x',fps:600,glass:-50,dim:300,blur:1000,fit:'other',hideMature:'true',favorites:['a','a',null,1]});
  assert.equal(v.dim,90);assert.equal(v.glass,30);assert.equal(v.blur,20);
  assert.equal(v.fps,30);assert.equal(v.hideMature,true);assert.equal(v.fit,'cover');
  for(const fps of [20,24,30,45,60,90,120])assert.equal(normalize({fps}).fps,fps);
  for(const fps of [undefined,null,0,-1,31,240,'60',NaN])assert.equal(normalize({fps}).fps,30);
  assert.deepEqual(v.favorites,['a']);assert.equal(normalize(null).enabled,true);
});
test('only a desktop page with matching local document, endpoint and port is eligible',async t=>{
  const {base}=await fixture(t);
  const file=join(base,'DevToolsActivePort');await writeFile(file,'43567\n/devtools/browser/abc');
  const port=await readPort(file);
  const sample={id:'ABC',type:'page',title:'Antigravity',url:'http://127.0.0.1:40123/',
    webSocketDebuggerUrl:'ws://127.0.0.1:43567/devtools/page/ABC'};
  assert.equal(matchTarget(sample,port),true);
  for(const patch of [{url:'https://example.org/'},{type:'iframe'},{url:'http://localhost:8080/auth'},
     {title:'Other'},{id:'DEF'},{webSocketDebuggerUrl:'ws://localhost:44567/devtools/page/ABC'},
     {webSocketDebuggerUrl:'ws://example.org:43567/devtools/page/ABC'}]) assert.equal(matchTarget({...sample,...patch},port),false);
  await writeFile(file,'0');await assert.rejects(readPort(file));
});
test('window events accept only a browser path on the configured loopback port',async t=>{
  const {base}=await fixture(t);
  const file=join(base,'DevToolsActivePort');
  for(const tail of ['','/devtools/page/0123','ws://example.org:43567/devtools/browser/x',
    '//remote/devtools/browser/x','/devtools/browser/..','/devtools/browser/a/b','/devtools/browser/x?to=1',
    '/devtools/browser/0#x','/devtools/browser/%2F','/devtools/browser/'+'a'.repeat(129)]){
    await writeFile(file,'43567\n'+tail);
    assert.deepEqual(await readEndpoint(file),{port:43567,events:null});
  }
  const path='/devtools/browser/B-01_Ok';
  await writeFile(file,'43567\r\n'+path+'\r\n');
  assert.deepEqual(await readEndpoint(file),{port:43567,events:'ws://127.0.0.1:43567'+path});
  await writeFile(file,'43567\n'+'a'.repeat(300));
  await assert.rejects(readEndpoint(file));
});
test('runtime layout matches the plugin and includes no per-turn hooks',async()=>{
  const plugin=JSON.parse(await readFile(new URL('../plugin.json',import.meta.url)));
  assert.equal(plugin.name,'agy-wallpaper-engine');
  const sidecar=JSON.parse(await readFile(new URL('../sidecars/wallpaper/sidecar.json',import.meta.url)));
  assert.deepEqual(sidecar.args,['main.mjs']);assert.equal(sidecar.command,'node');
  assert.equal(sidecar.agent_permissions,undefined);
  const source=await uiSource();assert.match(source,/function mountWallpaper/);
  assert.ok(Buffer.byteLength(source)<105000);
  for (const f of ['hooks.json','mcp_config.json']) await assert.rejects(readFile(new URL('../'+f,import.meta.url)));
});
