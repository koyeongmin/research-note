// Styles of the version views (editor/vview.ts), scoped to .vview inside the research note.
// The data colours (diff states, chart series) have light and dark steps.
export const vviewCss = `
.vview {
  --add: #1a7f37; --add-bg: color-mix(in srgb, #1a7f37 12%, var(--card));
  --chg: #b35900; --chg-bg: color-mix(in srgb, #f2a600 18%, var(--card));
  --del: #cf222e; --del-bg: color-mix(in srgb, #cf222e 10%, var(--card));
  --run: #257de0;
  --edge: color-mix(in srgb, var(--fg) 35%, transparent);
  --s1: #257de0; --s2: #f47230; --s3: #00b894; --s4: #f2a600;
  --s5: #ee7fac; --s6: #008a17; --s7: #6a4ce2; --s8: #ec4647;
  --ref: #8a8a8a;
}
html.dark .vview {
  --add: #3fb950; --add-bg: color-mix(in srgb, #3fb950 16%, var(--card));
  --chg: #e3a008; --chg-bg: color-mix(in srgb, #e3a008 16%, var(--card));
  --del: #f85149; --del-bg: color-mix(in srgb, #f85149 14%, var(--card));
  --run: #338ced;
  --s1: #338ced; --s2: #e76624; --s3: #00a888; --s4: #d28e05;
  --s5: #e24d8b; --s6: #0aac23; --s7: #9887ef; --s8: #eb6263;
  --ref: #9c9c9c;
}
.vview pre { margin: 0; white-space: pre-wrap; word-break: break-word; }
.vview .status { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 1px 8px; border-radius: 99px; border: 1px solid var(--border); white-space: nowrap; }
.vview .status::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--muted-fg); }
.vview .status.success::before { background: var(--add); }
.vview .status.failed::before { background: var(--del); }
.vview .status.running::before { background: var(--run); }
.vview .status.abandoned::before { background: var(--chg); }

.vview .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
.vview .card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; min-width: 0; }
.vview .card h3 { font-size: 12px; font-weight: 600; color: var(--muted-fg); margin: 0 0 6px; }
.vview .card p { margin: 0; white-space: pre-wrap; }
.vview .section { margin-top: 20px; }
.vview .section > h2 { font-size: 14px; font-weight: 600; margin: 0 0 8px; }
.vview .stats { display: flex; flex-wrap: wrap; gap: 12px; }
.vview .stat { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 14px; min-width: 130px; }
.vview .stat .k { font-size: 11px; color: var(--muted-fg); }
.vview .stat .v { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.vview .stat .d { font-size: 11px; font-variant-numeric: tabular-nums; color: var(--muted-fg); }
.vview .up { color: var(--add); } .vview .down { color: var(--del); }
.vview .empty { color: var(--muted-fg); padding: 24px; text-align: center; border: 1px dashed var(--border); border-radius: var(--radius); }

.vview ul.changes { margin: 0; padding-left: 18px; }
.vview ul.changes li { margin: 2px 0; }
.vview .file { font-family: var(--mono); font-size: 11px; background: var(--muted); padding: 0 5px; border-radius: 4px; margin-right: 6px; }
.vview .chips { display: flex; flex-wrap: wrap; gap: 4px; }

.vview table.t { border-collapse: separate; border-spacing: 0; width: 100%; font-variant-numeric: tabular-nums; }
.vview table.t th, .vview table.t td { text-align: left; padding: 5px 10px; border-bottom: 1px solid var(--border); white-space: nowrap; }
.vview table.t th { font-size: 11px; font-weight: 600; color: var(--muted-fg); position: sticky; top: 0; background: var(--bg); }
.vview .tablewrap { overflow: auto; max-height: 70vh; border: 1px solid var(--border); border-radius: var(--radius); }
.vview table.hp td:first-child, .vview table.hp th:first-child { position: sticky; left: 0; background: var(--bg); z-index: 1; font-family: var(--mono); font-size: 12px; }
.vview table.hp th:first-child { z-index: 2; }
.vview table.hp td.diff { background: var(--chg-bg); }
.vview table.hp td.selcol, .vview table.hp th.selcol { box-shadow: inset 1px 0 var(--primary), inset -1px 0 var(--primary); }
.vview table.hp th button { border: 0; background: none; padding: 0; cursor: pointer; font: inherit; color: inherit; text-align: left; }
.vview table.hp td.unset { color: var(--muted-fg); }

.vview .toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
.vview .btn.on { background: var(--accent); border-color: var(--primary); }
.vview .legend { display: inline-flex; gap: 12px; font-size: 12px; color: var(--muted-fg); align-items: center; flex-wrap: wrap; }
.vview .sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; border: 1.5px solid; vertical-align: -2px; margin-right: 4px; }
.vview .sw.add { background: var(--add-bg); border-color: var(--add); }
.vview .sw.chg { background: var(--chg-bg); border-color: var(--chg); }
.vview .sw.del { background: var(--del-bg); border-color: var(--del); border-style: dashed; }
.vview .sw.ext { background: var(--card); border-color: color-mix(in srgb, var(--fg) 55%, transparent); border-style: dashed; }
.vview .archnav { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 10px; }
.vview .archnav .btn .muted { font-size: 11px; }
.vview .archnav .crumbs { font-size: 13px; margin-left: 4px; }
.vview .archnav .crumbs a { color: var(--primary); text-decoration: none; }
.vview .archnav .crumbs a:hover { text-decoration: underline; }
.vview .side .inside { margin-top: 10px; font-size: 12px; }
.vview .side .inside ul { margin: 4px 0 0; padding-left: 16px; }
.vview .side .inside li { margin: 1px 0; overflow-wrap: anywhere; }
.vview .note { font-size: 12px; padding: 8px 12px; border-radius: var(--radius); background: var(--muted); margin-bottom: 10px; }
.vview .note.warn { background: var(--chg-bg); }

.vview .archwrap { display: grid; grid-template-columns: 1fr 280px; gap: 12px; align-items: start; }
.vview .graph { overflow: auto; max-height: 70vh; border: 1px solid var(--border); border-radius: var(--radius); background: var(--card); }
.vview .graph svg { display: block; margin: 0 auto; }
.vview .graph .n { cursor: pointer; }
.vview .graph .n rect { fill: var(--card); stroke: color-mix(in srgb, var(--fg) 30%, transparent); stroke-width: 1; }
.vview .graph .n.op rect { fill: var(--muted); }
.vview .graph .n.io rect { fill: var(--accent); stroke: var(--primary); }
.vview .graph .n.group rect { stroke-width: 2; }
.vview .graph .n.ext rect { stroke-dasharray: 5 3; stroke-width: 1.5; stroke: color-mix(in srgb, var(--fg) 55%, transparent); }
.vview .graph .n.added rect { fill: var(--add-bg); stroke: var(--add); stroke-width: 1.5; }
.vview .graph .n.changed rect { fill: var(--chg-bg); stroke: var(--chg); stroke-width: 1.5; }
.vview .graph .n.sel rect { stroke: var(--primary); stroke-width: 2.5; }
.vview .graph .n:hover rect { stroke: var(--primary); }
.vview .graph text { fill: var(--fg); font-size: 12px; }
.vview .graph text.l2 { fill: var(--muted-fg); font-size: 11px; }
.vview .graph text.mono { font-family: var(--mono); }
.vview .graph path.e { fill: none; stroke: var(--edge); stroke-width: 1.5; }
.vview .graph path.e.added { stroke: var(--add); }
.vview .graph .arrow { fill: var(--edge); }
.vview .side { position: sticky; top: 0; }
.vview .side dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 3px 10px; font-size: 12px; }
.vview .side dt { color: var(--muted-fg); }
.vview .side dd { margin: 0; word-break: break-word; }
.vview .side .was { color: var(--muted-fg); text-decoration: line-through; }
.vview details summary { cursor: pointer; color: var(--muted-fg); font-size: 12px; margin: 8px 0; }

.vview .flow { display: flex; flex-direction: column; align-items: stretch; max-width: 640px; }
.vview .step { display: grid; grid-template-columns: 28px 1fr; gap: 10px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 12px; }
.vview .step.added { background: var(--add-bg); border-color: var(--add); }
.vview .step.changed { background: var(--chg-bg); border-color: var(--chg); }
.vview .step .num { width: 24px; height: 24px; border-radius: 50%; background: var(--muted); display: grid; place-items: center; font-size: 11px; font-weight: 600; }
.vview .step .lbl { font-weight: 600; }
.vview .step .kind { font-size: 11px; color: var(--muted-fg); margin-left: 6px; font-weight: 400; }
.vview .step .det { color: var(--muted-fg); white-space: pre-wrap; }
.vview .step .was { font-size: 11px; color: var(--muted-fg); text-decoration: line-through; }
.vview .arrowdown { text-align: center; color: var(--muted-fg); line-height: 1; padding: 3px 0; }

.vview .charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 12px; }
.vview .chart { position: relative; }
.vview .chart h3 { font-family: var(--mono); }
.vview .chart svg { width: 100%; height: auto; display: block; overflow: visible; }
.vview .chart .grid line { stroke: var(--border); }
.vview .chart .axis text { fill: var(--muted-fg); font-size: 11px; font-variant-numeric: tabular-nums; }
.vview .chart .series path { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.vview .chart .hair { stroke: var(--muted-fg); stroke-width: 1; vector-effect: non-scaling-stroke; }
.vview .chart .dot { stroke: var(--card); stroke-width: 2; vector-effect: non-scaling-stroke; }
.vview .chart .lg { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 11px; color: var(--muted-fg); margin-top: 4px; }
.vview .chart .key { display: inline-block; width: 14px; height: 0; border-top: 2px solid; vertical-align: middle; margin-right: 4px; }
.vview .chart .key.dash { border-top-style: dashed; }
.vview .tip { position: absolute; pointer-events: none; background: var(--orca-popover, var(--card)); color: var(--orca-popover-foreground, var(--fg)); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; font-size: 11px; box-shadow: 0 4px 14px rgba(0,0,0,.12); white-space: nowrap; z-index: 5; }
.vview .tip .x { color: var(--muted-fg); margin-bottom: 2px; }
.vview .tip .r { display: flex; gap: 6px; align-items: center; }
.vview .tip .r b { font-variant-numeric: tabular-nums; }

.vview .media { margin-top: 18px; }
.vview .media .mblock { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 12px; margin-bottom: 12px; }
.vview .media .mtop { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
.vview .media .mtop h4 { margin: 0; font-family: var(--mono); font-size: 13px; }
.vview .media .mslide { position: relative; flex: 1; min-width: 140px; max-width: 420px; padding-bottom: 6px; }
.vview .media .mslide input[type=range] { width: 100%; margin: 0; accent-color: var(--primary); }
.vview .media .mslide .ticks { position: absolute; left: 8px; right: 8px; bottom: 0; height: 4px; }
.vview .media .mslide .ticks i { position: absolute; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%; background: var(--muted-fg); }
.vview .media .mgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
.vview .media .mcell { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.vview .media .mhead { font-size: 11px; color: var(--muted-fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vview .media .mthumb { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 4 / 3; padding: 0; background: var(--muted); border: 1px solid var(--border); border-radius: 6px; overflow: hidden; cursor: pointer; color: inherit; font: inherit; }
.vview .media .mthumb:disabled { cursor: default; }
.vview .media .mthumb:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.vview .media .mthumb img { width: 100%; height: 100%; object-fit: contain; image-rendering: auto; }
.vview .media .mthumb .play { position: absolute; width: 36px; height: 36px; border-radius: 50%; background: rgba(0,0,0,.55); color: #fff; display: grid; place-items: center; font-size: 14px; padding-left: 3px; box-sizing: border-box; }
.vview .media .mcell.none .mthumb { cursor: default; border-style: dashed; }
.vview .media .mcap { color: var(--muted-fg); white-space: pre-wrap; overflow-wrap: anywhere; }
.vview .media .mrow { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.vview .media-hint { margin-top: 14px; }

@media (max-width: 900px) { .vview .archwrap { grid-template-columns: 1fr; } }
`
