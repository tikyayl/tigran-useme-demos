"use strict";
const SAMPLE_BASELINE = "sku,price,stock\n0007,12.50,8\n7,12,4\nFELT-02,7.50,16\nCLIP-04,3.25,7\nTRAY-06,19,2\nCORD-03,8.00,0\n";
const SAMPLE_INCOMING = "sku,price,stock\n0007,13.00,5\n7,12.00,4\nFELT-02,7.50,12\nCLIP-04,3.25,7\nCLIP-04,3.50,9\nPAD-08,4.25,10\nCORD-03,8,0\n,5.40,6\n";
const byId = id => document.getElementById(id);
let report = [], reportUrl = "", generation = 0, visibleCount = 25;
function note(message, error = false) {
  byId("feedback").textContent = message;
  byId("feedback").dataset.error = String(error);
}
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function detail(group) {
  const item = node("details", undefined, "item");
  const heading = node("summary");
  heading.append(node("code", group.sku.trim() ? group.sku : "(blank SKU)"),
    node("span", group.status, group.status === "Match" ? "badge match" : "badge"));
  const values = node("div", undefined, "values");
  for (const [label, rows] of [["Baseline", group.before], ["Incoming", group.after]]) {
    const part = node("div");
    part.append(node("strong", label));
    if (!rows.length) part.append(node("span", "No source row", "line"));
    for (const row of rows) part.append(node("span", "Line " + row.line + " · Price " + (row.price || "blank") + " · Stock " + (row.stock || "blank"), "line"));
    values.append(part);
  }
  item.append(heading, values);
  return item;
}
function draw() {
  const rows = byId("show-matches").checked ? report : report.filter(row => row.status !== "Match");
  byId("rows").replaceChildren(...rows.slice(0, visibleCount).map(detail));
  byId("more").hidden = visibleCount >= rows.length;
}
function resetOutput() {
  if (reportUrl) URL.revokeObjectURL(reportUrl);
  reportUrl = "";
  report = [];
  byId("result").hidden = true;
  byId("download").hidden = true;
  byId("download").removeAttribute("href");
  byId("rows").replaceChildren();
}
async function compare() {
  const ticket = ++generation;
  resetOutput();
  const a = byId("before").files[0], b = byId("after").files[0];
  if (!!a !== !!b) { note("Choose both files or load the sample pair.", true); return; }
  note("Reading files…");
  try {
    const sources = a ? await Promise.all([a, b].map(async file => new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer()))) : [SAMPLE_BASELINE, SAMPLE_INCOMING];
    if (generation !== ticket) return;
    report = compareCsv(...sources);
    const matches = report.filter(row => row.status === "Match").length;
    byId("summary").textContent = (report.length - matches) + " to review · " + matches + " exact matches";
    visibleCount = 25;
    byId("show-matches").checked = false;
    draw();
    byId("result").hidden = false;
    reportUrl = URL.createObjectURL(new Blob([reportCsv(report)], {type:"text/csv;charset=utf-8"}));
    const download = byId("download");
    download.href = reportUrl; download.hidden = false;
    note(a ? a.name + " compared with " + b.name + "." : "Compared baseline.csv and incoming.csv (sample data).");
  } catch (error) {
    if (ticket === generation) note(error.message || "Could not read both files.", true);
  }
}
for (const id of ["before","after"]) byId(id).addEventListener("change", () => {
  generation++; resetOutput(); note("Choose both files, then select Compare files.");
});
byId("sample").addEventListener("click", () => {
  byId("before").value = ""; byId("after").value = ""; compare();
});
byId("compare").addEventListener("click", compare);
byId("show-matches").addEventListener("change", () => {visibleCount = 25; draw();});
byId("more").addEventListener("click", () => {visibleCount += 25; draw();});
compare();
