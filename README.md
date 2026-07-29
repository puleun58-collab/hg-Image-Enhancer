# Image Enhancer

Image Enhancer는 업로드한 이미지를 브라우저 안에서 분석하고 보정하는 React + TypeScript 앱입니다. 일반 보정, Original/2x/4x 출력, 전후 비교, PNG/JPG 저장에 자동 프리셋 추천, 처리 진행률·취소, 얼굴 보호, 문서·텍스트 모드를 통합합니다.

## 화면과 글꼴

히어로와 주요 섹션 제목에는 Maru Buri Regular를 사용하고, 본문·버튼·설정 컨트롤에는 화면 판독성이 높은 시스템 산세리프를 사용합니다. 글꼴 파일은 `public/fonts/`에서 앱 자체 origin으로 제공하므로 런타임 외부 요청이 없습니다. 출처, 라이선스, 파일 크기와 SHA-256은 [`public/fonts/SOURCE.md`](public/fonts/SOURCE.md)에 기록했습니다.

한국어 UI는 `word-break: keep-all`을 기본으로 사용합니다. 화면 폭이 좁아져도 한글 단어나 어절 중간에서 강제로 줄을 나누지 않습니다.

## 개인정보와 네트워크 원칙

- 사용자 이미지, 얼굴 좌표, 이미지 특징, 추천 결과를 외부 서버나 API로 전송하지 않습니다.
- 분석과 보정은 Canvas, Web Worker, 로컬 JavaScript/WASM/ONNX를 사용해 브라우저 안에서 실행합니다.
- 런타임 CDN import, 원격 모델 다운로드, 외부 분석 API, 원격 telemetry를 사용하지 않습니다.
- `@huggingface/transformers`는 앱 번들에 포함됩니다. `src/lib/srModel.ts`는 `allowRemoteModels = false`, `allowLocalModels = true`, `localModelPath = "/models/"`를 강제합니다.
- 이미지 특징, 얼굴 좌표, 분석 결과는 세션 메모리에만 캐시하며 localStorage에 저장하지 않습니다.
- localStorage에는 얼굴 보호 개인정보 안내 확인 여부만 저장합니다.
- 얼굴 보호는 얼굴을 복원하거나 새 눈·코·입을 생성하지 않습니다. 기존 픽셀에 적용하는 필터 강도만 마스크로 조절합니다.

QA는 처리 중 외부 origin 요청이 0건인지 검사합니다. 로컬 모델과 WASM은 앱 자체 origin에서만 요청합니다.

## 처리 흐름

```text
업로드
→ 최대 512px 분석 이미지 생성
→ 밝기·색상·edge·noise 특징 추출
→ 로컬 얼굴 후보 감지
→ 프리셋 점수와 이유 계산
→ 사용자 적용 또는 직접 선택
→ 사진 / 얼굴 보호 / 문서 파이프라인
→ Original / 2x / 4x
→ 미리보기
→ PNG / JPG 내보내기
```

분석 이미지는 출력 픽셀에 영향을 주지 않습니다. 같은 원본은 `sourceId + analyzerVersion`으로 한 번만 분석하며 강도, 저장 형식, 출력 배율, 문서 세부 설정 변경으로 다시 분석하지 않습니다.

## 진행률과 취소

Worker 메시지는 `type`과 `requestId`를 가진 discriminated union입니다.

- inbound: `process`, `cancel`
- outbound: `progress`, `success`, `error`, `cancelled`
- 단계: `preparing`, `analyzing`, `detecting-faces`, `recommending-preset`, `enhancing`, `loading-model`, `upscaling`, `merging`, `rendering-preview`, `exporting`

진행 UI는 전체 퍼센트, 4x 타일 수, 경과 시간과 취소 버튼을 표시합니다. `aria-live="polite"`와 `<progress>`를 사용합니다.

Worker는 요청별 `CancellationToken`을 Map에 보관합니다. 분석 행, 얼굴 후보 군집, 문서 처리 행, 4x 타일 전후와 결과 Blob 생성 전후에 취소를 확인합니다. ONNX 타일 추론은 실행 중인 타일을 완료한 뒤 중단할 수 있습니다. 취소는 오류와 구분하며 원본, 설정과 이전 완료 결과를 유지합니다. Worker를 요청마다 종료하지 않고 재사용합니다.

Worker를 사용할 수 없으면 메인 스레드 fallback이 같은 진행률·취소 인터페이스를 사용합니다. 4x 로컬 모델은 Worker 지원 환경에서만 활성화됩니다.

## 자동 프리셋

지원 프리셋:

| 프리셋 | 주요 신호 | 처리 연결 |
| --- | --- | --- |
| 문서·스크린샷 | 높은 edge 밀도, 수평·수직 규칙성, 제한된 색, 글자 구조 | 문서·텍스트 |
| 인물 | 얼굴 수와 면적, 세로 비율, 문서 점수 억제 | 얼굴 보호 제안 |
| 풍경 | 넓은 비율, 색상 분산, 불규칙 edge, 낮은 얼굴 비중 | 일반 사진 |
| 저조도 | 낮은 평균 밝기, 높은 암부 비율, 암부 chroma noise | 일반 사진 + denoise 강화 |
| 노이즈 제거 | 강한 edge를 제외한 평탄 영역 residual, chroma residual | 일반 사진 + denoise 강화 |
| 오래된 사진 | 낮은 채도, 따뜻한 색 편향, 낮은 대비, noise 조합 | 일반 사진 |
| 일반 사진 | 특정 점수가 충분히 높지 않음 | 안전한 기본 보정 |

추천 이유는 최대 2~3개의 자연어 문장으로 표시합니다. 원시 특징과 점수는 `window.__imageEnhancerDebug`에서 개발·QA 용도로만 확인합니다.

임계값:

- 추천 카드 기준: `0.55`
- 자동 적용 가능 기준: `0.80`
- 오래된 사진 자동 적용 기준: `0.90`

자동 적용 UI 기본값은 비활성화되어 있으며 현재 구현은 추천을 항상 사용자에게 확인받습니다. 신뢰도가 낮으면 일반 사진으로 fallback합니다. 추천은 휴리스틱이므로 정확하지 않을 수 있고 사용자는 언제든 다른 프리셋을 선택할 수 있습니다. 사용자가 설정을 수정하면 해당 이미지의 추천이 다시 덮어쓰지 않습니다.

### 분석 특징

- 밝기: 평균·중앙값·분산, 암부·명부 비율, local contrast
- 색상: 평균 채도·분산, RGB spread, 따뜻한 색 편향, chroma residual
- 구조: Sobel 근사 edge 밀도, 수평·수직 edge 비율, 미세 edge 비율
- 노이즈: 강한 edge를 제외한 4-neighbor residual과 채널 차이
- 블러: Laplacian 절대 응답의 역정규화 값
- 장면 가능성: text, screenshot, portrait, landscape, low-light, old-photo

투명 픽셀은 분석에서 흰 배경 위에 합성한 것으로 계산하고 출력 알파는 보존합니다.

## 얼굴 보호

얼굴 감지는 브라우저가 로컬 Shape Detection API의 `FaceDetector`를 제공하면 이를 우선 사용하고, 그렇지 않으면 저장소 코드의 `local-skin-cluster` 휴리스틱 backend로 전환합니다. 두 방식 모두 이미지를 외부로 보내지 않습니다.

1. 최대 512px 분석본에서 넓은 피부색 범위의 후보 픽셀을 계산합니다.
2. 4px coarse grid에서 연결 성분을 찾습니다.
3. 면적, 종횡비, 밀도, 윤곽 변화와 눈·입에 해당할 수 있는 내부 명암 구조로 얼굴 후보를 보수적으로 거릅니다.
4. 좌표를 원본과 Original/2x/4x 출력 크기로 변환합니다.

외부 라이브러리나 모델을 사용하지 않으므로 별도 모델 라이선스는 없습니다. 감지 결과는 이미지당 한 번만 계산하고 자동 추천과 얼굴 보호가 공유합니다.

보호 마스크는 얼굴 상자보다 넓은 타원, padding과 feather를 사용합니다. 중심 피부 영역은 약한 3×3 가중 blur와 혼합해 과도한 sharpen을 줄입니다. 박스 내 상대 좌표로 눈·눈썹과 입 주변 보호량을 낮춰 기존 디테일을 유지합니다. 여러 얼굴의 마스크는 최대값으로 합성합니다. 얼굴이 없거나 감지가 실패하면 일반 보정으로 완료합니다.

제한: 이 휴리스틱은 측면 얼굴, 매우 작은 얼굴, 강한 색조 조명, 다양한 피부색과 배경의 유사 색에서 로컬 ML detector보다 정확도가 낮습니다. 개인정보 안내 확인 전에는 얼굴 보호를 자동 활성화하지 않습니다.

## 문서·텍스트 모드

문서 모드는 사진 파이프라인을 그대로 재사용하지 않습니다.

```text
입력 정규화
→ luminance/chroma 분리
→ chroma noise 감소
→ 큰 반경 저주파 배경 추정
→ 조명·그림자 균일화
→ 약한 글자 경계 강화
→ 선택적 모아레 감소
→ 원본/정리 색상/회색조/적응형 흑백
→ 선택적 OCR 전처리
→ 업스케일
→ 약한 후처리 선명화
```

문서 유형은 자동, 인쇄 문서, 손글씨, 스크린샷, 간판·촬영 문서를 제공합니다. 색상은 원본, 색상 정리, 회색조, 흑백을 제공합니다. OCR 전처리는 OCR 엔진을 실행하지 않고 적응형 threshold, 작은 잡점 억제, 획 대비를 적용한 OCR 친화 출력만 만듭니다. 촬영 화면 특징이 감지되어도 모아레 감소를 자동으로 켜지 않고 사용자에게 별도 제안합니다. 사용자가 적용한 경우에만 chroma에 더 강한 보수적 blur를 적용합니다.

fixture 비교 결과 현재 순서는 `문서 전처리 → 업스케일 → 약한 선명화`입니다. 배경 추정이 원본의 실제 조명 분포를 사용하고 업스케일 전에 글자/표 선을 분리하므로 작은 합성 문서 fixture에서 배경 편차와 획 연결성이 더 안정적이었습니다.

4x AI 업스케일은 작은 글자 모양을 일부 변경할 수 있습니다. 중요한 문서는 결과를 확대해 확인하세요.

## 브라우저 지원

| 기능 | 데스크톱 Chromium | 데스크톱 Firefox |
| --- | --- | --- |
| 일반 보정 | 지원 | 지원 |
| 진행률·취소 | 지원 | 지원 |
| 자동 프리셋 | 지원 | 지원 |
| 문서 모드 | 지원 | 지원 |
| 얼굴 보호 | 내장 API 우선, 휴리스틱 fallback | 휴리스틱 fallback |
| Original / 2x | 지원 | 지원 |
| 4x WebGPU/WASM | 지원 | 미지원 |
| Worker fallback | 지원 | 지원 |
| PNG/JPG 저장 | 지원 | 지원 |

앱은 기능별로 지원 여부를 판단합니다. 얼굴 감지나 4x가 제한되어도 일반 처리와 저장을 차단하지 않습니다. 공식 지원 범위는 데스크톱 Chromium과 Firefox이며 모바일 UA에는 지원 제한 안내를 표시합니다.

정상 지원 환경에서는 별도의 실행 환경 요약을 표시하지 않습니다. 4x 또는 얼굴 보호처럼 일부 기능이 제한될 때만 해당 옵션 가까이에 안내하며, 전체 미지원 브라우저에는 기존 차단 안내를 표시합니다. 세부 실행 정보는 `window.__imageEnhancerDebug`를 사용하는 개발·QA 흐름에서 확인합니다.

## 로컬 4x 모델

- 모델: `Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr`
- 고정 revision: `5265ec378455585b81765de45c266b3be324d912`
- 라이선스: Apache-2.0
- 로컬 경로: `public/models/Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr/`
- q8 ONNX 크기: 21,438,622 bytes
- ONNX SHA-256: `9e9bae06e1c280a1f2f5ab093312ee1ec39186afc8912259bb9e3de838f85fb8`
- 추론 타일: 192px, overlap 12px

전체 파일 목록, 출처, 파일별 SHA-256은 모델 폴더의 `SOURCE.md`와 `LICENSE`에 있습니다.

## 구조

```text
src/
├─ components/       진행률, 추천, 모드, 얼굴, 문서, 개인정보 UI
├─ hooks/            Worker 처리, 진행 상태, 분석 상태
├─ lib/
│  ├─ cancellation.ts
│  ├─ progress.ts
│  ├─ imageAnalysis.ts
│  ├─ presetClassifier.ts
│  ├─ presetConfigurations.ts
│  ├─ analysisReasons.ts
│  ├─ analysisCache.ts
│  ├─ faceDetection.ts
│  ├─ faceProtection.ts
│  ├─ documentEnhance.ts
│  ├─ enhance.ts
│  └─ srModel.ts
└─ workers/enhanceWorker.ts
```

향후 모델 기반 분류로 바꿀 때 `ImageAnalysisFeatures → PresetRecommendation` 계약을 유지한 채 `classifyPreset` 구현만 교체할 수 있습니다. 얼굴 감지도 `FaceDetectionResult` 계약을 유지하면 로컬 WASM/ONNX detector로 교체할 수 있습니다.

## 설치와 실행

요구 환경: Node.js 20+, npm 10+

```bash
npm install
npm run dev
npm run build
```

## 테스트와 QA

```bash
npm test
npm run build
npm run qa:presets
npm run qa:matrix
npm run qa:4x
npm run qa:sites
```

- `npm test`: 기존 보정 회귀와 특징 추출, 분류, 취소, 진행률, 얼굴 마스크, 문서 파이프라인 단위 테스트
- `qa:presets`: fixture별 추천·점수·신뢰도·이유·분석 시간, 혼동 행렬, 정밀도/재현율과 외부 요청 검사
- `qa:matrix`: Chromium/Firefox 처리·저장·화질 guard·캐시·390px·키보드·접근성·취소·추천·개인정보 모달·문서 설정
- `qa:4x`: 로컬 ONNX/WASM 요청, 실제 4배 크기, 외부 runtime 요청 0건
- `qa:sites`: 배포용 정적 Worker의 루트 문서, SPA fallback, 없는 asset 404 검사

fixture 출처와 라이선스는 `fixtures/README.md`에 있습니다. 생성 보고서는 `artifacts/generated/`에 기록되며 기준 자료 갱신은 모든 QA 성공 후 `npm run qa:reference`로 명시적으로 수행합니다.

현재 7개 결정적 합성 프리셋 QA 세트에서는 문서, 인물, 풍경, 저조도, 노이즈 제거, 오래된 사진, 일반 사진이 모두 기대값과 일치했습니다. 최근 기준 평균 분석 시간은 49.9ms, 최대 92.5ms이며 오래된 사진 오탐은 0건입니다. 이 수치는 개발 장비의 합성 입력 기준이며 실제 사진 정확도나 기기 성능을 보장하지 않습니다.

## 배포

프로덕션은 Vercel 프로젝트 `hg-image-enhancer`에 배포합니다.

- 프로덕션 URL: `https://hg-image-enhancer.vercel.app`
- 배포 명령: `npx vercel --prod --yes`
- 사용자 이미지 처리와 얼굴 분석: 배포 후에도 브라우저 내부에서만 실행
- 로컬 4x 모델: 동일한 Vercel origin의 `/models/` 경로에서 제공

일반 개발·QA 빌드는 기존 `npm run build`를 사용합니다. Sites 호환 빌드가 필요한 경우 같은 Vite 결과를 `dist/client`에 정리하고, 정적 asset과 SPA fallback만 담당하는 얇은 Cloudflare Worker를 `dist/server/index.js`로 준비합니다.

```bash
npm run build:sites
npm run qa:sites
```

Sites 프로젝트 연결 정보는 `.openai/hosting.json`에 저장합니다. 사용자 이미지 처리와 얼굴 분석은 배포 환경에서도 브라우저 내부에서 실행되며, 배포 Worker는 앱 정적 파일만 제공합니다.

## 알려진 제한

- 자동 프리셋은 경량 통계 휴리스틱이며 의미 기반 ML 분류가 아닙니다.
- 오래된 사진은 낮은 채도와 따뜻한 색 편향을 조합하므로 세피아 필터나 실내 조명에서 오탐할 수 있습니다. 자동 적용 임계값을 0.90으로 높게 유지합니다.
- 내장 `FaceDetector` 지원 여부는 브라우저와 실행 환경에 따라 다릅니다. 휴리스틱 fallback은 landmark를 사용하지 않아 눈·입 detail 마스크가 상대 좌표 근사입니다.
- 제품 런타임에 OCR 엔진은 포함하지 않습니다.
- 모아레 감소는 색상 반복 패턴용 보수적 필터이며 강한 주기성 제거 모델이 아닙니다.
- 취소는 동기 Canvas 연산 중 즉시 반응하지 않을 수 있고 다음 행 checkpoint 또는 현재 4x 타일 완료 후 반응합니다.
- 저장소의 재배포 가능한 실제 인물/손글씨/오래된 사진 fixture 범위가 제한적입니다. 실제 이미지 QA는 처리 권한이 있는 로컬 자료로 수행하고 결과를 커밋하지 않아야 합니다.
