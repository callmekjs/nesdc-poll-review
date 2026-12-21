// 한 기사에 조사가 여러 개일 때 _1·_2·_3 파일을 조사별로 묶는다(2026-11-23).
// _2·_3 본문에는 등록번호가 없어서 파일 이름의 번호로 묶고, 번호가 없으면 담당자가 고른다.
// 화면과 서버가 같은 규칙을 쓴다.
export const SURVEY_LIMITS = { surveys: 12, totalBytes: 45 * 1024 * 1024 };

const NUMBER = /(?:^|\D)(\d{4,6})_([123])(?=\D|$)/;
const ROLE_NAMES = { registration: "등록현황(_1)", questionnaire: "질문지(_2)", statistics: "결과통계표(_3)" };
const ROLE_SUFFIX = { registration: "1", questionnaire: "2", statistics: "3" };

export function fileNumber(name) {
  return String(name || "").match(NUMBER)?.[1] || null;
}

function fileRoleProblem(role, name) {
  const suffix = String(name || "").match(NUMBER)?.[2];
  return suffix && suffix !== ROLE_SUFFIX[role] ? `${name}은(는) ${ROLE_NAMES[role]} 파일명이 아닙니다.` : null;
}

function companionProblems(survey, number) {
  const expected = number || fileNumber(survey.questionnaire?.name);
  return ["questionnaire", "statistics"].flatMap(role => {
    const name = survey[role]?.name, other = fileNumber(name);
    return expected && other && other !== expected
      ? [`${name}의 등록번호(${other})가 ${number ? "등록현황" : "질문지"}(${expected})와 다릅니다.`] : [];
  });
}

const surveyLabel = survey => survey.number || survey.registration.name;

/**
 * @param files {registration, questionnaire, statistics}: [{id, name, size}]
 * @param assignments 번호 없는 파일의 담당자 선택 {파일 id: 조사 key}
 */
export function groupSurveyFiles(files, assignments = {}) {
  const registration = files.registration || [], questionnaire = files.questionnaire || [], statistics = files.statistics || [];
  const problems = [], unassigned = [];
  const surveys = [];
  registration.forEach((file, k) => {
    const number = fileNumber(file.name);
    if (number && surveys.some(survey => survey.number === number)) {
      problems.push(`${number}의 등록현황(_1)이 2개입니다. 하나만 남겨 주세요.`);
      return;
    }
    surveys.push({ key: number || `survey-${k + 1}`, number, registration: file, questionnaire: null, statistics: null });
  });
  const place = (role, file) => {
    if (!surveys.length) return;
    const number = fileNumber(file.name);
    let target = number ? surveys.find(survey => survey.number === number) : null;
    if (!target && number && surveys.every(survey => survey.number)) {
      problems.push(`${file.name}의 등록번호(${number})와 맞는 등록현황(_1)이 없습니다.`);
      return;
    }
    if (!target) target = surveys.length === 1 ? surveys[0] : surveys.find(survey => survey.key === assignments[file.id]);
    if (!target) {
      unassigned.push({ ...file, role });
      problems.push(`${file.name}: 어느 조사의 파일인지 골라 주세요.`);
      return;
    }
    if (target[role]) {
      problems.push(`조사 ${surveyLabel(target)}의 ${ROLE_NAMES[role]}이 2개입니다. 하나만 남겨 주세요.`);
      return;
    }
    target[role] = file;
  };
  questionnaire.forEach(file => place("questionnaire", file));
  statistics.forEach(file => place("statistics", file));
  if (!registration.length || !questionnaire.length) problems.push("등록현황·질문지 PDF를 올려주세요. 결과통계표는 없어도 됩니다.");
  else if (!unassigned.some(file => file.role === "questionnaire")) {
    for (const survey of surveys) if (!survey.questionnaire) problems.push(`조사 ${surveyLabel(survey)}의 질문지(_2)가 없습니다.`);
  }
  if (surveys.length > SURVEY_LIMITS.surveys) problems.push(`조사는 한 번에 ${SURVEY_LIMITS.surveys}개까지 검토할 수 있습니다.`);
  const total = [...registration, ...questionnaire, ...statistics].reduce((sum, file) => sum + (file.size || 0), 0);
  if (total > SURVEY_LIMITS.totalBytes) problems.push("파일 합계가 45MB를 넘습니다. 조사를 나누어 검토해 주세요.");
  for (const [role, uploads] of Object.entries({ registration, questionnaire, statistics })) {
    for (const file of uploads) {
      const problem = fileRoleProblem(role, file.name);
      if (problem) problems.push(problem);
    }
  }
  for (const survey of surveys) problems.push(...companionProblems(survey, survey.number));
  return { surveys, problems, unassigned };
}

/** 서버에서 다시 확인한다. surveys: [{registration:{name}, questionnaire:{name}, statistics?:{name}}] */
export function surveyProblems(surveys, extractedNumbers = []) {
  const problems = [];
  if (!Array.isArray(surveys) || !surveys.length) return ["등록현황·질문지 PDF를 올려주세요. 결과통계표는 없어도 됩니다."];
  if (surveys.length > SURVEY_LIMITS.surveys) problems.push(`조사는 한 번에 ${SURVEY_LIMITS.surveys}개까지 검토할 수 있습니다.`);
  const seen = new Set();
  for (const [index, survey] of surveys.entries()) {
    if (!survey?.registration || !survey?.questionnaire) { problems.push("조사마다 등록현황·질문지 PDF가 필요합니다."); continue; }
    const extracted = extractedNumbers[index], named = fileNumber(survey.registration.name);
    const number = extracted || named;
    if (extracted && named && extracted !== named) {
      problems.push(`${survey.registration.name} 안의 등록번호(${extracted})가 파일 이름과 다릅니다.`);
    }
    if (number && seen.has(number)) problems.push(`${number}의 등록현황(_1)이 2개입니다.`);
    if (number) seen.add(number);
    for (const role of Object.keys(ROLE_NAMES)) {
      const problem = fileRoleProblem(role, survey[role]?.name);
      if (problem) problems.push(problem);
    }
    problems.push(...companionProblems(survey, number));
  }
  return problems;
}
