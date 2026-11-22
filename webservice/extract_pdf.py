"""Extract auditable text and table cells from an uploaded PDF (JSON on stdin/stdout)."""
import base64
import concurrent.futures
import contextlib
import io
from itertools import groupby
import json
import os
import re
import subprocess
import sys

import fitz


NUMBER = re.compile(r"^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:%p|%|명)?$")


def clean_number(raw):
    value = re.sub(r"\s+", "", raw or "")
    if not NUMBER.fullmatch(value):
        return None
    unit = "%p" if value.endswith("%p") else "%" if value.endswith("%") else "명" if value.endswith("명") else None
    try:
        return {"value": float(re.sub(r"[%p명,]", "", value)), "unit": unit, "raw": value}
    except ValueError:
        return None


def ocr_words(page):
    # OCR is a fallback only. It never makes a page authoritative for comparison.
    pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
    try:
        result = subprocess.run(
            ["tesseract", "stdin", "stdout", "tsv", "-l", "kor+eng"],
            input=pix.tobytes("png"), capture_output=True, timeout=45, check=True,
        )
    except (OSError, subprocess.SubprocessError):
        return []
    words = []
    for line in result.stdout.decode("utf-8", "replace").splitlines()[1:]:
        cols = line.split("\t", 11)
        if len(cols) < 12 or not cols[11].strip():
            continue
        try:
            confidence = float(cols[10])
            x, y, w, h = map(float, cols[6:10])
        except ValueError:
            continue
        if confidence < 55:
            continue
        words.append({"text": cols[11].strip(), "rect": [x / 2, y / 2, (x + w) / 2, (y + h) / 2], "confidence": confidence})
    return words


def extract_percentage_grid(table, grid, words, title, page_number, table_index):
    """Use header column bounds when body cell edges split decimals or omit a column."""
    columns = table.rows[0].cells
    header = grid[0]
    values = []
    for row, raw in zip(table.rows[1:], grid[1:]):
        _, top, _, bottom = row.bbox
        row_words = [w for w in words if top <= (w["rect"][1] + w["rect"][3]) / 2 < bottom]
        label = str(raw[1] or raw[0] or "").strip()
        if not label:
            continue
        if re.fullmatch(r"[■\s]*전\s*체[■\s]*", label):
            label = "전체"
        elif raw[1] and "." in label and row.cells[1]:
            # Region names use dots that can be extracted on a separate text line.
            left, _, right, _ = row.cells[1]
            label_words = [w for w in row_words if left <= w["rect"][0] < right]
            label = " ".join(w["text"] for w in sorted(label_words, key=lambda w: w["rect"][0])) or label
            label = re.sub(r"\s*\.\s*", "·", label)
        label = " ".join(label.split())
        for index, bounds in enumerate(columns[4:], start=4):
            if not bounds or not header[index]:
                continue
            left, _, right, _ = bounds
            in_column = [w for w in row_words if left <= (w["rect"][0] + w["rect"][2]) / 2 < right]
            if len(in_column) != 1:
                continue
            word = in_column[0]
            parsed = clean_number(word["text"])
            if not parsed or parsed["unit"] not in (None, "%") or not 0 <= parsed["value"] <= 100:
                continue
            column = re.sub(r"[\s*]", "", header[index])
            values.append({
                **parsed, "unit": "%", "context": f"{title} / {label} / {column}",
                "table_title": title, "row_label": label, "column_label": column,
                "page": page_number, "rect": word["rect"], "table_index": table_index,
                "source": "detected_table", "verified": False,
            })
    return values


def extract_range(raw, start, end):
    """start~end-1 쪽의 개별 표를 추출한다."""
    doc = fitz.open(stream=raw, filetype="pdf")
    pages, values = [], []
    for index in range(start, end):
        page = doc[index]
        text = page.get_text("text", sort=True)
        words = [{"text": w[4], "rect": [round(v, 2) for v in w[:4]]} for w in page.get_text("words", sort=True)]
        method = "text"
        if len(text.strip()) < 20:
            words = ocr_words(page)
            text = " ".join(w["text"] for w in words)
            method = "ocr_unverified" if words else "extraction_failed"
        page_record = {
            "number": index + 1, "width": round(page.rect.width, 2), "height": round(page.rect.height, 2),
            "text": text, "words": words, "method": method,
        }
        pages.append(page_record)
        if method != "text":
            continue
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                tables = page.find_tables()
        except Exception:
            tables = []
        previous_bottom = 0
        for table_index, table in enumerate(tables):
            above = page.get_text("text", clip=fitz.Rect(0, previous_bottom, page.rect.width, table.bbox[1]), sort=True)
            previous_bottom = table.bbox[3]
            # 표 하나가 특이한 형태(병합 셀 등)라 파싱 중 예외가 나도, 이 표만 건너뛰고
            # 나머지 표·페이지는 그대로 추출한다(2026-11-20: 표 하나의 오류가 PDF 전체
            # 추출 실패로 번지지 않도록).
            try:
                grid = table.extract()
                if len(grid) < 2 or not grid[0]:
                    continue
                header_rows = 2 if len(grid) > 2 and sum(bool(c) for c in grid[1]) >= 2 and not any(clean_number(str(c or "")) for c in grid[1]) else 1
                headers = []
                for col_index in range(table.col_count):
                    parts = [str(grid[header][col_index] or "").strip() for header in range(header_rows)]
                    headers.append(" ".join(part for part in parts if part).replace("\n", " "))
                grid_title = re.search(r"^\s*\d{1,2}\.\s*([^\n]+?)\s+\(\d+\)\s*$", above, re.M)
                if (grid_title and table.col_count >= 6 and re.search(r"Base\s*=\s*전체.*단위:\s*%", grid[0][0] or "", re.S)
                        and all("사례수" in re.sub(r"\s+", "", h or "") for h in grid[0][2:4])):
                    title = grid_title.group(1).strip()
                    values.extend(extract_percentage_grid(table, grid, words, title, index + 1, table_index))
                    continue
                title_match = list(re.finditer(r"\[\s*표\s*\d+\s*\]\s*([^\n]+)", above))
                if not title_match:
                    # "교차표1_정당 지지도"처럼 '교차표/표+번호+밑줄' 형식(미디어토마토 17322). 같은 줄 앞에
                    # "단위: %"가 함께 인쇄되므로 그 뒤의 제목만 잡는다. 이걸 놓치면 9쪽의 표가 전부
                    # 제목 없는 한 표로 합쳐져 '잘 모름' 같은 열이 여러 표에서 겹쳐 회색이 된다(2026-11-22).
                    title_match = list(re.finditer(r"(?<![가-힣])(?:교차표|결과표|표)\s*\d{1,2}\s*[_:]\s*([^\n]+?)\s*$", above, re.M))
                if not title_match:
                    # 기관별로 표 제목이 "[표1] 제목" 대신 "1. 제목"처럼 번호+점으로만 나오는
                    # 경우가 있다(17368 결과표). 이 경우도 놓치면 표 제목이 전부 빈 문자열이 되어
                    # 서로 다른 표의 같은 이름 열("국민의힘" 등)이 구분되지 않는다(2026-11-20).
                    title_match = list(re.finditer(r"(?:^|\n)\s*\d{1,2}\.\s*([^\n]{2,40}?)\s*(?:\n|$)", above))
                table_title = title_match[-1].group(1).strip() if title_match else ""
                label_columns = 2 if table.col_count >= 4 else 1
                for row_index, row in enumerate(grid[header_rows:], start=header_rows):
                    label = str((row[1] if label_columns == 2 and len(row) > 1 and row[1] else row[0]) or "").strip().replace("\n", " ")
                    if not label:
                        continue
                    for col_index, cell in enumerate(row[label_columns:], start=label_columns):
                        parsed = clean_number(str(cell or "").strip())
                        if not parsed or col_index >= len(headers):
                            continue
                        # A bare number is treated as a percent only when a column heading says so.
                        if parsed["unit"] is None:
                            if "%" in headers[col_index] or "비율" in headers[col_index]:
                                parsed["unit"] = "%"
                            elif "사례수" in headers[col_index] or "표본" in headers[col_index]:
                                parsed["unit"] = "명"
                            elif "." in parsed["raw"] and 0 <= parsed["value"] <= 100:
                                parsed["unit"] = "%"
                        if parsed["unit"] not in ("%", "명"):
                            continue
                        rect = table.rows[row_index].cells[col_index] if row_index < len(table.rows) else None
                        column_label = re.sub(r"[①-⑳]", "", headers[col_index]).replace(" ", "")
                        values.append({
                            **parsed, "context": f"{table_title} / {label} / {column_label}",
                            "table_title": table_title, "row_label": label, "column_label": column_label,
                            "page": index + 1, "rect": [round(v, 2) for v in rect] if rect else None,
                            "table_index": table_index, "source": "detected_table", "verified": False,
                        })
            except Exception as exc:
                print(f"[extract_pdf] page {index + 1} table {table_index} skipped: {exc}", file=sys.stderr)
                continue
    return pages, values


def _range_job(args):
    return extract_range(*args)


def identify_tables(values):
    """제목과 별개로 표의 물리적 위치를 식별한다. 이어지는 표는 열과 페이지 경계를 확인한다."""
    total_labels = {"전체", "합계", "총계", "계", "total"}
    previous = None
    for (page, index), entries in groupby(values, key=lambda cell: (cell["page"], cell["table_index"])):
        cells = list(entries)
        title = cells[0]["table_title"]
        columns = tuple(dict.fromkeys((cell["column_label"], cell["unit"]) for cell in cells))
        totals = tuple((cell["column_label"], cell["unit"], cell["value"]) for cell in cells
                       if re.sub(r"\s+", "", cell["row_label"]).lower() in total_labels)
        identifier = f"{page}:{index}"
        if previous:
            prior_page, prior_id, prior_title, prior_columns, prior_totals = previous
            # 일부 보고서는 이어지는 페이지마다 동일한 제목과 전체 행을 다시 인쇄한다.
            repeated_totals = title == prior_title and totals == prior_totals
            if (prior_title and index == 0 and page == prior_page + 1 and columns == prior_columns
                    and (not title or title == prior_title) and (not totals or repeated_totals)):
                identifier, title = prior_id, prior_title
                totals = totals or prior_totals
        for cell in cells:
            cell["table_id"] = identifier
            cell["table_title"] = title
            cell["context"] = f"{title} / {cell['row_label']} / {cell['column_label']}"
        previous = (page, identifier, title, columns, totals)


def extract(raw, workers=None):
    """쪽 묶음을 병렬로 추출한 뒤, 페이지 순서대로 이어지는 표의 위치를 정한다."""
    with fitz.open(stream=raw, filetype="pdf") as doc:
        count = doc.page_count
    if workers is None:
        workers = int(os.environ.get("EXTRACT_WORKERS") or min(4, os.cpu_count() or 1))
    workers = max(1, min(workers, count // 6))  # 6쪽 미만 묶음은 프로세스 시작 비용이 더 크다
    if workers == 1:
        pages, values = extract_range(raw, 0, count)
    else:
        bounds = [round(count * k / workers) for k in range(workers + 1)]
        jobs = [(raw, bounds[k], bounds[k + 1]) for k in range(workers)]
        with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
            parts = list(pool.map(_range_job, jobs))
        pages = [page for part_pages, _ in parts for page in part_pages]
        values = [cell for _, part_values in parts for cell in part_values]
    identify_tables(values)
    return {"pages": pages, "table_values": values, "page_count": len(pages)}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        payload = json.load(sys.stdin)
        print(json.dumps(extract(base64.b64decode(payload["base64"], validate=True)), ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
