import { squeeze } from "./numbers.mjs";

export function verifiedNumericLocation(review, finding, pointer, correctedStatus) {
  const anchor = finding.article;
  const quote = anchor?.quote?.match(/^([\d,]+(?:\.\d+)?)\s*%$/);
  if (!finding.id.startsWith("number-") || !quote || finding.registrationField || finding.changeKind
    || (finding.scope && finding.scope !== "own") || finding.comparisonReason === "approximate_expression") return null;
  if (!["충족·일치", "수치 불일치"].includes(correctedStatus) || !Number.isInteger(pointer?.page)
    || !Array.isArray(pointer.rect) || pointer.rect.length !== 4 || !pointer.rect.every(Number.isFinite)) return null;
  const text = review.article.text;
  if (text.slice(anchor.start, anchor.end) !== anchor.quote) return null;
  const matches = (review.pdfs.statistics?.table_values || []).filter(cell => cell.source === "detected_table" && cell.unit === "%"
    && cell.page === pointer.page && cell.rect?.length === 4 && cell.rect.every((coordinate, i) => coordinate === pointer.rect[i]));
  if (matches.length !== 1) return null;
  const [cell] = matches;
  if (!cell.table_title || !cell.row_label || !cell.column_label || !Number.isFinite(cell.value)) return null;
  const decimals = quote[1].split(".")[1]?.length || 0;
  const equal = Math.abs(Number(quote[1].replace(/,/g, "")) - cell.value) < 0.5 * 10 ** -decimals + 1e-9;
  if (equal !== (correctedStatus === "충족·일치")) return null;

  const before = text.slice(Math.max(0, anchor.start - 180), anchor.start);
  const after = text.slice(anchor.end, anchor.end + 130);
  const excerpt = (before + "[대상 수치]" + after).replace(/[\d,]+(?:\.\d+)?\s*%(?:\s*(?:p|포인트))?/gi, "[수치]").replace(/\s+/g, " ").trim();
  return { source: "statistics", page: cell.page, rect: cell.rect,
    example: { excerpt, table: cell.table_title, row: cell.row_label, column: cell.column_label } };
}

export function relevantNumericExamples(cells, examples) {
  const seen = new Set();
  return examples.flatMap(example => {
    if (!["excerpt", "table", "row", "column"].every(k => typeof example?.[k] === "string" && example[k].trim())) return [];
    const key = `${example.table}/${example.row}/${example.column}/${example.excerpt}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const score = Math.max(0, ...cells.map(cell => {
      if (squeeze(cell.table) !== squeeze(example.table)) return 0;
      return 1 + Number(squeeze(cell.column) === squeeze(example.column)) * 2 + Number(squeeze(cell.row) === squeeze(example.row));
    }));
    if (!score) return [];
    const { excerpt, table, row, column } = example;
    return [{ example: { excerpt, table, row, column }, score }];
  }).sort((a, b) => b.score - a.score).slice(0, 2).map(item => item.example);
}
