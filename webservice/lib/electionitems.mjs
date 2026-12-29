// 선거 문항이 있는 기사인가(2026-12-29 담당자 결정, 상사 지적 — JTBC "대통령 지지율, 조사마다 '최저치'", YTN 대담 녹취록).
// 선거 문항 = 정당 지지도, 차기 대선(후보 지지도·적합도), 국회의원 선거(총선 정당 후보 투표), 지방선거·재보궐·교육감 후보처럼
// 선거에 관한 문항. 대통령 국정수행 평가나 정책·인사 찬반만 다룬 기사는 선거 문항이 없어 모니터링 대상이 아니다.
// 상사 지시: 선거 문항이 없으면 기사에 틀린 숫자가 있어도 그냥 둔다(검토·시트 작성 안 함).
// 놓치면(선거 기사를 대상 아님으로 빼면) 더 위험하므로, 아래 낱말 중 하나라도 있거나 선거 문항 표의 칸과 맞은 숫자가 있으면 대상이다.
// 단, 기사 끝 '여론조사 고지'(조사기관: … 의뢰기관: … 표본오차: …) 안에 조사 이름으로만 나온 '정당 지지도'는 결과 보도가 아니므로 세지 않는다
// (YTN 녹취록: 본문은 대담뿐이고 끝에 '○ 정당 지지도 조사기관: 리얼미터 …' 고지만 있음).

const squeeze = s => String(s || "").replace(/\s+/g, "");
const PARTY = "(?:더불어민주당|민주당|민주|국민의힘|국힘|조국혁신당|혁신당|개혁신당|진보당|정의당|기본소득당|사회민주당|새로운미래|녹색정의당|자유통일당|무당층|무당파|지지정당없음)";
// 앞 글자가 한글이 아니어야 하는 낱말("전남대 선배"의 '대선', "절대권력"의 '대권'을 잘못 세지 않게): 띄어쓰기를 살린 글에서 본다.
const H = "(?<![가-힣])";

// [이름, 띄어쓰기 없앤 글에서 볼 식, 띄어쓰기 살린 글에서 볼 식]
const WORDS = [
  ["정당 지지도", /정당지지|정당별지지|지지정당|정당선호|정당호감|당지지율|당지지도/, null],
  ["정당 이름과 수치", new RegExp(`${PARTY}(?:은|는|이|가|의)?(?:지지율|지지도)?(?:은|는|이|가)?(?:[\\d.]+%|[\\d.]+(?:→|->)|\\(\\d)`), null],
  ["정당 지지율", new RegExp(`${PARTY}(?:의)?(?:지지율|지지도)`), null],
  ["대선", /차기대선|차기대통령|차기대권|대선주자|대선후보|대권주자|대권후보|잠룡|차기지도자|차기정치지도자|미래지도자|다음대선|20\d\d년?대선/,
    new RegExp(`${H}대선(?!배|생|원)|대통령\\s*선거(?!법|사범|개입)|${H}대권`)],
  ["총선·국회의원 선거", /국회의원선거|국회의원후보|정당후보|후보에게투표|후보를찍|찍겠다|투표하겠다|투표의향|투표할후보/, new RegExp(`${H}총선`)],
  ["지방선거·재보궐", /지방선거|보궐선거|재보선|재보궐|교육감(?:선거|후보|적합도|지지도)|(?:시장|도지사|구청장|군수|시의원|도의원|구의원)(?:선거|후보|적합도|지지도|출마)/, null],
  ["후보 지지도·적합도", /가상대결|양자대결|다자대결|3자대결|후보적합도|후보지지도|후보선호도|출마예상|예비후보|후보군/, null],
];

// 기사 끝·화면 아래 '여론조사 고지'·조사 개요 덩어리: 조사 이름만 나열될 뿐 결과가 아니다.
const NOTICE = /조사\s*기관\s*[:：]|의뢰\s*기관\s*[:：]|조사\s*기간\s*[:：]|조사\s*방법\s*[:：]|표본\s*오차\s*[:：]|여론조사\s*고지|심의위원회\s*홈페이지/;
function withoutNotices(text) {
  // 문장·고지 항목(○ ■ ※ ▲) 단위로 나눠, 고지 표지가 있는 덩어리를 뺀다.
  // 고지 덩어리 바로 앞의 짧은 제목 줄("○ 정당 지지도" 다음 줄에 "조사기관: 리얼미터")도 고지의 일부다.
  const parts = String(text || "").split(/(?<=[.?!。])\s+|\n+|(?=[○■□●◆◇※▲△▶▷])/);
  const notice = parts.map(part => NOTICE.test(part));
  for (let k = parts.length - 2; k >= 0; k--) if (!notice[k] && notice[k + 1] && parts[k].trim().length <= 30 && !/\d%/.test(parts[k])) notice[k] = true;
  return parts.filter((_, k) => !notice[k]).join(" ");
}

// 결과표 제목이 선거 문항인지(정당지지도·총선 가상 투표·차기 대선 적합도 등)
export const ELECTION_TABLE = /정당|대선|총선|선거|투표|후보|적합도|대권|지도자|교육감|시장|도지사|구청장|군수/;

/**
 * @param {string} text 기사 본문
 * @param {Array} [findings] 규칙 판정(초록 숫자의 표 제목도 본다)
 * @param {string} [title] 기사 제목
 * @returns {{found:boolean, words:string[], decided:boolean}} decided=false면 본문을 못 읽어 판단하지 않음(대상으로 둠)
 */
export function electionItems(text, findings = [], title = "") {
  const spaced = `${title || ""} ${withoutNotices(text)}`.replace(/\s+/g, " ");
  const t = squeeze(spaced);
  const words = WORDS.filter(([, plain, sp]) => plain?.test(t) || sp?.test(spaced)).map(([name]) => name);
  const tables = [...new Set(findings.filter(f => f.status === "충족·일치" && f.pdf?.role === "statistics" && ELECTION_TABLE.test(String(f.pdf.table || "")))
    .map(f => f.pdf.table))];
  if (tables.length) words.push(`선거 문항 표(${tables.slice(0, 3).join(", ")})`);
  // 본문을 제대로 못 읽은 기사(목록·광고만 읽힘, 2026-11-30 헤럴드경제 등)는 정하지 않는다 — 대상 아님으로 빼면 안 된다.
  const all = squeeze(`${title || ""} ${text || ""}`);
  const read = /조사/.test(all) && /\d(?:\.\d)?%/.test(all) && all.length >= 200;
  return { found: words.length > 0, words, decided: words.length > 0 || read };
}

export const NOT_TARGET_REASON = "기사에 선거 문항(정당 지지도·차기 대선·국회의원 선거·지방선거 후보 등)이 없어 모니터링 대상이 아닙니다. 대통령 국정수행 평가나 정책·인사 찬반만 다룬 기사는 틀린 숫자가 있어도 그냥 둡니다.";
