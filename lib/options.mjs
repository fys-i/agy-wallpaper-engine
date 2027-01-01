// Shared between the trusted sidecar and the UI, including the offline preview.
const SCENE_FPS=Object.freeze([20,24,30,45,60,90,120]);
const DEFAULT_FPS=30;
export function normalize(value = {}) {
  const obj = value && typeof value === 'object' ? value : {};
  const bool = (key, fallback) => typeof obj[key] === 'boolean' ? obj[key] : fallback;
  const number = (key, min,max, fallback) => Number.isFinite(obj[key])
    ? Math.min(max,Math.max(min,Math.round(obj[key]))) : fallback;
  const validId = id => typeof id === 'string' && !!id && id.length <= 300 && !/[\0-\x1f]/.test(id);
  return {
    enabled: bool('enabled', true),
    id: validId(obj.id) ? obj.id : 'seaside',
    dim: number('dim',0,90,28),
    blur: number('blur',0,20,0),
    glass: number('glass',30,96,72),
    fit: obj.fit === 'contain' ? 'contain' : 'cover',
    fps: SCENE_FPS.includes(obj.fps) ? obj.fps : DEFAULT_FPS,
    motion: bool('motion',true),
    nativeFrame: bool('nativeFrame',false),
    pauseOnBlur: bool('pauseOnBlur',true),
    hideMature: bool('hideMature',true),
    favorites: Array.isArray(obj.favorites) ? [...new Set(obj.favorites.filter(validId))].slice(0,1000) : []
  };
}
