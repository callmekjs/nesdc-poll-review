// 여러 조사를 한 기사에서 함께 다룰 때, 문장마다 "이번 조사" 문장인지 가려낸다 (2026-11-21)
//
// 실제 사례: 미디어워치(인싸잇) "11월 셋째 주 발표 … 지지율" 기사는 리얼미터·여론조사공정·
// 코리아정보리서치·미디어토마토 네 조사를 한 기사에서 다룬다. 다른 조사의 1004명·응답률 3.0%·
// 50대 47.0% 등이 이번 조사(17368) 등록값·결과표와 비교되어 거짓 빨간색이 27개 나왔다.
//
// 규칙(일반 규칙, 특정 기사용 예외 아님):
// - 기사에 '다른 조사'를 가리키는 이름이 하나도 없으면 단일 조사 기사로 보고 아무것도 바꾸지 않는다.
// - 있으면 문장을 앞에서부터 읽으며, 이번 조사 이름(조사기관·의뢰자·공표 매체)만 나오면 own,
//   다른 조사 이름만 나오면 other, 둘 다 나오면 mixed, 아무것도 없으면 앞 문장을 이어받는다
//   (처음엔 unknown). own이 아닌 문장의 수치는 빨간색으로 단정하지 않는다.
const CORPORATE = /\(\s*[주사재유]\s*\)|[㈜㈔㈕]|주식회사|사단법인|재단법인|유한회사|(?:^|\s)주\)/g;
const core = name => String(name || "").replace(CORPORATE, " ").replace(/[\s()·,.'"‘’“”]/g, "");
const squeeze = s => String(s || "").replace(/\s+/g, "");
// 꺾쇠 안의 사진·그래픽·자료 출처 표기("사진제공=청와대", "사진출처: 뉴시스")
const CREDIT = /^\s*(?:사진|그래픽|자료|출처|제공|캡처|영상|이미지)|[=:]/;
const BRACKETS = /[<《〈]\s*([^<>《》〈〉\n]+?)\s*[>》〉]/g;

// 선거여론조사 결과를 자주 공표하는 조사기관 이름(기사에 나오면 '다른 조사' 단서로 쓴다).
// 이번 조사기관과 같은 이름은 자동으로 빠진다.
const KNOWN_AGENCIES = ["리얼미터", "한국갤럽", "갤럽", "엠브레인", "케이스탯", "코리아리서치", "한국리서치", "입소스",
  "넥스트리서치", "여론조사꽃", "미디어토마토", "여론조사공정", "조원씨앤아이", "에브리리서치", "한길리서치", "알앤써치",
  "데일리리서치", "한국사회여론연구소", "KSOI", "윈지코리아", "리서치뷰", "리서치앤리서치", "한국여론평판연구소",
  "피플네트웍스", "시그널앤펄스", "메타보이스", "코리아정보리서치", "에이스리서치", "글로벌리서치", "리서치웰",
  "세계리서치", "모노커뮤니케이션즈", "PNR", "유앤미리서치", "티브릿지", "코리아데이타네트워크", "서던포스트",
  "타임리서치", "국민리서치그룹", "전국지표조사", "NBS", "한국정책연구원", "여론조사기관 꽃"].map(squeeze);

/** 등록현황에서 이번 조사를 가리키는 이름들(조사기관·의뢰자·공표 매체)을 읽는다. */
const GENERIC_NAME_TAIL = /(?:자체조사|홈페이지|보도자료)$/;
const GENERIC_NAME = /^(?:보도자료|자체조사|홈페이지|없음)$/;
export function ownPollNames(pdfs) {
  const text = (pdfs?.registration?.pages || []).map(p => p.text).join(" ").replace(/\s+/g, " ");
  const between = (a, b, max = 60) => {
    const at = text.indexOf(a);
    if (at < 0) return null;
    const end = text.indexOf(b, at + a.length);
    return text.slice(at + a.length, end > at ? Math.min(end, at + a.length + max) : at + a.length + max).trim();
  };
  let requester = between("조사의뢰자", "조사기관명");
  if (requester?.includes(":")) requester = requester.slice(requester.lastIndexOf(":") + 1).trim();
  // 공동조사기관도 이번 조사 이름이다(2026-12-28 NBS 17399 JIBS: '공동조사기관명 케이스탯리서치'를 읽지 않아 기사 끝 조사 방법 문장의
  // '케이스탯리서치'를 다른 조사로 보고, 제목·첫 문단 숫자 전부가 '어느 조사인지 모름'이 되어 AI에게도 묻지 않았다).
  // 다음 항목 이름(조사지역·조사일시·공표·보도 매체명 등)이 나오면 거기서 끊는다. '없음'·'-'은 이름이 아니다.
  const joint = String(between("공동조사기관명", "조사지역", 80) || "").split(/조사지역|조사일시|조사대상|조사의뢰자|조사기관명|공표\s*·?\s*보도|최초\s*공표/)[0].trim();
  const names = [between("조사기관명", "공동조사기관명"), joint && !/^(?:없음|해당\s*없음|-)$/.test(joint) ? joint : null, requester, between("공표·보도 매체명", "최초 공표")]
    // "올리서치 (www.allResearch.kr)"처럼 매체명에 붙은 주소는 뺀다(2026-11-22, 17361)
    // "코리아리서치인터내셔널/(주)엠브레인퍼블릭"처럼 '/'로 이어 적은 여러 기관도 하나씩 나눈다(2026-12-28 NBS 의뢰자 칸).
    .flatMap(n => String(n || "").replace(/\(?\s*(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}[^\s)]*\s*\)?/gi, " ").split(/[,、/]/)).map(core).filter(n => n.length >= 2);
  // 2026-12-02 위키트리(갤럽 17380): '한국갤럽조사연구소 자체조사', '한국갤럽 홈페이지', '보도자료' 같은 이름은 기사에 그대로 안 나오고
  // 다른 조사 문장에도 걸릴 수 있다. 일반 낱말을 떼고, 이름에 든 알려진 기관 이름('한국갤럽', '갤럽')을 함께 쓴다.
  const cleaned = names.map(n => n.replace(GENERIC_NAME_TAIL, "")).filter(n => n.length >= 2 && !GENERIC_NAME.test(n));
  const short = cleaned.flatMap(n => KNOWN_AGENCIES.filter(agency => agency !== n && n.includes(agency)));
  return [...new Set([...cleaned, ...short])];
}

// 여러 기관이 함께 하는 정기 조사의 이름(2026-12-02 키즈맘 17379): 등록현황엔 네 기관 이름만 있고 기사엔
// "전국지표조사(NBS)"가 함께 나온다. 이 이름을 다른 조사로 보면 기사 숫자가 모두 '이번 조사인지 불확실'이 되어
// AI 확인도 하지 않는다. 구성 기관 중 둘 이상이 이번 조사 이름에 있으면 이번 조사 이름으로 본다.
const JOINT_POLLS = { 전국지표조사: ["엠브레인", "케이스탯", "코리아리서치", "한국리서치"] };
JOINT_POLLS.NBS = JOINT_POLLS.전국지표조사;

function isOwn(name, own) {
  const members = JOINT_POLLS[name];
  if (members) return members.filter(m => own.some(o => o.includes(m))).length >= 2;
  return own.some(o => o === name || o.includes(name) || name.includes(o));
}

// "폴리뉴스·KNA25 공동 의뢰"(2026-12-28 뉴스핌 한길 17420): '의뢰' 앞의 '공동·단독·직접' 같은 말은 의뢰자 이름이 아니다.
const NOT_A_NAME = /^(?:공동|단독|직접|별도|추가|정식|함께|외부|자체|각각|공식)$/;

/**
 * @param {string} text 기사 본문
 * @param {Array<{start:number,end:number}>} sentences 문장 구간(numbers.mjs segments)
 * @param {string[]} own ownPollNames 결과
 * @returns {{multi:boolean, at:(index:number)=>"own"|"other"|"mixed"|"unknown", others:string[]}}
 */
export function pollScope(text, sentences, own) {
  if (!own?.length) return { multi: false, at: () => "own", others: [] };
  const body = text.replace(BRACKETS, (full, label) => CREDIT.test(label) ? " ".repeat(full.length) : full);
  const otherNamesIn = s => {
    const found = new Set();
    const sq = squeeze(s);
    for (const name of KNOWN_AGENCIES) if (sq.includes(name) && !isOwn(name, own)) found.add(name);
    // <아시아경제>, 《뉴스토마토》 같은 꺾쇠 매체명과 "○○ 의뢰"의 의뢰자
    // 단, <사진제공=청와대>·<사진=연합뉴스>·<그래픽=…> 같은 사진·자료 출처 표기는 매체명이 아니다(2026-11-25 공공뉴스).
    for (const m of s.matchAll(BRACKETS)) {
      if (m[1].length > 15) continue;
      const n = core(m[1]); if (n.length >= 2 && !isOwn(n, own)) found.add(n);
    }
    // "의뢰기관: 아시아경제"처럼 '의뢰기관·의뢰자·의뢰처'는 항목 이름이라 앞 낱말("그래픽=이주희 기자 의뢰기관")은 의뢰자가 아니다(2026-12-05 시사위크 그림).
    for (const m of s.matchAll(/([가-힣A-Za-z]{2,12})\s*(?:[>》〉]\s*)?의뢰(?!\s*(?:기관|자|처|인|사)\s*[:：=])/g)) { const n = core(m[1]); if (n.length >= 2 && !isOwn(n, own) && !/조사|여론|기관|업체|회사|언론사|매체|정당|후보|기자$/.test(n) && !NOT_A_NAME.test(n)) found.add(n); }
    // 이름 일부만 겹치는 경우(예: 'KSOI'가 '한국사회여론연구소(KSOI)' 안에) 정리
    return [...found].filter(n => ![...found].some(o => o !== n && o.includes(n)));
  };
  const ownIn = s => own.some(o => squeeze(s).includes(o));
  const labels = [];
  const allOthers = new Set();
  let state = "unknown";
  for (const sentence of sentences) {
    const s = body.slice(sentence.start, sentence.end);
    const others = otherNamesIn(s);
    others.forEach(n => allOthers.add(n));
    const mine = ownIn(s);
    if (mine && !others.length) state = "own";
    else if (!mine && others.length) state = "other";
    else if (mine && others.length) state = "mixed";
    labels.push({ ...sentence, state });
  }
  if (!allOthers.size) return { multi: false, at: () => "own", others: [] };
  return {
    multi: true, others: [...allOthers],
    at: index => labels.find(l => index >= l.start && index < l.end)?.state || "unknown",
  };
}
