# PDF.js (번들됨)

- 출처: Mozilla `pdfjs-dist` 3.11.174 (cdnjs 경유)
- 파일: `pdf.min.js`, `pdf.worker.min.js`
- 라이선스: Apache License 2.0 (각 파일 상단 주석에 원문 포함)
- 용도: 보도기사 PDF에서 텍스트를 추출하기 위해 브라우저에서 로컬로 실행됨.
  인터넷 연결 없이 동작하도록 파일을 직접 내려받아 이 폴더에 포함시켰습니다.
- UMD 빌드(3.x 계열, 모듈 방식 아님)를 사용했습니다 — `<script type="module">`을
  쓰지 않아야 `file://`로 직접 열었을 때도 CORS 제한 없이 동작하기 때문입니다
  (4.x 이상은 ESM 전용 빌드만 배포되어 이 조건에 맞지 않습니다).
- 버전을 올리려면 cdnjs에서 동일하게 `pdf.min.js` + `pdf.worker.min.js`가 있는
  3.x 버전을 받아 이 폴더에 덮어쓰세요.
