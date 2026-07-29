# Image Enhancer

브라우저에서 이미지를 보정하고, `Original`, `2x 업스케일`, `4x 업스케일` 결과를 비교한 뒤 PNG/JPG로 저장하는 V1 프로젝트다. `2x 업스케일`은 원본을 먼저 보정한 뒤 업스케일 전용 후처리를 거친 결과를 만들고, `4x 업스케일`은 데스크톱 Chromium에서만 제공되는 모델 기반 초해상도 복원 경로를 사용한다. UI는 화이트톤 배경 위에 블루 포인트, 블루 섹션 제목 기준으로 정리했다.

## 보정 프리셋

- 기본값은 `자연스럽게`, 강도 40%다. 얼굴·일반 사진·저조도 사진처럼 암부와 강한 경계를 보호해야 하는 이미지에 맞춰 샤프닝, 안개 제거, 채도 증가를 보수적으로 적용한다.
- `선명하게`는 문서·글자·제품·건물처럼 디테일이 중요한 이미지에 사용한다. `자연스럽게`보다 샤프닝과 안개 제거가 강하지만 암부·고대비 경계 보호는 그대로 유지하며, 기존 최대 강도보다 낮은 상한을 사용한다.
- 같은 강도에서 두 프리셋을 전환하면 현재 업로드 이미지가 브라우저 안에서 다시 처리된다. 직전 프리셋 결과 한 개는 메모리에만 보관해 왕복 비교를 즉시 복구하며 이미지·출력 모드·저장 형식이 바뀌면 폐기한다.
- 저장 파일명에는 `자연스럽게` 또는 `선명하게`가 포함된다. 활성 프리셋은 미리보기와 PNG/JPG 내보내기에 동일하게 적용되며 이미지나 선택 기록을 서버로 보내지 않는다.
- 75% 이상에서는 증가폭이 자동으로 완화되지만 작은 글자, 피부, 어두운 영역이 부자연스러워질 수 있다. 먼저 40% 전후에서 비교하고 필요한 경우에만 높이는 것을 권장한다.

### 로컬 장면 감지

- 업로드할 때 이미지를 최대 96px 축소본으로 한 번 분석해 `저조도`, `문서·텍스트`, `안개·저대비`, `디테일`, `일반 이미지` 중 하나로 표시한다.
- 밝기 평균·편차, 어두운/밝은 픽셀 비율, 평균 채도, 인접 픽셀 경계량만 사용하는 가벼운 휴리스틱이다. 새 AI 모델, 얼굴 감지, 외부 API, 서버 업로드는 사용하지 않는다.
- 문서·텍스트와 디테일에는 `선명하게`, 나머지에는 `자연스럽게`를 안내한다. 감지 결과가 프리셋을 자동으로 바꾸지는 않으며 사용자가 `적용` 버튼을 눌러야 한다.

## 배포 주소
- 프로덕션: https://hg-image-enhancer.vercel.app
- 최신 배포는 Vercel 프로덕션 별칭에 연결된다.

### 배포 절차

`master` 브랜치를 GitHub `origin`에 푸시하면 연결된 Vercel 프로젝트가 배포를 시작한다. 자동 배포 상태는 Vercel 대시보드에서 확인하며, 자동 배포를 기다리지 않고 현재 커밋을 명시적으로 프로덕션에 배포해야 할 때는 다음 명령을 사용한다.

```bash
npx vercel --prod
```

배포 후에는 프로덕션 주소와 `/models/Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr/` 아래의 로컬 모델 파일이 정상 응답하는지 확인한다.

## 요구 환경
- Node.js 20+
- npm 10+
- 자동 브라우저 검증까지 실행할 경우 Playwright 브라우저 설치 필요
- V1 공식 지원 범위는 데스크톱 Chromium / 데스크톱 Firefox다.
- `4x 업스케일`은 현재 데스크톱 Chromium에서만 지원한다.
- 모바일 브라우저에서는 동작하더라도 출시 지원 범위로 보지 않는다.

## 설치 방법
```bash
npm install
```

### 4x 로컬 모델과 검증

- 추론 런타임은 `@huggingface/transformers@3.8.1`을 번들하며 외부 CDN 모듈을 import하지 않는다.
- 모델은 `public/models/Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr/`에 고정 리비전으로 보관한다.
- 출처, 고정 리비전, 파일별 SHA-256은 모델 폴더의 `SOURCE.md`에서 확인할 수 있고, 모델 라이선스는 같은 폴더의 `LICENSE`에 보관한다.
- ONNX WASM은 Vite가 해시된 `/assets/` 자산으로 생성한다. 배포 시 모델 약 21.4MB와 WASM 약 21.6MB에 장기 캐시 헤더 사용을 권장한다.
- 아래 명령은 실제 4x 결과 크기와 로컬 모델/WASM 요청, 외부 요청 0건을 검증하고 `artifacts/generated/qa-four-x/qa-four-x.json`을 만든다.

```bash
npm run qa:4x
```

자동 브라우저 검증까지 사용할 경우 한 번만 추가로 실행:
```bash
npx playwright install chromium firefox
```

## 실행 방법
### 1) 개발 서버
```bash
npm run dev
```
- 기본 Vite 개발 서버가 실행된다.
- 터미널에 표시된 주소를 브라우저에서 열면 된다.

### 2) 프로덕션 빌드
```bash
npm run build
```
- 정적 산출물은 `dist/`에 생성된다.

### 3) 빌드 결과 미리보기
```bash
npm run preview -- --host 127.0.0.1 --port 4674 --strictPort
```
- 로컬에서 최종 빌드 결과를 확인할 때 사용한다.
- `4674` 포트가 이미 사용 중이면 다른 포트로 바꿔서 실행한다.

## 자동 실행 방법
### 1) 단위 테스트
```bash
npm test
```
- `src/lib/*.test.ts` 테스트를 실행한다.

### 2) 자동 브라우저 검증
```bash
npm run qa:matrix
```
이 명령은 다음을 자동으로 수행한다.
1. `npm run build` 실행
2. `vite preview` 서버 실행
3. 데스크톱 고정 브라우저 매트릭스 검증 실행
   - 데스크톱 Chromium (`desktop-chromium`)
   - 데스크톱 Firefox (`desktop-firefox`)
4. 각 주요 fixture에 대해 미리보기 3회 실행 시간을 수집하고 중앙값을 계산
5. PNG/JPG 저장 시간, 저장 파일, 미리보기/내보내기 패리티 근거를 `artifacts/generated/qa-matrix/`에 저장
6. Chromium과 Firefox에서 기존 `text-heavy`, `haze-heavy`, `noisy-low-light` fixture를 강도 100%로 처리해 luminance·클리핑·알파·경계 에너지·암부 고주파·halo 방어 지표 검증
7. 세 fixture의 장면 분류와 자연스럽게→선명하게→자연스럽게 프리셋 캐시 왕복 검증
8. 390px 반응형, 키보드 접근성, 처리 중 잠금, 대용량 선택 포커스, 다크 모드 화면을 검증
9. 실제 Android Chrome UA에서 호환성 차단 화면과 가로 스크롤 여부를 검증
10. 결과를 `artifacts/generated/qa-matrix/qa-matrix.json`에 저장

주의:
- `qa:matrix`는 현재 데스크톱 공식 지원 범위만 자동 검증한다.
- 모바일 브라우저는 출시 지원 범위에 포함하지 않지만, 실제 모바일 UA에서 차단 안내가 정상적으로 표시되는지는 자동 검증한다.
- 패리티 비교 Canvas는 앱 미리보기와 동일한 `imageSmoothingQuality = "medium"`을 사용해 브라우저 기본 리샘플링 차이를 제거한다.
- `qa:matrix`와 `qa:4x`는 각자 생성하는 폴더만 실행 전에 정리하며, 실패 시 원인 분석에 필요한 로컬 결과를 남긴다.

### 3) QA 산출물과 대표 자료

- `artifacts/reference/`는 사람이 검토할 대표 검증 자료이며 Git에 포함한다.
- `artifacts/generated/`는 QA 실행 시 생성되는 전체 결과이며 Git에 포함하지 않는다.
- 전체 보고서, 브라우저별 스크린샷, PNG/JPG 내보내기 결과는 로컬의 `artifacts/generated/`에서 확인할 수 있다.
- 일반 QA 실행은 대표 자료를 변경하지 않는다. 최신 `qa:matrix`와 `qa:4x`가 모두 성공한 뒤 `npm run qa:reference`를 명시적으로 실행해야 대표 자료가 갱신된다.
- `artifacts/generated/`를 삭제해도 다음 QA 실행에서 다시 만들어진다. `npm run clean:qa`는 `generated/`와 `tmp/`만 삭제한다.
- 자세한 정책과 갱신 조건은 `artifacts/README.md`에 정리되어 있다.

## 폴더 구조
```text
.
├─ src/
│  ├─ App.tsx                 # 메인 UI, 업로드/강도/출력 모드/비교/저장 흐름
│  ├─ main.tsx                # React 진입점
│  ├─ styles.css              # 화이트톤 배경 + 블루 포인트/섹션 제목/히어로 타이틀/지원 배지 스타일
│  ├─ types.ts                # 공용 타입 정의
│  ├─ lib/
│  │  ├─ capabilities.ts      # 브라우저 지원 판정과 capability 리포트
│  │  ├─ image.ts             # 이미지 로드, 24MP 출력 제한, 2x/4x 업스케일 sizing 정책
│  │  ├─ enhancementParameters.ts # 프리셋별 계수·상한·보호 임계값과 고강도 완화 곡선
│  │  ├─ enhance.ts           # 보정 파이프라인과 2x/4x 업스케일 처리
│  │  ├─ sceneDetection.ts    # 축소 픽셀 통계 기반 로컬 장면 감지와 프리셋 안내
│  │  ├─ export.ts            # PNG/JPG Blob 생성과 export 보조 로직
│  │  ├─ *.test.ts            # 핵심 라이브러리 단위 테스트
│  │  ├─ srModel.ts           # 4x 모델 로딩, WebGPU/WASM fallback, 타일 기반 초해상도 복원
│  └─ workers/
│     └─ enhanceWorker.ts     # 워커 기반 처리 경로
├─ fixtures/
│  ├─ text-heavy*.png/jpg     # 텍스트 보존 검증용 샘플
│  ├─ haze-heavy*.png/jpg     # 안개/저대비 검증용 샘플
│  ├─ noisy-low-light*.png/jpg# 저조도/노이즈 검증용 샘플
│  ├─ oversize.png            # 선택형 downscale 경로 검증용 샘플
│  └─ force-downscale-28mp.jpg# 강제 downscale 경로 검증용 샘플
├─ scripts/
│  ├─ qa-matrix.mjs           # 자동 브라우저 QA 스크립트
│  ├─ qa-four-x.mjs           # 로컬 4x 모델 QA 스크립트
│  ├─ update-qa-reference.mjs # 성공한 QA 결과로 대표 자료 갱신
│  └─ clean-qa.mjs            # 로컬 생성 QA 결과만 정리
├─ artifacts/
│  ├─ README.md               # QA 산출물 보관·갱신 정책
│  ├─ reference/              # Git에 포함하는 소수의 대표 검증 자료
│  │  ├─ browser-smoke-ko.png
│  │  └─ latest-summary.json
│  ├─ generated/              # QA마다 재생성되는 로컬 결과, Git 제외
│  │  ├─ qa-matrix/
│  │  └─ qa-four-x/
│  └─ tmp/                    # 실행 중 임시 파일, Git 제외
├─ index.html                 # Vite HTML 엔트리
├─ package.json               # 스크립트/의존성 정의
└─ README.md                  # 현재 문서
```

## 자주 쓰는 명령 모음
```bash
npm install
npm test
npm run build
npm run dev
npm run preview -- --host 127.0.0.1 --port 4674 --strictPort
npm run qa:matrix
npm run qa:4x
npm run qa:reference
npm run clean:qa
```

## 오류 대응 방법
### 1) 포트 충돌
증상:
- `vite preview` 실행 시 포트 사용 중 오류 발생

대응:
```bash
npm run preview -- --host 127.0.0.1 --port 4675 --strictPort
```
또는 기존 점유 프로세스를 종료한 뒤 다시 실행한다.

### 2) Playwright 브라우저 없음
증상:
- `npm run qa:matrix` 실행 시 브라우저 런치 실패

대응:
```bash
npx playwright install chromium firefox
```

### 3) 모바일 브라우저에서 열었을 때 지원 범위가 아닌 경우
증상:
- 자동 실행이나 수동 접속은 되더라도 앱이 데스크톱 우선 지원 범위 밖이라고 표시함

대응:
- 데스크톱 Chromium 계열 또는 데스크톱 Firefox에서 다시 실행한다.
- 모바일 동작 확인은 참고용으로만 수행하고, 공식 지원/승인은 데스크톱 기준으로 판단한다.

### 4) 지원되지 않는 브라우저 메시지 표시
증상:
- 앱 상단에 미지원 브라우저로 표시됨

대응:
- 데스크톱 Chromium 계열
- 데스크톱 Firefox
중 하나로 다시 실행한다.

### 5) 대용량 이미지 업로드 후 진행이 막힘
증상:
- 24MP를 넘는 이미지 업로드 시 출력 방식 선택 패널이 표시되거나 결과 크기가 자동으로 clamp됨

대응:
- `Original`은 원본 크기를 우선 사용하되, 최종 결과가 24MP를 넘으면 비율을 유지한 채 자동으로 24MP 이하로 줄인다.
- `2x`는 가로/세로를 2배로 업스케일하되, 단순 확대가 아니라 원본 보정 뒤 업스케일 전용 후처리를 적용하며, 최종 결과가 24MP를 넘으면 비율을 유지한 채 자동으로 24MP 이하로 줄인다.
- `4x`는 데스크톱 Chromium에서만 지원하며, 모델 기반 초해상도 복원을 사용한다. 원본이 1.5MP를 넘으면 전체 4배를 유지할 수 없으므로 UI에서 비활성화된다.
- 더 큰 이미지는 `fixtures/force-downscale-28mp.jpg`처럼 강제 clamp 경로를 타게 된다

### 6) 자동 QA 도중 실패했을 때
우선 확인할 항목:
1. `artifacts/generated/qa-matrix/qa-matrix.json`에서 어떤 타깃이 실패했는지 확인
2. 같은 폴더의 브라우저별 스크린샷과 저장 산출물 확인
3. 아래 순서로 다시 실행
```bash
npm test
npm run build
npm run qa:matrix
```

### 7) 빌드 결과가 이상하게 남아 있을 때
다시 빌드한다.
```bash
npm run build
```
필요하면 `dist/`와 `tsconfig*.tsbuildinfo`를 지운 뒤 다시 빌드한다.

## 수동 확인 방법
1. `npm run dev` 실행
2. 브라우저에서 앱 열기
3. 데스크톱 Chromium 또는 데스크톱 Firefox에서 확인
4. `fixtures/text-heavy.png` 업로드
5. 장면 감지 결과와 추천 프리셋 적용 버튼 확인
6. 같은 강도에서 `자연스럽게` / `선명하게`를 왕복해 두 번째 전환이 캐시로 즉시 복구되는지 확인
7. 두 프리셋을 저장해 파일명에 활성 프리셋이 포함되는지 확인
8. 75% 이상에서 높은 강도 안내 문구 확인
9. 슬라이더를 움직여 재처리 확인
10. `Original` / `2x 업스케일` / `4x 업스케일` 출력 모드 전환 확인
11. `2x` 선택 시 해상도가 증가하고, `4x`는 작은 원본에서만 활성화되는지 확인
12. 상태 문구가 결과 크기와 활성 프리셋 기준으로 바뀌는지 확인
13. `PNG 저장` / `JPG 저장` 버튼 확인
14. `fixtures/oversize.png`와 `fixtures/force-downscale-28mp.jpg`로 24MP clamp 경로 확인
15. `2x 업스케일` 결과가 단순히 커지기만 하지 않고, `Original` 대비 가장자리와 대비가 과하게 뭉개지지 않는지 확인
16. `4x 업스케일`은 데스크톱 Chromium에서만 활성화되고, 작은 원본에서는 실제 4배 결과가 생성되는지 확인
## 참고
- `qa:matrix`와 `qa:4x`의 전체 결과는 로컬 전용 산출물이며 실행할 때마다 해당 명령의 폴더를 새로 만든다.
- 오프라인 4x 추론을 위해 로컬 모델 파일은 저장소에 포함하며, Vercel 정적 배포에서도 `/models/` 경로로 제공한다.
- `.gjc/` 폴더는 GJC 워크플로 상태/계획/증적용 내부 폴더다.
