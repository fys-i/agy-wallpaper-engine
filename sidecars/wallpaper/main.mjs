// Started by Antigravity's global plugin lifecycle. This module never launches the app.
import { runDesktop } from '../../lib/desktop.mjs';

if (process.argv.includes('--check')) {
  console.log('agy-wallpaper-engine · Node '+process.versions.node+' · '+(typeof WebSocket==='function'?'ready':'Node 22.13+ required'));
} else {
  const desktop = runDesktop();
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    const stop = setTimeout(()=>process.exit(0),3000);
    await desktop.close().catch(()=>{});
    clearTimeout(stop);
    process.exit(0);
  };
  process.once('SIGTERM',shutdown);
  process.once('SIGINT',shutdown);
}
