// CSV reader adapted from the supplier-catalog importer.
function catalogInputError(message, line) {
  const error = new Error(message);
  error.csvLine = line;
  return error;
}

function* readCatalogCsv(text, delimiter) {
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
    } else if (char === delimiter) {
      finishField();
    } else if (char === "\n") {
      finishField();
      yield { line: startLine, fields };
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
    yield { line: startLine, fields };
  }
}

function numericKey(text, integer, decimalMark) {
  const value = text.trim();
  const decimal = decimalMark === "," ? /^\d+(?:,\d+)?$/ : /^\d+(?:\.\d+)?$/;
  const valid = integer ? /^\d+$/ : decimal;
  if (!valid.test(value)) return null;
  const [whole, fraction = ""] = value.split(decimalMark);
  const significant = fraction.replace(/0+$/, "");
  return whole.replace(/^0+(?=\d)/, "") + (significant ? "." + significant : "");
}

// Select by recognized columns in the first logical record. Delimiters in
// quoted headings or data cells never decide the file's dialect.
function selectLayout(text) {
  const required = ["sku", "price", "stock"];
  const layouts = [];
  const errors = [];
  for (const delimiter of [",", ";"]) {
    const records = readCatalogCsv(text, delimiter);
    let first;
    try { first = records.next().value; }
    catch (error) { errors.push(error); continue; }
    const header = (first?.fields || []).map(field => {
      const name = field.trim().toLowerCase();
      if (delimiter === ";" && name === "cena") return "price";
      if (delimiter === ";" && name === "stan") return "stock";
      return name;
    });
    if (required.every(field => header.filter(name => name === field).length === 1)) {
      layouts.push({records, width:header.length, columns:required.map(field => header.indexOf(field)),
        decimalMark:delimiter === ";" ? "," : "."});
    }
  }
  if (layouts.length === 1) return layouts[0];
  if (errors.length === 2) throw errors[0];
  if (layouts.length > 1) throw new Error("Ambiguous CSV header: both delimiters match.");
  throw new Error("Expected one SKU, price and stock column (semicolon headers also accept Cena and Stan).");
}

function readExport(csv, label) {
  const rows = [];
  try {
    const text = csv.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const {records, width, columns, decimalMark} = selectLayout(text);
    for (const {line, fields} of records) {
      if (fields.length === 1 && fields[0] === "") continue;
      if (fields.length !== width) throw catalogInputError("Column count differs on line " + line + ".", line);
      const [sku, price, stock] = columns.map(i => fields[i]);
      rows.push({line, sku, price, stock, priceKey:numericKey(price, false, decimalMark), stockKey:numericKey(stock, true, decimalMark)});
    }
  } catch (error) {
    throw new Error(label + ": " + error.message);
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
