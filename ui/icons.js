// Geometric 24px icons shared by the panel and the interactive preview.
const shapes = {
  image:'M5 3.75h14A1.75 1.75 0 0 1 20.75 5.5v13A1.75 1.75 0 0 1 19 20.25H5a1.75 1.75 0 0 1-1.75-1.75v-13A1.75 1.75 0 0 1 5 3.75z M3.5 16.5l5-5 4.25 4.25 3.25-3.25 4.5 4.5 M16.2 8.1a1.4 1.4 0 1 1-2.8 0 1.4 1.4 0 1 1 2.8 0',
  search:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0 M15.5 15.5l5 5',
  refresh:'M20 5v5h-5 M4 19v-5h5 M5.2 9a7.2 7.2 0 0 1 12.4-2L20 10M4 14l2.4 3A7.2 7.2 0 0 0 19 15',
  close:'M6 6l12 12M18 6 6 18',check:'M4.8 12.3l4.5 4.5 10-10',
  left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',down:'M5 9l7 7 7-7',up:'m5 15 7-7 7 7',
  back:'M20 12H4m7-7-7 7 7 7',forward:'M4 12h16m-7-7 7 7-7 7',
  heart:'M20.6 5.7a5.15 5.15 0 0 0-7.3 0L12 7l-1.3-1.3A5.16 5.16 0 0 0 3.4 13L12 21l8.6-8a5.16 5.16 0 0 0 0-7.3z',
  video:'M7 4.5c0-.65.6-1 1.2-.7l12 7.5a.8.8 0 0 1 0 1.4l-12 7.5c-.6.3-1.2-.05-1.2-.7z',
  pause:'M7.5 5v14M16.5 5v14',
  scene:'M12 3 2 8l10 5 10-5-10-5z M2 12l10 5 10-5 M2 16l10 5 10-5',
  eye:'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  tune:'M4 6h8m4 0h4M4 12h2m4 0h10M4 18h9m4 0h3M12 4v4M9 10v4m7 2v4',
  folder:'M3 18V6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  folderAdd:'M3 18V6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M12 10.5v6 M9 13.5h6',
  reset:'M4 5v5h5 M4 10a8 8 0 1 1 1 7',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  panel:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M9 4v16',
  plus:'M12 4v16M4 12h16',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l4 2.5',
  plugins:'M4 4h6v6H4z M4 14h6v6H4z M14 14h6v6h-6z M17 3.5v7 M13.5 7h7',
  settings:'M9.5 4.1 10 2h4l.5 2.1 2.7 1.5 2.1-.5 2 3.5-1.6 1.6v3.5l1.6 1.6-2 3.5-2.1-.5-2.7 1.5L14 22h-4l-.5-2.2-2.7-1.5-2.1.5-2-3.5 1.6-1.6v-3.5L2.7 8.6l2-3.5 2.1.5z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  desktop:'M4.5 4h15A1.5 1.5 0 0 1 21 5.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 15.5v-10A1.5 1.5 0 0 1 4.5 4z M12 17v3m-4 0h8',
  arrowUp:'M12 20V4 M5 11l7-7 7 7',
  moon:'M20.5 15.7a9.1 9.1 0 0 1-12.2-12A9 9 0 1 0 20.5 15.7z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19',
  chat:'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5.5 3 .2-4A2 2 0 0 1 3 16z',
  shield:'M12 3 4 6v6q.5 6 8 9 7.5-3 8-9V6z M9 12l2 2 4-4',
  more:'M5 12h.1M12 12h.1M19 12h.1',
  archive:'M4 3.5h16A1.5 1.5 0 0 1 21.5 5v14a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 19V5A1.5 1.5 0 0 1 4 3.5Z M12 7v9m-4-4 4 4 4-4',
  copy:'M9 9h11v12H9z M5 15H3V3h11v2',
  mic:'M9 6a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0zM5 11v1a7 7 0 1 0 14 0v-1m-7 8v3'
};
function icon(name, size=18) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  for (const [key,v] of Object.entries({width:size,height:size,viewBox:'0 0 24 24',fill:'none',
    stroke:'currentColor','stroke-width':name==='more'?3.4:1.7,'stroke-linecap':'round',
    'stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(key,v);
  const line = document.createElementNS(ns,'path');
  line.setAttribute('d',shapes[name] || shapes.image);
  svg.append(line);
  return svg;
}
function element(tag, cls, ...children) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children.filter(x=>x!=null));
  return e;
}
function action(label, cls, symbol, fn, size) {
  const btn = element('button',cls,symbol ? icon(symbol,size) : label);
  btn.type = 'button'; btn.title = label; btn.setAttribute('aria-label',label);
  if (fn) btn.addEventListener('click',fn);
  return btn;
}
