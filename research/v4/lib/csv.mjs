export function escapeCsv(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function stringifyCsv(rows, columns) {
  return `${columns.join(",")}\n${rows.map((row) => columns.map((column) => escapeCsv(row[column])).join(",")).join("\n")}\n`;
}

// Append data to an existing one-header CSV without repeating the header.
export function stringifyCsvRows(rows, columns) {
  return rows.length ? stringifyCsv(rows, columns).slice(columns.join(",").length + 1) : "";
}

export function parseCsv(text) {
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ",") { record.push(field); field = ""; }
    else if (char === "\n") {
      record.push(field);
      if (record.some((value) => value.length > 0)) records.push(record);
      record = []; field = "";
    } else if (char !== "\r") field += char;
  }
  if (quoted) throw new Error("CSV contains an unterminated quoted field.");
  if (field.length > 0 || record.length > 0) {
    record.push(field);
    if (record.some((value) => value.length > 0)) records.push(record);
  }
  if (records.length === 0) return [];
  const [header, ...data] = records;
  if (new Set(header).size !== header.length) throw new Error("CSV has duplicate header names.");
  return data.map((values, index) => {
    if (values.length !== header.length) throw new Error(`CSV record ${index + 2} has ${values.length} values; expected ${header.length}.`);
    return Object.fromEntries(header.map((name, column) => [name, values[column]]));
  });
}
