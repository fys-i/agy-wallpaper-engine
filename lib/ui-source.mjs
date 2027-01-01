import { readFile } from 'node:fs/promises';
const read = file => readFile(new URL('../'+file,import.meta.url),'utf8');
export async function uiSource() {
  const [config, icons, engine, panel, integration, mount, wallpaper, controls] = await Promise.all([
    'lib/options.mjs','ui/icons.js','ui/engine.js','ui/panel.js','ui/integration.js','ui/mount.js',
    'ui/wallpaper.css','ui/panel.css'
  ].map(read));
  return [config.replace('export function normalize','function normalize'),icons,engine,panel,integration,mount,
    'const agyCSS = '+JSON.stringify({wallpaper,controls})+';'].join('\n');
}
