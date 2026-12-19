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
.notepick { display: inline-flex; align-items: center; gap: 6px; }
.notesel { font: inherit; font-size: 12px; max-width: 220px; text-overflow: ellipsis; padding: 3px 6px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); }
.notepick .btn.on { border-color: var(--primary); color: var(--primary); }
.noteform { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--card); }
.noteform .nrow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.noteform .ntitle { flex: 2; min-width: 220px; font-size: 13px; padding: 4px 8px; }
.noteform .ndir { flex: 1; min-width: 140px; padding: 4px 8px; }
.warnline { color: var(--err); }
.docstrip.over { outline: 2px dashed var(--primary); outline-offset: -4px; }
.docstrip.empty { padding: 10px 16px; }
.docstrip .docline { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.docstrip .grow { flex: 1; }
.docrow { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; margin-top: 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); }
.docrow.off { opacity: 0.65; }
.docrow .docuse { display: inline-flex; align-items: center; gap: 4px; }
.docrow .docname { max-width: 420px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.docrow .docnote { width: 100%; font-size: 12px; padding: 3px 8px; }
.docpreview { max-height: 320px; overflow: auto; margin: 0; padding: 8px 10px; font-size: 12px; white-space: pre-wrap; border-radius: 6px; background: var(--card); border: 1px solid var(--border); }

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
.prepcard { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; border-color: var(--primary); }
.prepcard .grow { flex: 1; min-width: 240px; }
.prepcard p { margin: 4px 0 0; }
.vlist, .adoptedlist { margin: 6px 0 0; padding-left: 18px; }
.runform { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 10px; margin: 8px 0 10px; }
.runform label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--muted-fg); min-width: 0; }
.runform label.wide { grid-column: 1 / -1; }
.logcheck { border: 1px solid var(--border); border-left: 4px solid var(--lcc, var(--border)); border-radius: 8px; padding: 8px 12px; margin: 8px 0; background: var(--card); display: flex; flex-direction: column; gap: 6px; }
.logcheck.ok { --lcc: var(--add); }
.logcheck.bad { --lcc: var(--del); }
.logcheck.none { color: var(--muted-fg); border-style: dashed; }
.logcheck .fhead { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; justify-content: space-between; }
.logcheck .lcitems { display: flex; flex-wrap: wrap; gap: 6px; }
.logcheck .lci { font-size: 12px; padding: 1px 9px; border-radius: 99px; border: 1px solid var(--border); white-space: nowrap; }
.logcheck .lci.ok b { color: var(--add); }
.logcheck .lci.miss { border-color: var(--del); color: var(--del); }
.logcheck .lci.adv { color: var(--muted-fg); border-style: dashed; }
.logcheck .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.hyps { display: flex; flex-direction: column; gap: 6px; margin: 4px 0 12px; }
.hyps.judge { margin: 8px 0 0; padding-top: 6px; border-top: 1px dashed var(--border); }
.hyp { border-left: 3px solid var(--hc, var(--border)); padding: 2px 0 2px 10px; }
.hyp.supported { --hc: var(--add); }
.hyp.refuted { --hc: var(--del); }
.hyp.inconclusive { --hc: var(--chg); }
.hyp .hhead { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.hyp .hid { font-family: var(--mono); font-weight: 600; font-size: 12.5px; }
.hyp .htext { flex: 1 1 240px; min-width: 0; }
.hyp .hchip { font-size: 11.5px; padding: 0 8px; border-radius: 99px; border: 1px solid var(--hc, var(--border)); white-space: nowrap; }
.hyp p { margin: 2px 0 0; }
.hyp code { font-family: var(--mono); font-size: 12px; margin-right: 6px; }
.hyp select { width: auto; font-size: 12.5px; }
.hyp textarea { margin-top: 4px; width: 100%; box-sizing: border-box; font-size: 12.5px; }
.runform .notice.prepared { grid-column: 1 / -1; margin: 0; flex-direction: column; align-items: stretch; gap: 4px; }
.runform .notice.prepared p { margin: 0; color: var(--muted-fg); }
.runform .notice.prepared .fhead { display: flex; align-items: center; gap: 10px; justify-content: space-between; }
.runform input, .runform select { width: 100%; box-sizing: border-box; }
.runform input.mono { font-family: var(--mono); font-size: 12.5px; font-variant-ligatures: none; }
.runenv { display: flex; flex-direction: column; gap: 8px; margin: 2px 0 10px; padding: 10px; border: 1px dashed var(--border); border-radius: 8px; }
.runenv .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.runenv .envlabel { font-size: 12px; color: var(--muted-fg); }
.runenv .runform { margin: 0; }
.runform label.check { flex-direction: row; align-items: center; gap: 6px; color: var(--fg); }
.runform label.check input { width: auto; }
.scriptbox textarea.script { font-family: var(--mono); font-size: 12px; font-variant-ligatures: none; white-space: pre; overflow-x: auto; line-height: 1.45; }
.scriptbox .row .spacer { flex: 1; }
.scriptview pre { margin-top: 6px; }
.imagepick { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.imagepick select { flex: 1 1 420px; min-width: 0; max-width: 100%; }
.runform .row.wide, .runform p.wide { grid-column: 1 / -1; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0; }
.sec.train .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.sec.train .notice { margin-top: 10px; }
.vboard .vcards { display: flex; gap: 8px; overflow-x: auto; padding: 2px 2px 6px; }
.vcard { flex: 0 0 168px; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; text-align: left; border: 1px solid var(--border); border-radius: 8px; background: var(--card); color: var(--fg); padding: 8px 10px; cursor: pointer; min-height: 72px; font: inherit; }
.vcard:hover:not(:disabled) { border-color: var(--primary); }
.vcard.on { outline: 2px solid var(--primary); outline-offset: 1px; }
.vcard.base { background: var(--muted); }
.vcard.draft { border-style: dashed; border-color: var(--ai); background: var(--ai-bg); }
.vcard.gone { opacity: .55; }
.vcard.new { justify-content: center; align-items: center; color: var(--primary); border-style: dashed; font-weight: 600; }
.vcard.new:disabled { color: var(--muted-fg); cursor: default; }
.vcard .vc-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; }
.vcard .vc-id { font-size: 11.5px; color: var(--muted-fg); }
.vcard.base .vc-id { font-size: 14px; }
.vcard .vc-title { font-weight: 600; font-size: 12.5px; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; width: 100%; }
.vcard .vc-sub { font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 100%; }
.vc-st { font-size: 10.5px; padding: 0 6px; border-radius: 999px; background: var(--muted); color: var(--muted-fg); white-space: nowrap; }
.vc-st.st-draft { background: var(--ai-bg); color: var(--ai); }
.vc-st.st-running { background: color-mix(in srgb, var(--primary) 14%, var(--card)); color: var(--primary); }
.vc-st.st-done, .vc-st.st-success { background: var(--ok-bg); color: var(--ok); }
.vc-st.st-failed { background: var(--err-bg); color: var(--err); }
.newver { margin-top: 10px; padding: 10px 12px; border: 1px dashed var(--border); border-radius: 8px; display: flex; flex-direction: column; gap: 6px; max-width: 620px; }
.newver label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--muted-fg); }
.newver p { margin: 0; }
.newver .row, .vhead .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vhead .row .spacer { flex: 1; }
.vhead.draft { border-color: color-mix(in srgb, var(--ai) 55%, var(--border)); }
.vhead .vtitle { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vhead .vtitle h2 { margin: 0; }
.vhead > p { margin: 4px 0; }
.vhead .runform, .vhead .runbar { margin: 8px 0; }
.vtabs { display: flex; gap: 2px; border-bottom: 1px solid var(--border); margin: -4px 0 12px; overflow-x: auto; }
.vtabs button { border: 0; background: none; padding: 7px 12px; cursor: pointer; color: var(--muted-fg); border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; font: inherit; }
.vtabs button.on { color: var(--fg); border-bottom-color: var(--primary); font-weight: 600; }
.vbody .subhead { margin: 18px 0 8px; font-size: 13px; }
.vbody .flowsec { border: 0; padding: 0; margin: 0 0 10px; box-shadow: none; }
.fnode2.vadd { background: color-mix(in srgb, #1a7f37 12%, var(--card)); border-color: #1a7f37; }
.fnode2.vchg { background: var(--hold-bg); border-color: var(--hold); }
.fnode2.vpend { outline: 2px dashed var(--hold); outline-offset: 3px; }
.vview .sw.vpend { background: transparent; border: 2px dashed var(--hold); }
.vview .note.pending { border-left: 3px solid var(--hold); }
.notice.pendingask { display: block; margin-top: 10px; border: 1px solid var(--hold); background: var(--hold-bg); border-radius: 8px; padding: 10px 12px; }
.notice.pendingask p { margin: 0 0 8px; }
.notice.pendingask .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.vview .sw.vadd { background: color-mix(in srgb, #1a7f37 12%, var(--card)); border-color: #1a7f37; }
.vview .sw.vchg { background: var(--hold-bg); border-color: var(--hold); }
.hparams { display: flex; flex-direction: column; gap: 8px; margin: 2px 0 10px; padding: 10px; border: 1px dashed var(--border); border-radius: 8px; }
.hparams .sub h3 { margin: 0 0 2px; font-size: 13px; }
.hparams .sub p { margin: 0; }
.hparams p.note, .hparams p.muted { margin: 0; }
.hparams .hpfile label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--muted-fg); flex: 1 1 260px; min-width: 0; }
.hparams .hpfile input { width: 100%; box-sizing: border-box; font-family: var(--mono); font-size: 12.5px; }
.hparams .hpfile { align-items: flex-end; }
.hparams .hphead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.hparams .hphead .hpfilter { margin-left: auto; width: 200px; }
.hparams .hpwhere { display: flex; align-items: center; gap: 0 4px; flex-wrap: wrap; }
.hparams .hpwhere code { font-family: var(--mono); font-size: 11.5px; padding: 0 4px; border-radius: 3px; background: color-mix(in srgb, var(--muted-fg) 14%, transparent); }
button.linkish { all: unset; cursor: pointer; color: var(--primary); font-size: inherit; }
button.linkish:hover { text-decoration: underline; }
button.linkish:disabled { opacity: .5; cursor: default; }
.hptablewrap { max-height: 460px; overflow: auto; border: 1px solid var(--border); border-radius: 6px; }
table.hptable { border-collapse: separate; border-spacing: 0; width: 100%; font-variant-numeric: tabular-nums; font-size: 12.5px; }
.hptable th, .hptable td { padding: 4px 8px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: middle; }
.hptable tbody tr:last-child > * { border-bottom: 0; }
.hptable thead th { position: sticky; top: 0; z-index: 2; background: var(--card); font-size: 11px; font-weight: 600; color: var(--muted-fg); white-space: nowrap; }
.hptable thead th .jt { color: var(--fg); max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
.hptable thead th .muted { font-weight: 400; }
.hptable th.hpkey { position: sticky; left: 0; z-index: 1; background: var(--card); font-weight: 400; max-width: 220px; min-width: 110px; }
.hptable thead th.hpkey { z-index: 3; }
.hptable th.hpkey > span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hptable th.hpkey .mono { font-family: var(--mono); font-size: 12px; color: var(--fg); }
.hptable .hpnote { font-size: 11px; line-height: 1.3; }
.hptable td.past { color: var(--muted-fg); white-space: nowrap; max-width: 160px; overflow: hidden; text-overflow: ellipsis; font-family: var(--mono); font-size: 12px; }
.hptable td.past.unset { opacity: .6; }
.hptable td.diff { background: var(--hold-bg); color: var(--fg); }
.hptable th.next, .hptable td.next { border-left: 2px solid color-mix(in srgb, var(--primary) 60%, transparent); min-width: 140px; }
.hptable thead th.next .jt { color: var(--primary); }
.hptable tr.changed th.hpkey .mono::after { content: " •"; color: var(--primary); }
.hptable td.next input.hpval { width: 100%; box-sizing: border-box; font-family: var(--mono); font-size: 12.5px; font-variant-ligatures: none; padding: 2px 6px; }
.hptable td.next input.hpval.number { text-align: right; }
.hptable td.next .hpval.ro { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; max-width: 220px; }
.jobacts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.jobacts .spacer { flex: 1; }
.tabtag { align-self: flex-end; font-size: 10.5px; color: var(--muted-fg); border: 1px solid var(--border); border-radius: 999px; padding: 0 6px; margin-bottom: 2px; }
.msg.ai .tabtag { align-self: flex-start; }
.composer .quick { display: flex; gap: 5px; flex-wrap: wrap; margin-bottom: 6px; }
.jobs { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.jobs li.job { border: 1px solid var(--border); border-left: 3px solid var(--border); border-radius: 8px; padding: 8px 10px; background: var(--card); }
.jobs li.job.running, .jobs li.job.starting { border-left-color: #3b82f6; }
.jobs li.job.finished { border-left-color: var(--ok); }
.jobs li.job.failed, .jobs li.job.lost { border-left-color: var(--err); }
.jobs li.job.stopped { border-left-color: var(--hold); }
.jobhead { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.jobhead .spacer { flex: 1; }
.jobcmd, .jobtail { font-family: var(--mono); font-variant-ligatures: none; }
.jobcmd { margin-top: 3px; color: var(--muted-fg); word-break: break-all; }
.jobmeta { margin-top: 3px; }
.jobmetrics { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 5px; }
.jobtail { margin: 6px 0 0; max-height: 260px; overflow: auto; padding: 8px; border-radius: 6px; background: var(--muted); font-family: var(--mono); font-size: 11.5px; white-space: pre-wrap; word-break: break-all; }
.badge.job.run { background: color-mix(in srgb, #3b82f6 14%, var(--card)); color: #3b82f6; }
.badge.job.bad { background: var(--err-bg); color: var(--err); }
.badge.job.hold { background: var(--hold-bg); color: var(--hold); }
.vlist li, .adoptedlist li { margin: 2px 0; }
.soon { text-align: center; padding: 40px 20px; }
.soon h2 { font-size: 15px; margin: 0 0 6px; }

/* design stage: sub-tabs and skill */
.subbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.skillline { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.start .skillline { margin-top: -4px; }
.skillpanel { border-color: color-mix(in srgb, var(--ai) 35%, var(--border)); }
.tabskill { margin-bottom: 8px; }
.skillhead { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin: 12px 0 6px; }
.skilledit { width: 100%; box-sizing: border-box; height: 360px; field-sizing: fixed; overflow: auto; resize: vertical; font-family: var(--mono); font-size: 12px; font-variant-ligatures: none; line-height: 1.55; white-space: pre-wrap; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); tab-size: 2; }
.skilledit:focus { outline: 2px solid color-mix(in srgb, var(--primary) 40%, transparent); outline-offset: -1px; }
.skillsteps { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin: 10px 0; }
.chip.static { cursor: default; color: var(--fg); background: var(--bg); }
.chip.task.changed, .chip.task.added { border-color: var(--ai); }
.chip.task.off { opacity: 0.55; }
.dropzone { display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap; padding: 18px; border: 1.5px dashed var(--border); border-radius: 8px; color: var(--muted-fg); background: var(--bg); }
.dropzone.over { border-color: var(--ai); background: var(--ai-bg); color: var(--ai); }
.hidden { display: none; }
.skillfoot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 10px 0 6px; }

/* conversation */
.sec.chat { display: flex; flex-direction: column; min-height: 420px; }
.chatlog { display: flex; flex-direction: column; gap: 10px; flex: 1 1 auto; min-height: 200px; overflow-y: auto; padding: 4px 2px 10px; }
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
.liveline { flex-basis: 100%; display: flex; align-items: center; gap: 6px; }
.livedot { width: 7px; height: 7px; border-radius: 50%; background: #2f9e44; }
.sughint { flex-basis: 100%; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sugbtn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; color: var(--muted-fg); }
.sugbtn:hover { color: var(--ai); }
.sugbtn:focus-visible { outline: 2px solid var(--ai); outline-offset: 2px; border-radius: 4px; }
.sughint[hidden] { display: none; }
.sughint kbd { font: 11px/1.4 var(--mono, monospace); padding: 0 5px; border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 4px; background: var(--card); }
.composer textarea.ghost::placeholder { color: var(--muted-fg); opacity: .75; font-style: italic; }
.thinking .row { display: flex; gap: 6px; margin-top: 6px; }
.composer textarea { min-height: 3.2em; max-height: 200px; overflow-y: auto; }
.dot { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--border); flex-shrink: 0; }

/* design summary: the data flow */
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

/* design stage: idea strip on top; graph + details (left) and the conversation (right) */
.wrap:has(.designgrid) { max-width: 1680px; padding-bottom: 12px; }
.designstage { display: flex; flex-direction: column; gap: 12px; height: calc(var(--mainh, 100vh) - 30px); min-height: 620px; }
.stage .subbar > p { margin: 0; }
.ideastrip { padding: 10px 14px 12px; }
.ideastrip .sechead { margin-bottom: 8px; }
.istrip { display: flex; gap: 8px; overflow-x: auto; padding: 2px 2px 6px; align-items: stretch; }
.iadd { flex: 0 0 240px; display: flex; flex-direction: column; gap: 6px; justify-content: center; }
.ichip { flex: 0 0 200px; display: flex; flex-direction: column; gap: 4px; text-align: left; padding: 7px 9px; border: 1px solid var(--border); border-left: 3px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); cursor: pointer; font: inherit; }
.ichip:hover { border-color: var(--primary); }
.ichip.on { outline: 2px solid var(--primary); outline-offset: -1px; }
.ichip.adopted { border-left-color: var(--ok); background: var(--ok-bg); }
.ichip.hold { border-left-color: var(--hold); }
.ichip.dropped { opacity: .6; }
.ichip.dropped .itext { text-decoration: line-through; }
.ichip .irow { display: flex; gap: 6px; align-items: center; font-size: 11px; color: var(--muted-fg); }
.ichip .who.ai { color: var(--ai); }
.ichip .itext { font-size: 12.5px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.chip.mini { padding: 0 6px; font-size: 10.5px; line-height: 16px; }
.istrip .empty { align-self: center; margin: 0 8px; }
.designgrid { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 400px); gap: 14px; }
.dleft { display: flex; flex-direction: column; gap: 14px; min-width: 0; min-height: 0; overflow-y: auto; padding-right: 2px; }
.chatpane { min-height: 0; height: 100%; box-sizing: border-box; }
.flowsec .sechead { margin-bottom: 6px; }
.ftools { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.ftools select { width: auto; }
.fcanvas { position: relative; overflow: auto; height: max(420px, calc(var(--mainh, 100vh) - 330px)); min-height: 240px; resize: vertical; border: 1px solid var(--border); border-radius: 8px; background-color: var(--bg); background-image: radial-gradient(color-mix(in srgb, var(--muted-fg) 22%, transparent) 1px, transparent 1px); background-size: 18px 18px; }
.fsizer { position: relative; }
/* the graph in a narrow column on the left, the picked node's details beside it */
.fbody { display: flex; gap: 12px; align-items: stretch; }
/* drag the bottom-right corner to change its width as well as its height */
.fbody > .fcanvas { flex: 0 0 auto; width: 48%; min-width: 220px; max-width: calc(100% - 372px); resize: both; }
.fbody .fsizer { margin: 0 auto; }
.fside { flex: 1 1 0; min-width: 360px; contain: size; overflow-y: auto; overflow-x: hidden; }
.fside > .sec { margin: 0; box-shadow: none; }
.fcanvas { cursor: grab; }
.fcanvas.panning { cursor: grabbing; user-select: none; }
.fcanvas.panning .fnode2 { cursor: grabbing; }
.fnodes { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.zoom { display: inline-flex; align-items: center; gap: 2px; }
.zoomval { min-width: 52px; font-variant-numeric: tabular-nums; }
.flowfull { position: fixed; inset: 0; z-index: 50; display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 380px); gap: 12px; padding: 12px; background: var(--bg); }
.flowfull .flowsec { display: flex; flex-direction: column; min-height: 0; }
.flowfull .fcanvas { flex: 1 1 auto; height: auto; max-height: none; resize: none; }
.flowfull .fullside { min-height: 0; display: flex; flex-direction: column; gap: 8px; }
.flowfull .fullside.node { overflow-y: auto; }
.flowfull .fullside .chatpane { flex: 1 1 auto; height: auto; }
.seg2 { display: inline-flex; align-self: flex-start; padding: 2px; border: 1px solid var(--border); border-radius: 8px; background: var(--muted); }
.seg2 button { border: 0; background: transparent; padding: 4px 14px; border-radius: 6px; cursor: pointer; color: var(--muted-fg); font-weight: 500; }
.seg2 button.on { background: var(--card); color: var(--fg); box-shadow: 0 1px 2px rgb(0 0 0 / .08); }
.flowfull .fullside .detail { box-sizing: border-box; }
.fedges { position: absolute; left: 0; top: 0; pointer-events: none; overflow: visible; }
.fline { fill: none; stroke: var(--muted-fg); stroke-width: 1.6; opacity: .75; }
.fline.on { stroke: var(--primary); stroke-width: 2.4; opacity: 1; }
.fline.temp { stroke: var(--primary); stroke-dasharray: 5 4; opacity: 1; }
.fhead { fill: var(--muted-fg); }
.fhit { fill: none; stroke: transparent; stroke-width: 12; pointer-events: stroke; cursor: pointer; }
.fedgex { position: absolute; width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--primary); background: var(--card); color: var(--primary); font-size: 14px; line-height: 18px; padding: 0; cursor: pointer; z-index: 3; }
.fnode2 { position: absolute; box-sizing: border-box; display: flex; flex-direction: column; gap: 2px; padding: 6px 12px 6px 10px; border: 1px solid var(--border); border-top: 4px solid var(--kind); border-radius: 8px; background: var(--card); cursor: grab; user-select: none; touch-action: none; box-shadow: 0 1px 2px rgb(0 0 0 / .06); z-index: 1; }
.fnode2:hover { border-color: var(--primary); border-top-color: var(--kind); }
.fnode2.on { outline: 2px solid var(--primary); outline-offset: 1px; }
.fnode2.dragging { cursor: grabbing; opacity: .9; box-shadow: 0 6px 16px rgb(0 0 0 / .18); z-index: 2; }
.fnode2.target { outline: 2px dashed var(--primary); outline-offset: 2px; }
.fnode2.decided { background: var(--ok-bg); }
.fnode2 .fkind { font-size: 10.5px; color: var(--kind); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fnode2 .ftitle2 { font-size: 12.5px; font-weight: 600; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fnode2 .fmeta { display: flex; align-items: center; gap: 5px; font-size: 10.5px; color: var(--muted-fg); }
.fdot { width: 7px; height: 7px; border-radius: 50%; border: 1.5px solid var(--muted-fg); }
.fdot.discussing { border-color: var(--hold); background: var(--hold-bg); }
.fdot.decided { border-color: var(--ok); background: var(--ok); }
.fopen { margin-left: auto; color: var(--hold); }
.fport { position: absolute; left: 50%; bottom: -7px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; border: 2px solid var(--card); background: var(--kind); cursor: crosshair; box-shadow: 0 0 0 1px var(--border); }
.fport:hover { transform: scale(1.3); }
.connecting .fnode2 { cursor: crosshair; }
.detail.empty { padding: 18px 16px; }
.detail.empty p { margin: 0; }
.detail.stagecard { border-left: 4px solid var(--kind); }
.dtitle { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; min-width: 0; flex: 1 1 260px; }
.dtitle .ntitle { font-size: 15px; font-weight: 600; flex: 1 1 180px; min-width: 0; }
.dtitle select { width: auto; }
.links { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 4px 0 10px; }
.links .sep { margin-left: 10px; }
.links select { width: auto; font-size: 12px; }
.chip.link { display: inline-flex; align-items: center; gap: 2px; }
.chip.link .icon { padding: 0 2px; }
.ideadetail .idea { border: 0; background: transparent; padding: 0; }

@media (max-width: 980px) {
  .designstage { height: auto; }
  .designgrid { grid-template-columns: 1fr; }
  .fbody { flex-direction: column; }
  .fbody > .fcanvas { width: auto !important; max-width: none; resize: vertical; }
  .fside { contain: none; overflow: visible; }
  .dleft { overflow: visible; }
  .chatpane { height: 70vh; }
}

@media (max-width: 560px) {
  .top { padding: 10px 12px 0; }
  .wrap { padding: 14px 12px 40px; }
  .top .row2 > .muted { display: none; }
}
`
