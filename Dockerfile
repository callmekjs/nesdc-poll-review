# 선거여론조사 보도 검토 웹서비스 — 웹 배포용 컨테이너
# Node(서버) + Python/PyMuPDF(PDF 추출) + Tesseract(스캔 PDF OCR) + Chromium(기사 페이지 읽기)
FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-pip ca-certificates \
      tesseract-ocr tesseract-ocr-kor tesseract-ocr-eng \
      fonts-noto-cjk \
 && pip3 install --no-cache-dir --break-system-packages pymupdf==1.26.7 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app/webservice
COPY webservice/package.json webservice/package-lock.json ./
RUN npm ci --omit=dev \
 && npx playwright install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm

WORKDIR /app
COPY engine engine
COPY viewer/vendor/pdfjs viewer/vendor/pdfjs
COPY webservice webservice

# APP_PASSWORD·OPENAI_API_KEY는 이미지에 넣지 않고 배포 서비스의 환경 변수로 넣는다.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    PYTHON=python3 \
    NESDC_DATA_DIR=/data
EXPOSE 8080
WORKDIR /app/webservice
# /data(영구 디스크)를 node 사용자 소유로 맞춘 뒤 root가 아닌 node 사용자로 서버를 띄운다.
CMD ["sh", "-c", "mkdir -p \"$NESDC_DATA_DIR\" && chown node:node \"$NESDC_DATA_DIR\" && exec setpriv --reuid=node --regid=node --init-groups node server.mjs"]
