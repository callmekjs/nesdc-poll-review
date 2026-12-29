"""Extract auditable text and table cells from an uploaded PDF (JSON on stdin/stdout)."""
import base64
import concurrent.futures
import contextlib
import io
from collections import Counter
from itertools import groupby
import json
import os
import re
import subprocess
import sys

import fitz


# '.3'처럼 앞 0을 생략한 소수도 숫자다(리얼미터 17383 결과표, 2026-12-04).
NUMBER = re.compile(r"^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(?:\.\d+)?\s*(?:%p|%|명)?$")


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


def squeezed(cell):
    return re.sub(r"\s+", "", str(cell or ""))


def title_cell(grid):
    """제목이 글이 아니라 작은 표 칸에 인쇄된 양식("1. 정당지지도", 17370)."""
    if len(grid) > 4 or len(grid[0]) > 4:
        return None
    filled = [str(c).strip() for row in grid for c in row if str(c or "").strip()]
    if len(filled) != 1:
        return None
    match = re.fullmatch(r"\d{1,2}(?:-\d{1,2})?\.\s*(.+)", " ".join(filled[0].split()))
    return match.group(1) if match else None


def is_bar_chart(grid):
    """막대그래프가 표로 잡힌 경우: 마지막 줄만 이름이고 나머지는 숫자나 빈칸이다."""
    names = [c for c in grid[-1] if squeezed(c)]
    if len(names) < 2 or any(clean_number(str(c)) for c in names):
        return False
    return all(not squeezed(c) or clean_number(str(c).strip()) for row in grid[:-1] for c in row)


def stacked_columns(grid):
    """질문·조사완료·응답 이름·사례수가 여러 줄로 쌓인 머리글을 읽는다(17370)."""
    width = len(grid[0])
    if len(grid) < 4 or width < 5:
        return None
    for at in range(1, min(len(grid) - 1, 9)):
        if squeezed(grid[at][2]) != "사례수" or squeezed(grid[at][-1]) != "사례수":
            continue
        # 긴 응답 이름은 "지역경제·/민생회복"처럼 '조사완료' 줄부터 '사례수' 줄까지 나뉘어 인쇄된다.
        top = next((r for r in range(at - 1, -1, -1) if squeezed(grid[r][2]) == "조사완료"), at - 1)
        names = {}
        for index in range(3, width - 1):
            name = "".join(squeezed(grid[r][index]) for r in range(top, at + 1))
            if name:
                names[index] = name
        if len(names) < 2 or any(clean_number(name) for name in names.values()):
            return None
        return {2: "조사완료사례수", **names, width - 1: "가중값적용사례수"}, at + 1
    return None


def is_stacked_continuation(grid):
    """머리글 없이 앞쪽 표가 이어지는 쪽: 첫 줄이 사례수·비율·사례수 순서다."""
    first = grid[0]
    if len(first) < 5:
        return False
    rates = [str(c or "").strip() for c in first[3:-1]]
    return (all(rate.endswith("%") and clean_number(rate) for rate in rates)
            and bool(clean_number(str(first[2] or "").strip())) and bool(clean_number(str(first[-1] or "").strip())))


def split_header_labels(header_table, header_grid):
    """머리글만 따로 잡힌 표(구분·사례수·응답 이름, 17363)의 칸 이름과 가로 위치."""
    if len(header_grid) > 3 or "구분" not in squeezed(header_grid[0][0]) or not any("사례수" in squeezed(c) for c in header_grid[0]):
        return None
    if any(clean_number(str(c or "").strip()) for row in header_grid for c in row):
        return None
    sample_boxes = [box for row, layout in zip(header_grid, header_table.rows)
                    for cell, box in zip(row, layout.cells) if box and "사례수" in squeezed(cell)]
    columns = []
    for col in range(header_table.col_count):
        texts = [squeezed(row[col]) for row in header_grid if squeezed(row[col])]
        boxes = [row.cells[col] for row in header_table.rows if row.cells[col]]
        if not texts or not boxes:
            continue
        name = re.sub(r"[①-⑳+]", "", texts[-1])
        # 윗줄이 두 칸을 합친 경우("사례수")에는 아랫줄의 좁은 칸 위치를 쓴다.
        left, _, right, _ = boxes[-1]
        sample = any(box[0] <= (left + right) / 2 < box[2] for box in sample_boxes)
        columns.append({"name": name, "left": left, "right": right, "sample": sample})
    return columns


def align_split_header(columns, table):
    """가로 위치로 본문 칸과 머리글 칸을 맞춘다. 하나라도 어긋나면 쓰지 않는다."""
    labels, samples = {}, set()
    for col, box in enumerate(table.rows[0].cells):
        if col < 2:
            continue
        if not box:
            return None
        middle = (box[0] + box[2]) / 2
        hits = [c for c in columns if c["left"] <= middle < c["right"]]
        if len(hits) != 1 or hits[0]["name"] == "구분":
            return None
        labels[col] = hits[0]["name"]
        if hits[0]["sample"]:
            samples.add(col)
    return (labels, samples) if len(set(labels.values())) == len(labels) else None


def labelled_cells(table, grid, start, labels, samples, title, page_number, table_index):
    """칸 이름을 이미 아는 표의 값을 꺼낸다. 첫 두 칸은 집단 이름이다."""
    values = []
    for row_index, row in enumerate(grid[start:], start=start):
        # "①+②긍정평가"의 보기 번호와 "경기.인천"의 점은 집단 이름이 아니다.
        label = re.sub(r"[①-⑳+]", "", " ".join(str(row[1] or row[0] or "").split())).strip()
        label = re.sub(r"(?<=[가-힣])\s*\.\s*(?=[가-힣])", "·", label)
        if not label:
            continue
        boxes = table.rows[row_index].cells
        for col, column in labels.items():
            parsed = clean_number(str(row[col] or "").strip().strip("()")) if col < len(row) else None
            if not parsed:
                continue
            if col in samples:
                parsed["unit"] = "명"
            elif parsed["unit"] is None and 0 <= parsed["value"] <= 100:
                parsed["unit"] = "%"
            if parsed["unit"] not in ("%", "명"):
                continue
            rect = boxes[col] if col < len(boxes) else None
            values.append({
                **parsed, "context": f"{title} / {label} / {column}",
                "table_title": title, "row_label": label, "column_label": column,
                "page": page_number, "rect": [round(v, 2) for v in rect] if rect else None,
                "table_index": table_index, "source": "detected_table", "verified": False,
                "_layout": {"column": col, "width": len(row)},
            })
    return values


PERIOD = re.compile(r"\d{4}년|\d{1,2}월\d주")
# 갤럽 추이 줄 이름: '11월 3주', '11월 4주(24~26일)', 그리고 684호(17380)의 날짜 범위 '2024년 12월 10~12일'·'11월 24~26일'.
TREND_ROW = re.compile(r"^(?:\d{4}년)?\d{1,2}월(?:\d주|\d{1,2}[~-]\d{1,2}일)")


def period_keys(text):
    """기간 글자에서 (연도, {'11월4주', '11월24~26일'} 같은 비교용 이름들)을 뽑는다. 주차와 날짜 범위 둘 다 본다."""
    t = squeezed(text)
    year = re.match(r"(\d{4})년", t)
    keys = {f"{m.group(1)}월{m.group(2)}주" for m in re.finditer(r"(\d{1,2})월(\d)주", t)}
    keys |= {f"{m.group(1)}월{m.group(2)}~{m.group(3)}일"
             # '일'까지 있어야 날짜 범위다. 월간 통합 머리글 '2026년 7월(1~4주) 통합'은 주차 범위라 날짜가 아니다.
             for m in re.finditer(r"(\d{1,2})월(?:\d주)?\(?(\d{1,2})[~-](\d{1,2})일", t)}
    return (year.group(1) if year else None), keys
HANJA = re.compile(r"\(?[㐀-鿿豈-﫿]+\)?")


def no_hanja(text):
    """'무당(無黨)층'·'무당층無黨層'·'경기(景氣)'처럼 한글 옆에 붙은 한자 표기를 뺀다(기사는 한글로만 쓴다)."""
    return " ".join(HANJA.sub("", text).split())
WEEK_ROW = re.compile(r"^\d{1,2}월\d주")


def _inside(rect, left, top, right, bottom):
    return left <= (rect[0] + rect[2]) / 2 < right and top <= (rect[1] + rect[3]) / 2 < bottom


def _char_lines(chars):
    """글자를 가로줄별로 묶는다(세로 가운데가 3pt 안이면 같은 줄)."""
    lines = []
    for char in sorted(chars, key=lambda c: ((c[1] + c[3]) / 2, c[0])):
        middle = (char[1] + char[3]) / 2
        if lines and abs(lines[-1]["y"] - middle) <= 3:
            lines[-1]["chars"].append(char)
        else:
            lines.append({"y": middle, "chars": [char]})
    for line in lines:
        line["chars"].sort(key=lambda c: c[0])
    return lines


def _line_text(chars):
    text, last = "", None
    for x0, _, x1, _, c in chars:
        if last is not None and x0 - last > 2:
            text += " "
        text += c
        last = x1
    return " ".join(text.split())


# 표 제목 번호는 '4.'뿐 아니라 하위 문항 '3-1.'도 있다(2026-12-29 여론조사꽃 17427 16~19쪽 '3-1. 국정 긍정 평가 이유 (1)': 제목 못 읽음 경고).
# 띄어쓰기 자리에 엉뚱한 한자·사용자 정의 글자가 찍히는 PDF가 있다(여론조사꽃: '70세埠이상', '구\uf613분').
# 진짜 한자는 글자 크기만큼 넓으므로, 쪽에서 그 글자가 나온 자리가 모두 글자 크기의 절반보다 좁으면 띄어쓰기로 읽는다.
ODD_SPACE = re.compile(r"[\u3400-\u9fff\ue000-\uf8ff\uf900-\ufaff]")
_BLANKS = {}


def page_blanks(page, text):
    """이 쪽에서 띄어쓰기로 바꿀 글자 → ' ' 번역표."""
    if not ODD_SPACE.search(text):
        return {}
    narrow, wide = set(), set()
    for block in page.get_text("rawdict")["blocks"]:
        for line in block.get("lines", []):
            for span in line["spans"]:
                for char in span["chars"]:
                    if ODD_SPACE.fullmatch(char["c"]):
                        x0, _, x1, _ = char["bbox"]
                        (narrow if x1 - x0 < 0.5 * span["size"] else wide).add(char["c"])
    return {ord(c): " " for c in narrow - wide}


def _blank(text):
    return text.translate(_BLANKS) if _BLANKS and isinstance(text, str) else text


def _page_chars(page):
    chars = []
    for block in page.get_text("rawdict")["blocks"]:
        for line in block.get("lines", []):
            for span in line["spans"]:
                for char in span["chars"]:
                    if _blank(char["c"]).strip():
                        chars.append((*char["bbox"], char["c"]))
    return chars


def _column_box(table, top, sub_row, col):
    """칸의 가로 범위는 머리글 칸에서 잡는다(본문 칸은 여러 줄이 한 칸으로 합쳐져 있다)."""
    for row in ([top + 1] if sub_row else []) + [top]:
        cells = table.rows[row].cells
        if col < len(cells) and cells[col]:
            return cells[col]
    return None


def period_crosstab(page, table, grid, words, page_number, table_index):
    """한국갤럽 교차집계표(17369): 왼쪽 위 칸이 '2026년 11월 3주', 바로 옆이 '조사완료 사례수'이고
    지역별·성별처럼 한 칸 안에 여러 집단이 줄바꿈으로 쌓인 양식. 한 표에 두 문항이 좌우로 붙어
    잡히기도 해서(18쪽) '사례수' 칸 묶음마다 따로 읽는다. 해당 양식이 아니면 None."""
    # 그래프 글자가 맨 윗줄로 잡히는 쪽(14쪽)이 있어 '사례수' 머리글 줄을 앞 세 줄에서 찾는다.
    # 684호(17380) 15쪽처럼 옆에 붙은 두 번째 문항의 머리글이 한 줄 아래에 있기도 해서, 묶음마다 자기 머리글 줄(top)을 갖는다.
    header_rows = [r for r in range(min(3, len(grid))) if any("사례수" in squeezed(c) for c in grid[r])]
    if not header_rows:
        return None
    starts = []  # (시작 칸, 머리글 줄)
    for r in header_rows:
        cols = [c for c in range(len(grid[r])) if "사례수" in squeezed(grid[r][c])]
        starts += [(c, r) for c in cols if c - 1 not in cols and all(abs(c - s) > 1 for s, _ in starts)]
    starts.sort()
    if not starts or any(c < 1 for c, _ in starts):
        return None
    # 표준오차·신뢰구간 표(6·7쪽)는 같은 추정치를 다시 싣는다. 읽으면 '어느 표의 40%인지' 모호해지므로 예전 방식에 맡긴다.
    if any("표준오차" in squeezed(c) or "신뢰구간" in squeezed(c) for r in grid[:header_rows[-1] + 2] for c in r):
        return None
    blocks, prev_end = [], 0
    for block, (start, top) in enumerate(starts):
        head = grid[top]
        width = len(head)
        nxt = starts[block + 1][0] if block + 1 < len(starts) else width
        # 다음 묶음의 기간 머리글('2026년', '2026년 11월 (24~26일')이 나오는 칸 앞에서 이 묶음이 끝난다.
        end = next((c for c in range(start + 1, nxt) if any(c < len(grid[r]) and PERIOD.search(squeezed(grid[r][c])) for r in header_rows)),
                   nxt - 1 if block + 1 < len(starts) else width)
        period = squeezed("".join(str(head[c] or "") for c in range(prev_end, start)))
        # 월간 통합 쪽('2026년 7월(1~4주) 통합')은 지난 달들의 합산 값이다. 이 양식으로 읽으면 달마다 '전체' 줄이 생겨
        # 이번 조사 값(41% 등)과 '어느 표인지 모름'이 되므로 예전 방식에 맡긴다(2026-11-27 회귀 점검).
        if "통합" in period:
            return None
        # 기간 머리글이 없으면(15쪽 왼쪽 문항) 집단 이름 칸에 추이 줄('2024년 12월 10~12일')이 있어야 이 양식으로 본다.
        if not PERIOD.search(period) and not any(TREND_ROW.match(squeezed(row[c])) for row in grid[top + 1:] for c in range(prev_end, min(start, len(row)))):
            return None
        blocks.append((start, top, end, period))
        prev_end = end
    chars = None
    values, seen = [], set()
    block_left = table.bbox[0]
    for block, (start, top, end, period) in enumerate(blocks):
        head = grid[top]
        sub = grid[top + 1] if len(grid) > top + 2 else None
        if sub is not None and (squeezed(sub[start - 1]) or not any(squeezed(c) for c in sub)):
            sub = None
        body = top + (2 if sub is not None else 1)
        samples = {c for c in range(start, end) if "사례수" in squeezed(head[c])}
        columns, title = {}, ""
        for col in range(start, end):
            upper = " ".join(str(head[col] or "").split())
            lower = " ".join(str(sub[col] or "").split()) if sub is not None else ""
            if lower and upper and not title:
                title = no_hanja(upper)  # 여러 칸에 걸친 윗머리글이 문항 제목이다("대통령 직무 수행 평가").
            name = re.sub(r"[\s①-⑳()（）]", "", no_hanja(lower or upper))
            if col in samples:
                name = re.sub(r"\(?명\)?$", "", re.sub(r"[\s()]", "", upper))
            box = _column_box(table, top, sub is not None, col)
            if name and box and not name.startswith("Net"):
                columns[col] = (name, box[0], box[2])
        sample_box = _column_box(table, top, False, start)
        left = block_left
        # 다음 묶음은 이 묶음의 마지막 칸(값을 쓰지 않는 Net Score 칸 포함) 오른쪽에서 시작한다.
        block_left = max([box[2] for col in range(start, end) for box in [_column_box(table, top, sub is not None, col)] if box]
                         + [block_left])
        if not title or not columns or not sample_box:
            continue
        if chars is None:
            chars = _page_chars(page)
        index = table_index if block == 0 else 100 + table_index * 10 + block
        lines = []
        for row_index in range(body, len(grid)):
            _, row_top, _, row_bottom = table.rows[row_index].bbox
            # 집단 이름 칸의 왼쪽 경계는 앞 묶음의 끝(첫 묶음은 표 왼쪽 끝)이다. 연도 머리글 칸이
            # 둘로 나뉘어 잡히면(18쪽 오른쪽 표) 머리글 칸 위치로는 이름 앞부분이 잘린다.
            region = [c for c in chars if _inside(c, left, row_top, sample_box[0], row_bottom)]
            lines.extend((row_top, row_bottom, line) for line in _char_lines(region))
        # '지역별서울'·'대통령긍정 평가자'처럼 분류 이름이 왼쪽에 붙어 인쇄된다(낱말로도 붙어 있다).
        # 분류 이름이 없는 줄이 대부분이므로, 가장 많은 줄이 시작하는 위치를 집단 이름의 시작으로 보고
        # 그보다 왼쪽 글자(분류 이름)는 뺀다.
        starts_x = [round(line["chars"][0][0]) for _, _, line in lines if not TREND_ROW.match(squeezed(_line_text(line["chars"])))]
        label_x = max(set(starts_x), key=starts_x.count) if starts_x else None
        for row_top, row_bottom, line in lines:
            text = _line_text(line["chars"])
            kept = [c for c in line["chars"] if label_x is None or c[0] >= label_x - 0.5]
            # '전체'는 분류 칸에 걸쳐 인쇄되므로 자르지 않는다.
            whole = TREND_ROW.match(squeezed(text)) or squeezed(text) in ("전체", "합계", "계")
            label = no_hanja(text if whole or not kept else _line_text(kept))
            for col, (column, left, right) in columns.items():
                hits = [w for w in words if _inside(w["rect"], left, row_top, right, row_bottom)
                        and abs((w["rect"][1] + w["rect"][3]) / 2 - line["y"]) <= 3]
                if len(hits) != 1:
                    continue
                parsed = clean_number(hits[0]["text"])
                if not parsed:
                    continue
                if col in samples:
                    parsed["unit"] = "명"
                if parsed["unit"] not in ("%", "명") or (parsed["unit"] == "%" and not 0 <= parsed["value"] <= 100):
                    continue
                # 표의 줄 경계가 겹쳐 같은 글자 줄이 두 번 잡히는 쪽(14쪽)이 있다. 같은 숫자는 한 번만 담는다.
                key = (index, tuple(hits[0]["rect"]))
                if key in seen:
                    continue
                seen.add(key)
                values.append({
                    **parsed, "context": f"{title} / {label} / {column}",
                    "table_title": title, "row_label": label, "column_label": column,
                    "page": page_number, "rect": hits[0]["rect"], "table_index": index,
                    "source": "detected_table", "verified": False,
                    "_period": period, "_trend": bool(TREND_ROW.match(squeezed(label))),
                })
    return values


REASON_HEAD = re.compile(r"(?:긍정|부정)평가이유$")
PERCENT_WORD = re.compile(r"^\d{1,3}(?:\.\d+)?%$")
CHANGE_MARK = re.compile(r"^\([+-]\d+\)$")


LINE_TOLERANCE = 3.0  # 같은 줄로 볼 가운데 높이 차이(pt). 이 양식의 줄 간격은 약 12pt다.


def _label_from_chars(chars, label_words):
    """낱말 대신 글자 위치 순서로 이름을 잇는다. 가운뎃점이 다른 줄로 읽혀 '인천경기 ·'가 되는 PDF용(→ '인천·경기')."""
    if not label_words:
        return ""
    x0 = min(w["rect"][0] for w in label_words) - 1
    x1 = max(w["rect"][2] for w in label_words) + 1
    # 글자 상자는 줄 간격보다 높게 잡히기도 하므로(9pt 글자에 25pt) 가운데 높이가 같은 글자만 같은 줄로 본다.
    middles = sorted((w["rect"][1] + w["rect"][3]) / 2 for w in label_words)
    middle = middles[len(middles) // 2]
    picked = sorted((c for c in chars if x0 <= (c[0] + c[2]) / 2 <= x1 and abs((c[1] + c[3]) / 2 - middle) <= LINE_TOLERANCE),
                    key=lambda c: (c[0] + c[2]) / 2)
    out, previous = "", None
    for c in picked:
        if previous is not None and c[0] - previous[2] > 1.5:
            out += " "
        out += c[4]
        previous = c
    return " ".join(out.split())


def packed_crosstab(page, table, grid, words, above, page_number, table_index):
    """한 줄의 숫자들이 칸으로 나뉘지 않고 한 칸에 몰려 있는 교차표(여론조사꽃 179차, 2026-12-01).
    머리글: 구분 2칸 · 조사완료 · 응답 이름들 · 가중값적용사례수. 본문 칸 하나에 '36.6 41.8 11.5 ...'가 여러 줄 들어 있다.
    숫자마다 가로 위치가 들어간 머리글 칸으로 응답을, 같은 높이의 왼쪽 이름으로 집단을 정한다.
    한 칸에 숫자가 정확히 하나일 때만 쓴다. 이 양식이 아니면 None(다른 읽기 방법으로 넘김)."""
    header = [squeezed(cell) for cell in grid[0]]
    width = len(header)
    if width < 5 or table.row_count < 2 or header[2] not in ("조사완료", "조사완료사례수") or "사례수" not in header[-1]:
        return None
    names = header[3:-1]
    if not all(names) or any(clean_number(name) for name in names) or len(set(names)) != len(names):
        return None
    packed = any(len(re.findall(r"\d+(?:\.\d+)?", str(cell or ""))) >= 2 for row in grid[1:] for cell in row[2:])
    if not packed:
        return None
    heads = table.rows[0].cells
    if any(box is None for box in heads[2:]):
        return None
    label_left = next((row.cells[1][0] for row in table.rows[1:] if len(row.cells) > 1 and row.cells[1]), None)
    columns = {2: "조사완료사례수", **{k: name for k, name in enumerate(header[3:-1], start=3)}, width - 1: "가중값적용사례수"}
    samples = {2, width - 1}
    titles = re.findall(r"(?m)^\s*\d{1,2}(?:-\d{1,2})?\.\s*(\S.*?)\s*$", above)
    title = re.sub(r"\s*\(\s*\d+\s*\)\s*$", "", titles[-1]).strip() if titles else ""
    chars = _page_chars(page)
    values = []
    for row in table.rows[1:]:
        _, top, _, bottom = row.bbox
        inside = sorted((w for w in words if top <= (w["rect"][1] + w["rect"][3]) / 2 < bottom), key=lambda w: (w["rect"][1] + w["rect"][3]) / 2)
        lines = []
        for word in inside:
            middle = (word["rect"][1] + word["rect"][3]) / 2
            if lines and abs(lines[-1][0] - middle) <= LINE_TOLERANCE:
                lines[-1][1].append(word)
            else:
                lines.append([middle, [word]])
        for _, line in lines:
            line.sort(key=lambda w: w["rect"][0])
            before = [w for w in line if (w["rect"][0] + w["rect"][2]) / 2 < heads[2][0]]
            own = [w for w in before if label_left is None or (w["rect"][0] + w["rect"][2]) / 2 >= label_left]
            label = _label_from_chars(chars, own or before) or " ".join(w["text"] for w in (own or before)).strip()
            label = re.sub(r"(?<=[가-힣])\s*[.·ㆍ]\s*(?=[가-힣])", "·", label).strip(" ·")
            if not label or clean_number(label):
                continue
            for col, column in columns.items():
                left, _, right, _ = heads[col]
                hits = [w for w in line if left <= (w["rect"][0] + w["rect"][2]) / 2 < right]
                if len(hits) != 1:
                    continue
                parsed = clean_number(hits[0]["text"].strip("()"))
                if not parsed:
                    continue
                if col in samples:
                    parsed["unit"] = "명"
                elif parsed["unit"] is None and 0 <= parsed["value"] <= 100:
                    parsed["unit"] = "%"
                if parsed["unit"] not in ("%", "명"):
                    continue
                values.append({
                    **parsed, "context": f"{title} / {label} / {column}",
                    "table_title": title, "row_label": label, "column_label": column,
                    "page": page_number, "rect": hits[0]["rect"], "table_index": table_index,
                    "source": "detected_table", "verified": False,
                })
    return values or None


def word_grid_crosstab(page, table, grid, words, above, page_number, table_index):
    """머리글 칸은 표로 잡히지만 본문 숫자가 칸에 들어가지 않는 교차표(전국지표조사 한국리서치 정기 _3, 17399, 2026-12-14).
    머리글: 집단 이름 · 조사완료 사례수 · 가중값 적용 사례수 · 응답 이름들 · 계. 본문 칸은 비어 있고 숫자는 낱말로만 있다.
    숫자마다 가로 위치가 들어간 머리글 칸으로 응답을, 같은 높이의 왼쪽 이름으로 집단을 정한다. 숫자 없는 줄('성별')은 대분류.
    이 양식이 아니면 None(다른 읽기 방법으로 넘김)."""
    if table.row_count < 3 or table.col_count < 6:
        return None
    header = [re.sub(r"\s+", "", str(cell or "")) for cell in grid[0]]
    if not all(header[1:]) or "사례수" not in header[1] or "사례수" not in header[2]:
        return None
    body = [cell for row in grid[1:] for cell in row[3:]]
    if sum(1 for cell in body if cell) > len(body) * 0.1:  # 본문 칸이 채워져 있으면 일반 표 읽기로
        return None
    heads = table.rows[0].cells
    if any(box is None for box in heads[1:]):
        return None
    circled = {}
    for n in header[3:]:
        if re.fullmatch(r"(?:[①-⑳]\+?)+", n):  # 합산 칸('①+②')은 보기 이름이 아니다
            continue
        for mark in re.findall(r"([①-⑳])", n):
            if n.startswith(mark):
                circled[mark] = re.sub(r"[①-⑳]", "", n)
    columns = {1: "조사완료사례수", 2: "가중값적용사례수"}
    for i, n in enumerate(header[3:], start=3):
        if n in ("계", "합계", "소계"):
            continue
        sums = re.fullmatch(r"((?:[①-⑳]\+?)+)", n)
        if sums:
            # '①+②' 합산 칸은 기사가 쓰는 말로: 정도를 나타내는 앞말을 뗀 보기 이름(①매우잘하고있다 → 잘하고있다)
            inner = [circled.get(m) for m in re.findall(r"[①-⑳]", n)]
            stems = [re.sub(STRENGTH_WORDS, "", x) for x in inner if x and re.match(STRENGTH_WORDS, x)]
            columns[i] = stems[0] if all(inner) and stems else n
        else:
            columns[i] = re.sub(r"[①-⑳]", "", n)
    if len(columns) < 4 or len(set(columns.values())) != len(columns):
        return None
    titles = re.findall(r"[\[<【]\s*표\s*[\d\-]+\s*[\]>】]\s*([^\n]+)", above)
    title = titles[-1].strip() if titles else ""
    chars = _page_chars(page)
    top = heads[1][3]
    bottom = table.bbox[3]
    label_right = heads[1][0]
    inside = [w for w in words if top <= (w["rect"][1] + w["rect"][3]) / 2 <= bottom + 2]
    rows, group = [], ""
    for _, line in _word_lines(inside):
        before = [w for w in line if (w["rect"][0] + w["rect"][2]) / 2 < label_right]
        cells = []
        for col, column in columns.items():
            left, _, right, _ = heads[col]
            hits = [w for w in line if left <= (w["rect"][0] + w["rect"][2]) / 2 < right]
            if len(hits) != 1:
                continue
            raw = hits[0]["text"]
            parsed = clean_number(raw.strip().strip("()"))
            if not parsed:
                continue
            if col in (1, 2) or (raw.startswith("(") and raw.endswith(")")):
                parsed["unit"] = "명"
            elif parsed["unit"] is None and 0 <= parsed["value"] <= 100:
                parsed["unit"] = "%"
            if parsed["unit"] in ("%", "명"):
                cells.append((column, parsed, hits[0]["rect"]))
        label = _label_from_chars(chars, before) or " ".join(w["text"] for w in before)
        label = re.sub(r"[\u25A0-\u25FF]", "", label)  # 장식 도형 전체(▣·▩·◈ 등, 2026-12-24)
        label = re.sub(r"(?<=[가-힣])\s*[/.·ㆍ]\s*(?=[가-힣])", "·", label).strip(" ·/")
        if not cells:
            if label:
                group = label  # 숫자 없는 줄: 대분류(성별·연령·거주지역…)
            continue
        if not label or clean_number(label):
            continue
        rows.append((group, re.sub(r"\s+", "", label) if re.search(r"\d", label) else label, cells))
    if len(rows) < 2:
        return None
    repeated = {label for _, label, _ in rows if sum(1 for _, other, _ in rows if other == label) > 1}
    values = []
    for group, label, cells in rows:
        name = f"{group} {label}" if label in repeated and group and group.replace(" ", "") != label else label
        for column, parsed, rect in cells:
            values.append({
                **parsed, "context": f"{title} / {name} / {column}",
                "table_title": title, "row_label": name, "column_label": column,
                "page": page_number, "rect": rect, "table_index": table_index,
                "source": "detected_table", "verified": False,
            })
    return values or None


# ---- 글자로 그린 표 (2026-12-02, 전국지표조사 NBS 193호 _3) ----
DASH_WORD = re.compile(r"^[-─━=]{5,}$")
STRENGTH_WORDS = r"^(?:매우|대체로|다소|약간|전혀|별로|조금|아주|정말|어느정도|그다지|비교적)"


def _word_lines(words):
    """단어들을 같은 높이(가운데 ±LINE_TOLERANCE)끼리 줄로 묶는다. [(가운데 y, [단어…])], 위→아래."""
    lines = []
    for word in sorted(words, key=lambda w: (w["rect"][1] + w["rect"][3]) / 2):
        middle = (word["rect"][1] + word["rect"][3]) / 2
        if lines and abs(lines[-1][0] - middle) <= LINE_TOLERANCE:
            lines[-1][1].append(word)
        else:
            lines.append([middle, [word]])
    for line in lines:
        line[1].sort(key=lambda w: w["rect"][0])
    return lines


def dashed_text_tables(words, text, page_number, first_index=100):
    """표 선 없이 글자와 '-----' 줄로 그린 교차표. '-----' 줄 세 개가 [머리글 | 본문]을 나누고,
    줄을 이루는 '-----' 조각의 가로 위치가 칸 경계다. 맨 왼쪽(가장 넓은) 조각은 집단 이름 자리다.
    머리글 칸의 글자를 위→아래로 이어 응답 이름을, 본문 줄의 왼쪽 글자로 집단(대분류·행) 이름을 정한다.
    괄호 속 숫자·'사례수' 칸은 명, 나머지 0~100은 %. 이 모양이 아니면 [] (특정 기관 이름 규칙 없음)."""
    lines = _word_lines(words)
    seps = [(y, line) for y, line in lines if len(line) >= 3 and all(DASH_WORD.match(w["text"]) for w in line)]
    values = []
    used = 0
    for k in range(len(seps) - 2):
        (y1, top), (y2, mid), (y3, bottom) = seps[k], seps[k + 1], seps[k + 2]
        if k < used:
            continue
        starts = [round(w["rect"][0]) for w in top]
        if [round(w["rect"][0]) for w in mid] != starts or [round(w["rect"][0]) for w in bottom] != starts:
            continue
        slots = [w["rect"] for w in top]
        if len(slots) < 4:
            continue
        # 칸 i의 범위: 그 조각의 왼쪽 끝 ~ 다음 조각의 왼쪽 끝(마지막은 오른쪽 끝 + 여유).
        bounds = [(slots[i][0] - 2, slots[i + 1][0] - 2 if i + 1 < len(slots) else slots[i][2] + 12) for i in range(len(slots))]
        label_right = bounds[1][0]
        column_of = lambda w: next((i for i, (l, r) in enumerate(bounds) if l <= (w["rect"][0] + w["rect"][2]) / 2 < r), None)
        # 머리글
        heads = {i: [] for i in range(1, len(slots))}
        for y, line in lines:
            if y1 < y < y2:
                for w in line:
                    i = column_of(w)
                    if i and i > 0:
                        heads[i].append(w["text"])
        names = {i: re.sub(r"\s+", "", "".join(parts)) for i, parts in heads.items()}
        if sum(bool(n) for n in names.values()) < 3:
            continue
        samples = {i for i, n in names.items() if "사례수" in n or re.search(r"\(명\)", n)}
        circled = {}
        for i, n in names.items():
            for mark in re.findall(r"([①-⑳])", n):
                if n.startswith(mark):
                    circled[mark] = re.sub(r"[①-⑳]", "", n)
        columns = {}
        for i, n in names.items():
            if not n or n in ("계", "합계", "소계"):  # 늘 100인 합계 칸은 대조 대상이 아니다
                continue
            if i in samples:
                columns[i] = "가중값적용사례수" if "가중" in n else "조사완료사례수" if "조사" in n or "완료" in n else re.sub(r"\(명\)", "", n)
                continue
            parts = re.match(r"^([A-Z]\d)\(((?:[①-⑳]\+?)+)\)$", n)
            if parts:
                # 합산 칸 'T2(①+②)'은 기사가 쓰는 말로 이름을 붙인다: 정도를 나타내는 앞말을 뗀 보기 이름
                # (①매우 잘하고 있다 → '잘하고있다', ①매우 올바른 방향으로 가고 있다 → '올바른방향으로가고있다').
                inner = [circled.get(m) for m in re.findall(r"[①-⑳]", parts.group(2))]
                stems = [re.sub(STRENGTH_WORDS, "", x) for x in inner if x and re.match(STRENGTH_WORDS, x)]
                columns[i] = stems[0] if all(inner) and stems and stems[0] not in names.values() else n
            else:
                columns[i] = re.sub(r"[①-⑳]", "", n)
        if len([c for i, c in columns.items() if i not in samples]) < 2:
            continue
        # 표 제목: 위쪽 글자 중 '<표 3> 정당지지도'·'[표 3] …' 줄
        above = [" ".join(w["text"] for w in line) for y, line in lines if y < y1]
        title = ""
        for line_text in reversed(above):
            found = re.match(r"^\s*[<\[【]\s*표\s*[\d\-]+\s*[>\]】]\s*(.+?)\s*$", line_text)
            if found:
                title = found.group(1)
                break
        body = [(y, line) for y, line in lines if y2 < y < y3]
        label_starts = {}
        for _, line in body:
            for w in line:
                if w["rect"][2] <= label_right:
                    label_starts[round(w["rect"][0])] = label_starts.get(round(w["rect"][0]), 0) + 1
        margin = min(label_starts) if label_starts else 0
        inner_starts = [x for x in label_starts if x > margin + 20]
        row_x = max(inner_starts, key=lambda x: label_starts[x]) if inner_starts else None
        rows = []
        group = ""
        for _, line in body:
            label_words = [w for w in line if w["rect"][2] <= label_right]
            if not label_words:
                continue
            left = [w["text"] for w in label_words if row_x is None or w["rect"][0] < row_x - 2]
            right = [w["text"] for w in label_words if row_x is not None and w["rect"][0] >= row_x - 2]
            if left:
                group = re.sub(r"[■-◿☀-⛿]", "", " ".join(left)).strip()
            label = " ".join(right) if right else group.replace(" ", "")
            if not label:
                continue
            cells = []
            for w in line:
                i = column_of(w)
                if not i or i not in columns:
                    continue
                parsed = clean_number(w["text"].strip().strip("()"))
                if not parsed:
                    continue
                if i in samples or (w["text"].startswith("(") and w["text"].endswith(")")):
                    parsed["unit"] = "명"
                elif parsed["unit"] is None and 0 <= parsed["value"] <= 100:
                    parsed["unit"] = "%"
                if parsed["unit"] in ("%", "명"):
                    cells.append((i, parsed, w["rect"]))
            if cells:
                rows.append((group, label, cells))
        repeated = {label for _, label, _ in rows if sum(1 for _, other, _ in rows if other == label) > 1}
        table_values = []
        for group, label, cells in rows:
            name = f"{group} {label}" if label in repeated and group and group.replace(" ", "") != label else label
            for i, parsed, rect in cells:
                column = columns[i]
                table_values.append({
                    **parsed, "context": f"{title} / {name} / {column}",
                    "table_title": title, "row_label": name, "column_label": column,
                    "page": page_number, "rect": rect, "table_index": first_index + k,
                    "source": "detected_table", "verified": False,
                })
        if table_values:
            values.extend(table_values)
            used = k + 3
    return values


def reason_lists(words, page_number):
    """갤럽 '대통령 직무 수행 긍정/부정 평가 이유'처럼 두 목록이 좌우로 나란히 인쇄된 쪽(684호 11쪽, 2026-11-27).
    표 선이 없어 표로 잡히지 않는다. 같은 줄의 두 머리글 위치로 좌우를 가르고, 줄마다 '항목 이름 … 29%'를
    '전체 / 항목' 칸으로 만든다. 같은 이름(부동산 정책)이 양쪽에 있어도 위치로 구분된다. 해당 쪽이 아니면 []."""
    lines = []
    for w in sorted(words, key=lambda w: ((w["rect"][1] + w["rect"][3]) / 2, w["rect"][0])):
        middle = (w["rect"][1] + w["rect"][3]) / 2
        if lines and abs(lines[-1]["y"] - middle) <= 3:
            lines[-1]["words"].append(w)
        else:
            lines.append({"y": middle, "words": [w]})
    heads, head_y = [], None
    for line in lines:
        # 한 줄의 낱말을 20pt 넘게 떨어진 곳에서 나눠, '…평가 이유'로 끝나는 덩어리를 머리글로 본다.
        groups = []
        for w in sorted(line["words"], key=lambda w: w["rect"][0]):
            if groups and w["rect"][0] - groups[-1][-1]["rect"][2] <= 20:
                groups[-1].append(w)
            else:
                groups.append([w])
        found = [g for g in groups if REASON_HEAD.search(squeezed("".join(w["text"] for w in g)))]
        if len(found) >= 2:
            heads, head_y = found, line["y"]
            break
    if not heads:
        return []
    bounds = [h[0]["rect"][0] for h in heads]
    # 목록 항목은 머리글보다 조금 왼쪽에서 시작하므로, 경계는 앞 머리글 끝과 다음 머리글 시작의 가운데로 잡는다.
    cuts = [(heads[i][-1]["rect"][2] + bounds[i + 1]) / 2 for i in range(len(heads) - 1)]
    titles = [no_hanja(" ".join(w["text"] for w in h)) for h in heads]
    values = []
    for line in lines:
        if line["y"] <= head_y + 3:
            continue
        for i, title in enumerate(titles):
            left = cuts[i - 1] if i else -1
            right = cuts[i] if i < len(cuts) else 10 ** 6
            part = sorted([w for w in line["words"] if left <= (w["rect"][0] + w["rect"][2]) / 2 < right], key=lambda w: w["rect"][0])
            if len(part) < 2 or not PERCENT_WORD.match(part[-1]["text"]):
                continue
            name = re.sub(r"\s+", "", no_hanja(" ".join(w["text"] for w in part[:-1] if not CHANGE_MARK.match(w["text"]))))
            parsed = clean_number(part[-1]["text"])
            if not name or not parsed or parsed["unit"] != "%" or PERCENT_WORD.match(name):
                continue
            values.append({
                **parsed, "context": f"{title} / 전체 / {name}",
                "table_title": title, "row_label": "전체", "column_label": name,
                "page": page_number, "rect": part[-1]["rect"], "table_index": 300 + i,
                "source": "detected_table", "verified": False,
            })
    values.sort(key=lambda v: v["table_index"])  # 표(좌·우)별로 모아 둔다(identify_tables가 표 단위로 묶는다).
    return values


# 쪽 글자에서 날짜로 시작하는 추이 줄: '2022년 6월 2주(7-9)', '9월 1주(8/30-9/1)', '2023년 2/28, 3/1', '2026년3월1주(3-5)'.
TREND_LINE = re.compile(r"^\s*(?:\d{4}년\s*)?(?:\d{1,2}월\s*\d\s*주|\d{1,2}/\d{1,2})")


def drop_misread_trend_tables(values, pages):
    """날짜 줄이 많은 추이표 쪽인데 표 줄이 몇 개만 읽힌 표는 칸이 어긋난 것이다(2026-12-05 갤럽 685호 15쪽: 빈칸 많은
    추이표 42줄 중 2줄만 '전체'·'2023년 2/28, 3/1'로 읽혀 2022년 값이 이번 조사 칸처럼 들어감). 그 표의 칸은 모두 버린다."""
    trend_lines = {p["number"]: sum(1 for line in str(p.get("text") or "").splitlines() if TREND_LINE.match(line)) for p in pages}
    rows = {}
    for v in values:
        rows.setdefault((v["page"], v.get("table_index")), set()).add(v.get("row_label"))
    bad = {key for key, labels in rows.items() if trend_lines.get(key[0], 0) >= 8 and trend_lines[key[0]] >= 4 * len(labels)}
    return [v for v in values if (v["page"], v.get("table_index")) not in bad]


def keep_current_period(values):
    """갤럽 추이표(5월 3주, 6월 2주 …)는 지난 조사 값이다. 같은 문항의 교차표가 없을 때만
    이번 조사 주차 줄을 '전체'로 남기고, 나머지 주차 줄은 버린다(지난 값과 이번 값이 섞이지 않게)."""
    periods = [period_keys(cell["_period"]) for cell in values if "_period" in cell and not cell["_trend"]]
    # 이번 조사 기간: 머리글의 주차('11월 4주')와 날짜 범위('11월 24~26일'). 684호(17380)의 추이 줄은 날짜 범위로만 적힌다.
    years = {year for year, _ in periods if year}
    weeks = {key for _, keys in periods for key in keys if key.endswith("주")}
    days = {key for _, keys in periods for key in keys if key.endswith("일")}
    # 같은 문항의 교차표에 '전체' 줄이 있으면 그 값이 이번 조사 값이고, 추이표 줄은 겹치므로 버린다.
    crosstab_titles = {cell["table_title"] for cell in values
                       if "_period" in cell and not cell["_trend"] and cell["row_label"] == "전체"}
    kept = []
    for cell in values:
        if "_period" in cell:
            trend = cell.pop("_trend")
            cell.pop("_period")
            if trend:
                year, keys = period_keys(cell["row_label"])
                current = (len(weeks) == 1 and weeks & keys) or (len(days) == 1 and days & keys)
                # 다른 해의 같은 날짜('2024년 11월 24~26일')는 이번 조사가 아니다.
                if not current or len(weeks) > 1 or len(days) > 1 or (year and len(years) == 1 and year not in years) \
                        or cell["table_title"] in crosstab_titles:
                    continue
                cell["row_label"] = "전체"
                cell["context"] = f"{cell['table_title']} / 전체 / {cell['column_label']}"
        kept.append(cell)
    values[:] = kept


def resolve_continuations(values):
    """쪽을 넘어 머리글 없이 이어지는 표에 앞쪽 표의 제목과 칸 이름을 붙인다."""
    kept, last = [], None
    for (page, _), entries in groupby(values, key=lambda cell: (cell["page"], cell["table_index"])):
        cells = list(entries)
        layout = cells[0].get("_layout")
        if not layout:
            last = None
        elif layout.get("continues"):
            usable = last and page == last["page"] + 1 and cells[0]["table_index"] == 0 and layout["width"] == last["width"]
            if not usable:
                continue  # 어느 문항인지 모르는 값은 칸 이름을 지어내지 않고 버린다.
            cells = [cell for cell in cells if cell["_layout"]["column"] in last["labels"]]
            for cell in cells:
                cell["column_label"] = last["labels"][cell["_layout"]["column"]]
                cell["table_title"] = last["title"]
            last["page"] = page
        else:
            last = {"page": page, "title": cells[0]["table_title"], "width": layout["width"],
                    "labels": {cell["_layout"]["column"]: cell["column_label"] for cell in cells}}
        kept.extend(cells)
    values[:] = kept


def drop_repeated_tables(values):
    """요약표와 교차표가 같은 제목·같은 값이면 더 큰 표만 남겨 '어느 표인지 모름'을 막는다."""
    tables = {}
    for cell in values:
        if cell.get("_layout"):
            tables.setdefault(cell["table_id"], set()).add(
                (cell["table_title"], cell["row_label"], cell["column_label"], cell["value"], cell["unit"]))
    ids = list(tables)
    repeated = {a for i, a in enumerate(ids) for j, b in enumerate(ids)
                if i != j and tables[a] <= tables[b] and (tables[a] != tables[b] or j < i)}
    values[:] = [cell for cell in values if cell.get("table_id") not in repeated]
    for cell in values:
        cell.pop("_layout", None)


SAMPLE_WORD = re.compile(r"^\(\s*[\d,]+\s*\)$")
ROUND_ROW = re.compile(r"^(\d+)차\((\d{1,2})/(\d{1,2})~(\d{1,2})/(\d{1,2})\)$")


def merged_cells_table(table, grid, words, above, page_number, table_index):
    """점선 칸 경계를 못 잡아 숫자가 한 칸에 가로로 뭉친 표('36.6 41.8 3.7', 여론조사꽃 17384·17385 추이·지난 조사 대비 쪽,
    2026-12-04). 맨 아래 머리글 줄의 칸 위치로 숫자 단어 하나하나를 칸에 다시 놓는다. 줄마다 모든 칸에 숫자가 정확히 하나씩
    있어야 하고 하나라도 어긋나면 None(칸 밀림 방지). 'A차 - B차 격차' 비교표는 [](읽지 않음),
    줄 이름이 '179차(11/27~11/28)'인 추이표는 '2026년 11월(11/27~11/28) 179차'처럼 시점 이름으로 쓴다. 이 모양이 아니면 None."""
    if not any(len(re.findall(r"(?<!\S)[+-]?\d+\.\d(?!\S)", part)) >= 2
               for row in grid for c in row if c for part in str(c).split("\n")):
        return None
    numeric = lambda c: bool(clean_number(str(c or "").split()[0])) if str(c or "").split() else False
    header_rows = next((r for r, row in enumerate(grid) if any(numeric(c) or SAMPLE_WORD.match(str(c or "").split()[0] if str(c or "").split() else "") for c in row[2:])), None)
    if not header_rows:
        return None
    # 맨 아래 머리글 줄의 칸 이름. 아래 칸이 비었거나 'ⓐ+ⓑ'처럼 기호뿐이면 위 머리글('잘하고 있다', '조사 완료')을 쓴다(14쪽).
    columns = []
    for c in range(2, table.col_count):
        names = [(squeezed(grid[r][c]), table.rows[r].cells[c]) for r in range(header_rows) if table.rows[r].cells[c] and str(grid[r][c] or "").strip()]
        if not names:
            continue
        name, rect = names[-1]
        if not re.search(r"[가-힣A-Za-z]", name):
            worded = [n for n in names if re.search(r"[가-힣]", n[0])]
            if not worded:
                continue
            name = worded[-1][0]
        columns.append((name, rect))
    if len(columns) < 3:
        return None
    groups = [(squeezed(grid[0][c]), table.rows[0].cells[c]) for c in range(2, table.col_count) if table.rows[0].cells[c] and str(grid[0][c] or "").strip()]
    if header_rows > 1 and any("격차" in name for name, _ in groups):
        # 'A차 - B차 격차' 비교표: 이번 조사 묶음은 본 교차표와 같은 숫자의 반복이라 넣으면 '어느 표인지' 모호해져
        # 맞던 초록이 회색이 된다(2026-12-04 회귀 43개). 지난 조사·격차 묶음은 이번 값과 섞일 수 있다. 칸으로 읽지 않는다.
        return []
    if header_rows > 1 and len(groups) > 1 and len({name for name, _ in groups}) > 1 and len(groups) < len(columns):
        return None
    label_box = next((row.cells[1] for row in table.rows[header_rows:] if len(row.cells) > 1 and row.cells[1]), None)
    if not label_box:
        return None
    x0, top, x1, bottom = table.bbox
    body_top = max(c[3] for _, c in columns)
    inside = [w for w in words if _inside(w["rect"], x0, body_top, x1, bottom + 1)]
    lines = []
    for w in sorted(inside, key=lambda w: (w["rect"][1] + w["rect"][3]) / 2):
        y = (w["rect"][1] + w["rect"][3]) / 2
        if lines and abs(lines[-1][0] - y) <= 2.5:
            lines[-1][1].append(w)
        else:
            lines.append([y, [w]])
    year = next((m.group(1) for c in [*grid[0][:2], *(row[0] for row in grid)] for m in [re.search(r"(20\d{2})년", str(c or ""))] if m), None)
    title_match = list(re.finditer(r"^\s*\d{1,2}(?:-\d{1,2})?\.\s*([^\n]+?)\s*$", above, re.M))
    title = " ".join(title_match[-1].group(1).split()) if title_match else ""
    if not title:
        return None
    grid_labels = {re.sub(r"[\s·ㆍ]", "", part): " ".join(part.split()) for row in grid[header_rows:] for c in row[:2] if c
                   for part in str(c).split("\n") if part.strip()}
    values = []
    for _, line in lines:
        label = " ".join(w["text"] for w in sorted(line, key=lambda w: w["rect"][0]) if _inside(w["rect"], label_box[0] - 1, -1e9, label_box[2] + 1, 1e9))
        placed = {}
        for w in line:
            cx = (w["rect"][0] + w["rect"][2]) / 2
            col = next((name for name, r in columns if r[0] - 1 <= cx <= r[2] + 1), None)
            if col is None:
                continue
            if col in placed:
                return None
            placed[col] = w
        if not label or not placed:
            continue
        if set(placed) != {name for name, _ in columns}:
            return None
        # 가운뎃점이 따로 찍혀 '인천경기 ·'처럼 읽히면 표 칸 글자('인천·경기')를 쓴다.
        label = grid_labels.get(re.sub(r"[\s·ㆍ]", "", label), label)
        trend = ROUND_ROW.match(squeezed(label))
        if trend and year:
            n, m1, d1, m2, d2 = trend.groups()
            label = f"{year}년 {int(m1)}월({m1}/{d1}~{m2}/{d2}) {n}차"
        for name, w in placed.items():
            if SAMPLE_WORD.match(w["text"]):
                parsed = {"value": float(re.sub(r"[(),\s]", "", w["text"])), "unit": "명", "raw": w["text"]}
            else:
                parsed = clean_number(w["text"])
                if not parsed or "%p" == parsed["unit"] or not (0 <= parsed["value"] <= 100):
                    return None
                parsed["unit"] = "%"
            values.append({**parsed, "context": f"{title} / {label} / {name}", "table_title": title, "row_label": label, "column_label": name,
                           "page": page_number, "rect": w["rect"], "table_index": table_index, "source": "detected_table", "verified": False,
                           **({"_round": int(trend.group(1))} if trend else {})})
    # 차수 추이표의 가장 최근 차수 줄은 이번 조사 값이라 본 교차표와 겹친다. 겹치면 '어느 표인지' 모호해져 맞던 초록이 회색이 되므로
    # (2026-12-04 회귀 6개) 버리고 지난 차수 줄만 남긴다(갤럽 추이표를 교차표가 있을 때 버리는 keep_current_period와 같은 원칙).
    values = drop_latest_round(values)
    return values or None


def stacked_rows_crosstab(table, grid, words, above, page_number, table_index):
    """줄 여러 개가 한 칸에 겹쳐 잡힌 교차표(조원씨앤아이 정기 _3 10쪽, 17409, 2026-12-17). 머리글 줄은 칸마다 이름이 잡히지만
    본문은 대분류('권역별')마다 한 줄로 뭉쳐, 줄 이름은 '서울\n인천·경기…', 숫자는 앞 칸에 '18.2 8.1 8.4 62.9 2.4'처럼 몰린다.
    숫자 낱말 하나하나를 머리글 칸의 가로 위치로, 같은 높이의 줄 이름에 놓는다. 줄마다 모든 칸에 숫자가 정확히 하나씩 있어야
    하고, 줄 수와 줄 이름 수가 같아야 한다. 하나라도 어긋나면 None(칸 밀림 방지). 이 양식이 아니면 None."""
    if table.row_count < 3 or table.col_count < 6:
        return None
    heads = table.rows[0].cells
    names = [squeezed(c) for c in grid[0]]
    if any(not names[c] or heads[c] is None for c in range(2, table.col_count)):
        return None
    if "사례수" not in names[2] or "사례수" not in names[-1]:
        return None
    if not any(row[1] and "\n" in str(row[1]) and any(c and len(str(c).split()) >= 2 for c in row[3:]) and any(not c for c in row[3:])
               for row in grid[1:] if len(row) == table.col_count):
        return None
    title_match = list(re.finditer(r"^\s*\d{1,2}(?:-\d{1,2})?\.\s*([^\n]+?)\s*$", above, re.M))
    title = " ".join(title_match[-1].group(1).split()) if title_match else ""
    if not title:
        return None
    body_left = heads[2][0] - 1
    values = []
    for r in range(1, table.row_count):
        labels = [" ".join(p.split()) for p in str(grid[r][1] or "").split("\n") if p.strip()] or \
                 [" ".join(str(grid[r][0] or "").split())]
        labels = [re.sub(r"^[\u25A0-\u25FF\s]+|[\u25A0-\u25FF\s]+$", "", l) or l for l in labels]
        _, top, _, bottom = table.rows[r].bbox
        inside = [w for w in words if top - 1 <= (w["rect"][1] + w["rect"][3]) / 2 <= bottom + 1]
        lines = [line for _, line in _word_lines(inside) if any((w["rect"][0] + w["rect"][2]) / 2 >= body_left for w in line)]
        if len(lines) != len(labels):
            return None
        for label, line in zip(labels, lines):
            left_text = squeezed("".join(w["text"] for w in line if (w["rect"][0] + w["rect"][2]) / 2 < body_left))
            if squeezed(label).replace("▣", "") not in left_text.replace("▣", ""):
                return None
            placed = {}
            for w in line:
                cx = (w["rect"][0] + w["rect"][2]) / 2
                if cx < body_left:
                    continue
                col = next((c for c in range(2, table.col_count) if heads[c][0] - 1 <= cx <= heads[c][2] + 1), None)
                if col is None or col in placed:
                    return None
                placed[col] = w
            if set(placed) != set(range(2, table.col_count)):
                if all(placed[c]["text"] in ("-", "–") for c in placed if c not in (2, table.col_count - 1)):
                    continue  # 사례수가 적어 숫자 대신 '-'로 찍힌 줄(세종·제주)
                return None
            for col, w in placed.items():
                if w["text"] in ("-", "–"):
                    continue
                if SAMPLE_WORD.match(w["text"]):
                    parsed = {"value": float(re.sub(r"[(),\s]", "", w["text"])), "unit": "명", "raw": w["text"]}
                else:
                    parsed = clean_number(w["text"])
                    if not parsed or parsed["unit"] not in (None, "%") or not (0 <= parsed["value"] <= 100):
                        return None
                    parsed["unit"] = "%"
                values.append({**parsed, "context": f"{title} / {label} / {names[col]}", "table_title": title, "row_label": label,
                               "column_label": names[col], "page": page_number, "rect": w["rect"], "table_index": table_index,
                               "source": "detected_table", "verified": False, "_col": col})
    # 같은 이름의 칸이 두 번 있고('모름' … '긍정(합)·부정(합)·모름') 모든 줄의 값이 앞 칸과 같으면 뒤 칸은 버린다. 두 번 두면
    # 판정 엔진이 줄마다 '같은 칸이 여러 번'으로 보고 그 칸을 확정하지 못한다(2026-12-17 17409). 값이 하나라도 다르면 둘 다 둔다.
    for name in {names[c] for c in range(2, table.col_count) if [names[k] for k in range(2, table.col_count)].count(names[c]) > 1}:
        cols = [c for c in range(2, table.col_count) if names[c] == name]
        by_col = {c: [(v["row_label"], v["value"]) for v in values if v["_col"] == c] for c in cols}
        drop = {c for c in cols[1:] if by_col[c] == by_col[cols[0]]}
        values = [v for v in values if v["_col"] not in drop]
    for v in values:
        v.pop("_col", None)
    return values or None


def drop_latest_round(values):
    """차수 추이표에서 가장 최근 차수(_round 최댓값) 줄을 버리고 _round 표시를 지운다. 연도를 못 찾아 줄 이름이
    '179차(11/27~11/28)' 그대로여도 동작한다(2026-12-04 검토 지적)."""
    rounds = [v["_round"] for v in values if "_round" in v]
    latest = max(rounds) if rounds else None
    kept = [v for v in values if v.get("_round") != latest or latest is None]
    for v in kept:
        v.pop("_round", None)
    return kept


def stacked_body_rows(grid, header_rows, label_columns, allowed=True):
    """점선으로만 나뉜 줄들이 표 찾기에서 한 줄로 합쳐져 칸마다 '27.9\\n33.3\\n…'처럼 뭉친 경우(리얼미터 17383, 2026-12-04)
    줄 이름 칸과 숫자 칸의 줄 수가 모두 같을 때만 그 수만큼 줄을 나눈다. 하나라도 다르면 나누지 않는다(칸 밀림 방지).
    (row_index, row, (k, n) 또는 None)을 내놓는다."""
    split = lambda cell: [x.strip() for x in str(cell or "").split("\n") if x.strip()]
    skip = set()
    for row_index, row in enumerate(grid[header_rows:], start=header_rows):
        if row_index in skip:
            continue
        label_col = 1 if label_columns == 2 and len(row) > 1 and row[1] else 0
        labels = [x.strip() for x in str(row[label_col] or "").split("\n") if x.strip()]
        n = len(labels)
        # 케이스탯리서치(2026-12-24 NBS 17424): 숫자는 첫 줄 칸에 '14\n15'로 뭉쳤는데 줄 이름(남자·여자)은 표 찾기가 아래 줄로
        # 따로 나눴다. 숫자 칸이 모두 같은 m개로 뭉쳤고, 바로 아래 m-1줄이 이름만 있고 숫자 칸이 모두 비었을 때만 그 이름을 차례로 잇는다.
        if allowed and n == 1:
            sizes = {len(split(cell)) for cell in row[label_columns:] if split(cell)}
            m = sizes.pop() if len(sizes) == 1 else 0
            below = grid[row_index + 1:row_index + m]
            if m >= 2 and len(below) == m - 1 and all(len(r) > label_col and len(split(r[label_col])) == 1
                                                     and not any(split(c) for c in r[label_columns:]) for r in below):
                labels += [split(r[label_col])[0] for r in below]
                n = m
                skip.update(range(row_index + 1, row_index + m))
        stacks = []
        ok = n >= 2
        for cell in row[label_columns:]:
            parts = [x.strip() for x in str(cell or "").split("\n") if x.strip()]
            if not parts:
                continue
            # 한 칸 안은 모두 숫자이거나 모두 '(사람 수)'여야 한다. '45.2\n(301)'처럼 섞이면 줄이 아니라 한 줄의 비율·사람 수다(검토 지적).
            counts = [bool(re.fullmatch(r"\(\s*[\d,]+\s*\)", p)) for p in parts]
            if len(parts) != n or not all(counts[i] or clean_number(p) for i, p in enumerate(parts)) or (any(counts) and not all(counts)):
                ok = False
                break
            stacks.append(parts)
        if not allowed or not ok or len(stacks) < 2:
            yield row_index, row, None
            continue
        for k in range(n):
            sub = list(row)
            sub[label_col] = labels[k]
            for col in range(label_columns, len(row)):
                parts = [x.strip() for x in str(row[col] or "").split("\n") if x.strip()]
                if parts:
                    sub[col] = parts[k]
            yield row_index, sub, (k, n)


def box_label(label, headers=()):
    """"T2(①+②)"·"B2(③+④)"(위·아래 두 보기의 합, 2026-12-24 케이스탯리서치 NBS 17424)를 그 두 보기가 뜻하는 이름으로 바꾼다.
    기사는 "긍정 평가 36%"로 쓰는데 칸 이름이 T2면 같은 뜻 단어장이 쓰이지 않는다. 예전 NBS 양식(17399)처럼 '잘하고있다'·
    '잘못하고있다'로 맞춘다. 보기 이름으로 뜻을 정할 수 없으면 원래 이름 그대로(방향·호감 질문의 합을 '긍정'으로 섞지 않게)."""
    box = re.fullmatch(r"([TB])2\(\+\)", label)
    if not box:
        return label
    marks = "①②" if box.group(1) == "T" else "③④"
    parts = [re.sub(r"\s+", "", h) for h in headers if any(m in h for m in marks) and "+" not in h]
    joined = "".join(parts)
    if len(parts) != 2:
        return label
    if box.group(1) == "T":
        for word, name in (("잘하", "잘하고있다"), ("올바른방향", "올바른방향"), ("호감이", "호감"), ("신뢰", "신뢰한다"), ("찬성", "찬성"), ("만족", "만족")):
            if all(word in p for p in parts):
                return name
    else:
        for word, name in (("잘못된방향", "잘못된방향"), ("잘못", "잘못하고있다"), ("호감이가지않", "비호감"), ("신뢰하지않", "신뢰하지않는다"), ("반대", "반대"), ("불만", "불만족")):
            if all(word in p for p in parts):
                return name
    return label


def sub_cell_rect(rect, words, raw, k, n):
    """뭉친 칸 속 k번째(0부터, 모두 n개) 숫자의 위치. 칸 안에서 같은 글자의 단어가 위→아래로 n개 있으면 그 단어,
    아니면 칸 높이를 n등분한 자리."""
    x0, y0, x1, y1 = rect
    text = raw.rstrip("%")
    inside = sorted((w for w in words if w["text"] == text and _inside(w["rect"], x0 - 1, y0 - 1, x1 + 1, y1 + 1)), key=lambda w: w["rect"][1])
    lines = sorted({round(w["rect"][1]) for w in words if _inside(w["rect"], x0 - 1, y0 - 1, x1 + 1, y1 + 1) and clean_number(w["text"])})
    if len(lines) == n:
        top = lines[k]
        hit = [w for w in inside if abs(round(w["rect"][1]) - top) <= 1]
        if hit:
            return hit[0]["rect"]
    step = (y1 - y0) / n
    return (x0, y0 + step * k, x1, y0 + step * (k + 1))


def extract_range(raw, start, end):
    """start~end-1 쪽의 개별 표를 추출한다."""
    doc = fitz.open(stream=raw, filetype="pdf")
    pages, values = [], []
    for index in range(start, end):
        page = doc[index]
        text = page.get_text("text", sort=True)
        _BLANKS.clear()
        _BLANKS.update(page_blanks(page, text))
        text = _blank(text)
        words = [{"text": " ".join(_blank(w[4]).split()), "rect": [round(v, 2) for v in w[:4]]} for w in page.get_text("words", sort=True)]
        words = [w for w in words if w["text"]]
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
        reasons = reason_lists(words, index + 1)
        if reasons:
            values.extend(reasons)
            continue
        dashed = dashed_text_tables(words, text, index + 1)
        if dashed:
            values.extend(dashed)
            continue
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                tables = page.find_tables()
        except Exception:
            tables = []
        previous_bottom = 0
        section_title = None  # 표 칸에 인쇄된 문항 제목(17370)
        split_header = None   # 본문과 따로 잡힌 머리글 표(17363)
        for table_index, table in enumerate(tables):
            above = _blank(page.get_text("text", clip=fitz.Rect(0, previous_bottom, page.rect.width, table.bbox[1]), sort=True))
            gap_above = table.bbox[1] - previous_bottom
            previous_bottom = table.bbox[3]
            # 표 하나가 특이한 형태(병합 셀 등)라 파싱 중 예외가 나도, 이 표만 건너뛰고
            # 나머지 표·페이지는 그대로 추출한다(2026-11-20: 표 하나의 오류가 PDF 전체
            # 추출 실패로 번지지 않도록).
            try:
                grid = [[_blank(cell) for cell in row] for row in table.extract()]
                if len(grid) < 2 or not grid[0]:
                    continue
                printed_title = title_cell(grid)
                if printed_title:
                    section_title = printed_title
                    continue
                if section_title and is_bar_chart(grid):
                    continue
                word_grid = word_grid_crosstab(page, table, grid, words, above, index + 1, table_index)
                if word_grid is not None:
                    values.extend(word_grid)
                    continue
                packed = packed_crosstab(page, table, grid, words, above, index + 1, table_index)
                if packed is not None:
                    values.extend(packed)
                    continue
                crosstab = period_crosstab(page, table, grid, words, index + 1, table_index)
                if crosstab is not None:
                    values.extend(crosstab)
                    continue
                merged = merged_cells_table(table, grid, words, above, index + 1, table_index)
                if merged is not None:
                    values.extend(merged)
                    continue
                stacked_rows = stacked_rows_crosstab(table, grid, words, above, index + 1, table_index)
                if stacked_rows is not None:
                    values.extend(stacked_rows)
                    continue
                stacked = stacked_columns(grid)
                if stacked:
                    labels, first_row = stacked
                    samples = {2, table.col_count - 1}
                    values.extend(labelled_cells(table, grid, first_row, labels, samples, section_title or "", index + 1, table_index))
                    continue
                if is_stacked_continuation(grid):
                    labels = {col: "" for col in range(2, table.col_count)}
                    cells = labelled_cells(table, grid, 0, labels, {2, table.col_count - 1}, "", index + 1, table_index)
                    for cell in cells:
                        cell["_layout"]["continues"] = True
                    values.extend(cells)
                    continue
                header_columns = split_header_labels(table, grid)
                if header_columns:
                    bracket = list(re.finditer(r"【\s*표\s*\d+\s*】\s*([^\n]+)", above))
                    split_header = {"columns": header_columns, "title": bracket[-1].group(1).strip() if bracket else ""}
                    continue
                if split_header and gap_above <= 8:
                    aligned = align_split_header(split_header["columns"], table)
                    if aligned and split_header["title"]:
                        labels, samples = aligned
                        values.extend(labelled_cells(table, grid, 0, labels, samples, split_header["title"], index + 1, table_index))
                        split_header = None
                        continue
                split_header = None
                header_rows = 2 if len(grid) > 2 and sum(bool(c) for c in grid[1]) >= 2 and not any(clean_number(str(c or "")) for c in grid[1]) else 1
                headers = []
                for col_index in range(table.col_count):
                    parts = [str(grid[header][col_index] or "").strip() for header in range(header_rows)]
                    headers.append(" ".join(part for part in parts if part).replace("\n", " "))
                grid_title = re.search(r"^\s*\d{1,2}(?:-\d{1,2})?\.\s*([^\n]+?)\s+\(\d+\)\s*$", above, re.M)
                if (grid_title and table.col_count >= 6 and re.search(r"Base\s*=\s*전체.*단위:\s*%", grid[0][0] or "", re.S)
                        and all("사례수" in re.sub(r"\s+", "", h or "") for h in grid[0][2:4])):
                    title = grid_title.group(1).strip()
                    values.extend(extract_percentage_grid(table, grid, words, title, index + 1, table_index))
                    continue
                title_match = list(re.finditer(r"\[\s*표\s*\d+\s*\]\s*([^\n]+)", above))
                if not title_match:
                    # 리서치웰(2026-12-15 17401): "【표3-1】 차기지도자_여당그룹"처럼 꺾쇠 괄호·'번호-번호' 제목. 한 표가 두 쪽에
                    # 이어지면 【표3-1】·【표3-2】로 같은 제목이 찍힌다. 놓치면 제목 없는 표가 되어 두 쪽의 같은 칸을 구분하지 못해 회색이었다.
                    # 케이스탯리서치(2026-12-24 NBS 17424): "<표1> 국정운영 평가"·"<표3-3> …"처럼 홑화살괄호 제목도 같다.
                    title_match = list(re.finditer(r"[\[【<〈]\s*표\s*\d+(?:\s*-\s*\d+)?\s*[\]】>〉]\s*([^\n]+)", above))
                if not title_match:
                    # "교차표1_정당 지지도"처럼 '교차표/표+번호+밑줄' 형식(미디어토마토 17322). 같은 줄 앞에
                    # "단위: %"가 함께 인쇄되므로 그 뒤의 제목만 잡는다. 이걸 놓치면 9쪽의 표가 전부
                    # 제목 없는 한 표로 합쳐져 '잘 모름' 같은 열이 여러 표에서 겹쳐 회색이 된다(2026-11-22).
                    title_match = list(re.finditer(r"(?<![가-힣])(?:교차표|결과표|표)\s*\d{1,2}\s*[_:]\s*([^\n]+?)\s*$", above, re.M))
                if not title_match:
                    # 기관별로 표 제목이 "[표1] 제목" 대신 "1. 제목"처럼 번호+점으로만 나오는
                    # 경우가 있다(17368 결과표). 이 경우도 놓치면 표 제목이 전부 빈 문자열이 되어
                    # 서로 다른 표의 같은 이름 열("국민의힘" 등)이 구분되지 않는다(2026-11-20).
                    title_match = list(re.finditer(r"(?:^|\n)\s*\d{1,2}(?:-\d{1,2})?\.\s*([^\n]{2,40}?)\s*(?:\n|$)", above))
                if not title_match:
                    # 리얼미터(2026-12-04 17383): 표 위 제목이 "◈ 정당 지지도"처럼 ◈ 표시 줄로만 나온다.
                    title_match = list(re.finditer(r"^\s*◈\s*([^\n◈]{2,30}?)\s*$", above, re.M))
                table_title = title_match[-1].group(1).strip() if title_match else ""
                # 한길리서치(2026-12-17 17410): 표 제목 없이 질문 "문1) 선생님은 이재명 대통령의 국정수행에 대해 어떻게 평가하십니까?
                # [정순-역순 순환]"만 표 위에 있다. 제목은 그대로 두고(제목으로 쓰면 규칙 판정의 초록 2개가 빠졌다) AI에게 보여 줄
                # 표 이름으로만 쓰도록 질문을 따로 적어 둔다. 없으면 AI는 '제목 없는 표(10쪽)'만 보고 표를 못 골랐다.
                question_match = list(re.finditer(r"(?m)^\s*문\s*\d{1,2}(?:-\d{1,2})?\s*\)\s*([^\n]*?\S[^\n]*?)\s*(?:\[[^\]\n]*\]\s*)*$", above))
                table_question = " ".join(question_match[-1].group(1).split())[:80] if question_match else ""
                if not table_title and grid and grid[0]:
                    # 리서치뷰(2026-12-02 17388): 제목 "1. 이재명 대통령 직무평가 (%)"가 표 위가 아니라 표 첫 줄 첫 칸에
                    # 들어 있다(나머지 칸은 빈칸). 제목이 없으면 '긍정'↔'잘함' 같은 같은 뜻 규칙이 꺼진다. 끝의 "(%)"는 뺀다.
                    first = " ".join(str(grid[0][0] or "").split())
                    in_cell = re.fullmatch(r"\d{1,2}(?:-\d{1,2})?\.\s*(.+?)\s*(?:\(\s*%\s*\))?", first)
                    if in_cell and not any(str(c or "").strip() for c in grid[0][1:]):
                        table_title = in_cell.group(1).strip()
                label_columns = 2 if table.col_count >= 4 else 1
                # 줄 나누기는 제목이 있고 숫자 칸 이름이 깨끗한(숫자 없는) 표에서만(갤럽 표준오차 쪽처럼 칸 이름이 깨진 표 제외)
                # "T2 (①+②)"·"B2 (③+④)"(긍정·부정 합 칸, 17424)의 숫자는 칸 이름의 일부다.
                clean_headers = bool(table_title) and all(h and not re.search(r"\d", re.sub(r"\b[TB]\d\b", "", h)) for h in headers[label_columns:])
                # 칸 이름에 %가 없고 숫자도 "14"처럼 정수뿐인 표(17424 케이스탯리서치): 사례수 칸이 있는 표의 0~100 숫자는 응답 비율이다
                # (word_grid_crosstab과 같은 판단). 사례수 칸 자체는 "(494)" 괄호라 명으로 따로 읽힌다.
                count_table = bool(table_title) and any("사례수" in re.sub(r"\s+", "", h) for h in headers[label_columns:])
                for row_index, row, sub in stacked_body_rows(grid, header_rows, label_columns, clean_headers):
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
                            elif count_table and 0 <= parsed["value"] <= 100:
                                parsed["unit"] = "%"
                        if parsed["unit"] not in ("%", "명"):
                            continue
                        rect = table.rows[row_index].cells[col_index] if row_index < len(table.rows) else None
                        if rect and sub:
                            rect = sub_cell_rect(rect, words, parsed["raw"], *sub)
                        column_label = box_label(re.sub(r"[①-⑳]", "", headers[col_index]).replace(" ", ""), headers)
                        values.append({
                            **parsed, "context": f"{table_title} / {label} / {column_label}",
                            "table_title": table_title, "row_label": label, "column_label": column_label,
                            "page": index + 1, "rect": [round(v, 2) for v in rect] if rect else None,
                            "table_index": table_index, "source": "detected_table", "verified": False,
                            **({"table_question": table_question} if table_question else {}),
                        })
            except Exception as exc:
                print(f"[extract_pdf] page {index + 1} table {table_index} skipped: {exc}", file=sys.stderr)
                continue
    return pages, values


# ---- 한글 번역표(ToUnicode)가 빠진 글꼴 바로잡기 (2026-12-01, 여론조사꽃 17384·17385) ----
# 일부 PDF(PScript5로 인쇄한 NotoSansKR 등)는 굵기별 글꼴의 ToUnicode에 영문만 있고 한글이 없다. 그러면 PDF 읽기 도구가
# 글자 번호를 그대로 글자로 내놓아 '정당지지도'가 '헣샇힎힎솒'처럼 일정한 거리만큼 밀린 글자가 된다(숫자·영문은 정상).
# 표 제목·질문·줄 이름이 깨지면 기사 숫자와 맞출 칸을 찾지 못해 회색만 남는다.
# 고치는 방법: 그 글꼴에서 읽힌 한글을 모아 '흔한 한글 글자'가 가장 많아지는 거리를 찾는다. 처음엔 흔한 글자가 거의 없고
# 그 거리로 되돌리면 흔한 글자가 대부분이 될 때만, 그 글꼴의 ToUnicode에 한글 범위 번역을 더한 PDF로 읽는다.
# 정상 글꼴(흔한 글자가 이미 많음)·한글 번역이 이미 있는 글꼴은 건드리지 않는다. 특정 기관·글꼴 이름용 규칙은 없다.
COMMON_HANGUL = set(
    "가각간갈감강개거건검게격결경계고공과관광교구국군권규그근금기김나남내너년노는능다단담당대더도독동되된될두드든들등디때또"
    "라란람래략량러려력련령로론료루류률르를름리린림마만많말맞매며면명모목무문물미민및바반발방배백범법변별보복본부북분불비사산상"
    "새생서석선설성세소속송수순술시식신실심아안않알야약양어억업없었에여역연열영예오온와완외요용우운원월위유육윤으은을음응의이인"
    "일임입있자작장재저적전점정제조족존종좌주준중즈증지직진질집차참책처천청체초총최추출충층치친캐커케코크타탄태터테토통투트특파"
    "판편평포표품프피하학한할함합해했행향허혁현협형호화확환활황회효후훈히")
HANGUL_FIRST, HANGUL_LAST = 0xAC00, 0xD7A3


def _cmap_sources(cmap):
    """ToUnicode의 원래 글자 번호 범위와 한글(U+1100 이상) 번역이 있는지."""
    sources, has_cjk = [], False
    for block in re.findall(r"beginbfrange(.*?)endbfrange", cmap, re.S):
        for start, end, dest in re.findall(r"<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])", block):
            sources.append((int(start, 16), int(end, 16)))
            has_cjk = has_cjk or any(int(h, 16) >= 0x1100 for h in re.findall(r"[0-9a-fA-F]{4,}", dest))
    for block in re.findall(r"beginbfchar(.*?)endbfchar", cmap, re.S):
        for source, dest in re.findall(r"<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>", block):
            sources.append((int(source, 16), int(source, 16)))
            has_cjk = has_cjk or any(int(dest[k:k + 4], 16) >= 0x1100 for k in range(0, len(dest) - 3, 4))
    return sources, has_cjk


def _hangul_shift(counts):
    """글꼴에서 읽힌 글자 수 → (되돌릴 거리, 처음 비율, 되돌린 비율). 고칠 필요가 없으면 None."""
    total = sum(counts.values())
    if total < 12:
        return None
    score = lambda shift: sum(n for c, n in counts.items() if chr(ord(c) - shift) in COMMON_HANGUL) / total
    before = score(0)
    if before >= 0.25:
        return None
    candidates = {ord(c) - ord(s) for c, _ in counts.most_common(6) for s in COMMON_HANGUL}
    shift = max(sorted(candidates), key=score)
    after = score(shift)
    return (shift, before, after) if shift and after >= 0.6 and after - before >= 0.4 else None


def _shift_ranges(shift):
    """한글 음절 전체를 (밀린 글자 번호 → 한글) bfrange 줄로. 글자 번호·한글 모두 끝 바이트가 넘어가지 않게 자른다."""
    lines, code = [], HANGUL_FIRST + shift
    while code <= HANGUL_LAST + shift:
        dest = code - shift
        end = min(HANGUL_LAST + shift, code | 0xFF, code + (0xFF - (dest & 0xFF)))
        if 0 <= code and end <= 0xFFFF:
            lines.append(f"<{code:04x}><{end:04x}><{dest:04x}>")
        code = end + 1
    return lines


def repair_hangul_fonts(raw):
    """한글 번역이 빠진 글꼴을 고친 PDF bytes와 고친 글꼴 목록. 고칠 것이 없으면 raw 그대로."""
    try:
        doc = fitz.open(stream=raw, filetype="pdf")
    except Exception:
        return raw, []
    with doc:
        suspects = {}  # 글꼴 이름(부분 집합 접두어 뺀 것) → [(글꼴 xref, ToUnicode xref, cmap 글)]
        for page in doc:
            for xref, _ext, ftype, basefont, *_ in page.get_fonts():
                if ftype != "Type0" or any(xref == x for items in suspects.values() for x, _, _ in items):
                    continue
                key = doc.xref_get_key(xref, "ToUnicode")
                if key[0] != "xref":
                    continue
                tx = int(key[1].split()[0])
                cmap = doc.xref_stream(tx).decode("latin-1")
                if _cmap_sources(cmap)[1]:
                    continue
                suspects.setdefault(basefont.split("+")[-1], []).append((xref, tx, cmap))
        if not suspects:
            return raw, []
        # 읽힌 글자(span 글꼴 이름)를 의심 글꼴에 잇는다: 글꼴 이름이 접두어인 것 중 가장 긴 것.
        counts = {}
        for page in doc:
            for block in page.get_text("rawdict")["blocks"]:
                for line in block.get("lines", []):
                    for span in line["spans"]:
                        chars = [c["c"] for c in span["chars"] if HANGUL_FIRST <= ord(c["c"]) <= 0xFFFF]
                        if chars:
                            counts.setdefault(span["font"], Counter()).update(chars)
        fixed = []
        for basefont, items in suspects.items():
            names = [name for name in counts if basefont == name or basefont.startswith(name + "-")]
            if not names:
                continue
            name = max(names, key=len)
            found = _hangul_shift(counts[name])
            if not found:
                continue
            shift = found[0]
            new = _shift_ranges(shift)
            for xref, tx, cmap in items:
                sources, _ = _cmap_sources(cmap)
                low, high = HANGUL_FIRST + shift, HANGUL_LAST + shift
                if not new or any(start <= high and end >= low for start, end in sources) or "endcmap" not in cmap:
                    continue
                blocks = "".join(f"{len(new[k:k + 100])} beginbfrange\n" + "\n".join(new[k:k + 100]) + "\nendbfrange\n"
                                 for k in range(0, len(new), 100))
                at = cmap.rindex("endcmap")
                doc.update_stream(tx, (cmap[:at] + blocks + cmap[at:]).encode("latin-1"))
                fixed.append({"font": basefont, "shift": shift, "before": round(found[1], 3), "after": round(found[2], 3)})
        if not fixed:
            return raw, []
        return doc.tobytes(garbage=0, deflate=True), fixed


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
            # 머리글 표가 쪽마다 다시 인쇄되는 양식(17363)은 본문이 그 쪽의 두 번째 표다.
            first_body = index == 0 or (index == 1 and bool(cells[0].get("_layout")) and title == prior_title)
            if (prior_title and first_body and page == prior_page + 1 and columns == prior_columns
                    and (not title or title == prior_title) and (not totals or repeated_totals)):
                identifier, title = prior_id, prior_title
                totals = totals or prior_totals
        for cell in cells:
            cell["table_id"] = identifier
            cell["table_title"] = title
            cell["context"] = f"{title} / {cell['row_label']} / {cell['column_label']}"
        previous = (page, identifier, title, columns, totals)


def _png(page, clip, longest):
    zoom = longest / max(clip.width, clip.height)
    pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), clip=clip, alpha=False)
    return base64.b64encode(pix.tobytes("png")).decode("ascii")


def render_pages(raw, numbers):
    """AI가 볼 쪽 그림(PNG). 쪽 번호는 1부터. AI는 그림 한 장을 짧은 변 약 768점으로 줄여 보므로, 글자가 빽빽한
    표는 쪽 전체 한 장만으로는 숫자가 뭉개진다. 그래서 글자가 있는 영역 전체 1장 + 겹치게 나눈 4조각(왼쪽 위·오른쪽 위·
    왼쪽 아래·오른쪽 아래)을 함께 보낸다(2026-11-24)."""
    out = []
    with fitz.open(stream=raw, filetype="pdf") as doc:
        for number in numbers:
            if not 1 <= number <= doc.page_count:
                continue
            page = doc[number - 1]
            words = page.get_text("words")
            box = fitz.Rect(page.rect)
            if words:
                box = fitz.Rect(min(w[0] for w in words), min(w[1] for w in words), max(w[2] for w in words), max(w[3] for w in words))
                box = (box + (-8, -8, 8, 8)) & page.rect
            images = [_png(page, box, 2000)]
            w, h, pad = box.width / 2, box.height / 2, 0.12
            for row in range(2):
                for col in range(2):
                    tile = fitz.Rect(box.x0 + col * w - pad * w, box.y0 + row * h - pad * h,
                                     box.x0 + (col + 1) * w + pad * w, box.y0 + (row + 1) * h + pad * h) & box
                    images.append(_png(page, tile, 1600))
            out.append({"page": number, "images": images})
    return {"images": out}


def extract(raw, workers=None):
    """쪽 묶음을 병렬로 추출한 뒤, 페이지 순서대로 이어지는 표의 위치를 정한다."""
    raw, repaired = repair_hangul_fonts(raw)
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
    keep_current_period(values)
    values[:] = drop_misread_trend_tables(values, pages)
    resolve_continuations(values)
    identify_tables(values)
    drop_repeated_tables(values)
    result = {"pages": pages, "table_values": values, "page_count": len(pages)}
    if repaired:
        result["repaired_fonts"] = repaired
    return result


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        payload = json.load(sys.stdin)
        raw = base64.b64decode(payload["base64"], validate=True)
        if payload.get("render"):
            print(json.dumps(render_pages(raw, [int(n) for n in payload["render"]][:8]), ensure_ascii=False))
        else:
            print(json.dumps(extract(raw), ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
