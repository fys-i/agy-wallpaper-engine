// Deterministic build step for WebWallGL 3.5.1 (MIT, see vendor/webwallgl/LICENSE).
// The upstream browser file is read-only. The plugin ships only the result.
// No patching, parsing of source text, eval or extra worker runs on startup.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {Script} from 'node:vm';

const input=new URL('../vendor/webwallgl/webwallgl.global.min.js',import.meta.url);
const output=new URL('../vendor/webwallgl/webwallgl.agy.js',import.meta.url);
const expected='9b963ef6d0bc8e53d6335c9f651cd4194d415bc50ddc64a22b62b320851284bf';

// G2 is the engine's own KHR_parallel_shader_compile path for effect
// programs. Submit the fixed startup programs together, then assign their
// results in exactly the original order. On is the original synchronous
// compiler. A driver without the extension gets a break between programs.
async function agyStartupPrograms(gl,ext,pairs) {
  const yieldThread=()=>globalThis.scheduler?.yield?.() ?? new Promise(ok=>setTimeout(ok,0));
  const programs=[];
  try {
    if(ext){
      const jobs=pairs.map(([vs,fs])=>G2(gl,vs,fs,{},ext));
      const results=await Promise.allSettled(jobs.map(job=>job.waitReady()));
      for(let j=0;j<results.length;j++){
        const value=results[j];
        if(value.status==='fulfilled')programs[j]=value.value;
        else gl.deleteProgram(jobs[j].prog);
      }
    }
    for(let j=0;j<pairs.length;j++){
      if(programs[j])continue;
      if(j)await yieldThread();
      if(gl.isContextLost())throw new Error('WebGL context lost');
      programs[j]=On(gl,...pairs[j]);
    }
    await yieldThread();
    return programs;
  } catch(error) {
    for(const program of programs)if(program)gl.deleteProgram(program);
    throw error;
  }
}

let code=(await readFile(input,'utf8')).replaceAll('\r\n','\n');
if(createHash('sha256').update(code).digest('hex')!==expected)throw Error('Review renderer changes before updating the vendor build');
function replaceOne(source,value) {
  if(code.split(source).length!==2)throw Error('Unexpected WebWallGL source layout');
  code=code.replace(source,()=>value);
}
const shape=/(\w+)=r\.program\(On\(n,(\w+),(\w+)\)\),/g;
const calls=Array.from(code.matchAll(shape));
if(calls.length!==10)throw Error('Expected the ten fixed shader programs');
const names=calls.map(m=>m[1]).join(',');
const pairs=calls.map(m=>'['+m[2]+','+m[3]+']').join(',');
replaceOne('function ww(e,t={}){','\n'+agyStartupPrograms.toString()+'\nasync function ww(e,t={}){');
replaceOne('const '+calls.map(m=>m[0]).join('')+'ce=',
  'const ['+names+']=(await agyStartupPrograms(n,i,['+pairs+'])).map(p=>r.program(p)),ce=');
replaceOne('ye=yn.createRenderer(r,','ye=await yn.createRenderer(r,');
replaceOne('});t.renderer=ye,t.mountStartedAt','});if(o.isDisposed()){ye.dispose?.();return null}t.renderer=ye,t.mountStartedAt');
replaceOne('const g=yn.createRenderer(a,','const g=await yn.createRenderer(a,');
replaceOne('if(e.renderer=g,d)return;const b="__media"','if(d){g.dispose?.();return}e.renderer=g;const b="__media"');
code='/*! WebWallGL 3.5.1 | MIT, see LICENSE | agy-wallpaper-engine: parallel startup program creation */\n'+code;
new Script(code,{filename:'webwallgl.agy.js'});
if(process.argv.includes('--check-renderer')){
  if(await readFile(output,'utf8')!==code)throw Error('Please run node tools/prepare-renderer.mjs to regenerate the renderer');
}else if(await readFile(output,'utf8').catch(()=>'')!==code)await writeFile(output,code,'utf8');
