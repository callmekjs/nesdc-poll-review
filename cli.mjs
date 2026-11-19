#!/usr/bin/env node
// 선거여론조사 검산 CLI (0단계)
//
// 사용법:
//   node cli.mjs <입력.json> [--out <결과파일 접두사>] [--csv]
//
// 입력 JSON은 docs/SCHEMA.md 형식(bundle)을 따른다. 결과는 기본적으로
// <입력파일명>.findings.json 으로 저장되며, --csv를 주면 .findings.csv도 함께 만든다.
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, extname } from "node:path";
import { review, Classification } from "./engine/rules.mjs";

function parseArgs(argv) {
  const args = { input: null, out: null, csv: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") {
      args.out = argv[++i];
    } else if (a === "--csv") {
      args.csv = true;
    } else if (!args.input) {
      args.input = a;
    }
  }
  return args;
}

function csvEscape(v) {
  if (v === null || v === undefined) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

const CSV_COLUMNS = [
  "finding_id",
  "rule_id",
  "classification",
  "impact",
  "survey_id",
  "source_file",
  "pdf_page",
  "printed_page",
  "table_number",
  "table_title",
  "row",
  "column",
  "observed",
  "expected",
  "difference",
  "unit",
  "requires_manual_review",
  "explanation",
];

function toCsv(findings) {
  const lines = [CSV_COLUMNS.join(",")];
  for (const f of findings) {
    lines.push(CSV_COLUMNS.map((c) => csvEscape(f[c])).join(","));
  }
  return lines.join("\r\n");
}

const CLASS_ORDER = [
  Classification.ERROR_CONFIRMED,
  Classification.NEEDS_REVIEW,
  Classification.NORMAL,
  Classification.NOT_CHECKABLE,
];

function pad(s, width) {
  s = String(s ?? "");
  // 한글은 터미널에서 보통 2칸 너비이므로 대략적인 폭 보정
  let visualLen = 0;
  for (const ch of s) visualLen += /[　-퟿＀-￯]/.test(ch) ? 2 : 1;
  const padLen = Math.max(0, width - visualLen);
  return s + " ".repeat(padLen);
}

function printConsoleTable(findings) {
  const sorted = [...findings].sort(
    (a, b) => CLASS_ORDER.indexOf(a.classification) - CLASS_ORDER.indexOf(b.classification)
  );
  const header = ["판정", "규칙", "파일", "쪽", "표", "행/열", "관찰값", "기대값", "차이", "설명"];
  const widths = [14, 9, 16, 4, 18, 16, 8, 8, 8, 60];
  console.log(header.map((h, i) => pad(h, widths[i])).join(" | "));
  console.log(widths.map((w) => "-".repeat(w)).join("-+-"));
  for (const f of sorted) {
    const row = [
      f.classification,
      f.rule_id,
      f.source_file ?? "-",
      f.pdf_page ?? "-",
      f.table_title ?? f.table_number ?? "-",
      [f.row, f.column].filter(Boolean).join(" / ") || "-",
      f.observed ?? "-",
      f.expected ?? "-",
      f.difference ?? "-",
      (f.explanation || "").slice(0, 58),
    ];
    console.log(row.map((v, i) => pad(v, widths[i])).join(" | "));
  }
}

function main() {
  const { input, out, csv } = parseArgs(process.argv.slice(2));
  if (!input) {
    console.error("사용법: node cli.mjs <입력.json> [--out <접두사>] [--csv]");
    console.error("예시:   node cli.mjs examples/17324_sample.json --csv");
    process.exit(1);
  }

  let bundle;
  try {
    bundle = JSON.parse(readFileSync(input, "utf8"));
  } catch (err) {
    console.error(`입력 파일을 읽거나 파싱할 수 없음: ${input}`);
    console.error(err.message);
    process.exit(1);
  }

  const { findings, summary } = review(bundle);

  console.log(`\n입력: ${input}`);
  console.log(`검사 항목 수: ${summary.total}건 (사람 확인 필요: ${summary.needs_manual_review}건)\n`);
  if (findings.length === 0) {
    console.log("검증할 항목이 없음(입력 데이터를 확인하세요).");
  } else {
    printConsoleTable(findings);
  }

  console.log("\n판정별 집계:");
  for (const c of CLASS_ORDER) {
    if (summary.by_classification[c]) {
      console.log(`  - ${c}: ${summary.by_classification[c]}건`);
    }
  }

  const outPrefix = out ?? join(dirname(input), basename(input, extname(input)));
  const jsonOutPath = `${outPrefix}.findings.json`;
  writeFileSync(jsonOutPath, JSON.stringify({ input, generated_at: new Date().toISOString(), summary, findings }, null, 2), "utf8");
  console.log(`\n결과 저장: ${jsonOutPath}`);

  if (csv) {
    const csvOutPath = `${outPrefix}.findings.csv`;
    writeFileSync(csvOutPath, "﻿" + toCsv(findings), "utf8"); // BOM 포함(엑셀 한글 깨짐 방지)
    console.log(`결과 저장: ${csvOutPath}`);
  }

  const hasConfirmedError = findings.some((f) => f.classification === Classification.ERROR_CONFIRMED);
  process.exitCode = hasConfirmedError ? 2 : 0;
}

main();
