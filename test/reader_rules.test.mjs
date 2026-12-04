// 결과표 읽기 안전 규칙 작은 시험(2026-12-04 검토 지적): 줄 나누기·최근 차수 줄 빼기가 잘못 동작하지 않는지.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
const py = String.raw`
import sys, json; sys.path.insert(0, sys.argv[1]); import extract_pdf as E
out = {}
# 1) 이름이 두 줄로 접히고 숫자 칸에 비율과 (사람 수)가 섞이면 나누지 않는다
rows = list(E.stacked_body_rows([['구분','','A','B'],['지지정당','더불어민주당\n지지층','45.2\n(301)','30.1\n(301)']], 1, 2, True))
out['mixed'] = [r[2] for r in rows]
# 정상: 줄마다 숫자 하나씩이면 나눈다
rows = list(E.stacked_body_rows([['구분','','A','B'],['지역','서울\n부산','27.9\n.3','49.0\n0.0']], 1, 2, True))
out['normal'] = [(r[1][1], r[1][2]) for r in rows]
# 2) 연도 없이 '179차(11/27~11/28)' 줄만 있어도 가장 최근 차수 줄은 뺀다
vals = [{'row_label': '178차(11/20~11/21)', '_round': 178}, {'row_label': '179차(11/27~11/28)', '_round': 179}]
out['rounds'] = [v['row_label'] for v in E.drop_latest_round(vals)]
print(json.dumps(out, ensure_ascii=False))
`;
const r = spawnSync(process.env.PYTHON || "python", ["-c", py, join(import.meta.dirname, "..", "webservice")], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf8" } });
assert.equal(r.status, 0, r.stderr);
const out = JSON.parse(r.stdout.trim().split("\n").at(-1));
assert.deepEqual(out.mixed, [null], "비율·사람 수가 섞인 칸은 나누지 않음");
assert.deepEqual(out.normal, [["서울", "27.9"], ["부산", ".3"]], "정상 표는 나눔");
assert.deepEqual(out.rounds, ["178차(11/20~11/21)"], "연도 없어도 최근 차수 줄 뺌");
console.log("reader_rules: 3개 통과");
