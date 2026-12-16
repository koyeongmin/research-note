// Styles of the Paper and References tabs.

export const paperCss = `
.paper .ptpl { display: grid; gap: 6px; margin-bottom: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); }
.paper .ptpl code, .paper .pfiles code { font-family: var(--mono); font-size: 12px; }
.paper .pfiles summary { cursor: pointer; }
.paper .pfiles ul { margin: 6px 0 0; padding-left: 18px; max-height: 180px; overflow-y: auto; columns: 2 220px; }
.paper .pfiles li { font-size: 12px; line-height: 1.6; break-inside: avoid; }
.paper .pgrid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(110px, 1fr) minmax(0, 1fr); gap: 10px; margin-top: 12px; }
.paper .pgrid label, .paper .pguide { display: grid; gap: 4px; }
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
