// Research hub styles. Surfaces and text come from Orca's theme variables; idea-status colours
// have their own light and dark steps, picked by the `light`/`dark` class Orca puts on <html>.

export const hubCss = `
:root {
  --bg: var(--orca-background, #fff);
  --fg: var(--orca-foreground, #191919);
  --card: var(--orca-card, #fff);
  --muted: var(--orca-muted, #f3f3f3);
  --muted-fg: var(--orca-muted-foreground, #666);
  --border: var(--orca-border, #e3e3e3);
  --accent: var(--orca-accent, #eef2ff);
  --primary: var(--orca-primary, #257de0);
  --primary-fg: var(--orca-primary-foreground, #fff);
  --radius: var(--orca-radius, 8px);
  --mono: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  --ai: #6a4ce2; --ai-bg: color-mix(in srgb, #6a4ce2 10%, var(--card));
  --ok: #1a7f37; --ok-bg: color-mix(in srgb, #1a7f37 12%, var(--card));
  --hold: #b35900; --hold-bg: color-mix(in srgb, #f2a600 16%, var(--card));
  --drop: #8a8a8a;
  --err: #cf222e; --err-bg: color-mix(in srgb, #cf222e 10%, var(--card));
}
html.dark {
  --ai: #9887ef; --ai-bg: color-mix(in srgb, #9887ef 14%, var(--card));
  --ok: #3fb950; --ok-bg: color-mix(in srgb, #3fb950 14%, var(--card));
  --hold: #e3a008; --hold-bg: color-mix(in srgb, #e3a008 14%, var(--card));
  --drop: #9c9c9c;
  --err: #f85149; --err-bg: color-mix(in srgb, #f85149 14%, var(--card));
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { background: var(--bg); color: var(--fg); font: 13px/1.55 var(--orca-font-sans, system-ui, sans-serif); }
button, input, textarea, select { font: inherit; color: inherit; }
.mono { font-family: var(--mono); font-size: 12px; }
.muted { color: var(--muted-fg); }
.small { font-size: 12px; }
.grow { flex: 1; }
.pad { padding: 24px; }
p { margin: 0; }

.hub { display: flex; flex-direction: column; height: 100vh; }
.top { border-bottom: 1px solid var(--border); padding: 12px 20px 0; background: var(--bg); }
.top .row1 { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.top .title { flex: 1; min-width: 180px; font-size: 18px; font-weight: 600; border: 1px solid transparent; background: transparent; border-radius: 6px; padding: 4px 6px; margin-left: -7px; }
.top .title:hover { border-color: var(--border); }
.top .title:focus { outline: none; border-color: var(--primary); background: var(--card); }
.top .appname { border: 0; padding: 4px 0; margin-left: 0; }
.top .appname:hover { border: 0; }
.cands { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.cand { border: 1px dashed color-mix(in srgb, var(--ai) 45%, var(--border)); background: var(--card); border-radius: 6px; padding: 3px 10px; cursor: pointer; text-align: left; }
.cand:hover:not(:disabled) { background: var(--ai-bg); border-style: solid; }
.top .row2 { display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap; margin-top: 8px; }
.top .row2 > .muted { padding-bottom: 8px; }
.stages { display: flex; gap: 2px; }
.stages button { border: 0; background: none; padding: 8px 12px; border-bottom: 2px solid transparent; cursor: pointer; color: var(--muted-fg); font-weight: 500; }
.stages button:hover { color: var(--fg); }
.stages button.on { color: var(--fg); border-bottom-color: var(--primary); }
.agentpick { display: inline-flex; align-items: center; gap: 4px; }
.agentpick .muted { margin-right: 4px; }
.seg { border: 1px solid var(--border); background: var(--card); padding: 3px 10px; border-radius: 999px; cursor: pointer; font-size: 12px; }
.seg.on { border-color: var(--ai); background: var(--ai-bg); color: var(--ai); font-weight: 600; }
.seg.model { margin-left: 4px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted-fg); }
.seg.model.open { border-color: var(--ai); color: var(--ai); }
.modelrow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 8px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--card); }
.modelrow label { display: inline-flex; align-items: center; gap: 6px; }
.modelrow select { font: inherit; font-size: 12px; padding: 3px 6px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); }
.modelrow .modelinput { width: 200px; font-size: 12px; padding: 3px 8px; }
.modelrow .modelinput.bad { border-color: var(--err); }
.modelrow .hint { flex: 1; min-width: 200px; }

main { flex: 1; overflow-y: auto; }
.wrap { max-width: 920px; margin: 0 auto; padding: 18px 20px 48px; }
.stage { display: flex; flex-direction: column; gap: 14px; }
.intro { display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap; }

.sec { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px 16px 16px; }
.sechead { display: flex; align-items: flex-start; gap: 12px; justify-content: space-between; flex-wrap: wrap; margin-bottom: 10px; }
.sechead h2 { font-size: 14px; margin: 0 0 2px; }
.sechead .actions, .intro .actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.fields { display: grid; gap: 12px; }
.fields.two { grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); }
.field .flabel { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; min-height: 24px; }
.field label { font-weight: 600; font-size: 12px; }

textarea, input[type=text] {
  width: 100%; border: 1px solid var(--border); background: var(--bg); border-radius: 6px;
  padding: 6px 8px; resize: none; overflow: hidden; line-height: 1.5;
}
textarea { field-sizing: content; min-height: 2.4em; }
textarea:focus, input[type=text]:focus { outline: none; border-color: var(--primary); }
textarea::placeholder, input::placeholder { color: color-mix(in srgb, var(--muted-fg) 70%, transparent); }
textarea:disabled, input:disabled { opacity: .7; }

.btn { border: 1px solid var(--border); background: var(--card); border-radius: 6px; padding: 5px 12px; cursor: pointer; white-space: nowrap; }
.btn:hover:not(:disabled) { background: var(--muted); }
.btn:disabled { opacity: .5; cursor: default; }
.btn.small { padding: 2px 8px; font-size: 12px; }
.btn.ghost { border-color: transparent; background: transparent; }
.btn.reset { color: var(--muted-fg); }
.btn.reset:hover:not(:disabled) { color: var(--err); }
.btn.danger { background: var(--err); border-color: var(--err); color: #fff; }
.confirm { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 3px 8px; border-radius: 6px; background: var(--err-bg); font-size: 12px; }
.noticeactions { display: inline-flex; gap: 6px; flex-shrink: 0; }
.btn.primary { background: var(--primary); color: var(--primary-fg); border-color: var(--primary); }
.btn.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--primary) 88%, black); }
.btn.ai { border-color: color-mix(in srgb, var(--ai) 40%, var(--border)); color: var(--ai); padding: 2px 9px; font-size: 12px; }
.btn.ai:hover:not(:disabled) { background: var(--ai-bg); }
.spark { margin-right: 4px; }
.icon { border: 0; background: none; cursor: pointer; color: var(--muted-fg); font-size: 16px; line-height: 1; padding: 2px 6px; border-radius: 4px; }
.icon:hover:not(:disabled) { background: var(--muted); color: var(--fg); }

.badge { display: inline-flex; align-items: center; height: 18px; line-height: 1; font-size: 11px; padding: 0 7px; border-radius: 999px; background: var(--muted); color: var(--muted-fg); white-space: nowrap; }
.badge.ai { background: var(--ai-bg); color: var(--ai); }
.badge.ok { background: var(--ok-bg); color: var(--ok); }
.top .row2 > .badge { margin-bottom: 9px; }

.addrow { display: flex; gap: 6px; margin-bottom: 10px; }
.ideas { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
.idea { position: relative; border: 1px solid var(--border); border-left: 3px solid var(--border); border-radius: 6px; padding: 8px; display: flex; flex-direction: column; gap: 6px; background: var(--bg); }
.idea.adopted { border-left-color: var(--ok); background: var(--ok-bg); }
.idea.hold { border-left-color: var(--hold); }
.idea.dropped { opacity: .6; }
.idea.dropped textarea:first-of-type { text-decoration: line-through; }
.idea textarea { border-color: transparent; background: transparent; padding: 3px 4px; }
.idea textarea:hover { border-color: var(--border); }
.idea textarea:focus { background: var(--card); }
.idea textarea + textarea { font-size: 12px; color: var(--muted-fg); }
.ihead { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding-right: 24px; min-height: 22px; }
.ihead .icon { position: absolute; top: 6px; right: 6px; }
.chips { display: inline-flex; align-items: center; gap: 3px; flex-wrap: wrap; }
.chip { display: inline-flex; align-items: center; height: 20px; line-height: 1; border: 1px solid var(--border); background: transparent; border-radius: 999px; padding: 0 8px; font-size: 11px; cursor: pointer; color: var(--muted-fg); }
.chip:hover:not(:disabled) { color: var(--fg); }
.chip.adopted.on { border-color: var(--ok); color: var(--ok); background: var(--ok-bg); font-weight: 600; }
.chip.hold.on { border-color: var(--hold); color: var(--hold); background: var(--hold-bg); font-weight: 600; }
.chip.dropped.on { border-color: var(--drop); color: var(--fg); background: var(--muted); font-weight: 600; }

.refs { display: grid; gap: 8px; margin: 12px 0 8px; }
.ref { border: 1px solid var(--border); border-radius: 6px; padding: 8px; display: grid; gap: 6px; background: var(--bg); }
.rrow { display: flex; gap: 6px; align-items: center; }
.rtitle { font-weight: 600; }
.rurl { font-family: var(--mono); font-size: 12px; }

.start { max-width: 640px; margin: 6vh auto 0; display: flex; flex-direction: column; gap: 12px; }
.start h1 { font-size: 22px; margin: 0; }
.start .lead { color: var(--muted-fg); font-size: 14px; }
.start textarea { font-size: 14px; padding: 10px 12px; min-height: 96px; }
.startlabel { display: flex; flex-direction: column; gap: 4px; font-weight: 600; font-size: 12px; margin-bottom: -4px; }
.start .starttitle { font-size: 15px; font-weight: 600; padding: 8px 12px; margin-bottom: 4px; }
.startactions { display: flex; gap: 8px; flex-wrap: wrap; }

.notice { display: flex; align-items: center; gap: 10px; justify-content: space-between; border-radius: 6px; padding: 8px 10px; margin-bottom: 12px; background: var(--ai-bg); color: var(--fg); border: 1px solid color-mix(in srgb, var(--ai) 30%, transparent); }
.notice.error { background: var(--err-bg); border-color: color-mix(in srgb, var(--err) 35%, transparent); }
.fallback { flex-direction: column; align-items: stretch; gap: 8px; }
.fallback .fhead { display: flex; align-items: center; gap: 10px; justify-content: space-between; flex-wrap: wrap; }
.fallback textarea.prompt { font-family: var(--mono); font-size: 11px; max-height: 220px; overflow: auto; field-sizing: fixed; background: var(--card); }
.fallback pre { white-space: pre-wrap; word-break: break-all; font-size: 11px; margin: 6px 0 0; }
.note { border-radius: 6px; padding: 8px 10px; background: var(--muted); margin-bottom: 12px; }
.note.error { background: var(--err-bg); color: var(--fg); }
.empty { padding: 6px 0; }
.setup { margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--border); display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.vlist, .adoptedlist { margin: 6px 0 0; padding-left: 18px; }
.vlist li, .adoptedlist li { margin: 2px 0; }
.soon { text-align: center; padding: 40px 20px; }
.soon h2 { font-size: 15px; margin: 0 0 6px; }

@media (max-width: 560px) {
  .top { padding: 10px 12px 0; }
  .wrap { padding: 14px 12px 40px; }
  .top .row2 > .muted { display: none; }
}
`
