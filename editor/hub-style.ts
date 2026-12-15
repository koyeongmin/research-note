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
.wrap { max-width: 1080px; margin: 0 auto; padding: 18px 20px 48px; }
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
.imeta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.imeta .chip.stage { cursor: default; font-size: 11px; }
.badge.pending { background: color-mix(in srgb, #f59f00 18%, transparent); color: var(--fg); }
.badge.applied { background: var(--ok-bg); color: var(--fg); }
.badge.applied.dropped, .badge.applied.hold { background: var(--muted); }
.idetail { display: flex; flex-direction: column; gap: 6px; border-top: 1px dashed var(--border); padding-top: 6px; }
.idetail .fl > span { font-size: 11px; color: var(--muted-fg); }
.idetail textarea, .idetail select { font-size: 12px; }
.idetail select { font: inherit; font-size: 12px; padding: 3px 6px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); }
.ipreview { margin: 0; cursor: pointer; }
.stageideas .chips { display: flex; gap: 6px; flex-wrap: wrap; }
.chip.pendingidea { border-style: dashed; }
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

/* design stage: sub-tabs and skill */
.subbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.subtabs { display: inline-flex; padding: 2px; border: 1px solid var(--border); border-radius: 8px; background: var(--muted); }
.subtabs button { border: 0; background: transparent; padding: 4px 14px; border-radius: 6px; cursor: pointer; color: var(--muted-fg); font-weight: 500; }
.subtabs button.on { background: var(--card); color: var(--fg); box-shadow: 0 1px 2px rgb(0 0 0 / .08); }
.skillline { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.start .skillline { margin-top: -4px; }
.skillpanel { border-color: color-mix(in srgb, var(--ai) 35%, var(--border)); }
.skillsteps { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin: 10px 0; }
.chip.static { cursor: default; color: var(--fg); background: var(--bg); }
.chip.task.changed, .chip.task.added { border-color: var(--ai); }
.chip.task.off { opacity: 0.55; }
.dropzone { display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap; padding: 18px; border: 1.5px dashed var(--border); border-radius: 8px; color: var(--muted-fg); background: var(--bg); }
.dropzone.over { border-color: var(--ai); background: var(--ai-bg); color: var(--ai); }
.hidden { display: none; }
.skillfoot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 10px 0 6px; }

/* conversation */
.chatgrid { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(260px, 1fr); gap: 14px; align-items: start; }
.chatgrid .side { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.chatgrid .side .ideas { grid-template-columns: 1fr; }
.sec.chat { display: flex; flex-direction: column; min-height: 420px; }
.chatlog { display: flex; flex-direction: column; gap: 10px; max-height: calc(100vh - 300px); min-height: 260px; overflow-y: auto; padding: 4px 2px 10px; }
.msg { display: flex; flex-direction: column; gap: 3px; max-width: 88%; }
.msg.me { align-self: flex-end; align-items: flex-end; }
.msg.ai { align-self: flex-start; align-items: flex-start; }
.bubble { padding: 8px 11px; border-radius: 10px; white-space: pre-wrap; word-break: break-word; line-height: 1.6; }
.msg.me .bubble { background: var(--primary); color: var(--primary-fg); border-bottom-right-radius: 3px; }
.msg.ai .bubble { background: var(--bg); border: 1px solid var(--border); border-bottom-left-radius: 3px; }
.bubble code { font-family: var(--mono); font-size: 12px; padding: 0 3px; border-radius: 3px; background: color-mix(in srgb, var(--muted-fg) 14%, transparent); }
.msg.thinking .bubble { color: var(--muted-fg); white-space: normal; }
.msg.thinking .btn { margin-top: 4px; padding-left: 0; }
.dots { display: inline-flex; gap: 3px; vertical-align: middle; }
.dots i { width: 5px; height: 5px; border-radius: 50%; background: var(--ai); animation: blink 1.2s infinite ease-in-out; }
.dots i:nth-child(2) { animation-delay: .2s; }
.dots i:nth-child(3) { animation-delay: .4s; }
@keyframes blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .dots i { animation: none; opacity: .7; } }
.chatempty { margin: auto 0; padding: 28px 12px; text-align: center; display: flex; flex-direction: column; gap: 8px; align-items: center; }
.chatempty h3 { margin: 0; font-size: 15px; }
.chatempty p { max-width: 460px; }
.starters { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; margin-top: 4px; }
.chip.starter { height: auto; padding: 5px 11px; font-size: 12px; color: var(--fg); background: var(--bg); }
.chip.starter:hover:not(:disabled) { border-color: var(--ai); color: var(--ai); }
.composer { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; border-top: 1px solid var(--border); padding-top: 10px; margin-top: auto; }
.composer textarea { flex: 1 1 0; min-width: 0; width: auto; }
.needsave { margin-top: 4px; padding: 6px 8px; border-radius: 6px; background: color-mix(in srgb, #f59f00 16%, transparent); color: var(--fg); }
.msg.task { justify-content: flex-end; }
.taskpill { font-size: 12px; padding: 3px 10px; border-radius: 999px; border: 1px dashed var(--border); color: var(--muted-fg); background: var(--card); cursor: help; }
.mini .row { margin-top: 8px; }
.liveline { flex-basis: 100%; display: flex; align-items: center; gap: 6px; }
.livedot { width: 7px; height: 7px; border-radius: 50%; background: #2f9e44; }
.thinking .row { display: flex; gap: 6px; margin-top: 6px; }
.composer textarea { min-height: 3.2em; max-height: 200px; overflow-y: auto; }
.sec.mini .sechead { margin-bottom: 6px; align-items: center; }
.ministeps { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.ministeps li { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.dot { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--border); flex-shrink: 0; }
.ministeps li.discussing .dot { border-color: var(--hold); background: var(--hold-bg); }
.ministeps li.decided .dot { border-color: var(--ok); background: var(--ok); }
.ministeps li.todo { color: var(--muted-fg); }

/* design summary: the data flow */
.flow { display: flex; align-items: stretch; overflow-x: auto; padding: 4px 2px 10px; }
.fnode { flex: 0 0 auto; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 96px; max-width: 140px; padding: 8px 10px; border: 1px solid var(--border); border-top: 3px solid var(--border); border-radius: 8px; background: var(--card); cursor: pointer; text-align: left; }
.fnode:hover { border-color: var(--primary); }
.fnode .num { font-size: 11px; color: var(--muted-fg); }
.fnode .ftitle { font-weight: 600; font-size: 12px; line-height: 1.35; }
.fnode .fstat { font-size: 11px; color: var(--muted-fg); }
.fnode.discussing { border-top-color: var(--hold); }
.fnode.discussing .fstat { color: var(--hold); }
.fnode.decided { border-top-color: var(--ok); background: var(--ok-bg); }
.fnode.decided .fstat { color: var(--ok); }
.farrow { flex: 0 0 auto; width: 84px; display: flex; flex-direction: column; justify-content: center; gap: 3px; padding: 0 4px; }
.farrow .flabel2 { font-size: 10.5px; line-height: 1.3; color: var(--fg); text-align: center; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
.farrow .line { position: relative; height: 2px; background: var(--muted-fg); opacity: .55; }
.farrow .line::after { content: ''; position: absolute; right: -1px; top: -4px; border: 5px solid transparent; border-left: 7px solid var(--muted-fg); border-right: 0; }
.stagecard { border-left: 3px solid var(--border); scroll-margin-top: 12px; }
.stagecard.discussing { border-left-color: var(--hold); }
.stagecard.decided { border-left-color: var(--ok); }
.fl { display: flex; flex-direction: column; gap: 4px; }
.fl > span { font-weight: 600; font-size: 12px; }
.chip.fs-discussing.on { border-color: var(--hold); color: var(--hold); background: var(--hold-bg); font-weight: 600; }
.chip.fs-decided.on { border-color: var(--ok); color: var(--ok); background: var(--ok-bg); font-weight: 600; }
.chip.fs-todo.on { border-color: var(--muted-fg); color: var(--fg); background: var(--muted); font-weight: 600; }
.legacy summary { cursor: pointer; }
.legacy .fields { margin-top: 12px; }

@media (max-width: 820px) {
  .chatgrid { grid-template-columns: 1fr; }
  .chatlog { max-height: 60vh; }
}

@media (max-width: 560px) {
  .top { padding: 10px 12px 0; }
  .wrap { padding: 14px 12px 40px; }
  .top .row2 > .muted { display: none; }
}
`
