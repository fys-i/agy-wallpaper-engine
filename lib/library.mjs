// Reading Steam is intentionally a pull operation. No directory watcher or index at login.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, lstat, realpath, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

export const HOME_ID = 'seaside';
export const HOME = Object.freeze({
  id: HOME_ID, title: '海岸末班车', source: 'builtin', kind: 'image',
  media: fileURLToPath(new URL('../assets/seaside.webp', import.meta.url)),
  get preview() { return this.media; }, adult: false, size: 460072
});
const images = /\.(?:jpe?g|png|bmp|gif|webp|avif)$/i;
const movies = /\.(?:mp4|m4v|webm|mov|ogv)$/i;
const metadataLimit = 4 * 1024 * 1024;
const lookup = (dir) => process.platform === 'win32' ? dir.toLowerCase() : dir;
const keyFor = (dir) => createHash('sha256').update(lookup(dir)).digest('hex').slice(0,12);

export function parseSteamLibraries(text) {
  const locations = new Set();
  for (const [,value] of text.matchAll(/^\s*"(?:path|\d+)"\s*"((?:\\.|[^"\\])+)"/gim)) {
    const normal = value.replace(/\\\\/g, '\\').trim();
    if (/^[a-z]:[\\/]/i.test(normal) || /^\/(?!\/)/.test(normal)) locations.add(normal);
  }
  return [...locations];
}

async function registryPath() {
  if (process.platform !== 'win32') return;
  try {
    const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    const {stdout} = await promisify(execFile)(reg,
      ['query','HKCU\\Software\\Valve\\Steam','/v','SteamPath'],
      {windowsHide: true, timeout: 1300, maxBuffer: 8192});
    return stdout.match(/REG_SZ\s+(.+)/i)?.[1]?.trim();
  } catch { return undefined; }
}

async function directory(candidate) {
  if (!candidate || !path.isAbsolute(candidate) || /^[/\\]{2}/.test(candidate)) return null;
  try {
    const dir = await realpath(candidate);
    return !/^[/\\]{2}/.test(dir) && (await stat(dir)).isDirectory() ? dir : null;
  } catch { return null; }
}

async function smallText(file, max = metadataLimit) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > max) throw new Error('Invalid metadata');
  return (await readFile(file,'utf8')).replace(/^\uFEFF/, '');
}

export async function discoverRoots({steam, workshop, registry = registryPath} = {}) {
  const manual = steam || process.env.AGY_WALLPAPER_STEAM;
  const steamHomes = manual ? [manual] : [
    process.env.SteamPath, process.env.STEAM_PATH, await registry(),
    ...(process.platform === 'win32'
      ? ['C:\\Program Files (x86)\\Steam','D:\\Program Files (x86)\\Steam','C:\\Steam','D:\\Steam']
      : [path.join(homedir(),'.local/share/Steam'), path.join(homedir(),'.steam/steam'),
         path.join(homedir(),'Library/Application Support/Steam')])
  ].filter(Boolean);
  const bases = new Set();
  for (const loc of new Set(steamHomes)) {
    const home = await directory(loc);
    if (!home) continue;
    const apps = path.basename(home).toLowerCase() === 'steamapps' ? home : path.join(home, 'steamapps');
    bases.add(apps);
    for (const vdf of [path.join(apps,'libraryfolders.vdf'), path.join(home,'config','libraryfolders.vdf')]) {
      try {
        for (const location of parseSteamLibraries(await smallText(vdf))) {
          if (path.isAbsolute(location)) bases.add(path.join(location,'steamapps'));
        }
        break;
      } catch {}
    }
  }
  const roots = [];
  const seen = new Set();
  async function add(candidate, source) {
    const dir = await directory(candidate);
    if (!dir || seen.has(lookup(dir))) return;
    seen.add(lookup(dir));
    roots.push({dir, source, key: keyFor(dir)});
  }
  await add(workshop || process.env.AGY_WALLPAPER_WORKSHOP, 'workshop');
  for (const base of bases) {
    await add(path.join(base, 'workshop','content','431960'), 'workshop');
    const projects = path.join(base, 'common', 'wallpaper_engine', 'projects');
    await add(path.join(projects, 'myprojects'), 'mine');
    await add(path.join(projects, 'defaultprojects'), 'default');
  }
  return roots;
}

export function safeRelative(input) {
  if (typeof input !== 'string' || input.length > 480 || /[\u0000-\u001f:"?*<>|]/.test(input)) return false;
  return input.split(/[\\/]/).every(part => part && !/^[.]/.test(part) && !/[. ]$/.test(part)
    && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
}
export async function inFolder(base, relative) {
  if (!safeRelative(relative)) return null;
  try {
    const file = path.resolve(base, relative.replaceAll('\\','/'));
    const data = await lstat(file);
    if (!data.isFile() || !data.size) return null;
    const canonical = await realpath(file);
    const rel = path.relative(base, canonical);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || lookup(file) !== lookup(canonical)) return null;
    return {file: canonical, size: data.size, time: data.mtimeMs};
  } catch { return null; }
}
async function firstFile(base, list, pattern) {
  for (const rel of new Set(list)) {
    if (typeof rel !== 'string' || !pattern.test(rel)) continue;
    const match = await inFolder(base,rel);
    if (match) return match;
  }
  return null;
}
export const cleanTitle = (str, fallback) => (typeof str === 'string' ? str : '')
  .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,160) || fallback;
const defaults = {deep_space:'深空', beach:'海滩', neon_sunset:'霓虹落日', retro:'复古',
  dino_run:'恐龙快跑', shimmering_particles:'微光粒子', razer_bedroom:'夜间卧室',
  dna_fragment:'DNA 片段', techno:'电子节拍', audiophile:'音浪',
  fantasticcar:'幻影跑车', demon_core:'熔核', arsenal:'武器库', eagleflag:'鹰旗'};
function isSingleName(str) {
  return safeRelative(str) && !/[\\/]/.test(str);
}

async function presetFile(folder, data) {
  const refs = Object.entries(data.preset || {}).slice(0,1000)
    .filter(([,v]) => typeof v === 'string' && /^files[\\/]/i.test(v) && (images.test(v) || movies.test(v)))
    .sort(([a],[b]) => Number(/background|wallpaper/i.test(b)) - Number(/background|wallpaper/i.test(a)));
  const candidates = [];
  for (const [key, ref] of refs.slice(0,24)) {
    const media = await inFolder(folder, ref);
    if (media) candidates.push({...media, priority: /background|wallpaper/i.test(key) ? 3 :
      movies.test(ref) ? 2 : /logo|icon/i.test(key) ? 0 : 1});
  }
  return candidates.sort((a,b) => b.priority-a.priority || b.size-a.size)[0];
}

export async function readProject(root, name) {
  if (!isSingleName(name) || (root.source === 'workshop' && !/^\d{1,20}$/.test(name))) return;
  const folder = path.join(root.dir, name);
  try {
    if (!(await lstat(folder)).isDirectory() || lookup(await realpath(folder)) !== lookup(folder)) return;
    const projectFile = await inFolder(folder, 'project.json');
    if (!projectFile) return;
    const data = JSON.parse(await smallText(projectFile.file));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const type = String(data.type || '').toLowerCase();
    const preview = await firstFile(folder,[data.preview,'preview.jpg','preview.png','preview.gif','preview.webp'],images);
    const isPreset = !!(data.preset && typeof data.preset === 'object' && data.dependency);
    let media, kind = 'preview';
    if (isPreset) {
      media = await presetFile(folder, data);
    } else if (['video','image','gif',''].includes(type)) {
      media = await firstFile(folder,[data.file],movies) || await firstFile(folder,[data.file],images);
    }
    if (media) {
      kind = movies.test(media.file) ? 'video' : 'image';
    } else if (type === 'scene' || (!type && !isPreset && /\.(json|pkg)$/i.test(data.file || ''))) {
      media = await firstFile(folder, [data.file,'scene.pkg','scenes/scene.pkg','gifscene.pkg','scene.json'], /\.(?:pkg|json)$/i);
      if (media) kind = 'scene';
    }
    if (!media && !preview) return;
    const title = root.source === 'default' && defaults[name] || cleanTitle(data.title, name);
    return {
      id: root.key + ':' + name, source: root.source, workshopId: root.source === 'workshop' ? name : undefined,
      title, kind, isPreset, adult: /mature|adult|成人|r18/i.test(String(data.contentrating || '')),
      preview: preview?.file || (kind === 'image' ? media?.file : null),
      base: folder, media: media?.file, size: media?.size || 0, modified: projectFile.time,
      mediaModified: media?.time
    };
  } catch { return; } // A downloading, malformed or inaccessible project does not hide the library.
}

export class Library {
  constructor(options={}) {
    this.options = options;
    this.entries = new Map([[HOME_ID, HOME]]);
    this.loaded = false;
  }
  async roots() { return this.locations ||= discoverRoots(this.options); }

  async find(id) {
    if (this.entries.has(id)) return this.entries.get(id);
    if (typeof id !== 'string' || this.loaded) return;
    const cut = id.indexOf(':');
    if (cut !== 12) return;
    const matches=r => r.key===id.slice(0,cut);
    // On a normal Windows installation the environment and known Steam
    // locations already cover the selected library. Avoid spawning reg.exe
    // on every launch. A miss and the full gallery still use all sources.
    let root;
    if(!this.locations && process.platform==='win32' && !this.options.steam && !process.env.AGY_WALLPAPER_STEAM) {
      root=(await discoverRoots({...this.options,registry:()=>undefined})).find(matches);
    }
    if(!root)root=(await this.roots()).find(matches);
    if (!root) return;
    const entry = await readProject(root,id.slice(cut+1));
    if (entry) this.entries.set(id,entry);
    return entry;
  }
  async list(refresh=false) {
    if (this.inFlight) return this.inFlight;
    if (this.loaded && !refresh) return [...this.entries.values()];
    this.inFlight = this.scan(refresh);
    try { return await this.inFlight; } finally { this.inFlight = null; }
  }
  async scan(refresh) {
    if (refresh) this.locations = null;
    const jobs = [];
    for (const root of await this.roots()) {
      const members = await readdir(root.dir, {withFileTypes: true}).catch(()=>[]);
      for (const d of members) if (d.isDirectory()) jobs.push([root, d.name]);
    }
    const entries = [];
    let cursor = 0;
    await Promise.all(Array.from({length: Math.min(6,jobs.length)}, async () => {
      while (cursor < jobs.length) {
        const entry = await readProject(...jobs[cursor++]);
        if (entry) entries.push(entry);
      }
    }));
    const weight = {workshop:0, mine:1, default:2};
    entries.sort((a,b) => weight[a.source] - weight[b.source] || b.modified-a.modified || a.id.localeCompare(b.id));
    this.entries = new Map([HOME, ...entries].map(x=>[x.id,x]));
    this.loaded = true;
    return [...this.entries.values()];
  }
}
