import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { extname, relative, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inFolder, HOME_ID } from './library.mjs';

const libraryFile = fileURLToPath(new URL('../vendor/webwallgl/webwallgl.agy.js',import.meta.url));
const scriptFile = fileURLToPath(new URL('../ui/scene.js',import.meta.url));
const types = {
  '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.bmp':'image/bmp',
  '.avif':'image/avif', '.webp':'image/webp', '.mp4':'video/mp4', '.m4v':'video/mp4',
  '.webm':'video/webm', '.mov':'video/quicktime', '.ogv':'video/ogg', '.js':'text/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8'
};
// Only these data files from a scene may be fetched. No generic file proxy or web wallpaper scripts.
const sceneAsset = /\.(json|tex|mdl|mp4|webm|m4v|gif|png|jpeg|jpg|webp|bmp|avif|ttf|otf|fnt|woff2?|vert|frag|glsl|h|vtx|vvd|ani|bin|mesh|obj|mtl|glb|gltf)$/i;
const secret = (n = 20) => randomBytes(n).toString('base64url');
const notFound = res => {res.writeHead(404); res.end();};

export function byteRange(header,size) {
  if (!header) return {start:0,end:size-1,status:200};
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || !match[1] && !match[2]) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size-Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]),size-1) : size-1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return null;
  return {start,end,status:206};
}

function sendHeaders(req,res,type,size) {
  const range=byteRange(req.headers.range,size);
  if (!range) {
    res.writeHead(416,{'Content-Range':'bytes */'+size});
    res.end();return null;
  }
  const {start,end,status}=range;
  res.setHeader('Content-Type',type);
  res.setHeader('Accept-Ranges','bytes');
  res.setHeader('Content-Length',end-start+1);
  if (status===206) res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size);
  res.writeHead(status);
  if (req.method==='HEAD') {res.end();return null;}
  return range;
}

async function stream(req,res,file) {
  const handle = await open(file,'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || !info.size) return notFound(res);
    const range=sendHeaders(req,res,types[extname(file).toLowerCase()] || 'application/octet-stream',info.size);
    if (!range) return;
    const {start,end}=range;
    const highWaterMark=end-start>=8*1024*1024 ? 256*1024 : 64*1024;
    await pipeline(handle.createReadStream({start,end,highWaterMark,autoClose:false}),res);
  } finally { await handle.close(); }
}

function respond(req,res,status,type,text) {
  res.writeHead(status,{'Content-Type':type,'Content-Length':Buffer.byteLength(text)});
  res.end(req.method === 'HEAD' ? '' : text);
}
async function project(item) {
  const file = await inFolder(item.base,'project.json');
  if (!file || file.size > 4*1024*1024) throw new Error('Missing project');
  const original = JSON.parse((await readFile(file.file,'utf8')).replace(/^\uFEFF/,''));
  // Only the fields required to assemble a scene. The type can never switch to HTML.
  const entry = extname(item.media).toLowerCase() === '.pkg' ? 'scene.pkg' :
    relative(item.base,item.media).replaceAll('\\','/');
  return {type:'scene',file:entry, general: original.general || {}};
}

export function describe(item) {
  const {id,title,kind,workshopId,source,adult,isPreset,size,modified,mediaModified} = item;
  return {id,title,kind,workshopId,source,adult,isPreset,size,modified,mediaModified,
    gif:kind==='image' && /\.gif$/i.test(item.media || ''),previewGif:/\.gif$/i.test(item.preview || '')};
}

export async function openMedia() {
  const scope = '/' + secret(32) + '/';
  const items = new Map(), ids = new Map();
  let poster=null;
  const matches=item=>poster && !item.adult && item.kind==='scene' &&
    item.id===poster.id && item.modified===poster.modified && item.mediaModified===poster.mediaModified &&
    item.size===poster.size;
  let host, origin;
  async function handle(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
    if (req.headers.host !== host || !req.url?.startsWith(scope) || !['GET','HEAD'].includes(req.method))
      return notFound(res);
    const url = req.url.slice(scope.length).split('?')[0];
    // The scene iframe has an opaque origin. It can only read assets carrying this random URL.
    if (req.headers.origin === 'null') res.setHeader('Access-Control-Allow-Origin','null');
    if (url === 'webwallgl.js') return stream(req,res,libraryFile);
    if (url === 'scene.js') return stream(req,res,scriptFile);
    const [token, action, ...tail] = url.split('/');
    const item = items.get(token);
    if (!item) return notFound(res);
    if (action==='poster' && !tail.length && matches(item)) {
      const range=sendHeaders(req,res,'image/webp',poster.image.length);
      if (range) res.end(poster.image.subarray(range.start,range.end+1));
      return;
    }
    if ((action === 'cover' || action === 'raw') && !tail.length) {
      if (action === 'raw' && !['video','image'].includes(item.kind)) return notFound(res);
      const file = action === 'cover' ? item.preview : item.media;
      if (!file) return notFound(res);
      const base = item.id === HOME_ID ? dirname(file) : item.base;
      const check = await inFolder(base,relative(base,file));
      if (!check) return notFound(res);
      return stream(req,res,check.file);
    }
    if (item.kind !== 'scene') return notFound(res);
    const root = origin + scope;
    const endpoint = root + token + '/data/';
    if (action === 'scene' && !tail.length) {
      const csp = "default-src 'none'; script-src " + root + "webwallgl.js " + root + "scene.js; " +
        "connect-src " + endpoint + " blob:; media-src blob: data:; style-src 'unsafe-inline'; " +
        "font-src blob: data:; img-src blob: data:; worker-src blob:; form-action 'none'; base-uri 'none'";
      res.setHeader('Content-Security-Policy',csp);
      const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Wallpaper Engine</title>' +
        '<style>html,body,#stage,canvas{margin:0;display:block;width:100%;height:100%;overflow:hidden}</style>' +
        '<div id="stage" data-base="'+endpoint+'"></div><script defer src="'+root+'webwallgl.js"></script>' +
        '<script defer src="'+root+'scene.js"></script></html>';
      return respond(req,res,200,'text/html; charset=utf-8',html);
    }
    if (action !== 'data') return notFound(res);
    const name = decodeURIComponent(tail.join('/'));
    if (name === 'project.json') {
      const data = await project(item);
      return respond(req,res,200,types['.json'],JSON.stringify(data));
    }
    if (name === 'scene.pkg' && /\.pkg$/i.test(item.media)) {
      const file = await inFolder(item.base,relative(item.base,item.media));
      if (file) return stream(req,res,file.file);
    }
    if (!sceneAsset.test(name) || !/\.json$/i.test(item.media)) return notFound(res);
    let resource = await inFolder(item.base, name);
    if (!resource && ['default','mine'].includes(item.source) &&
        /^(?:shaders|materials|models|particles|effects|fonts)\//i.test(name)) {
      // Stock and user-authored loose projects may use Wallpaper Engine's shared assets.
      const shared = resolve(item.base,'../../../assets');
      resource = await inFolder(shared,name);
    }
    if (!resource) return notFound(res);
    return stream(req,res,resource.file);
  }

  const server = createServer({maxHeaderSize:8192, requestTimeout:15000},(req,res)=>{
    handle(req,res).catch(()=>{
      if (res.headersSent) res.destroy();
      else notFound(res);
    });
  });
  server.maxConnections = 42;
  await new Promise((resolve,reject) => {
    server.once('error',reject).listen(0,'127.0.0.1',()=>{ server.off('error',reject); resolve(); });
  });
  host = '127.0.0.1:' + server.address().port;
  origin = 'http://' + host;
  function present(item) {
    if (!item) return null;
    let token = ids.get(item.id);
    if (!token) { token = secret(); ids.set(item.id,token); }
    items.set(token,item);
    const prefix = origin + scope + token + '/';
    const raw = item.kind === 'video' || item.kind === 'image' ? prefix + 'raw' : '';
    return {...describe(item), ...(matches(item)?{poster:prefix+'poster',posterFit:poster.fit,posterVersion:poster.version||1}:{}),
      preview: item.preview ? item.preview===item.media ? raw : prefix+'cover' : '',
      url: raw, scene: item.kind === 'scene' ? prefix+'scene' : ''};
  }
  function prune(keep) {
    for (const [key,value] of ids) {
      if (!keep.has(key)) {ids.delete(key); items.delete(value);}
    }
  }
  return {present,prune,setPoster(data){poster={...data,image:Buffer.from(data.image,'base64')};},
    clearPoster(){poster=null;},close:()=>{poster=null;server.close();server.closeAllConnections();}};
}
