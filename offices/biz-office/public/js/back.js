// In a building of the owner's on another machine (entered through its door from home: peer-link.mjs, team-peer own),
// the way back home: a button with the home building's name, and zooming all the way out goes home too (as a visitor's
// page does), not to a building view of this one. The server says where home is (window.__BACK__) only to a page that
// came through such a door.
const B = window.__BACK__;
if (B && B.port) {
  // Its Floors and Buildings are home's (where the superadmin and the other buildings are): this building is one of
  // them there. Its own Connections sheet (what this machine shares with others) is not for its owner's visit.
  const url = `${location.protocol}//${location.hostname}:${B.port}/`;
  const go = () => { location.href = url + '#floors'; };
  addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('#btn-city, #btn-floors'); if (!t) return;
    e.preventDefault(); e.stopImmediatePropagation(); location.href = url + (t.id === 'btn-city' ? '#city' : '#floors');
  }, true);
  const st = document.createElement('style');
  st.textContent = `#back-home { position: fixed; z-index: 40; left: 50%; transform: translateX(-50%); top: calc(env(safe-area-inset-top, 0px) + 10px);
    padding: 6px 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,.14); background: rgba(16,19,29,.86); color: #e8eaf2;
    font: 600 12.5px var(--sans, system-ui, sans-serif); cursor: pointer; backdrop-filter: blur(8px); }
    #back-home:hover { background: rgba(32,38,58,.95); } html.phone #back-home { top: calc(env(safe-area-inset-top, 0px) + 6px); }
    #btn-peers, #row-peers, #peers { display: none !important; }`;
  document.head.append(st);
  const b = document.createElement('button'); b.id = 'back-home'; b.type = 'button';
  b.textContent = `‹ ${B.name || 'Home'}`; b.title = `Back to ${B.name || 'your own building'}`; b.onclick = () => { location.href = url; };
  document.body.append(b);
  const hook = () => { if (window.office && window.office.floors) window.office.floors.show = go; else setTimeout(hook, 400); }; hook();
}
