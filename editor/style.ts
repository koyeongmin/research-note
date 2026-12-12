// Dashboard styles. Surfaces and text come from Orca's theme variables; the few data colours
// (diff states, chart series) have their own light and dark steps, picked by the `light`/`dark`
// class Orca puts on <html>. Chart series: the dataviz reference palette, fixed slot order.

export const css = `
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

  --add: #1a7f37; --add-bg: color-mix(in srgb, #1a7f37 12%, var(--card));
  --chg: #b35900; --chg-bg: color-mix(in srgb, #f2a600 18%, var(--card));
  --del: #cf222e; --del-bg: color-mix(in srgb, #cf222e 10%, var(--card));
  --run: #257de0;
  --edge: color-mix(in srgb, var(--fg) 35%, transparent);

  --s1: #257de0; --s2: #f47230; --s3: #00b894; --s4: #f2a600;
  --s5: #ee7fac; --s6: #008a17; --s7: #6a4ce2; --s8: #ec4647;
  --ref: #8a8a8a;
}
html.dark {
  --add: #3fb950; --add-bg: color-mix(in srgb, #3fb950 16%, var(--card));
  --chg: #e3a008; --chg-bg: color-mix(in srgb, #e3a008 16%, var(--card));
  --del: #f85149; --del-bg: color-mix(in srgb, #f85149 14%, var(--card));
  --run: #338ced;
  --s1: #338ced; --s2: #e76624; --s3: #00a888; --s4: #d28e05;
  --s5: #e24d8b; --s6: #0aac23; --s7: #9887ef; --s8: #eb6263;
  --ref: #9c9c9c;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  background: var(--bg); color: var(--fg);
  font: 13px/1.5 var(--orca-font-sans, system-ui, sans-serif);
}
button, select, input { font: inherit; color: inherit; }
code, pre, .mono { font-family: var(--mono); font-size: 12px; }
pre { margin: 0; white-space: pre-wrap; word-break: break-word; }

.app { display: grid; grid-template-columns: 240px 1fr; height: 100vh; }
.versions { border-right: 1px solid var(--border); overflow-y: auto; padding: 12px 8px; background: var(--card); }
.versions h2 { font-size: 12px; font-weight: 600; color: var(--muted-fg); margin: 4px 8px 8px; text-transform: uppercase; letter-spacing: .04em; }
.vitem { display: block; width: 100%; text-align: left; border: 0; background: none; border-radius: 6px; padding: 7px 8px; cursor: pointer; }
.vitem:hover { background: var(--muted); }
.vitem.sel { background: var(--accent); }
.vitem .t { display: flex; gap: 6px; align-items: baseline; font-weight: 500; }
.vitem .t .id { font-family: var(--mono); font-size: 11px; color: var(--muted-fg); flex: none; }
.vitem .t .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vitem .m { font-size: 11px; color: var(--muted-fg); margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

main { overflow-y: auto; min-width: 0; }
.head { padding: 16px 96px 0 24px; }
.langbtn { position: fixed; top: 10px; right: 14px; z-index: 10; border: 1px solid var(--border); background: var(--card); color: var(--fg); border-radius: 6px; padding: 3px 10px; font-size: 12px; cursor: pointer; }
.langbtn:hover { background: var(--muted); }
.head .row1 { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.head h1 { font-size: 18px; margin: 0; font-weight: 600; }
.head .sub { color: var(--muted-fg); font-size: 12px; margin-top: 2px; }
.head .sub button { border: 0; background: none; padding: 0; color: var(--primary); cursor: pointer; text-decoration: underline; }
.vselect { display: none; margin-bottom: 8px; width: 100%; padding: 6px; border: 1px solid var(--border); border-radius: 6px; background: var(--card); }

.tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--border); padding: 0 20px; margin-top: 12px; overflow-x: auto; }
.tabs button { border: 0; background: none; padding: 8px 12px; cursor: pointer; color: var(--muted-fg); border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; }
.tabs button.on { color: var(--fg); border-bottom-color: var(--primary); font-weight: 500; }
.content { padding: 16px 24px 40px; }

.status { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 1px 8px; border-radius: 99px; border: 1px solid var(--border); white-space: nowrap; }
.status::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--muted-fg); }
.status.success::before { background: var(--add); }
.status.failed::before { background: var(--del); }
.status.running::before { background: var(--run); }
.status.abandoned::before { background: var(--chg); }

.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; min-width: 0; }
.card h3 { font-size: 12px; font-weight: 600; color: var(--muted-fg); margin: 0 0 6px; }
.card p { margin: 0; white-space: pre-wrap; }
.section { margin-top: 20px; }
.section > h2 { font-size: 14px; font-weight: 600; margin: 0 0 8px; }
.stats { display: flex; flex-wrap: wrap; gap: 12px; }
.stat { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 14px; min-width: 130px; }
.stat .k { font-size: 11px; color: var(--muted-fg); }
.stat .v { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.stat .d { font-size: 11px; font-variant-numeric: tabular-nums; color: var(--muted-fg); }
.up { color: var(--add); } .down { color: var(--del); }
.muted { color: var(--muted-fg); }
.empty { color: var(--muted-fg); padding: 24px; text-align: center; border: 1px dashed var(--border); border-radius: var(--radius); }

ul.changes { margin: 0; padding-left: 18px; }
ul.changes li { margin: 2px 0; }
.file { font-family: var(--mono); font-size: 11px; background: var(--muted); padding: 0 5px; border-radius: 4px; margin-right: 6px; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }

table.t { border-collapse: separate; border-spacing: 0; width: 100%; font-variant-numeric: tabular-nums; }
table.t th, table.t td { text-align: left; padding: 5px 10px; border-bottom: 1px solid var(--border); white-space: nowrap; }
table.t th { font-size: 11px; font-weight: 600; color: var(--muted-fg); position: sticky; top: 0; background: var(--bg); }
.tablewrap { overflow: auto; max-height: 70vh; border: 1px solid var(--border); border-radius: var(--radius); }
table.hp td:first-child, table.hp th:first-child { position: sticky; left: 0; background: var(--bg); z-index: 1; font-family: var(--mono); font-size: 12px; }
table.hp th:first-child { z-index: 2; }
table.hp td.diff { background: var(--chg-bg); }
table.hp td.selcol, table.hp th.selcol { box-shadow: inset 1px 0 var(--primary), inset -1px 0 var(--primary); }
table.hp th button { border: 0; background: none; padding: 0; cursor: pointer; font: inherit; color: inherit; text-align: left; }
table.hp td.unset { color: var(--muted-fg); }

.toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
.btn { border: 1px solid var(--border); background: var(--card); padding: 4px 10px; border-radius: 6px; cursor: pointer; }
.btn:hover { background: var(--muted); }
.btn.on { background: var(--accent); border-color: var(--primary); }
.legend { display: inline-flex; gap: 12px; font-size: 12px; color: var(--muted-fg); align-items: center; flex-wrap: wrap; }
.sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; border: 1.5px solid; vertical-align: -2px; margin-right: 4px; }
.sw.add { background: var(--add-bg); border-color: var(--add); }
.sw.chg { background: var(--chg-bg); border-color: var(--chg); }
.sw.del { background: var(--del-bg); border-color: var(--del); border-style: dashed; }
.note { font-size: 12px; padding: 8px 12px; border-radius: var(--radius); background: var(--muted); margin-bottom: 10px; }
.note.warn { background: var(--chg-bg); }

.archwrap { display: grid; grid-template-columns: 1fr 280px; gap: 12px; align-items: start; }
.graph { overflow: auto; max-height: calc(100vh - 230px); border: 1px solid var(--border); border-radius: var(--radius); background: var(--card); }
.graph svg { display: block; margin: 0 auto; }
.graph .n { cursor: pointer; }
.graph .n rect { fill: var(--card); stroke: color-mix(in srgb, var(--fg) 30%, transparent); stroke-width: 1; }
.graph .n.op rect { fill: var(--muted); }
.graph .n.io rect { fill: var(--accent); stroke: var(--primary); }
.graph .n.group rect { stroke-width: 2; }
.graph .n.added rect { fill: var(--add-bg); stroke: var(--add); stroke-width: 1.5; }
.graph .n.changed rect { fill: var(--chg-bg); stroke: var(--chg); stroke-width: 1.5; }
.graph .n.sel rect { stroke: var(--primary); stroke-width: 2.5; }
.graph .n:hover rect { stroke: var(--primary); }
.graph text { fill: var(--fg); font-size: 12px; }
.graph text.l2 { fill: var(--muted-fg); font-size: 11px; }
.graph text.mono { font-family: var(--mono); }
.graph path.e { fill: none; stroke: var(--edge); stroke-width: 1.5; }
.graph path.e.added { stroke: var(--add); }
.graph .arrow { fill: var(--edge); }
.side { position: sticky; top: 0; }
.side dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 3px 10px; font-size: 12px; }
.side dt { color: var(--muted-fg); }
.side dd { margin: 0; word-break: break-word; }
.side .was { color: var(--muted-fg); text-decoration: line-through; }
details summary { cursor: pointer; color: var(--muted-fg); font-size: 12px; margin: 8px 0; }

.flow { display: flex; flex-direction: column; align-items: stretch; max-width: 640px; }
.step { display: grid; grid-template-columns: 28px 1fr; gap: 10px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 12px; }
.step.added { background: var(--add-bg); border-color: var(--add); }
.step.changed { background: var(--chg-bg); border-color: var(--chg); }
.step .num { width: 24px; height: 24px; border-radius: 50%; background: var(--muted); display: grid; place-items: center; font-size: 11px; font-weight: 600; }
.step .lbl { font-weight: 600; }
.step .kind { font-size: 11px; color: var(--muted-fg); margin-left: 6px; font-weight: 400; }
.step .det { color: var(--muted-fg); white-space: pre-wrap; }
.step .was { font-size: 11px; color: var(--muted-fg); text-decoration: line-through; }
.arrowdown { text-align: center; color: var(--muted-fg); line-height: 1; padding: 3px 0; }

.charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 12px; }
.chart { position: relative; }
.chart h3 { font-family: var(--mono); }
.chart svg { width: 100%; height: auto; display: block; overflow: visible; }
.chart .grid line { stroke: var(--border); }
.chart .axis text { fill: var(--muted-fg); font-size: 11px; font-variant-numeric: tabular-nums; }
.chart .series path { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.chart .hair { stroke: var(--muted-fg); stroke-width: 1; vector-effect: non-scaling-stroke; }
.chart .dot { stroke: var(--card); stroke-width: 2; vector-effect: non-scaling-stroke; }
.chart .lg { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 11px; color: var(--muted-fg); margin-top: 4px; }
.chart .key { display: inline-block; width: 14px; height: 0; border-top: 2px solid; vertical-align: middle; margin-right: 4px; }
.chart .key.dash { border-top-style: dashed; }
.tip { position: absolute; pointer-events: none; background: var(--orca-popover, var(--card)); color: var(--orca-popover-foreground, var(--fg)); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; font-size: 11px; box-shadow: 0 4px 14px rgba(0,0,0,.12); white-space: nowrap; z-index: 5; }
.tip .x { color: var(--muted-fg); margin-bottom: 2px; }
.tip .r { display: flex; gap: 6px; align-items: center; }
.tip .r b { font-variant-numeric: tabular-nums; }

@media (max-width: 760px) {
  .app { grid-template-columns: 1fr; }
  .versions { display: none; }
  .vselect { display: block; }
  .archwrap { grid-template-columns: 1fr; }
  .head, .content { padding-left: 16px; padding-right: 16px; }
  .head { padding-right: 88px; }
}
`
