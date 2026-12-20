// נגן תיקיות לדרייב - הנגן שמופיע בתוך עמוד דרייב
// הערה: דרייב חוסם הכנסת HTML כטקסט (Trusted Types), ולכן כל הרכיבים נבנים עם createElement.

(() => {
  if (window.__driveFolderPlayer) return;
  window.__driveFolderPlayer = true;

  // ---------- תקשורת עם רכיב הרקע ----------

  function send(type, data = {}) {
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage({ type, ...data }, r => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: 'EXT', message: chrome.runtime.lastError.message });
          } else {
            resolve(r || { ok: false, error: 'EXT' });
          }
        });
      } catch (e) {
        resolve({ ok: false, error: 'EXT_RELOADED', message: String(e) });
      }
    });
  }

  function storageGet(keys) {
    return new Promise(resolve => {
      try {
        chrome.storage.local.get(keys, o => resolve(chrome.runtime.lastError ? {} : (o || {})));
      } catch (_) {
        resolve({});
      }
    });
  }

  function storageSet(obj) {
    try { chrome.storage.local.set(obj); } catch (_) { /* התוסף עודכן - מתעלמים */ }
  }

  // ---------- עזרים ----------

  const AUDIO_URL = id =>
    'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) +
    '?alt=media&supportsAllDrives=true&dfp=1';

  const collator = new Intl.Collator(['he', 'en'], { numeric: true, sensitivity: 'base' });

  function currentFolderId() {
    const p = location.pathname;
    const m = p.match(/\/folders\/([A-Za-z0-9_-]+)/);
    if (m) return m[1];
    if (/\/my-drive\/?$/.test(p)) return 'root';
    return null;
  }

  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const ss = String(s).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }

  function shuffleArr(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  const range = n => Array.from({ length: n }, (_, i) => i);

  // שם לתצוגה בלי סיומת הקובץ (הסיומת באנגלית משבשת את כיוון הטקסט בעברית)
  const displayName = name => String(name || '').replace(/\.(mp3|m4a|m4b|aac|wav|ogg|oga|opus|flac|weba|mpga)$/i, '');

  // מיון: קודם הקבצים שישירות בתיקייה, אחר כך לפי תת-תיקייה, ובתוך כל תיקייה לפי שם (מספרים לפי ערכם)
  function compareTracks(a, b) {
    const pa = a.path || '';
    const pb = b.path || '';
    if (pa !== pb) {
      if (!pa) return -1;
      if (!pb) return 1;
      const c = collator.compare(pa, pb);
      if (c) return c;
    }
    return collator.compare(a.name, b.name);
  }

  // ---------- בניית רכיבים ----------

  const SVGNS = 'http://www.w3.org/2000/svg';

  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null) e.append(c);
    return e;
  }

  function icon(d, label) {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', d);
    s.append(p);
    if (label) {
      const t = document.createElementNS(SVGNS, 'text');
      t.setAttribute('x', '12');
      t.setAttribute('y', '15.6');
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('class', 'num');
      t.textContent = label;
      s.append(t);
    }
    return s;
  }

  const I = {
    play: 'M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z',
    pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
    next: 'M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z',
    prev: 'M6 6h2v12H6zm3.5 6l8.5 6V6z',
    shuffle: 'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
    repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
    repeatOne: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z',
    back: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
    fwd: 'M18 13c0 3.31-2.69 6-6 6s-6-2.69-6-6 2.69-6 6-6v4l5-5-5-5v4c-4.42 0-8 3.58-8 8s3.58 8 8 8 8-3.58 8-8h-2z',
    download: 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z',
    minimize: 'M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z',
    close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    note: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
    playlist: 'M19 9H2v2h17V9zm0-4H2v2h17V5zM2 15h13v-2H2v2zm15-2v6l5-3-5-3z',
    queue: 'M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z',
    volUp: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
    volDown: 'M18.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z',
    volOff: 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
    moon: 'M12.34 2.02C6.59 1.82 2 6.42 2 12c0 5.52 4.48 10 10 10 3.71 0 6.93-2.02 8.66-5.02-7.51-.25-12.09-8.43-8.32-14.96z',
    check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'
  };

  function iconButton(label, d, onClick, cls = '', num) {
    return el('button', { class: 'ib ' + cls, type: 'button', 'aria-label': label, title: label, onclick: onClick }, icon(d, num));
  }

  function setIcon(btn, d) {
    btn.replaceChildren(icon(d));
  }

  function setLabel(btn, label) {
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }

  // ---------- עיצוב ----------

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .root {
    --bg: #ffffff; --fg: #1f1f1f; --muted: #5f6368; --accent: #0b57d0; --accent-hover: #0842a0;
    --accent-fg: #ffffff; --track: #dde3ea; --hover: rgba(31,31,31,.08); --chip: #e8f0fe; --err: #b3261e;
    --line: #e3e3e3;
    --shadow: 0 6px 20px rgba(0,0,0,.18), 0 1px 4px rgba(0,0,0,.18);
    font-family: "Google Sans", "Segoe UI", Arial, sans-serif; direction: rtl; color: var(--fg);
    font-size: 14px; line-height: 1.4;
  }
  button { font: inherit; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  .hidden { display: none !important; }

  /* כפתור ההפעלה הצף */
  .launcher {
    position: fixed; bottom: 24px; z-index: 2147483000;
    height: 48px; padding: 0 18px 0 20px; border: 0; border-radius: 16px; cursor: pointer;
    display: flex; align-items: center; gap: 8px;
    background: var(--accent); color: var(--accent-fg); font-weight: 600; font-size: 14px;
    box-shadow: var(--shadow); animation: pop .18s ease-out;
  }
  .launcher:hover { background: var(--accent-hover); }
  .launcher svg { width: 22px; height: 22px; fill: currentColor; }
  .side-right { right: 24px; } .side-left { left: 24px; }

  /* סרגל הנגן */
  .bar {
    position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); z-index: 2147483000;
    width: min(760px, calc(100vw - 32px)); background: var(--bg); border-radius: 20px;
    box-shadow: var(--shadow); padding: 14px 18px 12px; animation: up .22s ease-out;
  }
  .top { display: flex; align-items: center; gap: 12px; }
  .tile {
    width: 46px; height: 46px; border-radius: 12px; flex: none; position: relative;
    background: var(--chip); color: var(--accent); display: grid; place-items: center;
  }
  .tile > svg { width: 24px; height: 24px; fill: currentColor; }
  .eq { display: none; gap: 3px; align-items: flex-end; height: 20px; }
  .eq i { width: 4px; border-radius: 2px; background: var(--accent); animation: eq 1s ease-in-out infinite; transform-origin: bottom; }
  .eq i:nth-child(1) { height: 60%; animation-delay: -.2s; }
  .eq i:nth-child(2) { height: 100%; animation-delay: -.5s; }
  .eq i:nth-child(3) { height: 45%; animation-delay: -.8s; }
  .playing .tile > svg { display: none; }
  .playing .tile .eq { display: flex; }

  .meta { flex: 1; min-width: 0; }
  .title { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: 12.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .status { font-size: 12.5px; color: var(--muted); display: flex; align-items: center; gap: 8px; }
  .status.error { color: var(--err); }
  .status .act {
    border: 0; background: var(--chip); color: var(--accent); border-radius: 12px;
    padding: 3px 10px; cursor: pointer; font-size: 12.5px; font-weight: 600; flex: none;
  }

  .switch {
    border: 0; background: var(--chip); color: var(--accent); border-radius: 16px; flex: none;
    padding: 6px 12px; cursor: pointer; font-size: 12.5px; font-weight: 600;
    display: flex; align-items: center; gap: 6px;
  }
  .switch svg { width: 18px; height: 18px; fill: currentColor; }

  .actions { display: flex; gap: 2px; flex: none; }

  .ib {
    width: 38px; height: 38px; border-radius: 50%; border: 0; padding: 0; cursor: pointer;
    background: transparent; color: var(--fg); display: grid; place-items: center; position: relative;
  }
  .ib:hover { background: var(--hover); }
  .ib svg { width: 22px; height: 22px; fill: currentColor; overflow: visible; }
  .ib .num { font-size: 7.2px; font-weight: 700; fill: currentColor; font-family: Arial, sans-serif; }
  .ib.on { color: var(--accent); background: var(--chip); }
  .ib:disabled { opacity: .35; cursor: default; background: transparent; }
  .badge {
    position: absolute; top: -2px; left: -4px; min-width: 18px; height: 16px; padding: 0 4px;
    border-radius: 8px; background: var(--accent); color: var(--accent-fg);
    font-size: 10px; font-weight: 700; line-height: 16px; text-align: center; font-family: Arial, sans-serif;
  }

  .seek {
    direction: ltr; display: flex; align-items: center; gap: 10px; margin: 10px 2px 4px;
    font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums;
  }
  .time { min-width: 46px; text-align: center; }
  input[type=range] {
    -webkit-appearance: none; appearance: none; flex: 1; height: 18px; margin: 0;
    background: transparent; cursor: pointer; --p: 0%; direction: ltr;
  }
  input[type=range]:disabled { cursor: default; }
  input[type=range]::-webkit-slider-runnable-track {
    height: 4px; border-radius: 2px;
    background: linear-gradient(to right, var(--accent) var(--p), var(--track) var(--p));
  }
  input[type=range]::-webkit-slider-thumb {
    -webkit-appearance: none; appearance: none; width: 14px; height: 14px; border-radius: 50%;
    background: var(--accent); margin-top: -5px; border: 0; transition: transform .1s;
  }
  input[type=range]:hover::-webkit-slider-thumb { transform: scale(1.2); }
  input[type=range]:disabled::-webkit-slider-thumb { background: var(--track); }

  .controls { direction: ltr; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 8px; }
  .cl { justify-self: start; display: flex; gap: 2px; }
  .cc { display: flex; align-items: center; gap: 8px; }
  .cr { justify-self: end; display: flex; gap: 2px; }
  .ib.play { width: 54px; height: 54px; background: var(--accent); color: var(--accent-fg); }
  .ib.play:hover { background: var(--accent-hover); }
  .ib.play svg { width: 28px; height: 28px; }
  .ib.play:disabled { background: var(--track); opacity: 1; }
  .ib.play.buffering::after {
    content: ""; position: absolute; inset: -4px; border-radius: 50%;
    border: 3px solid transparent; border-top-color: var(--accent); animation: spin .8s linear infinite;
  }
  .ib.skip svg { width: 28px; height: 28px; }
  .ib.skip .num { font-size: 7.6px; }
  .ib.big svg { width: 30px; height: 30px; }
  .ib.big { width: 44px; height: 44px; }
  .speed {
    height: 32px; min-width: 52px; padding: 0 10px; border-radius: 16px; border: 1px solid var(--line);
    background: transparent; color: var(--fg); cursor: pointer; font-size: 13px; font-weight: 600;
    font-variant-numeric: tabular-nums; font-family: Arial, sans-serif;
  }
  .speed:hover { background: var(--hover); }
  .speed.on { color: var(--accent); background: var(--chip); border-color: transparent; }
  .speed:disabled { opacity: .35; cursor: default; }

  /* רשימת ההשמעה */
  .panel { border-bottom: 1px solid var(--line); margin: -2px -6px 12px; padding: 0 6px 10px; }
  .phead { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
  .ptitle { font-weight: 600; font-size: 14px; flex: 1; min-width: 0; }
  .ptitle small { font-weight: 400; color: var(--muted); font-size: 12.5px; margin-inline-start: 6px; }
  .tgl { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 12.5px; color: var(--muted); user-select: none; flex: none; }
  .tgl input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .tgl .trk { width: 32px; height: 18px; border-radius: 9px; background: var(--track); position: relative; transition: background .15s; flex: none; }
  .tgl .trk::after { content: ""; position: absolute; top: 2px; right: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.3); transition: right .15s; }
  .tgl input:checked + .trk { background: var(--accent); }
  .tgl input:checked + .trk::after { right: 16px; }
  .tgl input:focus-visible + .trk { outline: 2px solid var(--accent); outline-offset: 2px; }
  .tgl input:disabled + .trk { opacity: .5; }
  .warn { font-size: 12px; color: var(--muted); margin-bottom: 4px; }
  .list { max-height: min(300px, 42vh); overflow-y: auto; overscroll-behavior: contain; }
  .item {
    display: flex; align-items: center; gap: 10px; width: 100%; border: 0; background: transparent;
    padding: 7px 8px; border-radius: 10px; cursor: pointer; text-align: start; color: var(--fg);
  }
  .item:hover { background: var(--hover); }
  .item .ix { width: 28px; flex: none; text-align: center; color: var(--muted); font-size: 12.5px; font-variant-numeric: tabular-nums; font-family: Arial, sans-serif; }
  .item .nm { flex: 1; min-width: 0; }
  .item .n1 { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 13.5px; }
  .item .n2 { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11.5px; color: var(--muted); }
  .item .eq { height: 14px; gap: 2px; }
  .item .eq i { width: 3px; }
  .item.cur { background: var(--chip); }
  .item.cur .n1 { color: var(--accent); font-weight: 600; }
  .item.cur .ix { display: none; }
  .item.cur .eq { display: flex; width: 28px; justify-content: center; flex: none; }
  .item.cur.paused .eq i { animation-play-state: paused; }
  .list::-webkit-scrollbar { width: 8px; }
  .list::-webkit-scrollbar-thumb { background: var(--track); border-radius: 4px; }

  /* תפריטים קופצים */
  .pop {
    position: absolute; z-index: 2; background: var(--bg); border-radius: 12px; box-shadow: var(--shadow);
    padding: 6px; min-width: 150px; animation: pop .12s ease-out;
  }
  .mi {
    display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: transparent;
    padding: 8px 10px; border-radius: 8px; cursor: pointer; color: var(--fg); font-size: 13.5px; text-align: start; white-space: nowrap;
  }
  .mi:hover { background: var(--hover); }
  .mi svg { width: 18px; height: 18px; fill: var(--accent); flex: none; }
  .mi .sp { width: 18px; flex: none; }
  .mi.sel { font-weight: 600; color: var(--accent); }
  .phd { font-size: 12px; color: var(--muted); padding: 4px 10px 6px; }
  .volrow { direction: ltr; display: flex; align-items: center; gap: 8px; padding: 4px 6px; width: 210px; }
  .volrow .val { min-width: 34px; text-align: center; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; font-family: Arial, sans-serif; }

  /* הסמל הממוזער */
  .mini {
    position: fixed; bottom: 24px; z-index: 2147483000; width: 60px; height: 60px; border-radius: 50%;
    border: 0; padding: 0; cursor: pointer; background: var(--bg); box-shadow: var(--shadow);
    display: grid; place-items: center; color: var(--accent); animation: pop .18s ease-out;
  }
  .mini:hover { background: #f1f4f9; }
  .mini .ring { position: absolute; inset: 0; width: 60px; height: 60px; transform: rotate(-90deg); }
  .mini .ring circle { fill: none; stroke-width: 3.5; }
  .mini .ring .bgc { stroke: var(--track); }
  .mini .ring .fgc { stroke: var(--accent); stroke-linecap: round; transition: stroke-dashoffset .3s linear; }
  .mini .ico { width: 24px; height: 24px; fill: currentColor; }
  .mini .eq { height: 22px; }
  .mini.playing .ico { display: none; }
  .mini.playing .eq { display: flex; }

  .toast {
    position: fixed; bottom: 88px; z-index: 2147483000; max-width: 320px;
    background: #303030; color: #f2f2f2; border-radius: 10px; padding: 10px 14px; font-size: 13px;
    box-shadow: var(--shadow); animation: pop .18s ease-out;
  }

  @keyframes up { from { transform: translate(-50%, 24px); opacity: 0; } to { transform: translate(-50%, 0); opacity: 1; } }
  @keyframes pop { from { transform: scale(.85); opacity: 0; } to { transform: scale(1); opacity: 1; } }
  @keyframes eq { 0%, 100% { transform: scaleY(.35); } 50% { transform: scaleY(1); } }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
  @media (max-width: 600px) { .ib.skip { display: none; } .cc { gap: 2px; } }
  `;

  // ---------- מצב הנגן ----------

  const st = {
    view: 'closed',          // closed | expanded | minimized
    folder: null,            // { id, name }
    tracks: [],              // רשימת הקבצים, ממוינת
    order: [],               // סדר ההשמעה (אינדקסים לתוך tracks)
    pos: 0,                  // המקום הנוכחי בתוך order
    truncated: false,
    shuffle: false,
    repeat: 'off',           // off | all | one
    rate: 1,
    volume: 1,
    muted: false,
    fade: 1,                 // מקדם עוצמה לדעיכה של טיימר השינה
    recursive: false,
    panelOpen: false,
    sleep: { mode: 'off', end: 0, timer: 0 },
    loading: false,
    ended: false,
    dragging: false,
    retried: false,
    errorStreak: 0,
    pendingSeek: null,
    srcId: null,
    lastSave: 0,
    listLoad: 0,
    trackLoad: 0,
    status: null,
    statusTimer: 0
  };

  const audio = new Audio();
  audio.preload = 'auto';

  const current = () => st.tracks[st.order[st.pos]] || null;

  // ---------- ממשק ----------

  const host = el('div', { id: 'drive-folder-player-host' });
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CSS;
  shadow.append(style);

  const isRtl = (document.documentElement.getAttribute('dir') || getComputedStyle(document.documentElement).direction) === 'rtl';
  const sideCls = isRtl ? 'side-right' : 'side-left';

  const root = el('div', { class: 'root' });
  shadow.append(root);

  // כפתור הפעלה צף
  const launcher = el('button', { class: 'launcher hidden ' + sideCls, type: 'button', title: 'נגן את כל קובצי השמע בתיקייה הזו', onclick: () => start(currentFolderId()) },
    icon(I.playlist), el('span', { text: 'נגן תיקייה' }));

  // רשימת ההשמעה
  const pTitle = el('div', { class: 'ptitle' });
  const recInput = el('input', { type: 'checkbox' });
  recInput.addEventListener('change', () => setRecursive(recInput.checked));
  const recToggle = el('label', { class: 'tgl', title: 'נגן גם את קובצי השמע שבתיקיות שבתוך התיקייה' },
    recInput, el('span', { class: 'trk' }), el('span', { text: 'כולל תתי-תיקיות' }));
  const pWarn = el('div', { class: 'warn hidden', text: 'התיקייה גדולה מאוד, ולכן נסרקו רק חלק מתתי-התיקיות.' });
  const list = el('div', { class: 'list', role: 'list' });
  const panel = el('div', { class: 'panel hidden' }, el('div', { class: 'phead' }, pTitle, recToggle), pWarn, list);

  // שורה עליונה
  const tileEq = el('div', { class: 'eq' }, el('i'), el('i'), el('i'));
  const tile = el('div', { class: 'tile' }, icon(I.note), tileEq);
  const titleEl = el('div', { class: 'title' });
  const subEl = el('div', { class: 'sub' });
  const statusText = el('span');
  const statusAct = el('button', { class: 'act hidden', type: 'button' });
  const statusEl = el('div', { class: 'status hidden' }, statusText, statusAct);
  const meta = el('div', { class: 'meta' }, titleEl, subEl, statusEl);

  const switchBtn = el('button', { class: 'switch hidden', type: 'button', title: 'עצור ונגן את התיקייה שפתוחה עכשיו', onclick: () => start(currentFolderId()) },
    icon(I.playlist), el('span', { text: 'נגן את התיקייה הזו במקום' }));

  const listBtn = iconButton('רשימת ההשמעה', I.queue, togglePanel);
  const dlBtn = iconButton('הורד את הקובץ הנוכחי', I.download, onDownload);
  const minBtn = iconButton('מזער', I.minimize, () => setView('minimized'));
  const closeBtn = iconButton('סגור את הנגן', I.close, closePlayer);
  const actions = el('div', { class: 'actions' }, listBtn, dlBtn, minBtn, closeBtn);

  const top = el('div', { class: 'top' }, tile, meta, switchBtn, actions);

  // ציר זמן
  const curTime = el('span', { class: 'time', text: '0:00' });
  const durTime = el('span', { class: 'time', text: '0:00' });
  const seek = el('input', { type: 'range', min: '0', max: '1000', step: '1', value: '0', 'aria-label': 'מיקום בקובץ' });
  const seekRow = el('div', { class: 'seek' }, curTime, seek, durTime);

  // כפתורי שליטה
  const speedBtn = el('button', { class: 'speed', type: 'button', dir: 'ltr', title: 'מהירות השמעה', 'aria-label': 'מהירות השמעה', onclick: () => togglePop(speedBtn, speedMenu) });
  const shuffleBtn = iconButton('ערבוב', I.shuffle, toggleShuffle);
  const prevBtn = iconButton('הקודם', I.prev, prev, 'big');
  const backBtn = iconButton('30 שניות אחורה', I.back, () => skip(-30), 'skip', '30');
  const playBtn = iconButton('הפעל', I.play, togglePlay, 'play');
  const fwdBtn = iconButton('30 שניות קדימה', I.fwd, () => skip(30), 'skip', '30');
  const nextBtn = iconButton('הבא', I.next, () => next(false), 'big');
  const repeatBtn = iconButton('חזרה: כבויה', I.repeat, cycleRepeat);
  const volBtn = iconButton('עוצמת קול', I.volUp, () => togglePop(volBtn, volMenu));
  const sleepBadge = el('span', { class: 'badge hidden' });
  const sleepBtn = el('button', { class: 'ib', type: 'button', title: 'טיימר שינה', 'aria-label': 'טיימר שינה', onclick: () => togglePop(sleepBtn, sleepMenu) }, icon(I.moon), sleepBadge);
  const controls = el('div', { class: 'controls' },
    el('div', { class: 'cl' }, speedBtn),
    el('div', { class: 'cc' }, shuffleBtn, prevBtn, backBtn, playBtn, fwdBtn, nextBtn, repeatBtn),
    el('div', { class: 'cr' }, volBtn, sleepBtn));

  const pop = el('div', { class: 'pop hidden' });

  const bar = el('div', { class: 'bar hidden', role: 'region', 'aria-label': 'נגן תיקיות' }, panel, top, seekRow, controls, pop);

  // סמל ממוזער
  const RING_R = 27;
  const RING_C = 2 * Math.PI * RING_R;
  const ring = document.createElementNS(SVGNS, 'svg');
  ring.setAttribute('class', 'ring');
  ring.setAttribute('viewBox', '0 0 60 60');
  const ringBg = document.createElementNS(SVGNS, 'circle');
  const ringFg = document.createElementNS(SVGNS, 'circle');
  for (const c of [ringBg, ringFg]) {
    c.setAttribute('cx', '30'); c.setAttribute('cy', '30'); c.setAttribute('r', String(RING_R));
  }
  ringBg.setAttribute('class', 'bgc');
  ringFg.setAttribute('class', 'fgc');
  ringFg.setAttribute('stroke-dasharray', String(RING_C));
  ringFg.setAttribute('stroke-dashoffset', String(RING_C));
  ring.append(ringBg, ringFg);
  const miniIco = icon(I.note);
  miniIco.setAttribute('class', 'ico');
  const mini = el('button', { class: 'mini hidden ' + sideCls, type: 'button', onclick: () => setView('expanded') },
    ring, miniIco, el('div', { class: 'eq' }, el('i'), el('i'), el('i')));

  const toast = el('div', { class: 'toast hidden ' + sideCls });

  root.append(launcher, bar, mini, toast);

  function mount() {
    if (!host.isConnected) (document.body || document.documentElement).append(host);
  }

  // ---------- תפריטים קופצים ----------

  let popAnchor = null;

  function menuItem(label, selected, onPick, ltr) {
    return el('button', { class: 'mi' + (selected ? ' sel' : ''), type: 'button', role: 'menuitemradio', 'aria-checked': String(selected), onclick: () => { closePop(); onPick(); } },
      selected ? icon(I.check) : el('span', { class: 'sp' }), el('span', { text: label, dir: ltr ? 'ltr' : null }));
  }

  function speedMenu() {
    return [el('div', { class: 'phd', text: 'מהירות השמעה' }),
      ...[0.75, 1, 1.25, 1.5, 1.75, 2].map(r => menuItem(r === 1 ? 'רגילה' : r + '×', st.rate === r, () => setRate(r), r !== 1))];
  }

  const volRange = el('input', { type: 'range', min: '0', max: '100', step: '1', 'aria-label': 'עוצמת קול' });
  const volVal = el('span', { class: 'val' });
  const muteBtn = iconButton('השתק', I.volUp, () => { st.muted = !st.muted; applyVolume(); savePrefs(); });
  volRange.addEventListener('input', () => {
    st.volume = volRange.value / 100;
    st.muted = st.volume === 0;
    applyVolume();
    savePrefs();
  });
  function volMenu() {
    return [el('div', { class: 'volrow' }, muteBtn, volRange, volVal)];
  }

  function sleepMenu() {
    const m = st.sleep.mode;
    const opts = [[15, '15 דקות'], [30, '30 דקות'], [45, '45 דקות'], [60, 'שעה'], [90, 'שעה וחצי']];
    return [el('div', { class: 'phd', text: m === 'time' ? `טיימר שינה · נותרו ${Math.ceil((st.sleep.end - Date.now()) / 60000)} דקות` : 'טיימר שינה' }),
      menuItem('כבוי', m === 'off', () => setSleep('off')),
      ...opts.map(([min, label]) => menuItem(label, false, () => setSleep('time', min))),
      menuItem('בסוף הקובץ הנוכחי', m === 'track', () => setSleep('track'))];
  }

  function togglePop(anchor, builder) {
    if (popAnchor === anchor) { closePop(); return; }
    closePop();
    popAnchor = anchor;
    pop.replaceChildren(...builder());
    pop.classList.remove('hidden');
    anchor.setAttribute('aria-expanded', 'true');
    renderVolume();
    const b = bar.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    pop.style.bottom = Math.round(b.bottom - a.top + 8) + 'px';
    let left = a.left - b.left + a.width / 2 - pop.offsetWidth / 2;
    left = Math.max(8, Math.min(left, b.width - pop.offsetWidth - 8));
    pop.style.left = Math.round(left) + 'px';
  }

  function closePop() {
    if (!popAnchor) return;
    popAnchor.setAttribute('aria-expanded', 'false');
    popAnchor = null;
    pop.classList.add('hidden');
    pop.replaceChildren();
  }

  shadow.addEventListener('pointerdown', e => {
    if (popAnchor && !pop.contains(e.target) && !popAnchor.contains(e.target)) closePop();
  });
  document.addEventListener('pointerdown', e => {
    if (popAnchor && !e.composedPath().includes(host)) closePop();
  }, true);
  shadow.addEventListener('keydown', e => {
    if (e.key === 'Escape' && popAnchor) { const a = popAnchor; closePop(); a.focus(); }
  });

  // ---------- עדכון התצוגה ----------

  function render() {
    mount();
    const fid = currentFolderId();
    launcher.classList.toggle('hidden', !(st.view === 'closed' && fid));
    bar.classList.toggle('hidden', st.view !== 'expanded');
    mini.classList.toggle('hidden', st.view !== 'minimized');
    if (st.view !== 'expanded') closePop();

    const t = current();
    const has = !!t && !st.loading;
    const playing = has && !audio.paused && !audio.ended;

    // כותרת ושורת משנה
    if (st.loading) titleEl.textContent = 'טוען את רשימת הקבצים…';
    else if (t) titleEl.textContent = displayName(t.name);
    else titleEl.textContent = (st.folder && st.folder.name) || 'נגן תיקיות';
    titleEl.title = titleEl.textContent;

    const folderName = (st.folder && st.folder.name) || '';
    const where = t && t.path ? `${folderName} / ${t.path}` : folderName;
    subEl.textContent = t ? `${where} · ${st.pos + 1} מתוך ${st.order.length}` : folderName;

    if (st.status) {
      statusEl.classList.remove('hidden');
      subEl.classList.add('hidden');
      statusEl.classList.toggle('error', st.status.kind === 'error');
      statusText.textContent = st.status.text;
      if (st.status.action) {
        statusAct.textContent = st.status.action.label;
        statusAct.onclick = st.status.action.fn;
        statusAct.classList.remove('hidden');
      } else {
        statusAct.textContent = '';
        statusAct.onclick = null;
        statusAct.classList.add('hidden');
      }
    } else {
      statusEl.classList.add('hidden');
      subEl.classList.remove('hidden');
    }

    switchBtn.classList.toggle('hidden', !(fid && st.folder && fid !== st.folder.id && !st.loading));

    // כפתורים
    for (const b of [prevBtn, nextBtn, backBtn, fwdBtn, dlBtn, playBtn]) b.disabled = !has;
    seek.disabled = !has || !isFinite(audio.duration);
    shuffleBtn.disabled = st.loading;
    repeatBtn.disabled = st.loading;
    listBtn.disabled = st.loading || !st.folder;

    setIcon(playBtn, playing ? I.pause : I.play);
    setLabel(playBtn, playing ? 'השהה' : 'הפעל');

    shuffleBtn.classList.toggle('on', st.shuffle);
    setLabel(shuffleBtn, st.shuffle ? 'ערבוב: פועל' : 'ערבוב: כבוי');
    shuffleBtn.setAttribute('aria-pressed', String(st.shuffle));

    const rep = { off: ['חזרה: כבויה', I.repeat], all: ['חזרה על כל הרשימה', I.repeat], one: ['חזרה על הקובץ הנוכחי', I.repeatOne] }[st.repeat];
    setIcon(repeatBtn, rep[1]);
    setLabel(repeatBtn, rep[0]);
    repeatBtn.classList.toggle('on', st.repeat !== 'off');

    speedBtn.textContent = st.rate + '×';
    speedBtn.classList.toggle('on', st.rate !== 1);
    speedBtn.title = 'מהירות השמעה: ' + (st.rate === 1 ? 'רגילה' : st.rate + '×');

    listBtn.classList.toggle('on', st.panelOpen);
    panel.classList.toggle('hidden', !st.panelOpen);
    recInput.checked = st.recursive;
    recInput.disabled = st.loading;
    pWarn.classList.toggle('hidden', !st.truncated || !st.recursive);
    pTitle.replaceChildren(el('span', { text: 'רשימת השמעה' }),
      el('small', { text: st.loading ? 'טוען…' : `${st.tracks.length} קבצים` }));
    highlightList(playing);

    renderSleep();
    renderVolume();

    bar.classList.toggle('playing', playing);
    mini.classList.toggle('playing', playing);
    setLabel(mini, t ? `${displayName(t.name)} - לחץ להרחבה` : 'הרחב את הנגן');

    renderTime();
    updateMediaSession();
  }

  function renderTime() {
    const d = audio.duration;
    const c = st.dragging ? (seek.value / 1000) * d : audio.currentTime;
    const ratio = isFinite(d) && d > 0 ? Math.min(1, c / d) : 0;
    if (!st.dragging) seek.value = String(Math.round(ratio * 1000));
    seek.style.setProperty('--p', (ratio * 100).toFixed(2) + '%');
    curTime.textContent = fmt(c);
    durTime.textContent = isFinite(d) ? fmt(d) : '--:--';
    ringFg.setAttribute('stroke-dashoffset', String(RING_C * (1 - ratio)));
  }

  function renderVolume() {
    const v = st.muted ? 0 : st.volume;
    const d = v === 0 ? I.volOff : v < 0.5 ? I.volDown : I.volUp;
    setIcon(volBtn, d);
    volBtn.classList.toggle('on', st.muted || st.volume < 1);
    setLabel(volBtn, 'עוצמת קול: ' + Math.round(v * 100) + '%');
    setIcon(muteBtn, d);
    setLabel(muteBtn, st.muted ? 'בטל השתקה' : 'השתק');
    volRange.value = String(Math.round(v * 100));
    volRange.style.setProperty('--p', Math.round(v * 100) + '%');
    volVal.textContent = Math.round(v * 100) + '%';
  }

  function renderSleep() {
    const m = st.sleep.mode;
    sleepBtn.classList.toggle('on', m !== 'off');
    if (m === 'time') {
      const min = Math.max(1, Math.ceil((st.sleep.end - Date.now()) / 60000));
      sleepBadge.textContent = String(min);
      sleepBadge.classList.remove('hidden');
      setLabel(sleepBtn, `טיימר שינה: נותרו ${min} דקות`);
    } else {
      sleepBadge.classList.add('hidden');
      setLabel(sleepBtn, m === 'track' ? 'טיימר שינה: עצירה בסוף הקובץ' : 'טיימר שינה');
    }
  }

  // בניית רשימת ההשמעה (רק כשהרשימה משתנה)
  let listItems = [];
  function buildList() {
    listItems = st.tracks.map((t, i) => el('button', { class: 'item', type: 'button', role: 'listitem', title: displayName(t.name), onclick: () => playTrack(i) },
      el('span', { class: 'ix', text: String(i + 1) }),
      el('span', { class: 'eq' }, el('i'), el('i'), el('i')),
      el('span', { class: 'nm' },
        el('span', { class: 'n1', text: displayName(t.name) }),
        t.path ? el('span', { class: 'n2', text: t.path }) : null)));
    list.replaceChildren(...listItems);
    lastHighlighted = -1;
  }

  let lastHighlighted = -1;
  function highlightList(playing) {
    const idx = current() ? st.order[st.pos] : -1;
    if (idx !== lastHighlighted) {
      if (listItems[lastHighlighted]) listItems[lastHighlighted].classList.remove('cur', 'paused');
      lastHighlighted = idx;
      if (st.panelOpen) scrollToCurrent();
    }
    if (listItems[idx]) {
      listItems[idx].classList.add('cur');
      listItems[idx].classList.toggle('paused', !playing);
    }
  }

  function scrollToCurrent() {
    const it = listItems[lastHighlighted];
    if (!it) return;
    list.scrollTop = Math.max(0, it.offsetTop - list.offsetTop - list.clientHeight / 2 + it.offsetHeight / 2);
  }

  function togglePanel() {
    st.panelOpen = !st.panelOpen;
    render();
    if (st.panelOpen) scrollToCurrent();
  }

  // ---------- הודעות ----------

  function showStatus(text, { kind = 'info', action = null, sticky = false } = {}) {
    clearTimeout(st.statusTimer);
    st.status = { text, kind, action, sticky };
    if (!sticky) st.statusTimer = setTimeout(() => { st.status = null; render(); }, 5000);
    render();
  }

  function clearStatus() {
    clearTimeout(st.statusTimer);
    st.status = null;
  }

  let toastTimer = 0;
  function showToast(text) {
    mount();
    toast.textContent = text;
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), 3500);
  }

  function setView(v) {
    st.view = v;
    render();
  }

  function handleError(r, retry) {
    const settings = { label: 'פתח הגדרות', fn: () => send('openOptions') };
    const again = retry ? { label: 'נסה שוב', fn: retry } : null;
    const map = {
      NOT_CONFIGURED: ['התוסף עוד לא חובר לחשבון גוגל.', settings],
      AUTH_CANCELLED: ['ההתחברות לגוגל בוטלה.', again],
      AUTH_FAILED: ['ההתחברות לגוגל נכשלה. כדאי לבדוק את ההגדרות.', settings],
      AUTH_SILENT_FAILED: ['צריך להתחבר שוב לגוגל.', again],
      SCOPE_DENIED: ['לא ניתנה הרשאה לקרוא קבצים מהדרייב. יש לסמן את ההרשאה בזמן ההתחברות.', again],
      NOT_FOUND: ['התיקייה לא נמצאה, או שאין אליה גישה מהחשבון שחובר לתוסף.', settings],
      FORBIDDEN: ['אין הרשאה לתיקייה הזו מהחשבון שחובר לתוסף.', settings],
      API_DISABLED: ['השירות Google Drive API לא הופעל בפרויקט ב-Google Cloud (שלב 2 בהוראות).', settings],
      NETWORK: ['אין חיבור לאינטרנט, או שהבקשה נכשלה.', again],
      EXT_RELOADED: ['התוסף עודכן. יש לרענן את העמוד (F5) כדי להמשיך.', null],
      EXT: ['התוסף עודכן. יש לרענן את העמוד (F5) כדי להמשיך.', null]
    };
    const [text, action] = map[r.error] || ['אירעה שגיאה: ' + (r.message || r.error || 'לא ידועה'), again];
    showStatus(text, { kind: 'error', action, sticky: true });
  }

  async function ensureAuth(retry) {
    let r = await send('ensureToken', { interactive: false });
    if (!r.ok && r.error !== 'NOT_CONFIGURED' && r.error !== 'EXT_RELOADED' && r.error !== 'EXT') {
      r = await send('ensureToken', { interactive: true });
    }
    if (!r.ok) {
      handleError(r, retry);
      return false;
    }
    return true;
  }

  // ---------- זיכרון מיקום ----------

  async function getResume(folderId) {
    const o = await storageGet('resume');
    return (o.resume && o.resume[folderId]) || null;
  }

  async function writeResume(folderId, entry) {
    const o = await storageGet('resume');
    const m = o.resume || {};
    if (entry) m[folderId] = entry;
    else delete m[folderId];
    const keys = Object.keys(m);
    if (keys.length > 200) {
      keys.sort((a, b) => (m[a].at || 0) - (m[b].at || 0));
      for (const k of keys.slice(0, keys.length - 200)) delete m[k];
    }
    storageSet({ resume: m });
  }

  function saveResume(force) {
    const t = current();
    if (!st.folder || !t || st.loading || st.srcId !== t.id) return;
    const now = Date.now();
    if (!force && now - st.lastSave < 5000) return;
    st.lastSave = now;
    writeResume(st.folder.id, { fileId: t.id, time: Math.floor(audio.currentTime || 0), at: now });
  }

  // ---------- פעולות הנגן ----------

  function stopAudio() {
    st.trackLoad++;
    st.srcId = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  async function start(folderId, { keep = null } = {}) {
    if (!folderId) {
      showToast('יש לפתוח תיקייה בדרייב כדי לנגן אותה.');
      return;
    }
    if (st.folder && st.tracks.length && !keep) saveResume(true);
    const myLoad = ++st.listLoad;
    stopAudio();
    clearStatus();
    closePop();
    st.view = 'expanded';
    st.loading = true;
    st.ended = false;
    st.tracks = [];
    st.order = [];
    st.pos = 0;
    st.truncated = false;
    st.folder = { id: folderId, name: (st.folder && st.folder.id === folderId && st.folder.name) || '' };
    buildList();
    render();

    const r = await send('listFolder', { folderId, recursive: st.recursive });
    if (myLoad !== st.listLoad) return;
    st.loading = false;
    if (!r.ok) {
      handleError(r, () => start(folderId));
      render();
      return;
    }
    st.folder = r.folder;
    st.truncated = !!r.truncated;
    st.tracks = r.files.slice().sort(compareTracks);
    buildList();
    if (!st.tracks.length) {
      const action = st.recursive ? null : { label: 'חפש גם בתתי-תיקיות', fn: () => setRecursive(true) };
      showStatus('לא נמצאו קובצי שמע בתיקייה הזו.', { sticky: true, action });
      return;
    }
    st.errorStreak = 0;

    // ממשיכים מהקובץ שהיה פתוח (אחרי הפעלה או כיבוי של תתי-תיקיות)
    if (keep) {
      const i = st.tracks.findIndex(t => t.id === keep.id);
      setOrder(i >= 0 ? i : 0);
      await playPos(st.pos, i >= 0 ? keep.time : 0, keep.playing);
      return;
    }

    // זיכרון מיקום: ממשיכים מהמקום שבו עצרו בפעם הקודמת
    const saved = await getResume(folderId);
    if (myLoad !== st.listLoad) return;
    const i = saved ? st.tracks.findIndex(t => t.id === saved.fileId) : -1;
    if (i >= 0 && (i > 0 || saved.time > 5)) {
      setOrder(i);
      await playPos(st.pos, saved.time || 0);
      const at = saved.time > 5 ? ` (${fmt(saved.time)})` : '';
      showStatus('ממשיך מהמקום שבו עצרת' + at + '.', {
        action: { label: 'מההתחלה', fn: () => { clearStatus(); setOrder(0, true); playPos(st.pos); } }
      });
      return;
    }
    setOrder(0, true);
    await playPos(st.pos);
  }

  // בונה את סדר ההשמעה כך שהקובץ startIdx יהיה הנוכחי
  function setOrder(startIdx, fresh) {
    const n = st.tracks.length;
    if (st.shuffle) {
      if (fresh) {
        st.order = shuffleArr(range(n));
        st.pos = 0;
      } else {
        st.order = [startIdx, ...shuffleArr(range(n).filter(i => i !== startIdx))];
        st.pos = 0;
      }
    } else {
      st.order = range(n);
      st.pos = startIdx;
    }
  }

  function playTrack(idx) {
    if (st.shuffle) setOrder(idx);
    else st.pos = idx;
    playPos(st.pos);
  }

  async function playPos(pos, startAt = 0, autoplay = true) {
    st.pos = pos;
    st.retried = false;
    st.ended = false;
    const t = current();
    if (!t) return;
    const myLoad = ++st.trackLoad;
    audio.pause();
    render();
    const ok = await ensureAuth(() => playPos(pos, startAt, autoplay));
    if (!ok || myLoad !== st.trackLoad) return;
    st.pendingSeek = startAt > 0 ? startAt : null;
    st.srcId = t.id;
    audio.src = AUDIO_URL(t.id);
    audio.defaultPlaybackRate = st.rate;
    audio.playbackRate = st.rate;
    applyVolume();
    if (st.folder) {
      st.lastSave = Date.now();
      writeResume(st.folder.id, { fileId: t.id, time: Math.floor(startAt || 0), at: Date.now() });
    }
    if (autoplay) tryPlay();
    render();
  }

  function tryPlay() {
    const p = audio.play();
    if (p && p.catch) p.catch(() => render());
  }

  function togglePlay() {
    if (!current()) return;
    if (st.ended) { setOrder(0, true); playPos(st.pos); return; }
    if (audio.paused) tryPlay(); else audio.pause();
  }

  function next(auto) {
    const n = st.order.length;
    if (!n) return;
    if (st.pos < n - 1) { playPos(st.pos + 1); return; }
    if (st.repeat === 'all' || !auto) {
      if (st.shuffle) st.order = shuffleArr(range(n));
      playPos(0);
      return;
    }
    audio.pause();
    st.ended = true;
    if (st.folder) writeResume(st.folder.id, null);
    showStatus('רשימת ההשמעה הסתיימה.');
  }

  function prev() {
    if (!current()) return;
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (st.pos > 0) { playPos(st.pos - 1); return; }
    if (st.repeat === 'all') { playPos(st.order.length - 1); return; }
    audio.currentTime = 0;
  }

  function skip(sec) {
    if (!current() || !isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration - 0.2, audio.currentTime + sec));
    renderTime();
  }

  function toggleShuffle() {
    st.shuffle = !st.shuffle;
    const n = st.tracks.length;
    if (n) {
      const cur = st.order[st.pos];
      if (st.shuffle) {
        st.order = [cur, ...shuffleArr(range(n).filter(i => i !== cur))];
        st.pos = 0;
      } else {
        st.order = range(n);
        st.pos = cur;
      }
    }
    savePrefs();
    render();
  }

  function cycleRepeat() {
    st.repeat = { off: 'all', all: 'one', one: 'off' }[st.repeat];
    savePrefs();
    render();
  }

  function setRate(r) {
    st.rate = r;
    audio.defaultPlaybackRate = r;
    audio.playbackRate = r;
    savePrefs();
    render();
  }

  function applyVolume() {
    audio.volume = Math.max(0, Math.min(1, st.volume * st.fade));
    audio.muted = st.muted;
    renderVolume();
  }

  function setRecursive(on) {
    st.recursive = on;
    savePrefs();
    if (!st.folder) { render(); return; }
    const t = current();
    const keep = t ? { id: t.id, time: audio.currentTime || 0, playing: !audio.paused } : null;
    start(st.folder.id, { keep });
    if (on) st.panelOpen = true;
  }

  // ---------- טיימר שינה ----------

  function setSleep(mode, minutes) {
    clearInterval(st.sleep.timer);
    st.fade = 1;
    applyVolume();
    st.sleep = { mode, end: mode === 'time' ? Date.now() + minutes * 60000 : 0, timer: 0 };
    if (mode === 'time') st.sleep.timer = setInterval(sleepTick, 1000);
    if (mode === 'time') showStatus(`ההשמעה תיעצר בעוד ${minutes} דקות.`);
    else if (mode === 'track') showStatus('ההשמעה תיעצר בסוף הקובץ הנוכחי.');
    else showStatus('טיימר השינה בוטל.');
  }

  function sleepTick() {
    const left = st.sleep.end - Date.now();
    if (left <= 0) {
      audio.pause();
      clearInterval(st.sleep.timer);
      st.sleep = { mode: 'off', end: 0, timer: 0 };
      st.fade = 1;
      applyVolume();
      saveResume(true);
      showStatus('טיימר השינה עצר את ההשמעה. לילה טוב!', { sticky: true });
      return;
    }
    // דעיכה הדרגתית של העוצמה ב-15 השניות האחרונות
    const f = left < 15000 ? left / 15000 : 1;
    if (f !== st.fade) { st.fade = f; applyVolume(); }
    renderSleep();
  }

  function sleepAfterTrack() {
    st.sleep = { mode: 'off', end: 0, timer: 0 };
    const n = st.order.length;
    // מכינים את הקובץ הבא בלי לנגן, כדי שהלחיצה הבאה על "הפעל" תמשיך ממנו
    if (st.pos < n - 1) playPos(st.pos + 1, 0, false);
    else if (st.repeat === 'all') playPos(0, 0, false);
    else { st.ended = true; if (st.folder) writeResume(st.folder.id, null); }
    showStatus('טיימר השינה עצר את ההשמעה. לילה טוב!', { sticky: true });
  }

  async function onDownload() {
    const t = current();
    if (!t) return;
    const r = await send('download', { fileId: t.id, name: t.name });
    if (r.ok) showStatus('ההורדה התחילה.');
    else handleError(r, onDownload);
  }

  function closePlayer() {
    saveResume(true);
    st.listLoad++;
    stopAudio();
    clearStatus();
    closePop();
    if (st.sleep.mode !== 'off') { clearInterval(st.sleep.timer); st.sleep = { mode: 'off', end: 0, timer: 0 }; st.fade = 1; }
    st.view = 'closed';
    st.tracks = [];
    st.order = [];
    st.folder = null;
    buildList();
    render();
    registerMediaKeys(false);
  }

  async function onAudioError() {
    if (!audio.getAttribute('src')) return;
    const t = current();
    if (!t) return;
    const myLoad = st.trackLoad;
    const at = audio.currentTime || 0;

    // ניסיון ראשון: ייתכן שההרשאה פגה - מחדשים וממשיכים מאותה נקודה
    if (!st.retried) {
      st.retried = true;
      const r = await send('ensureToken', { interactive: false, force: true });
      if (myLoad !== st.trackLoad) return;
      if (r.ok) {
        st.pendingSeek = at > 0 ? at : null;
        audio.src = AUDIO_URL(t.id);
        audio.playbackRate = st.rate;
        tryPlay();
        return;
      }
    }

    st.errorStreak++;
    if (st.errorStreak >= st.tracks.length) {
      showStatus('לא ניתן לנגן את הקבצים בתיקייה. ייתכן שהפורמט לא נתמך בדפדפן.', { kind: 'error', sticky: true });
      return;
    }
    showStatus(`לא ניתן לנגן את "${displayName(t.name)}". עובר לקובץ הבא…`, { kind: 'error' });
    setTimeout(() => {
      if (myLoad === st.trackLoad) next(true);
    }, 2000);
  }

  // ---------- מקשי המדיה ובקרי Windows ----------

  const ms = navigator.mediaSession;
  let msKey = '';
  let lastPosState = 0;

  function updateMediaSession() {
    if (!ms) return;
    try {
      const t = current();
      if (!t || st.view === 'closed') {
        if (msKey) { ms.metadata = null; msKey = ''; }
        return;
      }
      const key = t.id + '|' + (st.folder && st.folder.name);
      if (key !== msKey) {
        msKey = key;
        ms.metadata = new MediaMetadata({
          title: displayName(t.name),
          artist: (st.folder && st.folder.name) || '',
          album: t.path || 'Google Drive',
          artwork: [{ src: chrome.runtime.getURL('icons/icon128.png'), sizes: '128x128', type: 'image/png' }]
        });
      }
      ms.playbackState = audio.paused ? 'paused' : 'playing';
    } catch (_) { /* לא נתמך */ }
  }

  function updatePositionState(force) {
    if (!ms || !ms.setPositionState) return;
    const now = Date.now();
    if (!force && now - lastPosState < 1000) return;
    lastPosState = now;
    const d = audio.duration;
    if (!isFinite(d) || d <= 0) return;
    try {
      ms.setPositionState({ duration: d, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime, d) });
    } catch (_) { /* ignore */ }
  }

  // נרשמים מחדש בכל הפעלה, כי נגן הווידאו של דרייב עלול לתפוס את המקשים לעצמו
  function registerMediaKeys(on) {
    if (!ms) return;
    const set = (action, fn) => { try { ms.setActionHandler(action, on ? fn : null); } catch (_) { /* פעולה לא נתמכת */ } };
    set('play', () => { if (current()) tryPlay(); });
    set('pause', () => audio.pause());
    set('stop', () => audio.pause());
    set('previoustrack', prev);
    set('nexttrack', () => next(false));
    set('seekbackward', () => skip(-30));
    set('seekforward', () => skip(30));
    set('seekto', d => {
      if (current() && isFinite(audio.duration) && d && isFinite(d.seekTime)) {
        audio.currentTime = Math.max(0, Math.min(audio.duration, d.seekTime));
      }
    });
  }

  // ---------- אירועי השמע ----------

  audio.addEventListener('loadedmetadata', () => {
    if (st.pendingSeek != null && isFinite(audio.duration)) {
      audio.currentTime = Math.min(st.pendingSeek, Math.max(0, audio.duration - 0.5));
    }
    st.pendingSeek = null;
    render();
    updatePositionState(true);
  });
  audio.addEventListener('timeupdate', () => {
    renderTime();
    updatePositionState(false);
    if (!audio.paused) saveResume(false);
  });
  audio.addEventListener('durationchange', render);
  audio.addEventListener('ratechange', () => updatePositionState(true));
  audio.addEventListener('seeked', () => { updatePositionState(true); saveResume(true); });
  audio.addEventListener('play', () => { registerMediaKeys(true); render(); });
  audio.addEventListener('pause', () => { saveResume(true); render(); });
  audio.addEventListener('playing', () => {
    st.errorStreak = 0;
    playBtn.classList.remove('buffering');
    if (st.status && st.status.kind === 'error' && st.status.sticky) clearStatus();
    render();
  });
  audio.addEventListener('waiting', () => playBtn.classList.add('buffering'));
  audio.addEventListener('canplay', () => playBtn.classList.remove('buffering'));
  audio.addEventListener('ended', () => {
    if (st.sleep.mode === 'track') { sleepAfterTrack(); return; }
    if (st.repeat === 'one') { audio.currentTime = 0; tryPlay(); }
    else next(true);
  });
  audio.addEventListener('error', onAudioError);

  seek.addEventListener('input', () => {
    st.dragging = true;
    renderTime();
  });
  seek.addEventListener('change', () => {
    if (isFinite(audio.duration)) audio.currentTime = (seek.value / 1000) * audio.duration;
    st.dragging = false;
    renderTime();
  });

  window.addEventListener('pagehide', () => saveResume(true));

  // ---------- חידוש הרשאה תקופתי, מעקב אחרי מעבר בין תיקיות ----------

  setInterval(() => {
    if (st.view !== 'closed' && current() && !audio.paused) send('ensureToken', { interactive: false });
  }, 4 * 60 * 1000);

  let lastPath = '';
  setInterval(() => {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      render();
    }
  }, 700);

  // ---------- לחיצה על אייקון התוסף ----------

  chrome.runtime.onMessage.addListener(msg => {
    if (!msg || msg.type !== 'actionClicked') return;
    const fid = currentFolderId();
    if (st.view === 'closed') start(fid);
    else if (st.view === 'minimized') setView('expanded');
    else if (fid && st.folder && fid !== st.folder.id) start(fid);
    else togglePlay();
  });

  // ---------- העדפות ----------

  function savePrefs() {
    storageSet({ prefs: { shuffle: st.shuffle, repeat: st.repeat, rate: st.rate, volume: st.volume, muted: st.muted, recursive: st.recursive } });
  }

  storageGet(['prefs', 'shuffle', 'repeat']).then(o => {
    // תמיכה בהעדפות שנשמרו בגרסה 1.0
    const p = o.prefs || { shuffle: o.shuffle, repeat: o.repeat };
    st.shuffle = !!p.shuffle;
    if (['off', 'all', 'one'].includes(p.repeat)) st.repeat = p.repeat;
    if ([0.75, 1, 1.25, 1.5, 1.75, 2].includes(p.rate)) st.rate = p.rate;
    if (typeof p.volume === 'number' && p.volume >= 0 && p.volume <= 1) st.volume = p.volume;
    st.muted = !!p.muted;
    st.recursive = !!p.recursive;
    applyVolume();
    render();
  });

  render();
})();
