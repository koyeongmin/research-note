// Styles of the Paper and References tabs.

export const paperCss = `
.paper.final .rrow { margin-bottom: 6px; }
.badge.warn { background: var(--err-bg); color: var(--err); }
.warnline { color: var(--err); margin: 4px 0; }
.paper .ferr { margin: 6px 0; padding: 8px 10px; border-radius: 6px; background: var(--err-bg); font-family: var(--mono); font-size: 11.5px; white-space: pre-wrap; max-height: 160px; overflow: auto; }
.paper .fchecks { display: grid; gap: 8px; margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--border); }
.paper .fgroup { display: grid; gap: 4px; justify-items: start; }
.paper .fchk { margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.6; max-height: 150px; overflow-y: auto; }
.paper .fchk li { font-family: var(--mono); font-size: 11.5px; word-break: break-word; }
.paper .ptpl { display: grid; gap: 6px; margin-bottom: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); }
.paper .ptpl code, .paper .pfiles code { font-family: var(--mono); font-size: 12px; }
.paper .pfiles summary { cursor: pointer; }
.paper .pfiles ul { margin: 6px 0 0; padding-left: 18px; max-height: 180px; overflow-y: auto; columns: 2 220px; }
.paper .pfiles li { font-size: 12px; line-height: 1.6; break-inside: avoid; }
.paper .pgrid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(110px, 1fr); gap: 10px; margin-top: 12px; }
.ptabs { overflow: visible; margin: 0 0 10px; }
.paper .pplan { margin-top: 10px; }
.paper .pplan summary { cursor: pointer; }
.paper .pplan textarea { margin-top: 4px; }
.paper .ostart { display: grid; gap: 8px; margin: 4px 0 10px; }
.paper .ostart .row { display: flex; flex-wrap: wrap; gap: 6px; }
.paper .osecs { display: grid; gap: 10px; margin: 4px 0 10px; }
.paper .osec { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; display: grid; gap: 6px; background: var(--bg); }
.paper .osec > .btn { justify-self: start; }
.paper .ohead .rtitle { flex: 1 1 200px; font-weight: 600; }
.paper .onum { flex: 0 0 auto; min-width: 22px; height: 22px; border-radius: 11px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 600; background: var(--muted); }
.paper .opoints { display: grid; gap: 3px; padding-left: 4px; }
.paper .orow { display: flex; align-items: center; gap: 6px; }
.paper .odot { flex: 0 0 auto; width: 12px; text-align: center; color: var(--fg-muted, inherit); opacity: .7; }
.paper .orow .opoint { flex: 1 1 auto; min-width: 0; border-color: transparent; background: transparent; padding: 3px 6px; }
.paper .orow .opoint:hover { border-color: var(--border); }
.paper .orow .opoint:focus { border-color: var(--accent, var(--border)); background: var(--card); }
.paper .orow .icon { opacity: 0; }
.paper .orow:hover .icon, .paper .orow:focus-within .icon { opacity: 1; }
.paper .orefs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding-top: 6px; border-top: 1px dashed var(--border); }
.paper .oref { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; }
.paper .oref .ok { color: var(--ok); }
.paper .oref .icon { padding: 0 2px; }
.paper .orefs select { width: auto; max-width: 260px; }
.paper .orefs .orefnew { flex: 1 1 200px; min-width: 160px; }
.paper .pskill { display: grid; gap: 8px; margin-top: 10px; }
.paper .psec .pnote { width: 100%; box-sizing: border-box; }
.paper .pgrid label, .paper .pguide { display: grid; gap: 4px; }
.paper .plimit { margin-top: 10px; display: grid; gap: 4px; }
.paper .plimit p { margin: 0; }
.paper input.pnum { width: 64px; flex: 0 0 auto; text-align: right; }
.paper .pcheck { display: inline-flex; align-items: center; gap: 4px; }
.paper .opages { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; }
.paper .opages input.pnum { width: 52px; padding: 3px 6px; }
.paper .pguide { margin-top: 10px; }
.paper .pgrid input.bad { border-color: var(--err); }
.paper .rrow { flex-wrap: wrap; }
.paper .psecs { display: grid; gap: 8px; margin: 4px 0 8px; }
.paper .psec { border: 1px solid var(--border); border-left: 4px solid var(--pc, var(--border)); border-radius: 8px; padding: 8px 10px; display: grid; gap: 6px; background: var(--bg); }
.paper .psec .rtitle { flex: 1 1 200px; }
.paper .psec select { width: auto; }
.paper .psec.outline { --pc: var(--hold); }
.paper .psec.draft { --pc: var(--ai); }
.paper .psec.polished { --pc: var(--ok); }
.lib .vtabs { overflow: visible; margin-top: 2px; }
.lib .lgroup { font-size: 13px; margin: 14px 0 4px; }
.lib .rplan { gap: 4px; align-items: center; }
.lib .rplan .chip { font-size: 12px; padding: 1px 8px; }
.lib .lsearch { width: 100%; box-sizing: border-box; margin: 4px 0 2px; }
.lib .lref .rtitle { flex: 1 1 240px; }
.lib .rkey { font-family: var(--mono); font-size: 11.5px; padding: 1px 6px; border-radius: 4px; background: var(--muted); }
.lib .rmeta .rauth { flex: 2 1 200px; }
.lib .rmeta .ryear { flex: 0 0 64px; width: 64px; }
.lib .rmeta .rvenue { flex: 1 1 140px; }
.lib .rurl { flex: 1 1 200px; }
.lib .ruses { display: grid; gap: 4px; padding: 6px 8px; border-radius: 6px; background: var(--card); border: 1px dashed var(--border); }
.lib .ruse { display: flex; gap: 6px; align-items: center; }
.lib .ruse .rwhere { flex: 0 1 170px; min-width: 90px; }
.lib .ruse .rwhat { flex: 1 1 auto; min-width: 0; }
.lib .ruse .rwhat.needs { border-style: dashed; }
.lib .ruses .btn { justify-self: start; }
@media (max-width: 760px) {
  .paper .pgrid { grid-template-columns: 1fr; }
  .lib .ruse { flex-wrap: wrap; }
}
`
