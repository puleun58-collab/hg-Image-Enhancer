# QA 산출물 정책

`artifacts/`는 사람이 검토할 소수의 대표 자료와 로컬 QA 산출물을 분리한다.

## 디렉터리

- `reference/`: Git에 포함하는 대표 검증 자료
  - `browser-smoke-ko.png`: 최신 성공 `qa:matrix`의 데스크톱 Chromium 준비 화면
  - `latest-summary.json`: 최신 대표 검증의 상태와 검증 시각
- `generated/`: QA를 실행할 때마다 다시 생성되는 전체 보고서, 스크린샷, PNG/JPG 내보내기 결과. Git에는 포함하지 않는다.
  - `generated/qa-matrix/`
  - `generated/qa-four-x/`
- `tmp/`: 실패 재현 등 실행 중 임시 파일. Git에는 포함하지 않는다.

## QA 실행

```bash
npm test
npm run build
npm run qa:matrix
npm run qa:4x
```

`qa:matrix`와 `qa:4x`는 시작할 때 각자 소유한 `generated/` 하위 폴더만 정리한 뒤 고정 파일명으로 새 결과를 만든다. 한 명령이 다른 명령의 결과, `reference/`, 모델 또는 fixture를 삭제하지 않는다. 실행 중 실패하면 그때까지 생성된 파일과 실패 보고서가 로컬에 남는다.

전체 로컬 결과는 `artifacts/generated/`에서 확인한다. 이 폴더를 삭제해도 다음 QA 실행에서 다시 생성된다. 필요하면 다음 명령으로 `generated/`와 `tmp/`만 정리할 수 있다.

```bash
npm run clean:qa
```

## 대표 자료 갱신

일반 QA는 Git 추적 파일을 변경하지 않는다. 다음 조건을 모두 만족한 뒤 사용자가 명시적으로 실행할 때만 대표 자료를 갱신한다.

```bash
npm run qa:reference
```

갱신 조건:

1. 최신 `qa:matrix` 보고서와 필수 스크린샷이 존재하고 모든 검사가 성공
2. 최신 `qa:4x` 보고서가 성공하고 로컬 모델·WASM 요청 및 외부 요청 0건 검사가 성공
3. 대표 스크린샷의 경로, 크기, SHA-256이 QA 보고서와 일치
4. 단위 테스트 성공

검증 날짜는 수동으로 기록하지 않는다. `qa:reference`가 `reference/latest-summary.json`의 `verifiedAt`에 실행 시각을 기록하므로 대표 파일이 실제로 갱신된 시점과 일치한다.
