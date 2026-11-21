// CSV item import for the BOL form: quantity,model/description,rr #,weight
// (one item per line, header optional). Pure functions — covered by Vitest.
//
// Why this exists: the form used to split imported files by replacing every
// comma with ' | ' and feeding the result to the paste parser. That breaks
// the CSV that spreadsheets actually produce — a quoted field containing a
// comma ("Hook block, large") was cut in two, so the description lost its
// second half and the RR # and weight columns shifted one field left (the
// weight ended up holding the RR text and the real weight was dropped).
// parseCsvLine is a real single-line CSV tokenizer (RFC 4180 quoting:
// fields may be double-quoted, "" is an escaped quote, commas inside
// quotes are data), and parseCsvItems maps the four documented columns.
// Records are split by splitCsvRecords, not by raw newlines: a quoted
// field may itself contain a newline (RFC 4180 — spreadsheets wrap long
// descriptions that way), and splitting the file by \n first cut such a
// description in two and dropped the row's RR # and weight entirely.
//
// The RR column is taken as the number it already is: only a label form
// ("RR# 9912" / "RR 9912") is stripped, so a stored-style RR value such as
// "RR-77881" survives intact instead of losing its prefix to a paste-path
// heuristic. Fields beyond the fourth are ignored (declared).
import type { BolItem } from './types';

/** Split one CSV line into fields. Unquoted fields are trimmed; quoted
 *  fields keep their inner content exactly (commas and "" escapes). */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  let wasQuoted = false;
  const push = () => {
    fields.push(wasQuoted ? cur : cur.trim());
    cur = '';
    wasQuoted = false;
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"' && cur.trim() === '') {
      inQuotes = true;
      wasQuoted = true;
      cur = '';
    } else if (ch === ',') {
      push();
    } else {
      cur += ch;
    }
  }
  push();
  return fields;
}

/** Split a whole CSV file into its records (one string per row, quotes
 *  still in place for parseCsvLine). A newline ends a record only when it
 *  is OUTSIDE a quoted field; inside quotes it is data, and "" is an
 *  escaped quote, not the end of the field. \r\n outside quotes is a
 *  single record separator. An unterminated quote at end of file leaves
 *  the last record as-is (best-effort, like the rest of the parser). */
export function splitCsvRecords(text: string): string[] {
  const records: string[] = [];
  let cur = '';
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      cur += ch;
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false;
      }
    } else if (ch === '"' && field.trim() === '') {
      // Same opening rule as parseCsvLine: a quote opens a quoted field
      // only at the start of a field; a stray quote mid-field is data and
      // must not swallow the record separators that follow it.
      inQuotes = true;
      cur += ch;
      field += ch;
    } else if (ch === ',') {
      cur += ch;
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      records.push(cur);
      cur = '';
      field = '';
    } else {
      cur += ch;
      field += ch;
    }
  }
  records.push(cur);
  return records;
}

/** Parse a whole CSV item file into BOL line items. Best-effort, like the
 *  paste parser: blank lines, the header row and lines without a positive
 *  quantity and a description are skipped, never invented. A leading BOM
 *  (Excel exports) is stripped. */
export function parseCsvItems(text: string): BolItem[] {
  const items: BolItem[] = [];
  for (const rawLine of splitCsvRecords(text.replace(/^\uFEFF/, ''))) {
    if (!rawLine.trim()) continue;
    const fields = parseCsvLine(rawLine);
    if ((fields[0] ?? '').trim().toLowerCase() === 'quantity') continue; // header
    if (fields.length < 2) continue;
    const quantity = parseInt(fields[0], 10);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    const modelDescription = (fields[1] ?? '').trim();
    if (!modelDescription) continue;
    const rrNumber = (fields[2] ?? '').trim().replace(/^RR(?:\s*#\s*|\s+)/i, '');
    const weight = (fields[3] ?? '').trim();
    items.push({ quantity, modelDescription, rrNumber, weight });
  }
  return items;
}
