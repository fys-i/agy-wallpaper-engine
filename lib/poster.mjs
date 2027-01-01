// A single small, immutable frame from the sandbox's own wallpaper canvas.
// The renderer supplies no path or name. A different scene, fit or file
// revision invalidates the cache. A cache failure never blocks playback.
import {readFile,lstat} from 'node:fs/promises';

export const MAX_PREVIEW=192*1024;
export const MAX_POSTER_MESSAGE=MAX_PREVIEW*4/3+4096;
export function eligible(item,settings) {
  return !!(item && item.kind==='scene' && item.id===settings.id && !item.adult &&
    settings.motion && settings.enabled && item.size<=256*1024*1024 && item.mediaModified);
}

function validImage(value) {
  if(typeof value!=='string' || value.length>MAX_PREVIEW*4/3 || value.length<36 ||
     !/^[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
  const bytes=Buffer.from(value,'base64');
  if(bytes.length<30 || bytes.length>MAX_PREVIEW || bytes.toString('latin1',0,4)!=='RIFF' ||
     bytes.readUInt32LE(4)!==bytes.length-8 || bytes.toString('latin1',8,12)!=='WEBP')return false;
  // The same opaque canvas can be a plain VP8 frame, or VP8X with an
  // embedded ICC colour profile. Do not accept animation or unknown chunks.
  let at=12, w=0, h=0;
  if(bytes.toString('latin1',12,16)==='VP8X'){
    if(bytes.length<56 || bytes.readUInt32LE(16)!==10 || bytes.readUInt32LE(20)!==0x20 ||
        bytes.toString('latin1',30,34)!=='ICCP')return false;
    w=bytes.readUIntLE(24,3)+1;h=bytes.readUIntLE(27,3)+1;
    const profile=bytes.readUInt32LE(34);
    if(!profile || profile>16384)return false;
    at=38+profile+(profile%2);
  }
  if(at+18>bytes.length || bytes.toString('latin1',at,at+4)!=='VP8 ' || bytes.readUIntLE(at+11,3)!==0x2a019d)return false;
  const length=bytes.readUInt32LE(at+4);
  if(at+8+length+(length%2)!==bytes.length)return false;
  const width=bytes.readUInt16LE(at+14)&0x3fff,height=bytes.readUInt16LE(at+16)&0x3fff;
  if(w && (width!==w || height!==h))return false;
  return width>=64 && height>=64 && Math.max(width,height)<=1600;
}

export function posterData(payload,item,settings) {
  if(!eligible(item,settings) || !payload || payload.id!==item.id ||
     payload.modified!==item.modified || payload.mediaModified!==item.mediaModified ||
     payload.size!==item.size || payload.fit!==settings.fit || !validImage(payload.image)) return null;
  if(payload.version!==undefined && payload.version!==2)return null;
  return {...(payload.version===2?{version:2}:{}),id:item.id,modified:item.modified,mediaModified:item.mediaModified,
    size:item.size,fit:settings.fit,image:payload.image};
}

export async function readPoster(file) {
  if(!file)return null;
  try {
    const info=await lstat(file);
    if(info.isFile() && info.size<=MAX_POSTER_MESSAGE)return JSON.parse(await readFile(file,'utf8'));
  } catch {}
  return null;
}
