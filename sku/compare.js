// CSV reader adapted from the supplier-catalog importer.
function catalogInputError(message, line) {
  const error = new Error(message);
  error.csvLine = line;
  return error;
}

function readCatalogCsv(source) {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records = [];
  let line = 1;
  let startLine = 1;
  let fields = [];
  let value = "";
  let quoted = false;
  let closedQuote = false;

  function finishField() {
    fields.push(value);
    value = "";
    closedQuote = false;
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        closedQuote = true;
      } else {
        value += char;
        if (char === "\n") line++;
      }
    } else if (char === ",") {
      finishField();
    } else if (char === "\n") {
      finishField();
      records.push({ line: startLine, fields });
      fields = [];
      startLine = ++line;
    } else if (char === '"' && value === "" && !closedQuote) {
      quoted = true;
    } else if (char === '"' || closedQuote) {
      throw catalogInputError("Invalid CSV quoting on line " + line + ".", line);
    } else {
      value += char;
    }
  }
  if (quoted) throw catalogInputError("Unclosed quoted field starting on line " + startLine + ".", startLine);
  if (text.length && !text.endsWith("\n")) {
    finishField();
    records.push({ line: startLine, fields });
  }
  return records;
}

function numericKey(text, integer) {
  const value = text.trim();
  const valid = integer ? /^\d+$/ : /^\d+(?:\.\d+)?$/;
  if (!valid.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const decimal = fraction.replace(/0+$/, "");
  return whole.replace(/^0+(?=\d)/, "") + (decimal ? "." + decimal : "");
}

function readExport(csv, label) {
  let records;
  try { records = readCatalogCsv(csv); }
  catch (error) { throw new Error(label + ": " + error.message); }
  const header = (records.shift()?.fields || []).map(field => field.trim().toLowerCase());
  const required = ["sku", "price", "stock"];
  if (required.some(field => header.filter(name => name === field).length !== 1)) {
    throw new Error(label + " needs one column each named sku, price and stock.");
  }
  const columns = required.map(field => header.indexOf(field));
  const rows = [];
  for (const {line, fields} of records) {
    if (fields.length === 1 && fields[0] === "") continue;
    if (fields.length !== header.length) throw new Error(label + ": column count differs on line " + line + ".");
    const [sku, price, stock] = columns.map(i => fields[i]);
    rows.push({line, sku, price, stock, priceKey:numericKey(price, false), stockKey:numericKey(stock, true)});
  }
  return rows;
}

function classify({sku, before, after}) {
  if (!sku.trim()) return "Missing SKU";
  if (before.length > 1 || after.length > 1) return "Duplicate SKU";
  if (sku !== sku.trim()) return "SKU spacing";
  if ([...before, ...after].some(row => row.priceKey === null || row.stockKey === null)) return "Invalid value";
  if (!before.length) return "Incoming only";
  if (!after.length) return "Baseline only";
  const priceChanged = before[0].priceKey !== after[0].priceKey;
  const stockChanged = before[0].stockKey !== after[0].stockKey;
  if (priceChanged && stockChanged) return "Price + stock";
  if (priceChanged) return "Price changed";
  if (stockChanged) return "Stock changed";
  return "Match";
}

function compareCsv(baseline, incoming) {
  const groups = new Map();
  const results = [];
  for (const [side, rows] of [["before", readExport(baseline, "Baseline")], ["after", readExport(incoming, "Incoming")]]) {
    for (const row of rows) {
      let group = row.sku.trim() ? groups.get(row.sku) : undefined;
      if (!group) {
        group = {sku:row.sku, before:[], after:[]};
        results.push(group);
        if (row.sku.trim()) groups.set(row.sku, group);
      }
      group[side].push(row);
    }
  }
  return results.map(group => ({...group, status:classify(group)}));
}

function reportCsv(results) {
  const lines = [["sku","status","baseline_line","baseline_price","baseline_stock","incoming_line","incoming_price","incoming_stock"]];
  for (const row of results) {
    const cells = [row.sku, row.status];
    for (const source of [row.before, row.after]) {
      // Duplicate values stay in source-line order without pairing the two sides.
      for (const field of ["line","price","stock"]) cells.push(source.map(item => item[field]).join(" | "));
    }
    lines.push(cells);
  }
  function csvCell(value) {
    let text = String(value);
    if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }
  return lines.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

if (typeof module !== "undefined" && module.exports) module.exports = {compareCsv, reportCsv};
