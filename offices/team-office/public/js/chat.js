// A chat with one person. It reads their session log through hub.mjs (/api/chat), so anything said to them from
// anywhere shows up here, and what they write back appears as they write it.
//   The superadmin (the figure in the clouds above the building): the same chat from every floor.
//     Ways in: tap the figure in the building view, More > their name on a phone, their name in the top bar on a computer.
//   Anyone on this floor, on a phone: tapping them opens this chat instead of their sheet. The sheet's sections
//     (Overview, Live screen, Notes, Setup, Skills) are behind the "…" button, and "‹ Chat" in the sheet comes back.
// The same file runs in both office apps.
if (!new URLSearchParams(location.search).has('embed')) start();

function start() {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const office = () => window.office || {};
  const roleOf = (r) => (window.officeRole ? window.officeRole(r) : r); // the role as the room's theme names it (team office)
  const api = (p, b) => office().api(p, b);
  const PHONE = document.documentElement.classList.contains('phone');

  const css = document.createElement('style');
  css.textContent = `
#chat { position: fixed; z-index: 30; display: none; flex-direction: column; background: var(--panel, #10131d); color: var(--text, #e8eaf2); font-family: var(--sans, system-ui, sans-serif); top: 0; right: 0; bottom: 0; width: min(460px, 100vw); border-left: 1px solid var(--line, rgba(255,255,255,.12)); box-shadow: -18px 0 50px rgba(0, 0, 0, .45); }
/* on a phone it is one more sheet: the top bar and a strip of the room stay above it, the bottom bar below */
html:not(.phone) #chat:not(.person) { top: var(--bar, 44px); } /* the superadmin's column starts under the bar: its buttons (Terminal, For you, Floors) stay in reach */
html.phone #chat { left: 0; right: 0; top: auto; bottom: var(--tab); height: min(var(--fullh), var(--chat-h, calc(var(--fullh) - 13dvh))); width: auto; border: 0; border-radius: 18px 18px 0 0; overflow: hidden; z-index: 15; box-shadow: 0 -10px 34px rgba(0, 0, 0, .45); box-sizing: border-box; will-change: transform; }
html.phone #chat.on { animation: sheet-up .24s cubic-bezier(.2, .8, .2, 1); }
html.phone #chat.dragging { animation: none; transition: none; }
/* the chat is the person's sheet now: the old one never shows behind it (its sections live in here, behind "…") */
html.phone.chat-on #panel { visibility: hidden; pointer-events: none; }
html.phone #chat::before { content: ""; flex: none; height: 14px; background: center 6px / 40px 5px no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='5'%3E%3Crect width='40' height='5' rx='2.5' fill='%23ffffff' fill-opacity='.28'/%3E%3C/svg%3E"); }
html.typing.phone #chat { bottom: var(--kb); height: calc(var(--vvh, 100dvh) - var(--bar) + 38px); }
html.phone #chat header { padding: 0 6px 4px; gap: 8px; }
html.phone #chat .av { width: 28px; height: 28px; font-size: 13px; }
html.phone #chat .who { flex-direction: row; align-items: baseline; gap: 8px; }
html.phone #chat header button { border: 0; min-width: 40px; font-size: 22px; line-height: 1; }
html.phone #chat header .stop { font-size: 14px; border: 1px solid #ef4444; min-height: 32px; }
html.phone #chat .log { padding: 10px 10px 6px; gap: 7px; }
html.phone #chat .log .m { max-width: 93%; }
html.phone #chat form { padding: 6px 8px; gap: 6px; }
html.phone #chat form button { width: 42px; height: 42px; }
html.phone #chat textarea { min-height: 42px; padding: 9px 12px; }
#chat .back, #chat .dots { display: none; }
html.phone #chat .back { display: block; } html.phone #chat .x { display: none; }
#chat.person .dots { display: block; }
/* on a computer there is room: the sections are tabs under the name, not a menu */
html:not(.phone) #chat.person .dots { display: none; }
html:not(.phone) #chat.person .menu { position: static; display: flex; flex-direction: row; flex: none; gap: 2px; min-width: 0; padding: 0 10px; border: 0; border-bottom: 1px solid var(--line, rgba(255,255,255,.1)); border-radius: 0; background: transparent; box-shadow: none; overflow-x: auto; }
html:not(.phone) #chat.person .menu button { display: block; flex: none; min-height: 38px; padding: 0 12px; border-radius: 0; border-bottom: 2px solid transparent; font-size: 13.5px; color: var(--muted, #9aa3b8); cursor: pointer; }
html:not(.phone) #chat.person .menu button:hover { color: var(--text, #e8eaf2); }
html:not(.phone) #chat.person:not([data-sec]) .menu .chat, html:not(.phone) #chat.person[data-sec=""] .menu .chat, html:not(.phone) #chat.person[data-sec="overview"] .menu [data-tab="overview"], html:not(.phone) #chat.person[data-sec="terminal"] .menu [data-tab="terminal"], html:not(.phone) #chat.person[data-sec="notes"] .menu [data-tab="notes"] { color: var(--text, #e8eaf2); border-bottom-color: var(--accent, #7c9cff); }
/* on a computer a person's chat takes the place of their side panel (same size, the room stays visible beside it) */
html:not(.phone) #chat.person { top: calc(var(--bar, 44px) + 12px); right: 12px; bottom: 12px; width: var(--panel-w, min(560px, 100vw)); border: 1px solid var(--line, rgba(255,255,255,.12)); border-radius: 16px; overflow: hidden; }
html:not(.phone).chat-person #panel { visibility: hidden; pointer-events: none; }
#chat .menu { position: absolute; right: 8px; top: 54px; z-index: 2; display: none; flex-direction: column; min-width: 190px; padding: 6px; border-radius: 14px; background: var(--panel, #171b28); border: 1px solid var(--line, rgba(255,255,255,.16)); box-shadow: 0 14px 40px rgba(0, 0, 0, .5); }
#chat .menu.on { display: flex; }
#chat .menu button { min-height: 44px; padding: 0 12px; border: 0; border-radius: 9px; background: transparent; color: inherit; font: 500 15px var(--sans, system-ui, sans-serif); text-align: left; }
#chat .menu button:active { background: rgba(255, 255, 255, .08); }
#chat .need { display: none; flex: none; margin: 6px 10px 0; padding: 9px 12px; border-radius: 11px; border: 0; background: var(--needs, #fbbf24); color: #201600; font: 600 14px var(--sans, system-ui, sans-serif); text-align: left; }
#chat .need.on { display: block; }
#chat .menu-card { flex: none; margin: 6px 10px 0; padding: 10px 12px; border-radius: 11px; border: 1px solid rgba(251, 191, 36, .55); background: rgba(251, 191, 36, .12); color: var(--text, #e8eaf2); }
#chat .menu-card .q { font-size: 14px; font-weight: 650; line-height: 1.4; overflow-wrap: anywhere; }
#chat .menu-card .mq { margin-top: 2px; font-size: 12.5px; opacity: .8; }
#chat .menu-card .new { display: block; margin-bottom: 4px; font-size: 12px; font-weight: 600; color: #b9c8ff; }
#chat .menu-card pre { margin: 6px 0 0; padding: 7px 9px; border-radius: 7px; background: rgba(0,0,0,.3); font: 12px/1.45 var(--mono, Menlo, ui-monospace, monospace); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 150px; overflow: auto; user-select: text; }
#chat .menu-card.busy { opacity: .6; pointer-events: none; }
#chat .log .m.you.menuans { background: rgba(74, 222, 128, .16); border: 1px solid rgba(74, 222, 128, .45); color: inherit; }
#chat .menu-card .acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
#chat .menu-card button { max-width: 100%; padding: 6px 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,.2); background: rgba(255,255,255,.1); color: inherit; font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
#chat .menu-card .acts button:first-child { background: var(--needs, #fbbf24); border-color: var(--needs, #fbbf24); color: #201600; font-weight: 650; }
#chat .menu-card.multi .acts button:first-child { background: rgba(255,255,255,.1); border-color: rgba(255,255,255,.2); color: inherit; font-weight: 400; }
#chat .menu-card .acts button.sure { background: #ef4444; border-color: #ef4444; color: #fff; }
#chat .menu-card .acts button.on { border-color: #4ade80; background: rgba(74, 222, 128, .18); }
#chat .menu-card .hint { margin-top: 7px; font-size: 12px; color: var(--muted, #aab3c9); line-height: 1.4; }
#chat .menu-card .mlive { margin-top: 7px; padding: 4px 9px; font-size: 12px; background: transparent; }
#chat .detail [data-live] { display: none; } /* already on their sections: Live screen is one tab away */
#chat .err button { margin-left: 6px; padding: 2px 8px; border-radius: 7px; border: 1px solid rgba(252, 165, 165, .5); background: transparent; color: inherit; font: inherit; cursor: pointer; }
#chat .detail { display: none; flex: 1; min-height: 0; flex-direction: column; }
#chat.sec .detail { display: flex; } #chat.sec .log, #chat.sec .need { display: none; }
#chat .detail #asks { flex: none; } #chat .detail .pbody { flex: 1; min-height: 0; }
#chat .menu .chat { display: none; } #chat.sec .menu .chat { display: block; }
#chat .log .m .tw { overflow-x: auto; margin: 6px 0; white-space: normal; -webkit-overflow-scrolling: touch; }
#chat .log .m table { border-collapse: collapse; font-size: 13px; line-height: 1.35; }
#chat .log .m th, #chat .log .m td { border: 1px solid var(--line, rgba(255,255,255,.18)); padding: 5px 8px; text-align: left; vertical-align: top; max-width: 250px; overflow-wrap: normal; word-break: normal; hyphens: none; }
#chat .log .m:has(table) { max-width: 100%; align-self: stretch; }
#chat .log .m th { background: rgba(255, 255, 255, .07); font-weight: 600; }
#chat .log .m blockquote { margin: 6px 0; padding: 2px 0 2px 12px; border-left: 3px solid var(--line, rgba(255,255,255,.25)); }
#chat .log .m ul, #chat .log .m ol { margin: 4px 0; padding-left: 20px; white-space: normal; } #chat .log .m li { margin: 2px 0; }
#chat.on { display: flex; }
#chat header { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--line, rgba(255,255,255,.1)); flex: none; }
#chat .av { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; font-size: 15px; color: #fff; flex: none; }
#chat .who { flex: 1; min-width: 0; display: flex; flex-direction: column; }
#chat .who .nm { font: 600 16px var(--sans, system-ui, sans-serif); }
#chat .who small { font-size: 12px; color: var(--muted, #8d97b0); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#chat .who small.work { color: #fbbf24; }
#chat header button { min-width: 44px; min-height: 40px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: transparent; color: inherit; font: 500 14px var(--sans, system-ui, sans-serif); cursor: pointer; }
#chat header .stop { border-color: #ef4444; color: #fca5a5; display: none; padding: 0 12px; }
#chat.working header .stop { display: block; }
#chat .log { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
#chat .log .m { max-width: 88%; padding: 9px 12px; border-radius: 15px; font-size: 15px; line-height: 1.48; white-space: pre-wrap; overflow-wrap: anywhere; }
#chat .log .m.you { align-self: flex-end; background: var(--accent, #6c7cff); color: var(--on-accent, #fff); border-bottom-right-radius: 5px; }
#chat .log .m.you.wait { opacity: .6; }
#chat .log .m.you.queued { opacity: .75; border-style: dashed; }
#chat .log .m.them { align-self: flex-start; background: rgba(255, 255, 255, .07); border-bottom-left-radius: 5px; }
#chat .log .m.peer { align-self: flex-start; background: transparent; border: 1px dashed var(--line, rgba(255,255,255,.2)); font-size: 13px; color: var(--muted, #aab3c9); }
#chat .log .m.peer b { display: block; font-size: 12px; margin-bottom: 2px; }
#chat .log .m code { font: 13px ui-monospace, Menlo, monospace; background: rgba(0, 0, 0, .28); padding: 1px 4px; border-radius: 4px; }
#chat .log .m pre { margin: 6px 0; padding: 8px 10px; border-radius: 8px; background: rgba(0, 0, 0, .3); font: 12px/1.45 ui-monospace, Menlo, monospace; overflow-x: auto; white-space: pre; }
#chat .log .m h4 { margin: 6px 0 2px; font-size: 15px; }
#chat .log .m a { color: inherit; text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1.5px; }
#chat .log .m.them a:not(.artlink), #chat .log .m.peer a:not(.artlink) { color: #9cc2ff; font-weight: 600; } #chat .log .m.them a:not(.artlink):hover { color: #c7dcff; }
#chat .log .m a.artlink { text-decoration: none; }
#chat .log .st { flex: none; align-self: flex-start; font-size: 12px; color: var(--muted, #8d97b0); padding: 0 4px; }
#chat .log .typing { flex: none; align-self: flex-start; display: none; align-items: flex-start; gap: 9px; padding: 6px 6px; max-width: 100%; box-sizing: border-box; }
#chat .log .typing .dd { flex: none; display: flex; gap: 4px; padding-top: 6px; }
#chat.working .log .typing { display: flex; }
#chat .log .typing i { width: 7px; height: 7px; border-radius: 50%; background: var(--muted, #8d97b0); animation: chat-dot 1.1s ease-in-out infinite; }
#chat .log .typing i:nth-child(2) { animation-delay: .15s; } #chat .log .typing i:nth-child(3) { animation-delay: .3s; }
@keyframes chat-dot { 0%, 100% { opacity: .25; transform: translateY(0); } 50% { opacity: 1; transform: translateY(-3px); } }
#chat .log .scr { align-self: stretch; border: 1px solid var(--line, #2a3142); border-radius: 10px; background: rgba(0, 0, 0, .35); overflow: hidden; }
#chat .log .scr .sh { padding: 6px 10px; font-size: 12px; color: var(--muted, #aab3c9); border-bottom: 1px solid var(--line, #2a3142); }
#chat .log .scr pre { margin: 0; padding: 8px 10px; max-height: 55vh; overflow: auto; font: 11px/1.4 ui-monospace, Menlo, monospace; white-space: pre; color: #d1d5db; }
#chat .log .note { align-self: center; font-size: 13px; color: var(--muted, #8d97b0); text-align: center; padding: 20px; }
#chat form { display: flex; align-items: flex-end; gap: 8px; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); border-top: 1px solid var(--line, rgba(255,255,255,.1)); flex: none; }
#chat textarea { flex: 1; min-height: 44px; max-height: 40vh; box-sizing: border-box; resize: none; padding: 11px 13px; border-radius: 14px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: rgba(255, 255, 255, .05); color: inherit; font: 16px/1.4 var(--sans, system-ui, sans-serif); outline: none; }
#chat form button { width: 46px; height: 46px; border-radius: 50%; border: 0; display: grid; place-items: center; cursor: pointer; flex: none; background: rgba(255, 255, 255, .09); color: inherit; }
#chat form button.go { background: var(--accent, #6c7cff); color: var(--on-accent, #fff); }
#chat form button.rec { background: #ef4444; color: #fff; } #chat form button.busy { opacity: .5; }
#chat form button[hidden] { display: none; }
#chat form svg { width: 21px; height: 21px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
#chat .err { font-size: 12px; color: #fca5a5; padding: 0 14px 6px; flex: none; }
#chat .err:empty { display: none; }
#chat svg, .artbadge svg, .artn svg { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
#chat header .arts { display: none; align-items: center; gap: 4px; padding: 0 8px; font: 600 14px var(--sans, system-ui, sans-serif) !important; min-width: 40px; }
#chat.person header .arts, #chat.admin header .arts { display: inline-flex; }
#chat header .arts svg { width: 19px; height: 19px; } #chat header .arts.none { opacity: .45; } #chat.art header .arts { color: var(--accent, #8e9bff); opacity: 1; }
#chat .artview { display: none; flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 6px 10px 10px; }
#chat.art .artview { display: block; } #chat.art .log, #chat.art .need, #chat.art form, #chat.art .detail { display: none; }
#chat .artview .row { display: flex; align-items: center; gap: 10px; padding: 10px 4px; border-bottom: 1px solid var(--line, rgba(255,255,255,.1)); }
#chat .artview .row a { flex: 1; min-width: 0; color: inherit; text-decoration: none; display: flex; gap: 10px; align-items: center; }
#chat .artview .row a svg { width: 24px; height: 24px; flex: none; color: var(--accent, #8e9bff); }
#chat .artview .row b { display: block; font: 600 15px var(--sans, system-ui, sans-serif); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#chat .artview .row small { display: block; font-size: 12px; color: var(--muted, #8d97b0); }
#chat .artview .row span { min-width: 0; flex: 1; }
#chat .artview button { min-height: 38px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: transparent; color: inherit; font: 500 14px var(--sans, system-ui, sans-serif); flex: none; cursor: pointer; }
#chat .artview button.del { border: 0; padding: 0 8px; color: var(--muted, #8d97b0); } #chat .artview button.del svg { width: 19px; height: 19px; display: block; }
#chat .artview button.yes { background: #ef4444; border-color: #ef4444; color: #fff; }
#chat .artview .ask { flex: 1; font-size: 14px; }
#chat .artview .empty { padding: 28px 12px; text-align: center; color: var(--muted, #8d97b0); font-size: 14px; line-height: 1.5; }
#chat .log .m a.artlink { display: inline-flex; align-items: center; gap: 7px; margin: 3px 0; padding: 7px 12px 7px 9px; border-radius: 11px; background: rgba(255, 255, 255, .09); border: 1px solid var(--line, rgba(255,255,255,.18)); text-decoration: none; font-weight: 600; white-space: normal; }
#chat .log .m a.artlink svg { width: 18px; height: 18px; flex: none; }
/* how many pages someone has published: on their desk in the room, and on their card in the team list */
.artbadge { pointer-events: auto; cursor: pointer; display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px 2px 5px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, .22); background: #f5f1e6; color: #2a2620; font: 700 12px system-ui, sans-serif; box-shadow: 0 2px 8px rgba(0, 0, 0, .35); }
.artbadge svg { width: 13px; height: 13px; }
.artn { display: inline-flex; align-items: center; gap: 2px; margin-left: 6px; font: 600 11px system-ui, sans-serif; font-style: normal; color: var(--muted, #98a0b5); vertical-align: middle; } .artn svg { width: 12px; height: 12px; }
#chat .log .typing .dng { min-width: 0; font-size: 12.5px; line-height: 1.45; color: var(--muted, #8d97b0); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
#chat .log .typing .dng:empty { display: none; }
/* the thread: their answers hang from a line in their colour and use the whole width, each step is a small mark on that line, your own messages stay as bubbles on the right */
#chat .log, html.phone #chat .log { gap: 0; }
#chat .log > * + * { margin-top: 10px; }
#chat .log .m.you { max-width: 82%; margin-top: 16px; } #chat .log .m.you + .m.you { margin-top: 6px; } #chat .log .m.you + :not(.you) { margin-top: 16px; }
#chat .log .m.them, #chat .log .st, #chat .log .typing { position: relative; align-self: stretch; max-width: none; box-sizing: border-box; }
#chat .log .m.them { background: none; border-radius: 0; padding: 0 2px 0 22px; line-height: 1.55; }
#chat .log .m.them.new { animation: chatIn .25s ease-out; } @keyframes chatIn { from { opacity: 0; transform: translateY(4px); } } @media (prefers-reduced-motion: reduce) { #chat .log .m.them.new { animation: none; } }
#chat .log .st { padding: 0 2px 0 22px; font: 11.5px/1.5 ui-monospace, Menlo, monospace; letter-spacing: .01em; }
#chat .log .typing { padding: 0 2px 0 22px; align-items: flex-start; }
#chat .log .m.them::before, #chat .log .st::before, #chat .log .typing::before { content: ''; position: absolute; left: 5px; top: 0; bottom: 0; width: 2px; border-radius: 2px; background: color-mix(in srgb, var(--wc, #8e9bff) 42%, transparent); }
#chat .log .m.them + .m.them::before, #chat .log .st + .m.them::before, #chat .log .m.them + .st::before, #chat .log .st + .st::before, #chat .log .m.them + .typing::before, #chat .log .st + .typing::before { top: -10px; }
#chat .log .typing::before { background: linear-gradient(color-mix(in srgb, var(--wc, #8e9bff) 42%, transparent), transparent); }
#chat .log .m.them::after { content: ''; position: absolute; left: 1px; top: 7px; width: 10px; height: 10px; border-radius: 50%; background: var(--wc, #8e9bff); }
#chat .log .st::after { content: ''; position: absolute; left: 3px; top: 6px; width: 6px; height: 6px; border-radius: 50%; background: color-mix(in srgb, var(--wc, #8e9bff) 75%, #000); }
#chat .log .typing .dd { padding-top: 7px; }
#chat .log .m.them:not(.fin):not(.scr) { font-size: 13.5px; line-height: 1.5; color: var(--muted, #aab3c9); }
#chat .log .m.them:not(.fin)::after { left: 3px; top: 7px; width: 6px; height: 6px; background: color-mix(in srgb, var(--wc, #8e9bff) 75%, #000); }
#chat .log .m.them.fin { padding: 10px 14px 11px 22px; border-radius: 0 12px 12px 0; background: linear-gradient(90deg, color-mix(in srgb, var(--wc, #8e9bff) 13%, transparent), color-mix(in srgb, var(--wc, #8e9bff) 4%, transparent)); }
#chat .log .m.them.fin::before { background: var(--wc, #8e9bff); width: 3px; left: 4px; }
#chat .log .m.them.fin::after { top: 16px; box-shadow: 0 0 0 4px color-mix(in srgb, var(--wc, #8e9bff) 28%, transparent); }
#chat .wkbar { display: none; flex: none; align-items: center; gap: 9px; margin: 0 10px 8px; padding: 8px 12px; border-radius: 11px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: rgba(255, 255, 255, .05); color: inherit; font: 600 13px var(--sans, system-ui, sans-serif); text-align: left; cursor: pointer; }
/* "Now": what the person is doing while no reply is being written: thinking, the commands they left running (each
   with what it is for, the command and the last lines of its log), the queue they wait in */
#chat .now { display: none; flex: none; flex-direction: column; margin: 0 10px 8px; border-radius: 11px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: rgba(255, 255, 255, .045); overflow: hidden; max-height: 62%; }
#chat .now.on { display: flex; } #chat.sec .now, #chat.art .now, #chat.wkv .now, #chat.wkl .now { display: none; }
#chat .now .nh { display: flex; align-items: center; gap: 9px; padding: 8px 12px; border: 0; background: none; color: inherit; font: 600 13px var(--sans, system-ui, sans-serif); text-align: left; cursor: pointer; width: 100%; }
#chat .now .nh:hover { background: rgba(255, 255, 255, .05); }
#chat .now .nh span { min-width: 0; flex: 1; font-weight: 500; color: var(--muted, #9aa4bd); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#chat .now .nh small { font-weight: 500; color: var(--muted, #9aa4bd); white-space: nowrap; }
#chat .now .pl { flex: none; width: 12px; height: 12px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: now-spin 1s linear infinite; box-sizing: border-box; }
#chat .now .pl.q { border-right-color: currentColor; animation: now-pulse 1.6s ease-in-out infinite; }
@keyframes now-spin { to { transform: rotate(360deg); } } @keyframes now-pulse { 50% { opacity: .35; } }
#chat .now .jl { overflow: auto; border-top: 1px solid var(--line, rgba(255,255,255,.1)); }
#chat .now .jl[hidden] { display: none; }
#chat .now .jr { border-bottom: 1px solid var(--line, rgba(255,255,255,.07)); }
#chat .now .jr > button { display: grid; grid-template-columns: 14px 1fr auto; gap: 8px; align-items: baseline; width: 100%; padding: 7px 12px; border: 0; background: none; color: inherit; font: 13px var(--sans, system-ui, sans-serif); text-align: left; cursor: pointer; }
#chat .now .jr > button:hover { background: rgba(255, 255, 255, .04); }
#chat .now .jr > button i { font-style: normal; color: var(--muted, #9aa4bd); transition: transform .15s; } #chat .now .jr.open > button i { transform: rotate(90deg); }
#chat .now .jr b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
#chat .now .jr em { display: block; font-style: normal; font-size: 11.5px; color: var(--muted, #9aa4bd); margin-top: 1px; }
#chat .now .jr em .tg { color: #60a5fa; } #chat .now .jr em .tg.h { color: #22d3ee; }
#chat .now .jr .tm { font-size: 12px; color: var(--muted, #9aa4bd); font-variant-numeric: tabular-nums; }
#chat .now .jd { display: none; padding: 0 12px 10px 34px; } #chat .now .jr.open .jd { display: block; }
#chat .now pre { margin: 0; font: 11.5px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
#chat .now pre.cmd { color: #c4b5fd; max-height: 5.9em; overflow: auto; margin-bottom: 6px; }
#chat .now pre.lg { background: rgba(0, 0, 0, .35); border-radius: 7px; padding: 7px 9px; color: #d1d5db; max-height: 180px; overflow: auto; }
#chat .now .tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 5px; }
#chat .now .tabs button { padding: 2px 8px; border-radius: 6px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: none; color: var(--muted, #9aa4bd); font: 11.5px ui-monospace, Menlo, monospace; cursor: pointer; }
#chat .now .tabs button.on { background: rgba(255, 255, 255, .1); color: var(--text, #e8eaf2); }
#chat .now .nolog { font-size: 12px; color: var(--muted, #9aa4bd); }
#chat .wkbar.on { display: flex; } #chat.sec .wkbar, #chat.art .wkbar, #chat.wkv .wkbar, #chat.wkl .wkbar { display: none; }
#chat.wkv header .stop { display: none; } /* Stop is for the person, not for one helper */
#chat .wkbar:hover { background: rgba(255, 255, 255, .09); }
#chat .wkbar .ws { display: flex; gap: 3px; align-items: flex-end; height: 16px; }
#chat .ws i, #chat .wklist i { display: block; width: 9px; height: 13px; border-radius: 5px 5px 3px 3px; background: var(--wc, #7c9cff); flex: none; }
#chat .ws i.w, #chat .wklist i.w { animation: wk-hop .7s ease-in-out infinite; } #chat .ws i.w:nth-child(2n) { animation-delay: .2s; } #chat .ws i.w:nth-child(3n) { animation-delay: .4s; }
#chat .ws i.d, #chat .wklist i.d { opacity: .38; }
@keyframes wk-hop { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
#chat .wkbar small { margin-left: auto; font-weight: 500; color: var(--muted, #9aa4bd); white-space: nowrap; }
#chat .wkhead { display: none; flex: none; align-items: center; gap: 8px; margin: 8px 10px 0; padding: 8px 12px; border-radius: 11px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: rgba(255, 255, 255, .05); color: inherit; font: 600 13px var(--sans, system-ui, sans-serif); text-align: left; cursor: pointer; }
#chat.wkv .wkhead, #chat.wkl .wkhead { display: flex; } #chat.sec .wkhead, #chat.art .wkhead { display: none; }
#chat .wkhead b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } #chat .wkhead small { margin-left: auto; font-weight: 500; color: var(--muted, #9aa4bd); white-space: nowrap; }
#chat .wklist { display: none; flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 8px 10px 10px; }
#chat.wkl .wklist { display: block; } #chat.wkl .log, #chat.wkl form, #chat.wkv form, #chat.wkl .need, #chat.wkv .need { display: none; } #chat.sec .wklist, #chat.art .wklist { display: none; }
#chat .wklist button { display: flex; align-items: center; gap: 11px; width: 100%; margin: 0 0 6px; padding: 10px 12px; border-radius: 11px; border: 1px solid var(--line, rgba(255,255,255,.12)); background: rgba(255, 255, 255, .04); color: inherit; font: inherit; text-align: left; cursor: pointer; }
#chat .wklist button:hover { background: rgba(255, 255, 255, .09); }
#chat .wklist span { min-width: 0; flex: 1; } #chat .wklist b { display: block; font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } #chat .wklist small { display: block; font-size: 12px; color: var(--muted, #9aa4bd); }
#chat .wklist .empty { padding: 26px 10px; text-align: center; font-size: 13px; color: var(--muted, #9aa4bd); }
/* the harness they run on, next to the name: its mark, the model and the reasoning level; a tap opens Setup */
#chat .who .nmrow { display: flex; align-items: center; gap: 8px; min-width: 0; }
#chat .hx { display: none; align-items: center; gap: 4px; min-width: 0; padding: 0; margin-top: 2px; border: 0; background: none; color: var(--muted, #8d97b0); opacity: .7; font: 400 11px var(--sans, system-ui, sans-serif); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; transition: opacity .15s; }
#chat .hx.on { display: inline-flex; } #chat .hx:hover { opacity: 1; } #chat .hx .hxm { width: 11px; height: 11px; filter: grayscale(1); opacity: .8; } #chat .hx:hover .hxm { filter: none; opacity: 1; }
#chat .hx b { font-weight: 400; color: inherit; } #chat .hx span { overflow: hidden; text-overflow: ellipsis; }
html.phone #chat header .hx { min-width: 0; font-size: 10.5px; line-height: 1; } /* the header's big tap targets are not for this hint */
html.phone #chat .who small.work { display: none; } /* Stop already says they are working */
.hxm { width: 16px; height: 16px; flex: none; display: block; }
#chat .setup { display: none; flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 14px 16px 18px; }
#chat.stp .setup { display: block; } #chat.stp .log, #chat.stp .need, #chat.stp form, #chat.stp .detail, #chat.stp .artview, #chat.stp .now, #chat.stp .wkbar, #chat.stp .wkhead, #chat.stp .wklist { display: none !important; }
#chat .setup h4 { margin: 0 0 10px; font: 600 12px var(--sans, system-ui, sans-serif); letter-spacing: .06em; text-transform: uppercase; color: var(--muted, #8d97b0); }
#chat .setup .cur { display: flex; align-items: center; gap: 10px; padding: 12px; margin-bottom: 18px; border-radius: 12px; background: rgba(255, 255, 255, .05); border: 1px solid var(--line, rgba(255,255,255,.1)); }
#chat .setup .cur .hxm { width: 28px; height: 28px; } #chat .setup .cur b { display: block; font-size: 15px; } #chat .setup .cur small { display: block; font-size: 12px; color: var(--muted, #8d97b0); }
#chat .setup .rts { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; margin-bottom: 18px; }
#chat .setup .rts button { display: flex; align-items: center; gap: 9px; min-height: 46px; padding: 6px 10px; border-radius: 11px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: rgba(255, 255, 255, .03); color: inherit; font: 500 13.5px var(--sans, system-ui, sans-serif); text-align: left; cursor: pointer; }
#chat .setup .rts button .hxm { width: 22px; height: 22px; } #chat .setup .rts button small { display: block; font-size: 11px; color: var(--muted, #8d97b0); }
#chat .setup .rts button.on { border-color: var(--accent, #7c9cff); background: rgba(124, 156, 255, .12); }
#chat .setup label { display: block; margin-bottom: 14px; font-size: 13px; color: var(--muted, #aab3c9); }
#chat .setup input, #chat .setup select { display: block; width: 100%; box-sizing: border-box; margin-top: 6px; min-height: 40px; padding: 0 11px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: rgba(255, 255, 255, .05); color: var(--text, #e8eaf2); font: 14px var(--sans, system-ui, sans-serif); }
#chat .setup select option { background: #171b28; }
#chat .setup .lv { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
#chat .setup .lv button { min-height: 34px; padding: 0 12px; border-radius: 99px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: transparent; color: inherit; font: 500 13px var(--sans, system-ui, sans-serif); cursor: pointer; }
#chat .setup .lv button.on { border-color: var(--accent, #7c9cff); background: rgba(124, 156, 255, .16); color: var(--text, #e8eaf2); }
#chat .setup .note { font-size: 12.5px; line-height: 1.45; color: var(--muted, #8d97b0); margin: 4px 0 14px; }
#chat .setup .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
#chat .setup .acts button { min-height: 40px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: transparent; color: inherit; font: 600 14px var(--sans, system-ui, sans-serif); cursor: pointer; }
#chat .setup .acts .pri { background: var(--accent, #7c9cff); border-color: var(--accent, #7c9cff); color: #0c1020; } #chat .setup .acts .yes { background: #ef4444; border-color: #ef4444; color: #fff; }
#chat .setup .acts button:disabled { opacity: .5; cursor: default; }
#chat .setup .ask { width: 100%; font-size: 13.5px; line-height: 1.45; margin-bottom: 4px; }
#chat .setup .msg { margin-top: 12px; font-size: 13px; line-height: 1.45; color: var(--muted, #aab3c9); white-space: pre-wrap; } #chat .setup .msg.bad { color: #fca5a5; }
html:not(.phone) #chat.person[data-sec="setup"] .menu [data-tab="setup"] { color: var(--text, #e8eaf2); border-bottom-color: var(--accent, #7c9cff); }
/* Setup, under the harness: their name and how they look in the room */
#chat .setup .lks:not(:empty) { margin-top: 26px; padding-top: 18px; border-top: 1px solid var(--line, rgba(255,255,255,.08)); }
#chat .setup .lkn { display: flex; align-items: flex-end; gap: 8px; margin-bottom: 18px; } #chat .setup .lkn label { flex: 1; min-width: 0; margin: 0; } #chat .setup .lkn .acts { margin: 0; flex-wrap: nowrap; }
#chat .setup .lkb { display: flex; gap: 16px; align-items: flex-start; }
#chat .setup .lkp { flex: none; width: 64px; height: 64px; border-radius: 12px; background: rgba(255, 255, 255, .04); border: 1px solid var(--line, rgba(255,255,255,.1)); }
#chat .setup .lkc { flex: 1; min-width: 0; }
#chat .setup .lkr { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; } #chat .setup .lkr > span { flex: none; width: 56px; font-size: 12.5px; color: var(--muted, #8d97b0); }
#chat .setup .lkr .lv { margin: 0; } #chat .setup .lkr .lv button { min-height: 30px; padding: 0 11px; font-size: 12.5px; }
#chat .setup .sws { display: flex; flex-wrap: wrap; gap: 7px; }
#chat .setup .sws button { width: 20px; height: 20px; padding: 0; border-radius: 50%; border: 1px solid rgba(255, 255, 255, .2); cursor: pointer; }
#chat .setup .sws button.on { outline: 2px solid var(--accent, #7c9cff); outline-offset: 2px; }
html.phone #chat .setup .lkb { flex-direction: column; gap: 12px; } html.phone #chat .setup .sws { gap: 9px; } html.phone #chat .setup .sws button { width: 26px; height: 26px; }
/* Skills: what their harness loads, each Active or Off, with its summary and its folder (quiet, like Setup) */
#chat .skl { display: none; flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 14px 16px 18px; }
#chat.skv .skl { display: block; } #chat.skv .log, #chat.skv .need, #chat.skv form, #chat.skv .detail, #chat.skv .artview, #chat.skv .setup, #chat.skv .now, #chat.skv .wkbar, #chat.skv .wkhead, #chat.skv .wklist { display: none !important; }
#chat .skl h4 { display: flex; align-items: baseline; gap: 10px; margin: 0 0 10px; font: 600 12px var(--sans, system-ui, sans-serif); letter-spacing: .06em; text-transform: uppercase; color: var(--muted, #8d97b0); }
#chat .skl h4 small { min-width: 0; font: 400 11px var(--sans, system-ui, sans-serif); letter-spacing: 0; text-transform: none; opacity: .75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#chat .skl .skq { display: block; width: 100%; box-sizing: border-box; min-height: 38px; padding: 0 11px; margin-bottom: 8px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: rgba(255, 255, 255, .05); color: var(--text, #e8eaf2); font: 14px var(--sans, system-ui, sans-serif); }
#chat .skl .note { font-size: 12.5px; line-height: 1.45; color: var(--muted, #8d97b0); margin: 4px 0 10px; }
#chat .skl .note button { padding: 0; border: 0; background: none; color: var(--accent, #7c9cff); font: inherit; cursor: pointer; }
#chat .skl .sk { padding: 10px 0; border-bottom: 1px solid var(--line, rgba(255,255,255,.07)); }
#chat .skl .skt { display: flex; align-items: flex-start; gap: 10px; }
#chat .skl .skm { flex: 1; min-width: 0; }
#chat .skl .skm b { font-size: 13.5px; font-weight: 600; overflow-wrap: anywhere; }
#chat .skl .src { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 99px; border: 1px solid var(--line, rgba(255,255,255,.14)); font-size: 10.5px; line-height: 16px; color: var(--muted, #8d97b0); vertical-align: 1px; white-space: nowrap; }
#chat .skl .skm small { display: block; margin-top: 2px; font-size: 12px; line-height: 1.4; color: var(--muted, #8d97b0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#chat .skl .tg { flex: none; min-width: 56px; min-height: 28px; padding: 0 11px; border-radius: 99px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: transparent; color: var(--muted, #8d97b0); font: 500 12px var(--sans, system-ui, sans-serif); cursor: pointer; }
#chat .skl .tg.on { border-color: var(--accent, #7c9cff); background: rgba(124, 156, 255, .16); color: var(--text, #e8eaf2); }
#chat .skl .tg:disabled { opacity: .45; cursor: default; } #chat .skl .tg.busy { opacity: .6; }
#chat .skl .ska { display: flex; gap: 14px; margin-top: 4px; }
#chat .skl .ska button { padding: 0; border: 0; background: none; color: var(--muted, #8d97b0); font: 12px var(--sans, system-ui, sans-serif); cursor: pointer; }
#chat .skl .ska button:hover { color: var(--text, #e8eaf2); }
#chat .skl pre { margin: 8px 0 0; padding: 8px 10px; border-radius: 8px; background: rgba(0, 0, 0, .28); font: 12px/1.45 var(--mono, Menlo, ui-monospace, monospace); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 260px; overflow: auto; color: #d1d5db; user-select: text; }
#chat .skl .skp { display: flex; align-items: center; gap: 8px; margin-top: 8px; } #chat .skl .skp code { flex: 1; min-width: 0; padding: 6px 8px; border-radius: 7px; background: rgba(0, 0, 0, .28); font: 11.5px var(--mono, Menlo, ui-monospace, monospace); overflow-wrap: anywhere; user-select: text; }
#chat .skl .skp button { flex: none; min-height: 30px; padding: 0 11px; border-radius: 9px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: transparent; color: inherit; font: 500 12px var(--sans, system-ui, sans-serif); cursor: pointer; }
#chat .skl .empty { padding: 26px 10px; text-align: center; font-size: 13px; color: var(--muted, #9aa4bd); }
#chat .skl .msg { margin-top: 12px; font-size: 13px; line-height: 1.45; color: var(--muted, #aab3c9); white-space: pre-wrap; } #chat .skl .msg.bad { color: #fca5a5; }
html:not(.phone) #chat.person[data-sec="skills"] .menu [data-tab="skills"] { color: var(--text, #e8eaf2); border-bottom-color: var(--accent, #7c9cff); }
/* "/" at the start of a word in the box: their active skills, above the box */
#chat form { position: relative; }
#chat .slash { position: absolute; left: 10px; right: 10px; bottom: calc(100% + 4px); z-index: 4; max-height: min(260px, 40vh); overflow-y: auto; padding: 4px; border-radius: 12px; background: var(--panel, #171b28); border: 1px solid var(--line, rgba(255,255,255,.16)); box-shadow: 0 10px 30px rgba(0, 0, 0, .5); }
#chat .slash[hidden] { display: none; }
#chat .slash [role="option"] { padding: 7px 10px; border-radius: 8px; cursor: pointer; font: 13px var(--sans, system-ui, sans-serif); }
#chat .slash [role="option"].on { background: rgba(124, 156, 255, .16); }
#chat .slash b { font-weight: 600; } #chat .slash i { margin-left: 6px; font-style: normal; font-size: 11.5px; color: var(--muted, #8d97b0); }
#chat .slash small { display: block; font-size: 11.5px; color: var(--muted, #8d97b0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
html.phone #chat .slash [role="option"] { padding: 10px 12px; }
/* who wrote it: your own words are the only bubbles on the right, each with how long ago you sent it; what a teammate sent, and what came into their terminal with no name on it, are quiet cards on the left */
#chat .log .m.you .when { display: block; margin-top: 4px; font-size: 11px; line-height: 1.2; text-align: right; white-space: nowrap; opacity: .72; font-variant-numeric: tabular-nums; }
#chat .log .m.peer.other { border-style: dotted; }
#chat .log .m.peer.other b { color: var(--muted, #8d97b0); cursor: help; }
/* sent by a program (the watchdog, the office, a floor's own check): its name, and that nobody wrote it by hand; a teammate's message that came through a tool says which */
#chat .log .m.peer.auto b { color: var(--muted, #aab3c9); }
#chat .log .m.peer b i { margin-left: 6px; font-style: normal; font-weight: 400; color: var(--muted, #8d97b0); opacity: .85; }
#chat .log .m.you.hit { animation: mine-hit 1.4s ease-out; }
@keyframes mine-hit { 0%, 40% { box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #6c7cff) 45%, #fff); } 100% { box-shadow: 0 0 0 3px transparent; } }
/* to your earlier and your later message: two small arrows at the corner of the chat, each only while there is one.
   While there is any message of yours the chat ends a little higher, so the arrows never sit on what was said last */
#chat .jump { position: relative; flex: none; height: 0; z-index: 3; }
#chat .jump .jb { position: absolute; right: 12px; bottom: 7px; display: flex; gap: 5px; }
#chat.jmp .log { padding-bottom: 40px; } html.phone #chat.jmp .log { padding-bottom: 48px; }
#chat .jump button { width: 26px; height: 26px; padding: 0; display: grid; place-items: center; border-radius: 50%; border: 1px solid var(--line, rgba(255,255,255,.18)); background: color-mix(in srgb, var(--panel, #10131d) 86%, transparent); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); color: var(--muted, #9aa3b8); cursor: pointer; opacity: .75; transition: opacity .15s, color .15s; }
#chat .jump button:hover { opacity: 1; color: var(--text, #e8eaf2); }
#chat .jump button[hidden] { display: grid; visibility: hidden; } /* its place stays: the other arrow does not move under the finger */
#chat .jump button.busy { opacity: .35; pointer-events: none; }
#chat .jump svg { width: 14px; height: 14px; }
html.phone #chat .jump button { width: 34px; height: 34px; }
#chat.sec .jump, #chat.art .jump, #chat.stp .jump, #chat.skv .jump, #chat.wkl .jump, #chat.wkv .jump { display: none; }
/* a part of the chat that is not on the page yet */
#chat .log .gap { flex: none; align-self: center; padding: 4px 12px; border-radius: 99px; border: 1px dashed var(--line, rgba(255,255,255,.2)); background: none; color: var(--muted, #8d97b0); font: 500 12px var(--sans, system-ui, sans-serif); cursor: pointer; }
#chat .log .gap:hover { color: var(--text, #e8eaf2); }
#chat .log .gap.busy { opacity: .5; pointer-events: none; }
body.embed #chat { display: none !important; }`;
  document.head.append(css);

  const box = document.createElement('div');
  box.id = 'chat'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-labelledby', 'chat-nm');
  box.innerHTML = `<header><button type="button" class="back" aria-label="Back">‹</button><div class="av"></div><div class="who"><div class="nmrow"><b class="nm" id="chat-nm"></b><button type="button" class="hx" title="What they run on: harness, model and reasoning level (tap to change)"></button></div><small></small></div><button type="button" class="stop" title="Stop what they are doing">Stop</button><button type="button" class="arts none" aria-label="Their artifacts" title="Pages they have published"><svg viewBox="0 0 24 24"><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20z"/><path d="M14 3.5V8h4M10 12.5h5M10 16h5"/></svg><i></i></button><button type="button" class="dots" aria-label="More about them">⋯</button><button type="button" class="x" aria-label="Close">✕</button></header>
<div class="menu"><button type="button" class="chat" data-tab="">Chat</button><button type="button" data-tab="overview">Overview</button><button type="button" data-tab="terminal">Live screen</button><button type="button" data-tab="notes">Notes</button><button type="button" data-tab="setup">Setup</button><button type="button" data-tab="skills">Skills</button></div>
<button type="button" class="need">Needs your answer ›</button>
<button type="button" class="wkhead"></button><div class="log"></div><div class="jump"><div class="jb"><button type="button" class="up" hidden title="Your earlier message" aria-label="Go to your earlier message"><svg viewBox="0 0 24 24"><path d="M6 14.5l6-6 6 6"/></svg></button><button type="button" class="dn" hidden title="Your later message" aria-label="Go to your later message"><svg viewBox="0 0 24 24"><path d="M6 9.5l6 6 6-6"/></svg></button></div></div><div class="wklist"></div><div class="detail"></div><div class="artview"></div><div class="setup"></div><div class="skl"></div><div class="now"></div><button type="button" class="wkbar"></button><div class="err" role="status" aria-live="polite"></div>
<form><div class="slash" role="listbox" aria-label="Skills" hidden></div><textarea rows="1" placeholder="Message" enterkeyhint="send"></textarea><button type="submit" class="go" title="Send"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></form>`;
  document.body.append(box);
  const log = $('.log', box), nm = $('.nm', box), sub = $('.who small', box), av = $('.av', box), ta = $('textarea', box), err = $('.err', box);

  // light formatting: code blocks, headings, bold, inline code, links
  const DOC = '<svg viewBox="0 0 24 24"><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20z"/><path d="M14 3.5V8h4M10 12.5h5M10 16h5"/></svg>';
  const LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname), ART = /^https?:\/\/(?:127\.0\.0\.1|localhost):4340(\/[^\s<)]*)?$/;
  const artBase = () => (LOCAL ? 'http://127.0.0.1:4340' : `https://${location.hostname}:4340`); // the same server through the phone's door
  const refOf = (u) => { // a GitHub or Jira address reads as what it is: "PR #412 · repo", "SOC-472"
    let m = /^https?:\/\/github\.com\/[^/\s]+\/([^/\s]+)\/(pull|issues|commit|actions\/runs)\/([0-9a-f]+)/i.exec(u);
    if (m) return m[2] === 'pull' ? `PR #${m[3]} · ${m[1]}` : m[2] === 'issues' ? `Issue #${m[3]} · ${m[1]}` : m[2] === 'commit' ? `Commit ${m[3].slice(0, 7)} · ${m[1]}` : `Run ${m[3]} · ${m[1]}`;
    m = /^https?:\/\/[^/\s]+\.atlassian\.net\/browse\/([A-Z][A-Z0-9]+-\d+)/.exec(u);
    return m ? m[1] : '';
  };
  function link(url, label) {
    const m = ART.exec(url);
    if (!m) { const ref = label ? '' : refOf(url); return `<a${ref ? ' class="key"' : ''} href="${url}" target="_blank" rel="noopener">${label || ref || url}</a>`; }
    const path = m[1] || '/', known = arts.find((x) => path.startsWith(`/${x.owner}/${x.slug}/`) || path === `/${x.owner}/${x.slug}`);
    return `<a class="artlink" href="${artBase()}${path}" target="_blank" rel="noopener">${DOC}${label && !/^https?:/.test(label) ? label : known ? esc(known.title) : 'Open page'}</a>`;
  }
  const inline = (x) => { // bold, code, [text](url) and bare links
    const keep = []; const hold = (h) => `\u0001${keep.push(h) - 1}\u0001`;
    x = x.replace(/`([^`\n]+)`/g, (_, c) => { const r = window.termRun && /^([a-z0-9][a-z0-9._-]*)?\$ (\S.*)$/i.exec(c); return hold(r ? window.termRun.chip(r[2], r[1] || '') : window.termRun && window.termRun.looks(c) ? window.termRun.chip(c.trim(), '') : /^https?:\/\/\S+$/.test(c) ? `<code>${link(c)}</code>` : `<code>${c}</code>`); }).replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => hold(link(u, t))).replace(/https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<)])*(?!&quot;|&#39;|&lt;|&gt;)[^\s<).,;:!?*]/g, (u) => hold(link(u)));
    x = x.replace(/(^|[\s(¿¡])((?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|ai|es|eu|cloud)(?:\/[^\s<)\]]*[^\s<)\].,;:!?*])?)(?=$|[\s),.;:!?*])/gim, (_, pre, dom) => pre + hold(link(`https://${dom}`, dom))); // an address written without https:// is a link too
    return x.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\u0001(\d+)\u0001/g, (_, i) => keep[i]);
  };
  function blocks(text) { // tables and lists become real ones; the rest keeps its line breaks
    const L = text.split('\n'), out = [], row = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    const isRow = (l) => /^\s*\|.*\|\s*$/.test(l || ''), isSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l || '');
    for (let i = 0; i < L.length; i++) {
      if (isRow(L[i]) && isSep(L[i + 1])) {
        let h = `<div class="tw"><table><tr>${row(L[i]).map((c) => `<th>${inline(c)}</th>`).join('')}</tr>`;
        for (i += 2; i < L.length && isRow(L[i]); i++) h += `<tr>${row(L[i]).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`;
        i--; out.push({ html: `${h}</table></div>` }); continue;
      }
      const q = /^\s*&gt; ?(.*)$/; // a quote (> lines; the text is already escaped): its own lists, tables and links inside
      if (q.test(L[i])) {
        const inner = []; for (; i < L.length && q.test(L[i]); i++) inner.push(q.exec(L[i])[1]);
        i--; out.push({ html: `<blockquote>${blocks(inner.join('\n').replace(/^\n+|\n+$/g, ''))}</blockquote>` }); continue;
      }
      const m = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(L[i]);
      if (m) {
        const ol = !!m[2], re = ol ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-*•]\s+(.*)$/; let h = ol ? `<ol start="${m[2]}">` : '<ul>';
        for (let k; i < L.length && ((k = re.exec(L[i])) || (/^\s{2,}\S/.test(L[i]) && !isRow(L[i]))); i++) h += k ? `<li>${inline(k[1])}` : ` ${inline(L[i].trim())}`;
        i--; out.push({ html: h + (ol ? '</ol>' : '</ul>') }); continue;
      }
      const hd = /^#{1,4} (.+)$/.exec(L[i]);
      out.push(hd ? { html: `<h4>${inline(hd[1])}</h4>` } : { line: inline(L[i]) });
    }
    let html = '';
    out.forEach((o, i) => { html += o.html !== undefined ? o.html : o.line + (i < out.length - 1 && out[i + 1].line !== undefined ? '\n' : ''); });
    return html;
  }
  const fence = (part) => { // a ```run block is a command for the terminal; any other block is shown as written, with its links working
    const m = /^([^\n]*)\n([\s\S]*)$/.exec(part) || [0, '', part], info = m[1].trim(), body = (/^[\w .-]*$/.test(info) ? m[2] : part).replace(/\n+$/, '');
    if (window.termRun && (/^run\b/i.test(info) || window.termRun.shell(info))) return window.termRun.block(body, /^run\b/i.test(info) ? info.replace(/^run\s*(?:on\s+)?/i, '').trim() : '');
    return `<pre>${part.replace(/^[a-z0-9]*\n/i, '').replace(/https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<)])*(?!&quot;|&#39;|&lt;|&gt;)[^\s<).,;:!?]/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`)}</pre>`;
  };
  function rich(t) { return esc(t).split(/```/).map((part, i) => (i % 2 ? fence(part) : blocks(part))).join(''); }

  const shots = (h) => (window.compose ? window.compose.shots(h) : h); // attached pictures show as pictures
  let who = '', file = '', pos = 0, timer = 0, open = false, run = 0, pending = [], lastStep = null, target = '', sec = '', status = '', currentMenu = null;
  let wk = '', wkl = false, workers = [], doing = ''; // the helper whose log is showing ('' = the person), whether their list is up, and who they are
  const SEC = { overview: 'Overview', terminal: 'Live screen', notes: 'Notes', artifacts: 'Artifacts', setup: 'Setup', skills: 'Skills' }, holder = $('.detail', box), artsB = $('.arts', box), artView = $('.artview', box);
  let arts = [], asking = '';
  const menu = $('.menu', box), need = $('.need', box), panel = $('#panel'), root = document.documentElement;
  const qs = () => (target ? `&name=${encodeURIComponent(target)}` : '') + (wk ? `&worker=${encodeURIComponent(wk)}` : '');
  const near = () => log.scrollTop + log.clientHeight >= log.scrollHeight - 80;
  // Whose message it is. The office says so (you / peer / other); an office not restarted since this page changed
  // still calls everything typed to them "you", and then only what carries the owner's mark is yours.
  const OWNER = /^\[[^\]\n]{1,40} · chat\]\s?/;
  const sorted = (m) => {
    if (m.role !== 'you' || m.mine) return m;
    const t = OWNER.exec(m.text);
    return t ? { ...m, text: m.text.slice(t[0].length), mine: true } : m.spoken ? { ...m, mine: true } : { ...m, role: 'other' };
  };
  const since = (t) => { // "12m ago", "1h 15m ago", "1 day and 2h ago"
    const m = Math.floor(Math.max(0, Date.now() - t) / 60_000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    return m < 1 ? 'just now' : h < 1 ? `${m}m ago` : d < 1 ? `${h}h${m % 60 ? ` ${m % 60}m` : ''} ago` : `${d} day${d === 1 ? '' : 's'}${h % 24 ? ` and ${h % 24}h` : ''} ago`;
  };
  const stamp = (t) => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const NOBODY = 'It came into their terminal with no name on it: a teammate whose CLI does not sign what it sends, an automatic check, or someone typing at the terminal itself. What you write in the office always shows as your own bubble.';
  function make(m) {
    const el = document.createElement('div'), other = m.role === 'other', short = (t) => esc(t.length > 600 ? `${t.slice(0, 600)}…` : t);
    el.className = other ? 'm peer other' : m.role === 'auto' ? 'm peer auto' : m.role === 'you' ? 'm you mine' : `m ${m.role}`;
    el.innerHTML = other ? `<b title="${esc(NOBODY)}">No sender name</b>${short(m.text)}` : m.role === 'auto' ? `<b>${esc(m.from)}<i>automatic</i></b>${short(m.text)}` : m.role === 'peer' ? `<b style="color:${esc(m.color)}">${esc(m.from)}${m.via ? `<i>${esc(m.via)}</i>` : ''}</b>${short(m.text)}` : m.role === 'them' ? rich(m.text) : `${m.spoken ? '🎙 ' : ''}${shots(esc(m.text))}${m.ts ? `<span class="when" data-t="${Number(m.ts)}" title="${esc(stamp(m.ts))}">${since(m.ts)}</span>` : ''}`;
    if (m.at !== undefined) el.dataset.at = m.at; // where it is in their log: what the page gives back to ask for what came before
    return el;
  }
  setInterval(() => { if (open && !document.hidden) for (const w of log.querySelectorAll('.when[data-t]')) { const t = since(Number(w.dataset.t)); if (w.textContent !== t) w.textContent = t; } }, 20_000);
  // The answer that closes each turn stands out; what they said on the way there is quieter.
  function refin() {
    let last = null; const fin = new Set();
    for (const el of log.children) { if (el.classList.contains('you') || el.classList.contains('peer')) { if (last) fin.add(last); last = null; } else if (el.classList.contains('gap')) last = null; else if (el.classList.contains('them') && !el.classList.contains('scr')) last = el; }
    if (last && !box.classList.contains('working')) fin.add(last);
    for (const el of log.querySelectorAll('.m.them')) el.classList.toggle('fin', fin.has(el));
  }
  // ---------------------------------------------------------------- the past: parts of the chat not on the page, and your own messages in them
  // The page opens on the last things said. The office also says where that starts in their log and where every
  // message of yours is (`mine`), loaded or not. A dashed mark stands for a part that is not loaded. Scrolling near one
  // loads it, so the chat just keeps going: coming from below, the 120 things said just above what follows the mark;
  // coming from above (after a jump back to one of your messages), the 80 things that follow what precedes it. The two
  // arrows take you to your message before and after the top of what is showing, loading that message and what
  // followed it when it is in a part not loaded.
  let mine = [], pastBusy = false, jumpRaf = 0, lastTop = 0, lastDir = 0;
  const jump = $('.jump', box), upB = $('.up', jump), dnB = $('.dn', jump), PAD = 12;
  const yOf = (el) => el.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop;
  const gapEl = (a, b) => { const g = document.createElement('button'); g.type = 'button'; g.className = 'gap'; g.dataset.a = a; g.dataset.b = b; g.textContent = a ? 'Messages in between · show' : 'Earlier messages · show'; return g; };
  const gapOf = (at) => [...log.querySelectorAll('.gap')].find((g) => Number(g.dataset.a) <= at && at < Number(g.dataset.b)) || null;
  function batch(list) { // messages loaded later: the same looks, the steps in a row folded into one line
    const f = document.createDocumentFragment(); let st = null;
    for (let m of list) {
      m = sorted(m);
      if (m.role !== 'step') { st = null; f.append(make(m)); continue; }
      if (!st) { st = { el: document.createElement('div'), n: 0, tools: [] }; st.el.className = 'st'; if (m.at !== undefined) st.el.dataset.at = m.at; f.append(st.el); }
      st.n++; if (!st.tools.includes(m.text)) st.tools.push(m.text);
      st.el.textContent = `${st.n} step${st.n === 1 ? '' : 's'} (${st.tools.slice(0, 4).join(', ')}${st.tools.length > 4 ? '…' : ''})`;
    }
    return f;
  }
  const earlier = (q) => api(`/api/chat/earlier?file=${encodeURIComponent(file)}&${q}${qs()}`);
  async function older(g) { // a tap on a mark: what was said just above what follows it
    if (pastBusy) return;
    pastBusy = true; g.classList.add('busy'); err.textContent = '';
    const me = run, f = file;
    try {
      const r = await earlier(`before=${g.dataset.b}&after=${g.dataset.a}`);
      if (me !== run || f !== file || !g.isConnected) return;
      const keep = g.nextElementSibling, y = keep ? keep.getBoundingClientRect().top : 0;
      if (!r.gone && r.messages) g.after(batch(r.messages));
      if (!r.gone && r.more) g.dataset.b = r.start; else g.remove();
      refin();
      if (keep && keep.isConnected) log.scrollTop += keep.getBoundingClientRect().top - y; // what you were reading stays where it was; the new part is above it
      paintJump();
    } catch (e) { if (me === run) err.textContent = `Could not load that part: ${e.message || 'try again'}`; pastFail = Date.now(); }
    finally { pastBusy = false; g.classList.remove('busy'); }
  }
  async function newer(g) { // reached from above: what follows the part before the mark
    if (pastBusy) return;
    pastBusy = true; g.classList.add('busy');
    const me = run, f = file;
    try {
      const r = await earlier(`at=${g.dataset.a}&before=${g.dataset.b}`);
      if (me !== run || f !== file || !g.isConnected) return;
      const keep = g.previousElementSibling, y = keep ? keep.getBoundingClientRect().top : 0;
      if (!r.gone && r.messages) g.before(batch(r.messages));
      if (!r.gone && !r.joined && r.end > Number(g.dataset.a)) g.dataset.a = r.end; else g.remove();
      refin();
      if (keep && keep.isConnected) log.scrollTop += keep.getBoundingClientRect().top - y;
      paintJump();
    } catch (e) { if (me === run) err.textContent = `Could not load that part: ${e.message || 'try again'}`; pastFail = Date.now(); }
    finally { pastBusy = false; g.classList.remove('busy'); }
  }
  let pastFail = 0; // after a part failed to load, scrolling does not ask again for a few seconds (a tap on the mark still does)
  function fill() { // near a part that is not loaded: load it
    if (pastBusy || !open || wk || !log.clientHeight || Date.now() - pastFail < 5000) return;
    const top = log.getBoundingClientRect().top;
    for (const g of log.querySelectorAll('.gap')) {
      const y = g.getBoundingClientRect().top - top;
      if (y < -500 || y > log.clientHeight + 500) continue;
      return g.dataset.a === '0' || lastDir <= 0 ? older(g) : newer(g);
    }
  }
  async function island(at) { // one of your messages in a part not loaded: that message and the 80 things that followed it
    const g = gapOf(at); if (!g || pastBusy) return null;
    pastBusy = true; const me = run, f = file;
    try {
      const r = await earlier(`at=${at}&before=${g.dataset.b}`);
      if (me !== run || f !== file || !g.isConnected || r.gone || !r.messages || !r.messages.length) return null;
      const part = batch(r.messages); if (!r.joined) part.append(gapEl(r.end, Number(g.dataset.b)));
      g.after(part);
      if (at > Number(g.dataset.a)) g.dataset.b = at; else g.remove();
      refin();
      return log.querySelector(`.m.you.mine[data-at="${at}"]`);
    } catch (e) { if (me === run) err.textContent = `Could not load that message: ${e.message || 'try again'}`; return null; }
    finally { pastBusy = false; }
  }
  function around() { // your nearest message above the top of what is showing, and the nearest one below it
    const els = [...log.querySelectorAll('.m.you.mine')], by = new Map(els.map((el) => [Number(el.dataset.at), el]));
    const list = mine.length ? mine.map((at) => ({ at, el: by.get(at) || null })) : els.map((el) => ({ el }));
    const top = log.scrollTop + PAD; let up = null, dn = null;
    for (const e of list) {
      const ref = e.el || gapOf(e.at); if (!ref) continue; // not loaded, and no mark to load it from
      const y = yOf(ref);
      if (e.el ? y < top - 4 : y <= top + 4) up = e; else if (!dn && y > top + 4) dn = e;
    }
    if (dn && dn.el && log.scrollTop >= log.scrollHeight - log.clientHeight - 4) dn = null; // at the end already: it is on the page and there is nowhere further to go
    return { up, dn, n: list.length };
  }
  function paintJump() { const a = open && !wk ? around() : {}; upB.hidden = !a.up; dnB.hidden = !a.dn; box.classList.toggle('jmp', !!a.n); }
  async function go(dir) {
    const e = around()[dir], b = dir === 'up' ? upB : dnB; if (!e) return paintJump();
    let el = e.el;
    if (!el) { // in a part not loaded (once whatever is loading right now is in: it may bring it)
      b.classList.add('busy');
      for (let i = 0; pastBusy && i < 150; i++) await new Promise((r) => setTimeout(r, 60));
      el = log.querySelector(`.m.you.mine[data-at="${e.at}"]`) || await island(e.at);
      b.classList.remove('busy');
    }
    if (el) { log.scrollTop = yOf(el) - PAD; el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); } // at the top of the chat, with what followed it below
    paintJump();
  }
  upB.onclick = () => go('up'); dnB.onclick = () => go('dn');
  log.addEventListener('click', (e) => { const g = e.target.closest('.gap'); if (g) older(g); });
  log.addEventListener('scroll', () => { if (!jumpRaf) jumpRaf = requestAnimationFrame(() => { jumpRaf = 0; const t = log.scrollTop; if (t !== lastTop) lastDir = t < lastTop ? -1 : 1; lastTop = t; paintJump(); fill(); }); }, { passive: true });
  function add(m, live) {
    m = sorted(m);
    if (m.role === 'step') { // consecutive steps fold into one quiet line
      const tail = [...log.children].filter((x) => !x.classList.contains('typing')).pop(); // the typing row sits last: it does not break a run of steps
      if (lastStep && lastStep.el.isConnected && tail === lastStep.el) { lastStep.n++; if (!lastStep.tools.includes(m.text)) lastStep.tools.push(m.text); lastStep.el.textContent = `${lastStep.n} steps (${lastStep.tools.slice(0, 4).join(', ')}${lastStep.tools.length > 4 ? '…' : ''})`; return; }
      const el = document.createElement('div'); el.className = 'st'; el.textContent = `1 step (${m.text})`; if (m.at !== undefined) el.dataset.at = m.at; lastStep = { el, n: 1, tools: [m.text] }; log.append(el); return;
    }
    if (m.role === 'you') { const k = m.text.slice(0, 60); const i = pending.findIndex((x) => x.k === k || m.text.includes(x.k)); if (i >= 0) { pending[i].el.remove(); pending.splice(i, 1); } }
    if (m.role === 'menu') { const el = document.createElement('div'); el.className = 'm you menuans'; el.textContent = m.text; if (m.at !== undefined) el.dataset.at = m.at; log.append(el); for (const x of pending) log.append(x.el); return; } // "✓ 1. Yes · git push…"
    const el = make(m);
    if (m.role === 'you' && m.at !== undefined && !mine.includes(m.at)) mine.push(m.at);
    log.append(el);
    if (live && m.role === 'them') el.classList.add('new'); // arrives whole (the log holds finished paragraphs): a short fade, no typing out
    if (!wk) for (const x of pending) log.append(x.el); // what has not arrived yet stays last
  }
  async function poll(me) {
    if (me !== run || !open) return;
    if (!document.hidden) {
      let r = null;
      try { r = await api(`/api/chat?pos=${pos}&file=${encodeURIComponent(file)}${qs()}`); } catch { /* the office is restarting */ }
      if (me !== run) return;
      if (r) {
        const stick = near(), fresh = !who || r.reset || r.file !== file;
        if (wk && r.gone) return setWorker('', workers.length > 1); // that helper left the list
        if (fresh) { log.innerHTML = '<div class="typing"><span class="dd"><i></i><i></i><i></i></span><span class="dng"></span></div>'; lastStep = null; mine = !wk && Array.isArray(r.mine) ? r.mine.slice() : []; }
        pending = pending.filter((x) => Date.now() - x.t < 300_000); // never found in the log: it stops following the bottom
        who = r.person.herdrName; file = r.file; pos = r.pos;
        nm.textContent = r.person.name; av.style.background = r.person.color; av.textContent = r.person.name.slice(0, 1);
        const typing = $('.typing', log), nowEl = $('.dng', log);
        for (const m of r.messages) { add(m, !fresh); }
        if (fresh && !wk && r.start > 0) log.prepend(gapEl(0, r.start)); // there is more above: a mark to load it from
        { const all = r.workers || [], t0 = Math.min(...all.filter((x) => !x.done).map((x) => x.started)); workers = all.filter((x) => !x.done || x.ended >= t0 || x.id === wk); } /* only this round: the ones working now and the ones that finished while they ran, not helpers from earlier tasks */ box.style.setProperty('--wc', r.person.color); paintWorkers();
        if (r.screen !== undefined) { // a CLI whose conversation the office cannot read: its terminal, labelled as such
          let s = $('.scr', log);
          if (!s) { s = document.createElement('div'); s.className = 'scr'; s.innerHTML = '<div class="sh"></div><pre></pre>'; log.append(s); }
          $('.sh', s).textContent = `${r.cli ? `${r.cli}: ` : ''}the office cannot read this conversation, so this is their terminal as it is now`;
          const pre = $('pre', s); if (pre.textContent !== (r.screen || '')) { pre.textContent = r.screen || ''; pre.scrollTop = pre.scrollHeight; }
          if (!r.live) s.remove();
        } else $('.scr', log)?.remove();
        paintHarness(r.harness || (r.cli ? { cli: r.cli } : null), r.live);
        paintMenu(r.menu || null);
        if (r.live) $('.note', log)?.remove(); // started again: the note no longer holds
        else if (!$('.note', log)) { const n = document.createElement('div'); n.className = 'note'; n.textContent = `${r.person.name} is not running in Herdr right now.${r.person.admin ? ' Start him on the computer with: omniloy-admin start' : ''}`; log.append(n); }
        if (nowEl) { // what they are doing right now: the tool in use, or the line the room shows over their head
          if (fresh) doing = ''; if ('now' in r) doing = r.now || '';
          const ag = wk ? null : (office().agents ? office().agents() : []).find((x) => x.herdrName === who), said = (ag && ag.nowDoing) || '', line = !r.working ? '' : said && doing.includes(said.replace(/…$/, '').slice(0, 30)) ? doing : [said, doing].filter(Boolean).join(' · ');
          if (nowEl.textContent !== line) nowEl.textContent = line;
        }
        if (typing) log.append(typing);
        box.classList.toggle('working', !!r.working);
        refin();
        status = !r.live ? 'offline' : r.working ? 'working…' : r.blocked ? 'waiting for you' : PHONE ? '' : roleOf(r.person.role); sub.textContent = sec ? SEC[sec] : status; sub.classList.toggle('work', !!r.working && !sec);
        need.classList.toggle('on', !!target && !!$('#asks.show')); // they asked something: the question and its answers are in Overview
        paintJump();
        if (stick || r.reset) log.scrollTop = log.scrollHeight;
        if (r.reset) { lastTop = log.scrollTop; lastDir = 0; }
        fill(); // what is loaded does not fill the chat: the part before it comes too
      }
    }
    timer = setTimeout(() => poll(me), box.classList.contains('working') || pending.length ? 1000 : 2500);
  }
  // One draft per recipient: what you were writing to someone stays with them, never moves to the next chat.
  const drafts = new Map();
  let lastFocus = null;
  function show(name, tab) {
    name = typeof name === 'string' ? name : '';
    if (!open) lastFocus = document.activeElement;
    if (name !== target || !open) menu.classList.remove('on');
    section('');
    box.dataset.who = name;
    if (name !== target) { const from = target; drafts.set(from, ta.value); if (!name && from && office().select) office().select(null); /* from a person to the superadmin: let go of the person too */ wk = ''; wkl = false; workers = []; box.classList.remove('wkv', 'wkl'); paintWorkers(); status = ''; target = name; who = ''; file = ''; pos = 0; pending = []; lastStep = null; log.innerHTML = ''; nm.textContent = ''; sub.textContent = ''; av.textContent = ''; av.style.background = 'transparent'; err.textContent = ''; need.classList.remove('on'); box.classList.remove('working'); currentMenu = null; paintHarness(null); setupInfo = null; setupPick = null; setupBase = ''; lkInfo = null; lkPick = null; lkMsg = ''; lkBad = false; lkEl.innerHTML = ''; ta.value = drafts.get(name) || ''; grow(); composeHint(); }
    box.classList.toggle('person', !!target); box.classList.toggle('admin', !target); paintArts();
    open = true; box.classList.add('on'); root.classList.add('chat-on'); root.classList.toggle('chat-person', !!target); dispatchEvent(new Event('office-chat'));
    clearTimeout(timer); poll(++run);
    if (tab && target) section(tab);
    else if (!PHONE && !target) ta.focus(); // with a person the keys still pick people (1-9) until you click the box
  }
  function hide() { section(''); open = false; run++; clearTimeout(timer); box.classList.remove('on'); menu.classList.remove('on'); root.classList.remove('chat-on', 'chat-person'); dispatchEvent(new Event('office-chat')); }
  function close() {
    const person = !!target, back = lastFocus; hide(); if (person && office().select) office().select(null);
    if (!PHONE && back && back.isConnected && back !== document.body && back.matches('button, [tabindex], input, textarea')) back.focus(); // the keyboard goes back where it was
  }
  // A person's Live screen (their terminal as it is now): the person is picked first, so the sections show them.
  function openLive(name) {
    const o = office(), a = (o.agents ? o.agents() : []).find((x) => x.herdrName === name);
    if (!a || !o.select) return false;
    if (!(o.selected && o.selected() === a.slug)) o.select(a.slug);
    setTimeout(() => show(name, 'terminal'), 0); // after the page has reacted to the pick (it opens this chat)
    return true;
  }
  // "…" > a section: the same sheet shows that part of the person (what the old side panel had) instead of the messages.
  // The page keeps drawing into the same two boxes; they only move in here and back.
  function section(tab) {
    menu.classList.remove('on');
    const asks = $('#asks'), body = $('#pbody'), comp = $('#composer');
    if (tab === 'artifacts' || tab === 'setup' || tab === 'skills') { if (asks && body && comp && body.parentNode === holder) { comp.before(asks); comp.before(body); } }
    else if (tab && asks && body) { holder.append(asks, body); const b = document.querySelector(`#tabs [data-tab="${tab}"]`); if (b) b.click(); }
    else { tab = ''; if (asks && body && comp && body.parentNode === holder) { comp.before(asks); comp.before(body); } }
    sec = tab; box.dataset.sec = sec; asking = ''; box.classList.toggle('sec', !!sec && sec !== 'artifacts' && sec !== 'setup' && sec !== 'skills'); box.classList.toggle('skv', sec === 'skills'); if (sec === 'skills') loadSkills(); else slashClose(); box.classList.toggle('stp', sec === 'setup'); if (sec === 'setup') { loadSetup(); loadLook(); } box.classList.toggle('art', sec === 'artifacts'); if (sec === 'artifacts') { paintArts(); loadArts(); } sub.textContent = sec ? SEC[sec] : status; if (sec) sub.classList.remove('work');
    if (!sec && open) log.scrollTop = log.scrollHeight;
  }
  // ---------------------------------------------------------------- workers: the sub-agents and workflow agents they have running
  // A strip above the box says how many there are (only while some are working); a tap lists them, a tap on one shows
  // what it was asked and what it is writing, and the bar on top goes back.
  const wkBar = $('.wkbar', box), wkHead = $('.wkhead', box), wkList = $('.wklist', box);
  const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`; };
  function paintWorkers() {
    const live = workers.filter((x) => !x.done), n = workers.length, done = n - live.length;
    wkBar.classList.toggle('on', live.length > 0);
    const icons = workers.slice(-10).map((x) => `<i class="${x.done ? 'd' : 'w'}"></i>`).join('');
    const bar = `<span class="ws">${icons}</span><b>${n} worker${n === 1 ? '' : 's'}</b><small>${live.length} working${done ? ` · ${done} done` : ''} ›</small>`;
    if (wkBar.dataset.html !== bar) { wkBar.dataset.html = bar; wkBar.innerHTML = bar; }
    const cur = wk ? workers.find((x) => x.id === wk) : null;
    const head = wk ? `‹ <b>${esc(cur ? cur.label : 'Worker')}</b><small>${cur ? (cur.done ? 'done' : 'working…') : ''}</small>` : `‹ <b>Back to the chat</b><small>${n} worker${n === 1 ? '' : 's'}</small>`;
    if (wkHead.dataset.html !== head) { wkHead.dataset.html = head; wkHead.innerHTML = head; }
    if (!wkl) return;
    const rows = n ? workers.slice().reverse().map((x) => `<button type="button" data-w="${esc(x.id)}"><i class="${x.done ? 'd' : 'w'}"></i><span><b>${esc(x.label)}</b><small>${esc([x.kind === 'workflow' ? 'workflow' : 'sub-agent', x.type, x.done ? `done ${ago(x.ended)} ago` : `working for ${ago(x.started)}`].filter(Boolean).join(' · '))}</small></span>›</button>`).join('') : '<div class="empty">No workers right now.</div>';
    if (wkList.dataset.html !== rows) { wkList.dataset.html = rows; wkList.innerHTML = rows; }
  }
  function setWorker(id, list) { // '' is the person's own chat
    wk = id || ''; wkl = !wk && !!list; file = ''; pos = 0; lastStep = null; log.innerHTML = '';
    box.classList.toggle('wkv', !!wk); box.classList.toggle('wkl', wkl);
    paintWorkers(); clearTimeout(timer); poll(++run);
  }
  wkBar.onclick = () => (workers.length === 1 ? setWorker(workers[0].id) : setWorker('', true));
  wkHead.onclick = () => (wk && workers.length > 1 ? setWorker('', true) : setWorker(''));
  wkList.onclick = (e) => { const b = e.target.closest('[data-w]'); if (b) setWorker(b.dataset.w); };
  async function loadWorkers() { // everyone on the floor: the room shows each helper as a tiny copy of the person
    const o = office(); if (!o.world || !o.world.setWorkers || !o.agents || document.hidden) return;
    let r; try { r = await api('/api/workers'); } catch { return; }
    const map = {};
    for (const a of o.agents()) { const l = (r.byName || {})[a.herdrName]; if (l) map[a.slug] = l.filter((x) => !x.done || Date.now() - x.ended < 8_000).slice(-10).map((x) => ({ id: x.id, done: x.done })); }
    o.world.setWorkers(map);
  }
  // ---------------------------------------------------------------- now: what they are doing between replies
  // The typing row only shows while a reply is being written. The rest of the time a person can still be busy: a build
  // or a game run they left running, a turn in a shared queue, helpers. This strip says which, lists each command
  // (what it is for, as written in their conversation), and a tap shows the command and its log as it grows.
  const nowEl = $('.now', box), nowOpen = new Set(), nowTab = new Map(); // which log of each command is showing
  let nowData = null, nowWho = '', nowAt = 0, nowBusy = false, nowList = false, nowErr = 0;
  const dur = (s) => (s < 90 ? `${Math.round(s)}s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
  const NOWLBL = { thinking: 'Thinking', running: 'Running', queued: 'In line', helpers: 'Helpers working', blocked: 'Waiting for you' };
  function paintNow() {
    const d = nowData, show = open && !!target && !wk && d && d.name === who && ((d.work && NOWLBL[d.work]) || (d.jobs || []).length);
    nowEl.classList.toggle('on', !!show); if (!show) return;
    const js = d.jobs || [], n = js.length;
    const sub = d.work === 'thinking' ? (doing || 'writing their next step') : d.detail || '';
    const head = `<button type="button" class="nh"><i class="pl ${d.work === 'queued' ? 'q' : ''}" style="color:${{ thinking: '#22c55e', running: '#22d3ee', queued: '#60a5fa', helpers: '#a78bfa', blocked: '#f59e0b' }[d.work] || '#9aa4bd'}"></i><b>${NOWLBL[d.work] || 'Commands'}</b><span>${esc(sub)}</span>${n ? `<small>${n} command${n === 1 ? '' : 's'} ${nowList ? '▾' : '›'}</small>` : ''}</button>`;
    const rows = js.map((j) => {
      const first = String(j.cmd || '').split('\n').find((l) => l.trim()) || '', title = j.what || first;
      const tag = j.holding ? `<span class="tg h">using ${esc(j.holding)}</span> · ` : j.waiting ? `<span class="tg">in line for ${esc(j.waiting)}</span> · ` : '';
      const logs = (j.logs || (j.log ? [j.log] : [])).filter((l) => l.bytes || l.name === 'output'), full = logs.filter((l) => l.bytes);
      const pick = full.find((l) => l.name === nowTab.get(j.pid)) || full[0];
      const tabs = full.length > 1 ? `<div class="tabs">${full.map((l) => `<button type="button" data-t="${esc(l.name)}" class="${l === pick ? 'on' : ''}" title="${esc(l.path || 'what the monitor reported')}">${esc(l.name)}</button>`).join('')}</div>` : '';
      const body = pick ? `${tabs}<pre class="lg">${esc(pick.lines.join('\n'))}</pre>${pick.path && full.length === 1 && pick.name !== 'output' ? `<div class="nolog">${esc(pick.path.replace(/^\/Users\/[^/]+/, '~'))}</div>` : ''}`
        : j.kind === 'wait' ? '<div class="nolog">A wait loop: it checks again and again and prints only when what it waits for happens.</div>'
        : j.kind === 'monitor' ? '<div class="nolog">A monitor: nothing has matched what it watches for yet.</div>'
        : logs.length ? '<div class="nolog">Nothing written yet. Its output goes through a pipe (such as | tail) or it prints only at the end, and it has no log file open.</div>'
        : '<div class="nolog">Its output goes straight to their conversation, and it has no log file open.</div>';
      const kind = j.kind === 'monitor' ? 'monitor · ' : j.kind === 'wait' ? 'waiting · ' : '';
      return `<div class="jr ${nowOpen.has(j.pid) ? 'open' : ''}" data-p="${j.pid}"><button type="button"><i>›</i><span><b>${esc(title)}</b><em>${kind}${tag}${j.cpu >= 1 ? `${Math.round(j.cpu)}% CPU` : 'resting'}${j.procs > 1 ? ` · ${j.procs} processes` : ''}</em></span><span class="tm">${dur(j.secs)}</span></button>
        <div class="jd"><pre class="cmd">$ ${esc(j.cmd)}</pre>${body}</div></div>`;
    }).join('');
    const html = head + `<div class="jl" ${nowList && n ? '' : 'hidden'}>${rows}</div>`;
    if (nowEl.dataset.html === html) return;
    const keep = {}; nowEl.querySelectorAll('.jr').forEach((r) => { const l = $('pre.lg', r); if (l) keep[r.dataset.p] = l.scrollTop + l.clientHeight >= l.scrollHeight - 12 ? -1 : l.scrollTop; });
    const ls = ($('.jl', nowEl) || {}).scrollTop || 0;
    nowEl.dataset.html = html; nowEl.innerHTML = html;
    const jl = $('.jl', nowEl); if (jl) jl.scrollTop = ls;
    nowEl.querySelectorAll('.jr').forEach((r) => { const l = $('pre.lg', r); if (l) l.scrollTop = keep[r.dataset.p] === undefined || keep[r.dataset.p] === -1 ? l.scrollHeight : keep[r.dataset.p]; }); // a log follows its end unless you scrolled up
  }
  nowEl.addEventListener('click', (e) => {
    if (e.target.closest('.nh')) { nowList = !nowList; nowEl.dataset.html = ''; paintNow(); nowAt = 0; return; }
    const tb = e.target.closest('.tabs button');
    if (tb) { nowTab.set(Number(tb.closest('.jr').dataset.p), tb.dataset.t); nowEl.dataset.html = ''; paintNow(); return; }
    const r = e.target.closest('.jr > button'); if (!r) return;
    const p = Number(r.parentNode.dataset.p); if (nowOpen.has(p)) nowOpen.delete(p); else nowOpen.add(p);
    nowEl.dataset.html = ''; paintNow(); nowAt = 0;
    const row = nowEl.querySelector(`.jr[data-p="${p}"]`); if (row && nowOpen.has(p)) row.scrollIntoView({ block: 'nearest' }); // the log you opened in view
  });
  async function nowTick() {
    if (!open || !target || wk || !who || document.hidden || nowBusy || nowErr >= 3) { if (who && who !== nowWho) nowErr = 0; paintNow(); return; }
    if (who !== nowWho) { nowWho = who; nowData = null; nowOpen.clear(); nowTab.clear(); nowList = false; nowAt = 0; nowErr = 0; }
    if (Date.now() - nowAt < (nowList ? 2000 : 4000)) { paintNow(); return; }
    nowBusy = true; nowAt = Date.now();
    try { const d = await api(`/api/jobs?name=${encodeURIComponent(who)}`); if (d && d.name === who) { nowData = d; nowErr = 0; } }
    catch { nowErr++; nowData = null; } // three in a row (not on this floor, an older server): stop asking until the next person
    finally { nowBusy = false; }
    paintNow();
  }
  setInterval(nowTick, 1000);
  const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, innerHeight * 0.4)}px`; };
  const freeMenu = (label) => /type something|tell (Claude|Codex)|what to do differently|chat about this/i.test(label);
  const menuChoice = (menu, text) => menu && /^[1-9]$/.test(text) ? menu.options.find((x) => x.startsWith(`${text}. `)) : null;
  // A multiple choice question: each number ticks or unticks one box, and Enter (in the terminal) confirms.
  const BOX = /^(\d\.\s+)(\[[ xX✓✔]\]|[☐☑◻◼□▣])\s*/;
  const isMulti = (m) => !!m && m.options.some((o) => BOX.test(o));
  const ticked = (o) => { const b = BOX.exec(o); return !!b && !/\[ \]|[☐◻□]/.test(b[2]); };
  const whole = () => { const a = (office().agents ? office().agents() : []).find((x) => x.herdrName === target); return !!(a && a.worker); }; // a worker of a jobs floor is called by its job's label, whole
  const firstName = () => (whole() ? nm.textContent : (nm.textContent || '').split(' ')[0]) || target || '';
  // The box under the chat says where the text goes: to them, or with the menu's "type something" option.
  function composeHint() {
    const m = currentMenu, free = m && m.options.find(freeMenu), n = firstName();
    ta.placeholder = !m ? (n ? `Mensaje para ${n}` : 'Mensaje') : free ? 'Escribe tu respuesta…' : 'Elige una opción arriba';
  }
  function fail(msg) { // an error that points at Live screen comes with the button that opens it
    err.textContent = msg;
    if (/live screen/i.test(msg) && target && office().agents) { const b = document.createElement('button'); b.type = 'button'; b.dataset.live = ''; b.textContent = 'Abrir Live screen'; err.append(b); }
  }
  // A menu answered here stays hidden for 10 s (here and in For you), so a poll that started before the answer
  // cannot paint it again; the next question, if the agent asks one right away, comes as a new card.
  const hidden = new Map(), menuHidden = (id) => (hidden.get(id) || 0) > Date.now() || !!(office().menus && office().menus.hidden && office().menus.hidden(id));
  let menuBusy = false, nextNote = { id: '', text: '', until: 0 };
  const armAt = new Map(); // the follow-up card takes no tap for its first 1.5 s (a second tap meant for the answered one)
  const arming = (id) => (armAt.has(id) ? Math.max(0, 1500 - (Date.now() - armAt.get(id))) : 0);
  function paintMenu(m) {
    if (m && menuHidden(m.id)) m = null;
    currentMenu = m; composeHint();
    const old = $('[data-menu-card]', log);
    if (!m) { if (old) old.remove(); return; }
    const sig = JSON.stringify(m);
    if (old && old.dataset.sig === sig) return;
    if (old) old.remove();
    const multi = isMulti(m), free = m.options.find(freeMenu);
    const card = document.createElement('div'); card.className = `menu-card${multi ? ' multi' : ''}`; card.dataset.menuCard = ''; card.dataset.sig = sig;
    const ctx = m.context || [];
    const note = nextNote.id === m.id && nextNote.until > Date.now() ? nextNote.text : '';
    if (note && !armAt.has(m.id)) { armAt.set(m.id, Date.now()); if (armAt.size > 100) armAt.delete(armAt.keys().next().value); }
    const arm = arming(m.id);
    card.innerHTML = `${note ? `<span class="new">${esc(note)}</span>` : ''}<div class="q">${esc(m.title || m.question)}</div>${m.title && m.title !== m.question ? `<div class="mq">${esc(m.question)}</div>` : ''}`
      + (ctx.length ? `<pre>${esc(ctx.slice(0, 6).join('\n'))}${ctx.length > 6 ? `\n… ${ctx.length - 6} líneas más en Live screen` : ''}</pre>` : '') // as written, never as a Run button
      + (m.expires ? `<div class="hint">${esc(m.expires)}</div>` : '')
      + `<div class="acts${arm ? ' arming' : ''}" role="group" aria-label="${esc(m.title || m.question)}"${arm ? ` style="animation-duration:${arm}ms"` : ''}>${m.options.map((o) => `<button type="button" data-menu-answer="${esc(o)}"${multi && BOX.test(o) ? ` class="${ticked(o) ? 'on' : ''}" aria-pressed="${ticked(o)}"` : ''}>${esc(multi ? o.replace(BOX, (_, n, b) => `${n}${ticked(`${n}${b}`) ? '☑' : '☐'} `) : o)}</button>`).join('')}</div>`
      + (m.stop ? '<div class="hint">Nothing is waiting in their terminal: these buttons do not press keys. Carry on types a message to them; Move restarts them on that runtime.</div>' : '')
      + (multi ? '<div class="hint">Varias respuestas: cada toque marca o desmarca una casilla. Para confirmar, pulsa Enter en Live screen.</div>' : free ? `<div class="hint">O escribe abajo: tu texto se envía con «${esc(free)}».</div>` : '')
      + (target ? '<button type="button" class="mlive" data-live>Live screen ›</button>' : '');
    log.append(card);
  }
  async function answerMenu(label) {
    const m = currentMenu, free = freeMenu(label), message = free ? ta.value.trim() : '';
    if (!m || !who || menuBusy) return; // pressed once: a second tap never presses again
    if (free && !message) { err.textContent = `Escribe tu respuesta abajo y pulsa Enviar: irá con «${label}».`; ta.focus(); return; } // the option alone would leave them in an empty text box
    const multi = isMulti(m), first = firstName() || who;
    menuBusy = true; const card = $('[data-menu-card]', log); if (card) card.classList.add('busy');
    try {
      const r = await api('/api/requests/answer', { id: `menu:${who}`, text: label, menuId: m.id, terminalId: m.terminalId, via: 'chat', ...(message ? { message } : {}) });
      hidden.set(m.id, Date.now() + 10000); if (office().menus && office().menus.hide) office().menus.hide(m.id);
      const n = r && r.next, toggle = multi && n && isMulti(n);
      if (message && r && r.sent === false) fail(`Se eligió «${label}», pero el texto no se envió: ${first} ya pregunta otra cosa. Sigue en el cuadro de abajo.`);
      else { if (message) { ta.value = ''; drafts.delete(target); grow(); } err.textContent = ''; }
      paintMenu(null);
      if (!toggle) add({ role: 'menu', text: `✓ ${label} · ${m.title || m.question}` });
      if (office().toast) office().toast(`<i class="dot" style="background:#4ade80"></i><span>${toggle ? (ticked(label) ? 'Desmarcado para' : 'Marcado para') : 'Enviado a'} <b>${esc(first)}</b>: ${esc(toggle ? label.replace(BOX, '$1') : label)}${message && r.sent ? ` · «${esc(message.length > 60 ? `${message.slice(0, 59)}…` : message)}»` : ''}</span>`, 'ok', 5000);
      if (n && office().menus && office().menus.next) office().menus.next(n.menuId, toggle); // the page does not announce it again
      if (n) { nextNote = { id: n.menuId, text: toggle ? '' : `Contestado. Ahora ${n.name || first} pregunta…`, until: Date.now() + 20000 }; paintMenu({ id: n.menuId, terminalId: n.terminalId, question: n.question, title: n.title, context: n.context, options: n.options }); }
      log.scrollTop = log.scrollHeight;
    } catch (e) {
      if (/no longer on the screen/i.test(e.message || '')) { hidden.set(m.id, Date.now() + 10000); paintMenu(null); }
      fail(e.message || 'No se pudo contestar.');
    } finally { menuBusy = false; const c = $('[data-menu-card]', log); if (c) c.classList.remove('busy'); }
  }
  async function send() {
    const text = ta.value.trim(); if (!text || !who) return;
    if (currentMenu) { // they wait on a question in the terminal: a number picks an option, other text goes with the free one
      const choice = menuChoice(currentMenu, text), free = currentMenu.options.find(freeMenu);
      if (choice) { ta.value = ''; grow(); return answerMenu(choice); } // the free option's number asks for the text next
      if (free) return answerMenu(free);
      // no option takes words: the message is kept (server: outbox) and typed in once the question is answered
    }
    ta.value = ''; drafts.delete(target); grow(); err.textContent = '';
    const el = document.createElement('div'); el.className = 'm you wait'; el.innerHTML = shots(esc(text)); log.append(el); log.scrollTop = log.scrollHeight;
    const p = { k: text.slice(0, 60), el, t: Date.now() }; pending.push(p);
    try {
      const r = await api('/api/chat/send', { text, name: target }); el.classList.remove('wait');
      if (r && r.queued) { el.classList.add('queued'); el.title = 'Guardado: le llegará en cuanto contestes la pregunta del terminal'; if (office().toast) office().toast(`<i class="dot blocked"></i><span>Guardado. <b>${esc(firstName() || target)}</b> espera una respuesta en el terminal: lo recibirá en cuanto la contestes.</span>`, '', 9000); }
    }
    catch (e) { el.remove(); pending = pending.filter((x) => x !== p); ta.value = text; grow(); fail(`Not sent: ${e.message || 'try again'}`); }
  }
  $('form', box).addEventListener('submit', (e) => { e.preventDefault(); send(); });
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !PHONE && !e.isComposing) { e.preventDefault(); send(); } });
  $('.x', box).onclick = close; $('.back', box).onclick = () => (sec ? section('') : close()); // from a section, back is back to the messages
  $('.dots', box).onclick = () => menu.classList.toggle('on');
  menu.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) section(b.dataset.tab); };
  need.onclick = () => section('overview');
  artsB.onclick = () => section(sec === 'artifacts' ? '' : 'artifacts');

  // ---------------------------------------------------------------- artifacts: the pages people publish with `team-artifact`
  const mineOf = (name) => arts.filter((x) => x.owner === name);
  const when = (t) => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  // ---------------------------------------------------------------- harness: what they run on, and changing it (Setup)
  // The chip by the name says the CLI, the model and the reasoning level the session last used (read from its own log by
  // the office, so a /model typed in the terminal shows too). Setup lists the runtimes their floor offers (team-start
  // --info) and saves a change with team-start: their entry keeps it, and they start again on it.
  const MARKS = {
    claude: '<svg class="hxm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#d97757"/><path d="M12 4.5v15M4.5 12h15M6.7 6.7l10.6 10.6M17.3 6.7 6.7 17.3" stroke="#fff" stroke-width="2.1" stroke-linecap="round"/></svg>',
    codex: '<svg class="hxm" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#0b0b0f" stroke="#fff" stroke-opacity=".35"/><path d="m6.5 8.5 3.5 3.5-3.5 3.5M12 16h5.5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    opencode: '<svg class="hxm" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#211e1e"/><rect x="7" y="6" width="10" height="12" fill="none" stroke="#f1ecec" stroke-width="2"/><rect x="9" y="10" width="6" height="6" fill="#6e6a6a"/></svg>',
    pi: '<svg class="hxm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#7c5cff"/><path d="M6.5 8.5h11M9.5 8.5v9M14.5 8.5v7.2c0 1 .6 1.6 1.7 1.3" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/></svg>',
    agy: '<svg class="hxm" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#fff"/><path d="M5.5 18.5 12 5l6.5 13.5" stroke="#3b82f6" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.6 13.5h6.8" stroke="#ea4335" stroke-width="2.2" stroke-linecap="round"/></svg>',
    hermes: '<svg class="hxm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#c9a227"/><path d="M12 5v14M8 9c2-2.5 6-2.5 8 0M7.5 6.5 4.5 5M16.5 6.5l3-1.5" stroke="#1b1606" stroke-width="2" fill="none" stroke-linecap="round"/></svg>',
  };
  const CLI_NAME = { claude: 'Claude Code', codex: 'Codex', opencode: 'opencode', pi: 'pi', hermes: 'Hermes', agy: 'Antigravity' };
  const markOf = (cli) => MARKS[cli] || `<svg class="hxm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#3b4256"/><text x="12" y="16.5" text-anchor="middle" font-size="13" font-weight="700" fill="#fff" font-family="system-ui">${esc(String(cli || '?').slice(0, 1).toUpperCase())}</text></svg>`;
  const modelName = (m) => { // claude-opus-5-5 -> Opus 5.5, gpt-6.2-sol -> GPT-6.2-Sol, anthropic/x -> x
    m = String(m || '').split('/').pop().replace(/\[[^\]]*\]$/, '');
    const c = /^claude-([a-z]+)-(\d+)(?:-(\d+))?(?:-\d{8})?$/.exec(m); if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ''}`;
    if (/^(opus|sonnet|haiku|fable)$/.test(m)) return m[0].toUpperCase() + m.slice(1);
    return m.split('-').map((x) => (/^gpt$/i.test(x) ? 'GPT' : /^deepseek$/i.test(x) ? 'DeepSeek' : /^[a-z]/.test(x) && x.length > 2 ? x[0].toUpperCase() + x.slice(1) : x)).join('-');
  };
  const hxBtn = $('.hx', box), setupEl = $('.setup', box);
  setupEl.innerHTML = '<div class="hxs"></div><div class="lks"></div>'; const hxEl = setupEl.firstChild, lkEl = setupEl.lastChild; // the harness, then the name and look
  let lkInfo = null, lkPick = null, lkName = '', lkBase = '', lkMsg = '', lkBad = false, lkBusy = false;
  let lkShOf = '', lkSh = null; // people or computers (shape.mjs): { floor, own } for the person whose Setup is open; null where the floor has no such choice
  let harness = null, setupInfo = null, setupPick = null, setupBase = '', setupState = '', setupMsg = '', setupBad = false;
  function paintHarness(h) {
    if (wk) return; // a helper's log: the chip stays the person's
    harness = h && h.cli ? h : null;
    const html = harness ? `${markOf(harness.cli)}<span>${harness.model ? `<b>${esc(modelName(harness.model))}</b>` : esc(CLI_NAME[harness.cli] || harness.cli)}${harness.effort ? ` · ${esc(harness.effort)}` : ''}</span>` : '';
    if (hxBtn.dataset.html !== html) { hxBtn.dataset.html = html; hxBtn.innerHTML = html; }
    hxBtn.classList.toggle('on', !!harness && !!target);
    hxBtn.title = harness ? `${CLI_NAME[harness.cli] || harness.cli}${harness.model ? ` · ${harness.model}` : ''}${harness.effort ? ` · reasoning ${harness.effort}` : ''} (tap to change)` : '';
    if (sec === 'setup') paintSetup();
  }
  hxBtn.onclick = () => { if (target) section(sec === 'setup' ? '' : 'setup'); };
  async function loadSetup() {
    const name = target; if (!name) return;
    if (!setupInfo) { setupMsg = ''; setupBad = false; paintSetup(); }
    let r; try { r = await api(`/api/chat/harness?name=${encodeURIComponent(name)}`); } catch (e) { r = { error: e.message }; }
    if (name !== target) return;
    if (r && r.runtimes) { setupInfo = r; if (!setupPick || setupState === 'done') { setupPick = pickOf(r, r.runtime); setupBase = JSON.stringify(setupPick); } }
    else { setupMsg = (r && r.error) || 'Could not read their setup'; setupBad = true; }
    paintSetup();
  }
  const pickOf = (info, key) => { // what is saved for that runtime; on the one they run now, what the session uses fills the gaps (a restart keeps it)
    const rt = info.runtimes.find((x) => x.key === key) || info.runtimes[0]; if (!rt) return null;
    const now = key === info.runtime && harness && harness.cli === rt.cli ? harness : {};
    const efforts = (rt.effortsBy && rt.effortsBy[rt.model || now.model]) || rt.efforts || [];
    return { key: rt.key, model: rt.model || (rt.takesModel && now.model) || '', effort: rt.effort || (rt.takesEffort && efforts.includes(now.effort) && now.effort) || '' };
  };
  const sameModel = (a, b) => { // claude-opus-5-5 = opus, anthropic/x = x, a date or [1m] suffix ignored
    const n = (m) => String(m || '').split('/').pop().replace(/\[[^\]]*\]$/, '').trim().toLowerCase().replace(/-\d{8}$/, '');
    a = n(a); b = n(b); const al = (x, y) => /^(opus|sonnet|haiku|fable)$/.test(x) && y.startsWith(`claude-${x}-`);
    return a === b || al(a, b) || al(b, a);
  };
  const offRunning = (i, p) => { // that choice is not what the session runs now (only what is known on both sides counts)
    if (!i || !i.running || !harness || !p) return false; const rt = i.runtimes.find((x) => x.key === p.key); if (!rt) return false;
    if (rt.cli !== harness.cli) return true;
    if (p.model && harness.model && !sameModel(p.model, harness.model)) return true;
    return !!(p.effort && harness.effort && p.effort !== harness.effort);
  };
  const hxLabel = (cli, model, effort) => `${model ? modelName(model) : CLI_NAME[cli] || cli}${effort ? ` (${effort})` : ''}`;
  function paintSetup() {
    if (sec !== 'setup') return;
    const i = setupInfo, nm2 = nm.textContent || target;
    const cur = harness ? `<div class="cur">${markOf(harness.cli)}<span><b>${esc(CLI_NAME[harness.cli] || harness.cli)}${harness.model ? ` · ${esc(modelName(harness.model))}` : ''}</b><small>${harness.model ? esc(harness.model) : 'model not known yet'}${harness.effort ? ` · reasoning ${esc(harness.effort)}` : ''} · what the session is using now</small></span></div>` : '';
    if (!i) { hxEl.innerHTML = `${cur}<div class="msg${setupBad ? ' bad' : ''}">${esc(setupMsg || 'Loading…')}</div>`; return; }
    const p = setupPick || pickOf(i, i.runtime), rt = i.runtimes.find((x) => x.key === p.key) || i.runtimes[0];
    const efforts = (rt.effortsBy && p.model && rt.effortsBy[p.model]) ? rt.effortsBy[p.model] : rt.efforts; // a known model's own levels, even none
    const same = JSON.stringify(p) === setupBase, saved = setupBase ? JSON.parse(setupBase) : null, drift = offRunning(i, saved), moved = offRunning(i, p); // saved and running can differ (a wrong start): restarting onto what is saved is a change
    const savedRt = saved && i.runtimes.find((x) => x.key === saved.key);
    const driftNote = drift && savedRt ? `<div class="note hxd">Saved: ${esc(hxLabel(savedRt.cli, saved.model, saved.effort))} · running: ${esc(hxLabel(harness.cli, harness.model, harness.effort))} — Save and restart to switch</div>` : '';
    const rts = i.runtimes.map((x) => `<button type="button" data-rt="${esc(x.key)}" class="${x.key === p.key ? 'on' : ''}" title="${esc(x.notes || '')}">${markOf(x.cli)}<span>${esc(x.key)}<small>${esc(CLI_NAME[x.cli] || x.cli)}${x.key === i.runtime ? ' · now' : ''}</small></span></button>`).join('');
    const model = rt.takesModel ? `<label>Model<input data-model list="hx-models" value="${esc(p.model)}" placeholder="${esc(rt.cli === 'opencode' ? 'provider/model (empty: its default)' : 'empty: the CLI’s default')}" autocomplete="off" spellcheck="false"><datalist id="hx-models">${(rt.models || []).map((m) => `<option value="${esc(m)}">${esc(modelName(m))}</option>`).join('')}</datalist></label>` : '<div class="note">This runtime takes no model on its command line.</div>';
    const level = rt.takesEffort && !efforts.length ? `<div class="note">${esc(modelName(p.model))} takes no reasoning level.</div>` : rt.takesEffort ? `<label>Reasoning level<div class="lv"><button type="button" data-ef="" class="${p.effort ? '' : 'on'}">Default</button>${efforts.map((e) => `<button type="button" data-ef="${esc(e)}" class="${p.effort === e ? 'on' : ''}">${esc(e)}</button>`).join('')}</div></label>`
      : `<div class="note">${esc(CLI_NAME[rt.cli] || rt.cli)} sets its reasoning level in its own settings${rt.cli === 'hermes' ? ' (hermes config set agent.reasoning_effort …)' : ''}, not per person.</div>`;
    const running = i.running;
    const acts = setupState === 'ask'
      ? `<div class="ask">This ends ${esc(nm2)}’s session and starts a new one on <b>${esc(p.key)}</b>${p.model ? ` with ${esc(modelName(p.model))}` : ''}${p.effort ? ` (${esc(p.effort)})` : ''}. Their background jobs, helpers and monitors stop with it${rt.cli === 'claude' ? '; Claude picks up their last conversation' : '; it is a new conversation with their instructions'}. Ask them for a handover first if they are mid-task.</div><button type="button" class="yes" data-go>Restart ${esc(nm2)}</button><button type="button" data-cancel>Cancel</button>`
      : setupState === 'busy' ? `<button type="button" class="pri" disabled>Working…</button>`
      : `<button type="button" class="pri" data-apply ${running && same && !moved ? 'disabled' : ''}>${running ? 'Save and restart' : 'Save and start'}</button><button type="button" data-save ${same ? 'disabled' : ''}>Save for next start</button>`;
    hxEl.innerHTML = `${cur}<h4>Harness</h4><div class="rts">${rts}</div>${model}${level}${driftNote}<div class="acts">${acts}</div>${setupMsg ? `<div class="msg${setupBad ? ' bad' : ''}">${esc(setupMsg)}</div>` : ''}`;
  }
  async function applySetup(restart) {
    const p = setupPick, name = target; if (!p || !name) return;
    setupState = 'busy'; setupMsg = restart ? 'Ending their session and starting the new one (up to a minute)…' : ''; setupBad = false; paintSetup();
    let r; try { r = await api('/api/chat/harness', { name, runtime: p.key, model: p.model, effort: p.effort, restart }); } catch (e) { r = { error: e.message }; }
    if (name !== target) return;
    setupState = r && r.ok ? 'done' : ''; setupBad = !(r && r.ok);
    setupMsg = r && r.ok ? (restart ? `${r.said || 'Started.'}` : 'Saved: they start on it next time.') : (r && r.error) || 'It did not work';
    if (r && r.ok && restart) { file = ''; pos = 0; } // a new session: the chat reads it from the start
    await loadSetup();
  }
  setupEl.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t || !setupInfo) return;
    const p = setupPick || (setupPick = pickOf(setupInfo, setupInfo.runtime));
    if (t.dataset.rt !== undefined) { setupPick = pickOf(setupInfo, t.dataset.rt); if (!setupBase) setupBase = JSON.stringify(pickOf(setupInfo, setupInfo.runtime)); setupState = ''; setupMsg = ''; }
    else if (t.dataset.ef !== undefined) { p.effort = t.dataset.ef; setupState = ''; }
    else if (t.hasAttribute('data-apply')) { if (setupInfo.running) setupState = 'ask'; else return applySetup(true); }
    else if (t.hasAttribute('data-go')) return applySetup(true);
    else if (t.hasAttribute('data-save')) return applySetup(false);
    else if (t.hasAttribute('data-cancel')) setupState = '';
    else return;
    paintSetup();
  });
  setupEl.addEventListener('change', (e) => { // a model typed or picked: the levels follow it (Codex lists them per model)
    if (!e.target.matches('[data-model]') || !setupPick) return;
    setupPick.model = e.target.value.trim(); setupState = '';
    const rt = setupInfo.runtimes.find((x) => x.key === setupPick.key), ok = rt && rt.effortsBy && rt.effortsBy[setupPick.model];
    if (ok && setupPick.effort && !ok.includes(setupPick.effort)) setupPick.effort = '';
    paintSetup();
  });
  setupEl.addEventListener('input', (e) => { if (e.target.matches('[data-model]') && setupPick) { setupPick.model = e.target.value.trim(); const same = JSON.stringify(setupPick) === setupBase, b = $('[data-save]', setupEl); if (b) b.disabled = same; const a = $('[data-apply]', setupEl); if (a) a.disabled = !!setupInfo.running && same && !offRunning(setupInfo, setupPick); } });

  // ---------------------------------------------------------------- name and look (Setup, under the harness)
  // Their entry in the floor's team.json: `name` (the room and this chat), `color` (shirt, chair and desk) and `look`
  // (skin, hair, hair style, glasses; without one the room picks a look from their name). /api/chat/look reads and saves it.
  const LK = {
    color: ['#e11d48', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#16a34a', '#14b8a6', '#06b6d4', '#2563eb', '#6366f1', '#8b5cf6', '#ec4899'],
    skin: ['#f5d6bc', '#f0c7a4', '#e8b894', '#d9a47c', '#c68a5e', '#a86b45', '#8d5a3b', '#6b4229'],
    hair: ['#0e0e10', '#2a1c14', '#3b2416', '#5a3320', '#a3482a', '#c9a15a', '#e6d5b0', '#9aa0a8', '#eeeeee'],
    style: [['short', 'Short'], ['long', 'Long'], ['bun', 'Bun'], ['fringe', 'Fringe']],
  };
  const lkSig = (p) => JSON.stringify([p.color, p.skin, p.hair, p.style, p.glasses]);
  const lkRoom = (name) => { // the look the room built for them, leaving out a saved one
    const a = (office().agents ? office().agents() : []).find((x) => x.herdrName === name), w = office().world;
    return (a && w && w.lookOf && w.lookOf(a.slug, true)) || { skin: '#e8b894', hair: '#2a1c14', style: 'short', glasses: false };
  };
  const lkFrom = (r) => { const l = r.look || lkRoom(target); return { color: String(r.color || '#888888').toLowerCase(), skin: String(l.skin).toLowerCase(), hair: String(l.hair).toLowerCase(), style: l.style, glasses: !!l.glasses }; };
  async function loadLook() {
    const name = target; if (!name || lkBusy) return;
    if (lkShOf !== name) { lkSh = null; lkShOf = name; } // someone else's choice is not shown while theirs is read
    let r; try { r = await api(`/api/chat/look?name=${encodeURIComponent(name)}`); } catch (e) { r = { error: e.message }; }
    if (name !== target) return;
    if (r && typeof r.name === 'string') { lkInfo = r; lkPick = lkFrom(r); lkBase = lkSig(lkPick); lkName = r.name; }
    else { lkInfo = null; lkMsg = (r && r.error) || 'Could not read their name and look'; lkBad = true; }
    paintLook();
    let sh = null; try { sh = await api('/api/shape'); } catch { /* this office draws people only */ }
    if (name !== target) return;
    const me = sh && Array.isArray(sh.people) ? sh.people.find((x) => x.herdrName === name) : null;
    lkSh = me ? { floor: sh.shape === 'computer' ? 'computer' : 'person', own: me.shape || '' } : null;
    paintLook();
  }
  // Drawn as a computer, a person's skin, hair and glasses say nothing: the Setup then shows what a computer has (its
  // name and its colour) and keeps the rest saved for when they are a person again.
  const lkComp = () => !!lkSh && (lkSh.own || lkSh.floor) === 'computer';
  const lkPc = (p) => `<svg class="lkp" viewBox="0 0 64 64" aria-hidden="true"><rect x="9" y="10" width="46" height="32" rx="4" fill="${p.color}"/><rect x="13" y="14" width="38" height="24" rx="2" fill="#1a1c26"/><path d="M18 20h20M18 25h28M18 30h14" stroke="${p.color}" stroke-width="2.2" stroke-linecap="round" opacity=".85"/><path d="M28 42h8l2 9H26Z" fill="${p.color}"/><rect x="18" y="51" width="28" height="4" rx="2" fill="${p.color}"/></svg>`;
  async function saveShape(v) {
    const name = target; if (!name || lkBusy || !lkSh || lkSh.own === v) return;
    lkBusy = true; lkMsg = ''; lkBad = false; paintLook();
    let r; try { r = await api('/api/shape', { name, shape: v }); } catch (e) { r = { error: e.message }; }
    lkBusy = false; if (name !== target) return;
    const me = r && Array.isArray(r.people) ? r.people.find((x) => x.herdrName === name) : null;
    if (me) { lkSh = { floor: r.shape === 'computer' ? 'computer' : 'person', own: me.shape || '' }; lkMsg = 'Saved. It shows in the room in a moment.'; } else { lkMsg = (r && r.error) || 'It did not save'; lkBad = true; }
    paintLook();
  }
  const lkSvg = (p) => { // a small drawing of them, as the room would (colours, hair style, glasses)
    const hr = `fill="${p.hair}"`, back = p.style === 'long' ? `<path d="M16 30C16 13 48 13 48 30L49 51C43 53 21 53 15 51Z" ${hr}/>` : '';
    const top = { bun: `<circle cx="32" cy="10.5" r="6" ${hr}/>`, fringe: '' }[p.style] || '';
    const front = p.style === 'fringe' ? `<path d="M18 25C24 17 40 16 47 25L45 28C38 22 27 22 19 28Z" ${hr}/>` : '';
    const specs = p.glasses ? '<g fill="none" stroke="#1a1c26" stroke-width="1.6"><circle cx="26.5" cy="30" r="4"/><circle cx="37.5" cy="30" r="4"/><path d="M30.5 30h3"/></g>' : '';
    return `<svg class="lkp" viewBox="0 0 64 64" aria-hidden="true"><path d="M11 64C11 51 19 45 32 45C45 45 53 51 53 64Z" fill="${p.color}"/>${back}${top}<circle cx="32" cy="29" r="15" fill="${p.skin}"/><path d="M16.8 28C16 11 48 11 47.2 28C42 19.5 22 19.5 16.8 28Z" ${hr}/>${front}<circle cx="26.5" cy="30.5" r="1.5" fill="#1a1c26"/><circle cx="37.5" cy="30.5" r="1.5" fill="#1a1c26"/>${specs}</svg>`;
  };
  function paintLook() {
    if (sec !== 'setup') return;
    if (!lkInfo) { lkEl.innerHTML = lkMsg ? `<div class="msg${lkBad ? ' bad' : ''}">${esc(lkMsg)}</div>` : ''; return; }
    if (lkInfo.worker) { // a worker of a jobs floor: no name or look of its own
      lkEl.innerHTML = `<h4>Name and look</h4><div class="note">${esc(lkInfo.name || nm.textContent || target)} is a worker started for one job: it is called by the job’s label and drawn as the floor is set (people or computers, in the Theme menu). There is nothing to set here.</div>`;
      return;
    }
    if (lkInfo.temp) { // a temp wears the look of the person it copies and keeps its hired name: edited on that person
      const of = lkInfo.ofName || lkInfo.of || 'the person they copy';
      lkEl.innerHTML = `<h4>Name and look</h4><div class="note">${esc(nm.textContent || target)} is a temp: they look like ${esc(of)}, the person they copy, and keep the name they were hired with. Change the look on ${esc(of)}.</div>${lkInfo.of ? `<div class="acts"><button type="button" data-lk-of="${esc(lkInfo.of)}">Open ${esc(of)}</button></div>` : ''}`;
      return;
    }
    const p = lkPick;
    const sw = (k) => [...new Set([...LK[k], p[k]])].map((c) => `<button type="button" class="${c === p[k] ? 'on' : ''}" data-lk="${k}" data-v="${esc(c)}" style="background:${esc(c)}" title="${esc(c)}" aria-label="${k} ${esc(c)}"></button>`).join('');
    const chips = (k, list) => list.map(([v, l]) => `<button type="button" class="${String(p[k]) === v ? 'on' : ''}" data-lk="${k}" data-v="${v}">${l}</button>`).join('');
    const same = lkSig(p) === lkBase, sameName = lkName.trim() === lkInfo.name, comp = lkComp();
    const as = lkSh ? `<div class="lkr"><span>Drawn as</span><div class="lv">${[['', `As the floor (${lkSh.floor === 'computer' ? 'computers' : 'people'})`], ['person', 'Person'], ['computer', 'Computer']].map(([v, l]) => `<button type="button" class="${lkSh.own === v ? 'on' : ''}" data-lk-shape="${v}" ${lkBusy ? 'disabled' : ''}>${l}</button>`).join('')}</div></div>` : '';
    const body = comp ? '' : `
        <div class="lkr"><span>Skin</span><div class="sws">${sw('skin')}</div></div>
        <div class="lkr"><span>Hair</span><div class="sws">${sw('hair')}</div></div>
        <div class="lkr"><span>Style</span><div class="lv">${chips('style', LK.style)}</div></div>
        <div class="lkr"><span>Glasses</span><div class="lv">${chips('glasses', [['false', 'No'], ['true', 'Yes']])}</div></div>`;
    lkEl.innerHTML = `<h4>Name and look</h4>
      <div class="lkn"><label>Name<input data-lk-name value="${esc(lkName)}" maxlength="60" autocomplete="off" spellcheck="false"></label><div class="acts"><button type="button" data-lk-savename ${sameName || lkBusy ? 'disabled' : ''}>Save</button></div></div>
      <div class="lkb">${comp ? lkPc(p) : lkSvg(p)}<div class="lkc">${as}
        <div class="lkr"><span>Colour</span><div class="sws">${sw('color')}</div></div>${body}
        ${comp ? '<div class="note">A computer has a name and a colour. Skin, hair and glasses stay saved for when it is drawn as a person.</div>' : ''}
        <div class="acts"><button type="button" class="pri" data-lk-save ${same || lkBusy ? 'disabled' : ''}>${lkBusy ? 'Saving…' : comp ? 'Save colour' : 'Save look'}</button>${(lkInfo.look || lkInfo.colorDefault) && !lkBusy ? '<button type="button" data-lk-reset>Default look</button>' : ''}</div>
      </div></div>
      ${lkMsg ? `<div class="msg${lkBad ? ' bad' : ''}">${esc(lkMsg)}</div>` : ''}`;
  }
  async function saveLook(set, said) {
    const name = target; if (!name || lkBusy) return;
    lkBusy = true; lkMsg = ''; lkBad = false; paintLook();
    let r; try { r = await api('/api/chat/look', { name, set }); } catch (e) { r = { error: e.message }; }
    lkBusy = false;
    if (name !== target) return;
    if (r && r.ok) {
      const was = lkPick, keep = lkName; lkInfo = { ...lkInfo, ...r.person }; lkPick = lkFrom(lkInfo); lkBase = lkSig(lkPick);
      if (!('look' in set) && !('color' in set) && was) lkPick = was; // a name saved: picks not saved yet stay picked
      lkName = 'name' in set ? lkInfo.name : keep;
      if (set.name) { nm.textContent = lkInfo.name.split(' ')[0]; av.textContent = lkInfo.name.slice(0, 1); }
      if (('color' in set || 'look' in set) && lkInfo.color) av.style.background = lkInfo.color; // a new colour, or the first one back
      lkMsg = said; lkBad = false;
    } else { lkMsg = (r && r.error) || 'It did not save'; lkBad = true; }
    paintLook();
  }
  addEventListener('office:shape', () => { if (sec === 'setup' && target && !lkBusy) loadLook(); }); // the floor's or their own shape changed elsewhere: show the fields that fit it
  lkEl.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t || !lkPick || lkBusy) return;
    if (t.dataset.lkShape !== undefined) return saveShape(t.dataset.lkShape);
    if (t.dataset.lk) { const k = t.dataset.lk; lkPick = { ...lkPick, [k]: k === 'glasses' ? t.dataset.v === 'true' : t.dataset.v }; lkMsg = ''; paintLook(); }
    else if (t.hasAttribute('data-lk-savename')) saveLook({ name: lkName.trim() }, 'Saved. Their instructions still call them by the old name: People edits those.');
    else if (t.hasAttribute('data-lk-save')) { const p = lkPick, set = lkComp() ? {} : { look: { skin: p.skin, hair: p.hair, style: p.style, glasses: p.glasses } }; if (p.color !== String(lkInfo.color || '').toLowerCase() || lkComp()) set.color = p.color; saveLook(set, 'Saved. It shows in the room in a moment.'); }
    else if (t.hasAttribute('data-lk-reset')) saveLook({ look: null }, 'Back to their default look and colour.');
  });
  lkEl.addEventListener('click', (e) => { const t = e.target.closest('[data-lk-of]'); if (!t) return; const o = office(), a = (o.agents ? o.agents() : []).find((x) => x.herdrName === t.dataset.lkOf); if (PHONE && a && o.select) o.select(a.slug); show(t.dataset.lkOf); section('setup'); }); // the person the temp copies, on their Setup
  lkEl.addEventListener('input', (e) => { if (!e.target.matches('[data-lk-name]') || !lkInfo) return; lkName = e.target.value; const b = $('[data-lk-savename]', lkEl); if (b) b.disabled = lkBusy || !lkName.trim() || lkName.trim() === lkInfo.name; });
  lkEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-lk-name]')) { e.preventDefault(); const b = $('[data-lk-savename]', lkEl); if (b && !b.disabled) b.click(); } });

  // ---------------------------------------------------------------- skills: what their harness loads (team-skills)
  // The Skills tab lists them, each Active or Off, with its summary and its folder. A "/" in the box offers the active
  // ones and puts in the text their own CLI calls one with (/name, $name, /skill:name...), so it arrives in its syntax.
  const skEl = $('.skl', box);
  skEl.innerHTML = '<h4>Skills <small></small></h4><input type="search" class="skq" placeholder="Search skills" aria-label="Search skills" autocomplete="off" enterkeyhint="search"><div class="note"></div><div class="skr"></div><div class="msg" role="status" aria-live="polite"></div>';
  const skHint = $('h4 small', skEl), skQ = $('.skq', skEl), skNote = $('.note', skEl), skRows = $('.skr', skEl), skMsgEl = $('.msg', skEl);
  const skCache = new Map(), skLoading = new Map(); // name -> { t, d }: the list, for the tab and for "/"
  let skFor = '', skErr = '', skOpen = new Set(), skPath = new Set(), skSum = new Map(), skBusy = new Set();
  const skFirst = () => firstName() || target;
  function skillsOf(name, fresh) {
    const c = skCache.get(name);
    if (c && !fresh && Date.now() - c.t < 60_000) return Promise.resolve(c.d);
    if (skLoading.has(name)) return skLoading.get(name);
    const p = api(`/api/chat/skills?name=${encodeURIComponent(name)}`).then((d) => {
      if (!d || !Array.isArray(d.skills)) throw new Error((d && d.error) || 'team-skills did not answer');
      skCache.set(name, { t: Date.now(), d }); return d;
    }).finally(() => skLoading.delete(name));
    skLoading.set(name, p); return p;
  }
  const skMsg = (t, bad) => { skMsgEl.textContent = t || ''; skMsgEl.classList.toggle('bad', !!bad); };
  async function loadSkills() {
    const name = target; if (!name) return;
    if (skFor !== name) { skFor = name; skQ.value = ''; skOpen = new Set(); skPath = new Set(); skSum = new Map(); skBusy = new Set(); skMsg(''); }
    skErr = ''; paintSkills();
    try { await skillsOf(name, true); } catch (e) { skErr = e.message || 'Could not read their skills'; }
    if (name === target) paintSkills();
  }
  function paintSkills() {
    if (sec !== 'skills') return;
    const c = skCache.get(target), d = c && c.d;
    if (!d) { skHint.textContent = ''; skNote.innerHTML = ''; skRows.innerHTML = `<div class="empty">${esc(skErr || 'Reading their skills…')}</div>`; return; }
    const all = d.skills || [], on = all.filter((x) => x.active).length;
    skHint.textContent = [CLI_NAME[d.cli] || d.cli || d.runtime || '', `${on} of ${all.length} active`].filter(Boolean).join(' · ');
    skNote.innerHTML = (d.applyOn === 'restart' ? `Switching one on or off applies at ${esc(skFirst())}'s next start${d.running ? ' (running now)' : ''}. <button type="button" data-sk-setup>Restart from Setup ›</button>` : 'Switching one on or off applies right away.')
      + `<br>Type / in the chat box to call an active one${d.invokeHint ? ` (${esc(d.invokeHint)})` : ''}.`;
    const q = skQ.value.trim().toLowerCase(), list = q ? all.filter((x) => `${x.name} ${x.description || ''} ${x.source || ''}`.toLowerCase().includes(q)) : all;
    const html = list.length ? list.map((x) => {
      const k = String(x.name), busy = skBusy.has(k), s = skSum.get(k), why = x.canToggle === false ? (x.why || 'This one cannot be switched here') : '';
      return `<div class="sk" data-sk="${esc(k)}"><div class="skt"><div class="skm"><b>${esc(k)}</b>${x.source ? `<span class="src">${esc(x.source)}</span>` : ''}<small title="${esc(x.description || '')}">${esc(x.description || '')}</small></div>`
        + `<button type="button" class="tg${x.active ? ' on' : ''}${busy ? ' busy' : ''}" data-sk-tg aria-pressed="${!!x.active}"${why || busy ? ' disabled' : ''}${why ? ` title="${esc(why)}"` : ` title="${x.active ? 'Active: tap to switch it off' : 'Off: tap to switch it on'}"`}>${x.active ? 'Active' : 'Off'}</button></div>`
        + `<div class="ska"><button type="button" data-sk-sum aria-expanded="${skOpen.has(k)}">${skOpen.has(k) ? 'Hide summary' : 'Summary'}</button>${x.path ? `<button type="button" data-sk-open>${PHONE ? (skPath.has(k) ? 'Hide folder' : 'Folder') : 'Open folder'}</button>` : ''}</div>`
        + (skOpen.has(k) ? `<pre>${esc(!s ? 'Reading…' : s.err ? `Could not read it: ${s.err}` : s.text || '(empty)')}</pre>` : '')
        + (PHONE && skPath.has(k) && x.path ? `<div class="skp"><code>${esc(x.path)}</code><button type="button" data-sk-copy>Copy</button></div>` : '')
        + '</div>';
    }).join('') : `<div class="empty">${all.length ? 'No skill matches that.' : `${esc(skFirst())} has no skills.`}</div>`;
    if (skRows.dataset.html !== html) { skRows.dataset.html = html; skRows.innerHTML = html; } // only when it changes: taps must not land on a rebuilt list
  }
  skQ.addEventListener('input', paintSkills);
  async function skToggle(x) {
    const name = target, k = x.name; if (!name || skBusy.has(k)) return;
    skBusy.add(k); paintSkills();
    try { const r = await api('/api/chat/skills', { name, skill: k, active: !x.active }); x.active = !x.active; skMsg((r && r.said) || `${k}: ${x.active ? 'active' : 'off'}`); }
    catch (e) { skMsg(`Not changed: ${e.message || 'try again'}`, true); }
    skBusy.delete(k);
    try { await skillsOf(name, true); } catch { /* the list as it was */ }
    if (name === target) paintSkills();
  }
  async function skSummary(k) {
    if (skOpen.has(k)) { skOpen.delete(k); return paintSkills(); }
    skOpen.add(k); paintSkills(); if (skSum.has(k) && !skSum.get(k).err) return;
    const name = target; let s;
    try { const r = await api(`/api/chat/skills?name=${encodeURIComponent(name)}&summary=${encodeURIComponent(k)}`); s = { text: String((r && r.text) || '') }; } catch (e) { s = { err: e.message || 'no answer' }; }
    if (name !== target) return; skSum.set(k, s); paintSkills();
  }
  async function skCopy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* not a secure page: the old way */ }
    const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0;top:0;left:0'; document.body.append(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* no copy */ } t.remove(); return ok;
  }
  skEl.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-sk-setup')) return section('setup');
    const row = b.closest('[data-sk]'), c = skCache.get(target); if (!row || !c) return;
    const k = row.dataset.sk, x = (c.d.skills || []).find((y) => String(y.name) === k); if (!x) return;
    if (b.hasAttribute('data-sk-tg')) skToggle(x);
    else if (b.hasAttribute('data-sk-sum')) skSummary(k);
    else if (b.hasAttribute('data-sk-open')) {
      if (PHONE) { if (skPath.has(k)) skPath.delete(k); else skPath.add(k); return paintSkills(); } // `open` happens on the computer, not here
      try { await api('/api/chat/skills/open', { name: target, skill: k }); skMsg(`Opened the folder of ${k} on the computer.`); } catch (er) { skMsg(`Could not open it: ${er.message || 'try again'}`, true); }
    } else if (b.hasAttribute('data-sk-copy')) skMsg((await skCopy(x.path)) ? 'Path copied.' : 'Could not copy it: select the path and copy it by hand.', false);
  });
  // "/" in the box: their active skills whose name matches what follows it (starting with it first, then containing it)
  const slashEl = $('.slash', box);
  let sl = null; // { name, at, q, items, i } while the list is up
  ta.setAttribute('aria-autocomplete', 'list'); ta.setAttribute('aria-controls', 'chat-slash');
  function slashClose() { if (!sl && slashEl.hidden) return; sl = null; slashEl.hidden = true; slashEl.innerHTML = ''; ta.removeAttribute('aria-activedescendant'); }
  function slashCheck() {
    if (!target || wk || document.activeElement !== ta) return slashClose();
    const end = ta.selectionStart, m = ta.selectionEnd === end ? /(^|\s)\/([^\s/]*)$/.exec(ta.value.slice(0, end)) : null;
    if (!m) return slashClose();
    const name = target, q = m[2], at = end - q.length - 1, c = skCache.get(name);
    if (c) slashPaint(name, c.d, at, q);
    if (!c || Date.now() - c.t > 60_000) skillsOf(name).then(() => { if (name === target) slashCheck(); }).catch(() => {});
  }
  function slashPaint(name, d, at, q) {
    const ql = q.toLowerCase(), act = (d.skills || []).filter((x) => x && x.active && x.name), low = (x) => String(x.name).toLowerCase();
    const items = [...act.filter((x) => low(x).startsWith(ql)), ...act.filter((x) => !low(x).startsWith(ql) && low(x).includes(ql))].slice(0, 50);
    if (!items.length) return slashClose();
    const keep = sl && sl.name === name && sl.at === at ? sl.i : 0;
    sl = { name, at, q, items, i: Math.min(keep, items.length - 1) };
    slashEl.innerHTML = items.map((x, i) => `<div role="option" id="chat-slash-${i}" data-i="${i}"><b>${esc(x.name)}</b>${x.invoke && x.invoke !== `/${x.name}` ? `<i>${esc(x.invoke)}</i>` : ''}${x.description ? `<small>${esc(x.description)}</small>` : ''}</div>`).join('');
    slashEl.hidden = false; slashMark();
  }
  function slashMark() {
    if (!sl) return;
    [...slashEl.children].forEach((el, i) => { el.classList.toggle('on', i === sl.i); el.setAttribute('aria-selected', String(i === sl.i)); });
    const cur = slashEl.children[sl.i]; if (cur) { ta.setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView({ block: 'nearest' }); }
  }
  function slashPick(i) {
    const x = sl && sl.items[i]; if (!x || sl.name !== target) return slashClose();
    const ins = `${x.invoke || `/${x.name}`} `, end = Math.max(ta.selectionStart, sl.at);
    ta.value = ta.value.slice(0, sl.at) + ins + ta.value.slice(end);
    const p = sl.at + ins.length; slashClose(); ta.focus(); ta.setSelectionRange(p, p); grow();
  }
  slashEl.id = 'chat-slash';
  // A tap on a phone: the box can lose the focus before the tap lands (iOS moves it on touch, whatever pointerdown
  // says), and its blur used to empty the list first. Pick on the lifted finger (not after a scroll of the list), and
  // close on blur only a moment later, when the focus did not come back and nothing was picked.
  let down = null;
  slashEl.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; if (e.pointerType === 'mouse') e.preventDefault(); }); // a mouse: the box keeps the focus
  slashEl.addEventListener('mousedown', (e) => e.preventDefault());
  slashEl.addEventListener('pointerup', (e) => {
    const d = down; down = null; const o = e.target.closest('[data-i]');
    if (!o || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return; // a scroll of the list, not a tap
    e.preventDefault(); slashPick(Number(o.dataset.i));
  });
  slashEl.addEventListener('click', (e) => { const o = e.target.closest('[data-i]'); if (o && sl) slashPick(Number(o.dataset.i)); }); // keyboard, assistive tech
  ta.addEventListener('input', slashCheck);
  ta.addEventListener('keyup', (e) => { if (/^(ArrowLeft|ArrowRight|Home|End)$/.test(e.key)) slashCheck(); });
  ta.addEventListener('click', slashCheck);
  ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta) slashClose(); }, 350));
  $('form', box).addEventListener('submit', slashClose);
  addEventListener('keydown', (e) => { // first, before the box's Enter-sends and the attachments: with the list up, Enter and Tab pick
    if (!sl || e.target !== ta || e.isComposing) return;
    const k = e.key, n = sl.items.length;
    if (k === 'ArrowDown' || k === 'ArrowUp') { sl.i = (sl.i + (k === 'ArrowDown' ? 1 : n - 1)) % n; slashMark(); }
    else if ((k === 'Enter' && !e.shiftKey) || (k === 'Tab' && !e.shiftKey)) slashPick(sl.i);
    else if (k === 'Escape') slashClose();
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);

  function paintArts() {
    const name = target || who, list = name ? mineOf(name) : [];
    artsB.querySelector('i').textContent = list.length || ''; artsB.querySelector('i').style.fontStyle = 'normal'; artsB.classList.toggle('none', !list.length);
    const html = sec !== 'artifacts' ? null : list.length ? list.map((x) => {
      const k = `${x.owner}/${x.slug}`;
      return asking === k ? `<div class="row"><div class="ask">Delete “${esc(x.title)}”?</div><button type="button" class="yes" data-del="${esc(k)}">Delete</button><button type="button" data-cancel>Cancel</button></div>`
        : `<div class="row"><a href="${artBase()}/${esc(k)}/" target="_blank" rel="noopener">${DOC}<span><b>${esc(x.title)}</b><small>${esc(x.kind)} · ${esc(when(x.updated))}</small></span></a><button type="button" class="del" data-ask="${esc(k)}" aria-label="Delete"><svg viewBox="0 0 24 24"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/></svg></button></div>`;
    }).join('') : `<div class="empty">No pages yet.<br>Ask ${esc(nm.textContent || 'them')} for an artifact and it will show up here.</div>`;
    if (html !== null && html !== artView.dataset.html) { artView.dataset.html = html; artView.innerHTML = html; } // only when it changes: taps must not land on a rebuilt list
    // the room and the team list
    const o = office(), ags = o.agents ? o.agents() : [], counts = {};
    for (const a of ags) { const n = mineOf(a.herdrName).length; if (n) counts[a.slug] = n; }
    if (o.world && o.world.setArtifacts) o.world.setArtifacts(counts);
    document.querySelectorAll('#roster .card[data-slug]').forEach((c) => {
      const n = counts[c.dataset.slug] || 0, b = c.querySelector('.who b'); let i = c.querySelector('.artn');
      if (!n) { if (i) i.remove(); return; }
      if (!i && b) { i = document.createElement('i'); i.className = 'artn'; b.after(i); }
      if (i && i.dataset.n !== String(n)) { i.dataset.n = n; i.innerHTML = `${DOC}${n}`; i.title = `${n} published page${n > 1 ? 's' : ''}`; }
    });
  }
  let artSig = '';
  async function loadArts() {
    let r; try { r = await api('/api/artifacts'); } catch { return; }
    arts = r.items || []; const sig = JSON.stringify(arts);
    if (sig !== artSig || sec === 'artifacts') { artSig = sig; paintArts(); }
  }
  artView.addEventListener('click', async (e) => {
    const ask = e.target.closest('[data-ask]'), del = e.target.closest('[data-del]');
    if (ask) { asking = ask.dataset.ask; return paintArts(); }
    if (e.target.closest('[data-cancel]')) { asking = ''; return paintArts(); }
    if (del) { const [owner, slug] = del.dataset.del.split('/'); asking = ''; try { await api('/api/artifacts/delete', { owner, slug }); } catch (x) { err.textContent = x.message || 'Could not delete it.'; } loadArts(); }
  });
  { const r = $('#roster'); if (r) new MutationObserver(() => { if (arts.length) paintArts(); }).observe(r, { childList: true }); }
  addEventListener('office-artifacts', (e) => { // the paper on someone's desk
    const o = office(), a = (o.agents ? o.agents() : []).find((x) => x.slug === e.detail); if (!a) return;
    if (PHONE && o.select) o.select(a.slug);
    show(a.herdrName); section('artifacts');
  });
  log.addEventListener('pointerdown', () => menu.classList.remove('on'));
  // an option that gives away more than this question (always allow, auto mode...) takes a second tap
  const WIDE = /always allow|don't ask again|do not ask again|auto mode|bypass|dangerously/i;
  const sure = (b, label) => {
    if (!WIDE.test(label) || b.dataset.sure === '1') return true;
    const was = b.innerHTML; b.dataset.sure = '1'; b.classList.add('sure'); b.textContent = `¿Seguro? «${label}» vale también para lo que venga. Toca otra vez`;
    setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.classList.remove('sure'); b.innerHTML = was; } }, 5000);
    return false;
  };
  log.addEventListener('click', (e) => { const b = e.target.closest('[data-menu-answer]'); if (b) { if (!(currentMenu && arming(currentMenu.id)) && sure(b, b.dataset.menuAnswer)) answerMenu(b.dataset.menuAnswer); } else if (e.target.closest('[data-live]')) openLive(who || target); });
  err.addEventListener('click', (e) => { if (e.target.closest('[data-live]')) openLive(who || target); });
  if (PHONE) { try { const f = Number(localStorage.getItem('office.chat.h')); if (f > 0.1 && f < 1) root.style.setProperty('--chat-h', `${(f * 100).toFixed(1)}dvh`); } catch { /* no storage: the usual height */ } } // the height you left it at (drag its top edge)
  if (panel) { // picking someone opens their chat; their panel stays underneath for the sections
    const openFor = () => { const o = office(), slug = o.selected && o.selected(), a = slug && (o.agents ? o.agents() : []).find((x) => x.slug === slug); if (a && a.herdrName) show(a.herdrName); };
    let was = panel.classList.contains('open'), last = '';
    new MutationObserver(() => {
      const on = panel.classList.contains('open'), slug = on && office().selected ? office().selected() : '';
      if (!on) { if (was && open && target) hide(); }
      else if (!was || slug !== last) openFor();
      was = on; last = slug || '';
    }).observe(panel, PHONE ? { attributes: true, attributeFilter: ['class'] } : { attributes: true, attributeFilter: ['class'], childList: true, subtree: true }); // on a computer you can pick another person while one is open
  }
  $('.stop', box).onclick = async () => { try { await api('/api/chat/stop', { name: target }); } catch (e) { err.textContent = e.message || 'Could not stop them.'; } };
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && open && document.activeElement !== ta) close(); });

  // ---------------------------------------------------------------- the way in
  const boot = async (n = 0) => {
    if (!office().api) { if (n < 40) setTimeout(() => boot(n + 1), 300); return; }
    window.office.chat = { open: show, close, isOpen: () => open, live: openLive, who: () => (open ? who || target : null) };
    loadArts(); setInterval(() => { if (!document.hidden) loadArts(); }, 8000);
    loadWorkers(); setInterval(loadWorkers, 4000);
    let r = null;
    for (let k = 0; !r; k++) { // a restart while the page loads must not lose the way in for the life of the page
      try { r = await api('/api/chat/status'); } catch (e) {
        if (/no superadmin|not found|\(404\)/i.test(e.message || '')) return; // no superadmin on this computer: no way in
        await new Promise((ok) => setTimeout(ok, Math.min(300000, 3000 * 2 ** Math.min(k, 7))));
      }
    }
    const name = r.person.name;
    if (PHONE) {
      const wait = (k = 0) => { const menu = $('#sheet-more .pmenu'); if (!menu) { if (k < 40) setTimeout(() => wait(k + 1), 300); return; }
        const b = document.createElement('button'); b.type = 'button'; b.innerHTML = `${esc(name)}<small>change the offices</small>`; b.onclick = () => show(''); menu.insertBefore(b, menu.firstElementChild); };
      wait();
    } else {
      const tools = $('.tools');
      if (tools) { const b = document.createElement('button'); b.type = 'button'; b.id = 'btn-chat'; b.textContent = `⚡ ${name}`; b.title = 'Talk to the superadmin: change floors, people, looks and features'; b.onclick = () => (open && !target ? close() : show('')); /* a person's chat is open: switch to the superadmin, do not just close it */ tools.insertBefore(b, $('#btn-more', tools) || null); }
    }
  };
  boot();
}
