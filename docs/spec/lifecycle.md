# 계약: 수명 주기와 데이터 형식

[계획](../plan.md)의 "정책 수명 주기"와 "데이터, API, 설정 변경"을 계약으로 옮긴 것이다. 관련 문서: [layout.md](layout.md), [rules.md](rules.md), [config.md](config.md).

## 상태와 전이

상태는 `초안`, `승인`, `시행` 셋이다. `폐기` 상태는 없다. 지운 정책은 registry 의 `retired` 목록에 남는다.

```text
dh policy new ──────────────▶ 초안 (docs/draft-policies/, 열린 변경에 소속)
초안 ─ dh policy decide(반복) + dh policy approve ─▶ 승인 (같은 위치, 규칙 절 해시 기록)
승인 ─ dh policy reopen ────▶ 초안 (구현 중 새 질문이 생겼을 때)
승인 ─ dh change close: 코드 참조 ≥1, 테스트 참조 ≥1 ─▶ 시행 (3파일을 docs/policies/ 로 이동)
초안, 또는 참조가 없는 승인 ─ dh change close ─▶ 3파일 삭제, 키는 retired 에 기록
초안·승인 ─ dh policy drop ─▶ 즉시 3파일 삭제, 키는 retired 에 기록 (포기)
시행 ─ 변경의 retires 에 올리고 close ─▶ 3파일 삭제, 키는 retired 에 기록(대체 키가 있으면 함께)
```

| 전이 | 명령 | 조건 | 본문 메타 | registry |
| --- | --- | --- | --- | --- |
| (없음) → 초안 | `policy new` | 영역이 registry 에 있고 변경이 열려 있음 | `상태: 초안` | `policies` 에 `status: "초안"`, `change`, 경로(`docs/draft-policies/…`)를 더함 |
| 초안·승인 (유지) | `policy decide` | 결정자가 에이전트 이름이 아님. `--question` 이 있으면 그 번호의 질문 행을 지우고, 남은 질문이 없으면 질문 파일 본문을 `없음` 으로 바꿈 | 없음 | 없음 |
| 초안 → 승인 | `policy approve` | 미결 질문 `없음`, 사람 결정 행 1개 이상, 자리표시자·빈 절 없음 | `상태: 승인`, `승인일` 추가 | `status: "승인"`, `rulesHash` 기록 |
| 승인 → 초안 | `policy reopen` | 없음 | `상태: 초안`, `승인일` 삭제 | `status: "초안"`, `rulesHash` 삭제 |
| 승인 → 시행 | `change close` | 승격 자격(아래) | `상태: 시행`, `시행일` 추가, `승인일` 유지 | `status: "시행"`, 경로를 `docs/policies/…` 로, `change` 삭제, `rulesHash` 유지 |
| 초안·승인 → 은퇴 | `change close`(자격 없음), `policy drop` | `drop` 은 남은 `policy:KEY` 참조가 없어야 함 | 3파일 삭제 | `policies` 에서 빼고 `retired` 에 `was` 와 함께 기록 |
| 시행 → 은퇴 | `change close`(`retires` 에 오른 키) | 변경의 `retires` | 3파일 삭제 | 같음. `supersededBy` 가 있으면 함께 기록 |
| 승인·시행 (유지) | `policy amend` | 사람 결정자 | 규칙 절 손질 | 결정 행 추가, `rulesHash` 갱신 |

- 승격 자격: close 시작 시점(치환 전)의 상태가 `승인` 이고 `policy:KEY` 의 코드 참조와 테스트 참조가 각각 1곳 이상. 참조의 분류는 [config.md](config.md#코드-테스트-참조-분류)다.
- `reopen` 뒤 코드에 참조가 이미 있으면 다시 승인될 때까지 `draft-reference` 가 나는 것이 의도된 상태다.
- 시행 정책의 규칙을 바꾸는 방법은 두 가지다([D5](../plan.md#주요-결정)). 뜻이 바뀌지 않는 손질(오탈자, 문장 다듬기)은 `policy amend`, 뜻이 바뀌면 새 키의 초안을 만들고 변경의 `retires` 에 옛 키와 `supersededBy` 를 적는다. 뜻이 바뀌는지는 사람이 판정한다.
- 정책은 코드와 테스트로 확인할 수 있는 규칙만 다룬다. 절차·규약은 `docs/engineering/` 에 둔다.

## 정책 3파일

정책마다 파일 3개가 같은 이름(`<이름>.md`)으로 있다: 본문, `questions/` 의 미결 질문, `decisions/` 의 결정 기록. 위치는 상태에 따라 `docs/policies/<영역 폴더>/`(`시행`) 또는 `docs/draft-policies/<영역 폴더>/`(`초안`·`승인`)다. 정책의 제목·메타 줄은 registry 와 일치해야 한다(`title-mismatch`, `meta-mismatch`).

### 본문

```markdown
# <KEY>. <제목>

- 키: <KEY>
- 상태: 초안
- 영역: <CODE> (<영역 이름>)
- 미결 질문: [미결 질문](questions/<이름>.md)
- 결정 기록: [결정 기록](decisions/<이름>.md)
- 승인일: YYYY-MM-DD
- 시행일: YYYY-MM-DD

## 목적
## 적용 범위
## 규칙
## 근거
## 강제 수단
```

| 메타 줄 | 형식 | 있어야 하는 상태 | 값의 출처 |
| --- | --- | --- | --- |
| `- 키:` | 정책 키 | 전부 | registry `key` |
| `- 상태:` | `초안`, `승인`, `시행` | 전부 | registry `status` |
| `- 영역:` | `<CODE> (<영역 이름>)` | 전부 | registry `domains` |
| `- 미결 질문:` | `[미결 질문](questions/<이름>.md)` | 전부 | 경로에서 계산 |
| `- 결정 기록:` | `[결정 기록](decisions/<이름>.md)` | 전부 | 경로에서 계산 |
| `- 승인일:` | `YYYY-MM-DD` | `승인`, `시행` | `approve` 가 씀 |
| `- 시행일:` | `YYYY-MM-DD` | `시행` | `close` 가 씀 |

- 메타는 제목과 첫 `## ` 사이의 `- 이름: 값` 줄이다. 순서는 위 표와 같다.
- 승인일이 없거나 형식이 틀리면 `승인` 은 `approved-incomplete`, 시행일은 `effective-date` 다([rules.md](rules.md)). `시행` 정책의 승인일이 없거나 형식이 틀리면 `missing-meta` 다(`승인` 은 `approved-incomplete` 가 잡으므로 같은 위반에 ID 가 둘 나오지 않는다).
- 필수 절은 위 순서의 5개이고 각각 한 번씩 `## ` 제목으로 쓴다. 승인·시행에서 없으면 `missing-section`, 비면 `empty-section`, 순서가 다르거나 같은 절이 두 번 이상이면 `section-order`(규칙 절을 하나 더 붙여 `rulesHash` 밖에서 규칙을 바꾸는 것을 막는다). HTML 주석은 내용으로 세지 않는다.
- 필수 5개가 아닌 `## ` 절은 쓸 수 없다(승인·시행에서 `section-order`. S1 3차 리뷰 N-H2, 오너 확인 2026-12-07). 개념 모델 같은 추가 내용은 `## 근거` 아래에 `###` 제목으로 쓴다.
- 승인·시행 정책 본문은 [rules.md](rules.md#공통-규칙)의 정책 본문의 Markdown 부분집합으로만 쓴다(0열 ATX 제목, 여는 줄과 같은 들여쓰기로 닫는 펜스, 줄 전체 주석(문장 중간 주석은 쓰지 않는다. 오너 결정 2026-12-08), 한 줄 안에서 닫는 코드 스팬(표 행에서는 안에 `|` 를 두지 않는다). 자동 링크 말고는 코드 밖의 원시 `<`(HTML 포함, 링크 주소 자리의 `<…>` 포함)와 링크 참조 정의는 쓰지 않는다). 그 밖의 줄은 `policy-body-ambiguous` 다.
- `## 규칙` 절에는 번호를 붙인 규칙을 쓰고, `## 강제 수단` 에는 수단의 종류와 검사 명령만 쓴다(코드·테스트 파일 이름은 쓰지 않는다).
- 미결 질문과 결정 기록은 본문에 쓰지 않는다(`separated-section`).

### 미결 질문과 결정 기록

| 파일 | 제목 | 메타 | 본문 |
| --- | --- | --- | --- |
| 미결 질문 | `# <KEY> 미결 질문` | `- 정책: [<KEY>. <제목>](../<이름>.md)` | `없음` 한 줄, 또는 열이 `번호, 질문, 선택지, 추천` 인 표(질문 1행 이상) |
| 결정 기록 | `# <KEY> 결정 기록` | 같음 | 열이 `날짜, 결정, 결정자, 근거` 인 표(0행 이상. `시행` 은 1행 이상) |

- 질문 행은 4칸 모두 비어 있지 않다. 결정 행은 날짜 `YYYY-MM-DD`, 나머지 3칸이 비어 있지 않다.
- 결정자는 사람이다. 에이전트 이름이면 `decider-is-agent`, `policy decide` 는 거부한다.
- 표 앞뒤의 HTML 주석은 무시한다. 변경 폴더의 `decisions.md` 도 같다([rules.md](rules.md#공통-규칙)).

## registry.json

`docs/policies/registry.json`.

```json
{
  "domains": {
    "GREET": { "name": "인사말", "folder": "greeting" }
  },
  "policies": [
    { "key": "GREET-001", "title": "…", "status": "시행", "path": "docs/policies/greeting/x.md", "rulesHash": "sha256:…" },
    { "key": "GREET-003", "title": "…", "status": "초안", "path": "docs/draft-policies/greeting/y.md", "change": "2026-12-06-add-y" }
  ],
  "retired": [
    { "key": "GREET-002", "title": "…", "was": "초안", "date": "2026-12-06", "change": "2026-12-01-z", "supersededBy": null }
  ]
}
```

| 필드 | 형식 | 비고 |
| --- | --- | --- |
| `domains.<CODE>` | 코드는 `^[A-Z]{2,8}$` 이고 `TODO`·`TBD` 가 아님(`placeholder-left` 가 그 영역의 모든 키·메타에 걸리기 때문), 값은 `{ name, folder }` | `name` 비어 있지 않은 문자열. `folder` 는 소문자 kebab-case(`questions`, `decisions` 는 안 됨). 영역의 폴더를 정책 경로에서 역산하지 않고 여기서 읽는다 |
| `policies[].key` | `<CODE>-<숫자 3자리>` | |
| `policies[].title` | 비어 있지 않은 문자열 | 본문 제목과 같아야 함 |
| `policies[].status` | `초안`, `승인`, `시행` | |
| `policies[].path` | `docs/policies/` 또는 `docs/draft-policies/` 아래 `<영역 폴더>/<kebab 이름>.md` | 이름이 소문자 키(`greet-001`)와 같은 모양이면 안 됨. 상태와 위치의 대응은 `status-location` |
| `policies[].rulesHash` | `sha256:` + 소문자 16진수 64자 | `승인`·`시행` 에 필수, `approve`·`amend` 가 기록, `reopen` 이 지움 |
| `policies[].change` | 열린 변경 id | `초안`·`승인` 에 필수, `시행` 에는 없음. 변경이 소유한 초안을 찾는 유일한 연결(변경 쪽에 목록을 두지 않는다) |
| `retired[].key` | 정책 키 | |
| `retired[].title` | 문자열 | 삭제 당시 제목 |
| `retired[].was` | `초안`, `승인`, `시행` | 은퇴 직전 상태 |
| `retired[].date` | `YYYY-MM-DD` | |
| `retired[].change` | 변경 id | |
| `retired[].supersededBy` | 정책 키 또는 `null` | |

registry 를 읽어 들일 수 없을 때만 `registry-invalid` 다([rules.md](rules.md)). 이때는 registry 에 기대는 다른 규칙을 실행하지 않는다. 항목의 모르는 필드는 무시한다. `retired[]` 는 `supersededBy` 까지 모든 필드가 필수다(대체가 없으면 `null`). 줄은 틀린 값이 있는 줄(JSON 문법 오류는 문법이 깨진 줄, 충돌 표식은 그 줄, 파일이 없으면 1)이다. 오류가 여럿이어도 첫 하나만 낸다.

- 파일이 없음, JSON 이 아님, git 충돌 표식(`<<<<<<<`, `=======`, `>>>>>>>` 로 시작하는 줄)이 남음.
- JSON 형이 틀림: 최상위가 객체가 아님, `domains` 가 객체가 아님, `policies`·`retired` 가 배열이 아님, 그 항목이 객체가 아님, 필수 필드가 없거나 필드의 JSON 형이 위 표와 다름(문자열 자리에 숫자 등). 단 `domains.<CODE>` 의 값 안(`name`·`folder` 의 누락과 형 포함)은 `registry-invalid` 가 아니라 모두 `domain-format` 이다.
- 모르는 `status`·`was` 값, 빈 `title`, `rulesHash`·`date`·`change` 의 형식이 위 표와 다름.

값의 형식 중 전용 규칙이 있는 것은 `registry-invalid` 가 아니라 그 규칙이 잡고, 나머지 규칙도 계속 실행한다.

| 값 | 규칙 |
| --- | --- |
| 영역 코드(`^[A-Z]{2,8}$` 이고 `TODO`·`TBD` 가 아님)와 `domains.<CODE>` 값 안의 모든 문제: 객체가 아님, `name`·`folder` 가 없거나 문자열이 아님, `name` 이 빔, `folder` 형식 | `domain-format` |
| `policies[].key`, `retired[].key`, `retired[].supersededBy` 의 키 형식 | `key-format` |
| `policies[].path` 의 형식 | `path-format` |

### 직렬화

CLI 는 registry 를 항상 이 모양으로 쓴다. 다른 영역의 항목끼리 병합 충돌이 나지 않게 하기 위해서다.

- 들여쓰기 2칸, 파일 끝에 줄바꿈 하나, UTF-8, 비 ASCII 문자는 그대로 쓴다.
- 최상위 키 순서는 `domains`, `policies`, `retired`.
- 항목은 정렬해서 한 줄에 하나씩 쓴다. `domains` 는 영역 코드 순, `policies` 와 `retired` 는 `key` 순(코드 단위 순서). 항목은 `{ ` 로 열고 ` }` 로 닫으며 필드는 `, ` 로 잇는다. 값은 `JSON.stringify` 한 것이다.
- 필드 순서: `domains` 는 `name`, `folder`. `policies` 는 `key`, `title`, `status`, `path`, `rulesHash`, `change`(없는 필드는 쓰지 않는다). `retired` 는 `key`, `title`, `was`, `date`, `change`, `supersededBy`.
- 비어 있으면 `{}` 또는 `[]` 로 한 줄에 쓴다.

## 키 번호와 키 충돌

- `policy new` 는 `policies` 와 `retired` 를 합쳐 영역별 최댓값 + 1 을 3자리로 채워 키로 준다. 999 를 넘으면 `key-format` 에 맞는 키를 만들 수 없으므로 거부한다(새 영역을 쓴다). 은퇴한 번호는 다시 쓰지 않는다(`retired-key-reused`, `registry-key-dropped`, `retired-missing` 이 막는다).
- 병렬 브랜치가 같은 번호를 받으면 뒤에 병합하는 브랜치가 기준 브랜치를 가져올 때 registry 에서 git 충돌이 난다. 충돌 표식이 남으면 `registry-invalid`, 두 줄을 다 남기면 `duplicate-key`.
- 해소 절차: 기준 브랜치를 가져오기 전에 자기 브랜치에서 `policy rekey <OLD> [<NEW>] --change <id>` 를 실행한다.
  - 대상은 그 변경에 속한 `초안`·`승인` 정책이다. 기준 registry 에 있는 키와 `시행` 정책, 얕은 클론(`shallow`), 기준 ref 를 못 찾은 경우(`ref-not-found`), 기준 ref 가 있는데 `merge-base` 를 못 찾은 경우는 거부한다(커밋이 없는 `no-commits` 만 전체 파일 폴백 예외). `NEW` 가 없으면 다음 번호를 쓴다.
  - 바꾸는 곳: registry, 3파일의 제목·메타, 그 변경의 `change.json` 의 `retires[].supersededBy`, 기준 ref 대비 이 브랜치가 바꾼 파일 안의 `policy:OLD`(NUL 바이트 또는 엄격한 UTF-8 디코딩 실패 바이너리 파일은 건너뜀).
  - CLI 편집으로 `## 규칙` 절의 `rulesHash` 가 실제로 바뀌었고 기존 `rulesHash` 가 편집 전 본문과 일치했던 정책만 `rulesHash` 를 다시 계산한다(사전 변조된 `rulesHash` 는 덮어쓰지 않는다).

## 변경 폴더

`docs/changes/<id>/`, `<id>` 는 `YYYY-MM-DD-<slug>`(slug 는 소문자 kebab-case). 닫으면 `docs/changes/archive/<id>/` 로 옮긴다. 열린 변경 폴더의 파일 4개:

| 파일 | 내용 |
| --- | --- |
| `change.json` | 아래 형식 |
| `proposal.md` | `# <제목>` + 절 `배경`, `변경 내용`, `범위 밖` |
| `tasks.md` | `# <제목> 할 일` + 체크리스트 |
| `decisions.md` | 정책에 붙지 않는 결정만. `없음` 이거나 열이 `날짜, 결정, 결정자, 근거` 인 표. 결정자는 사람 |

`change.json`:

```json
{
  "id": "2026-12-06-add-y",
  "title": "…",
  "createdAt": "2026-12-06",
  "retires": [{ "key": "GREET-001", "supersededBy": "GREET-003" }],
  "dropped": ["GREET-004"],
  "result": null
}
```

| 필드 | 형식 | 비고 |
| --- | --- | --- |
| `id` | 폴더 이름과 같은 문자열 | |
| `title` | 비어 있지 않은 문자열 | |
| `createdAt` | `YYYY-MM-DD` | |
| `retires` | `[{ key, supersededBy }]` | `change retire` 가 추가. `key` 는 `시행` 정책. `supersededBy` 는 키 또는 `null`(대체 없이 삭제). 이 변경의 초안·승인 정책 또는 기존 `시행` 정책이어야 함 |
| `dropped` | 키 배열 | `policy drop` 이 지운 키를 바로 적는다 |
| `result` | `null` 또는 `{ closedAt, enforced, retired }` | 열린 변경은 `null`. 닫을 때 기록: `closedAt` 날짜, `enforced` 시행이 된 키들, `retired` 은퇴한 키들(`dropped` 의 키도 합친다) |

- 파일은 2칸 들여쓰기 JSON, 파일 끝에 줄바꿈 하나. 키 순서는 위 표와 같다.
- 검사(`change-invalid`)는 `change.json` 의 필드가 위 표의 여섯 개와 정확히 같고(없거나 모르는 필드, 두 번 나온 필드는 오류) 순서가 같을 것을 요구한다. `retires[]` 항목은 `key`, `supersededBy` 순서의 두 필드, `result` 는 `closedAt`, `enforced`, `retired` 순서의 세 필드다. `key`·`supersededBy`·`dropped[]`·`result` 의 키는 키 형식(`<CODE>-<3자리>`)이어야 한다. 첫 오류만 내고 줄은 그 값(또는 필드)의 줄이다. 형식이 틀린 `change.json` 은 `retired-missing`, `retires-invalid` 와 `enforced-*` 의 `retires` 면제가 읽지 않는다.
- `change-invalid`: 열린 변경은 폴더 이름, `change.json` 형식, 4파일 존재, `decisions.md` 형식을 본다. 보관된 변경은 `change.json` 형식과 `result` 가 있는지만 본다.
- `proposal.md`, `tasks.md` 의 자리표시자는 검사 규칙이 아니라 `change close` 거부 조건으로만 본다.

## `rulesHash`

입력: 정책 본문에서 `## 규칙` 줄 다음부터 다음 `## ` 줄 앞까지의 텍스트. 해시 전에 정규화한다: 줄을 `\r\n`·`\r`·`\n` 에서 나누고, 줄 끝 공백(스페이스·탭)을 지우고, 연속 빈 줄을 하나로 줄이고, 코드 블록·코드 스팬 밖의 HTML 주석을 뺀다. 결과 텍스트의 UTF-8 바이트의 SHA-256 을 `sha256:` + 소문자 16진수로 쓴다. 적용 순서와 경계는 다음과 같다.

정규화 알고리즘(S1 이 정했다, `src/checks/lifecycle/rules-hash.ts` 의 `rulesHash`. 한번 정하면 바꾸지 않는다. 바뀌면 기존 해시가 모두 달라진다. S2 의 `approve`·`amend` 가 처음 쓰기 전에 S1 리뷰 M1·M6 에 따라 2단계(주석을 코드 밖에서만 지움)와 코드 블록 판정을 고쳤고, S1 재리뷰 R-H1·R-H2·R-M1·R-M2·R-L3 에 따라 줄 나누기, 펜스 들여쓰기, 여러 줄 주석의 범위, 공백·백슬래시 정의를 한 번 더 고쳤다. S1 3차 리뷰 F1·F2·F5 에 따라 `##` 뒤에 스페이스·탭만 오는 줄을 제목에서 빼고(구현을 이 명세에 맞춤), 제목을 주석을 지운 줄로 판정하는 것과 입력 디코딩을 명세에 적었다. S1 4차 리뷰 R4-H3·R4-L4 에 따라 U+2028·U+2029 가 든 줄의 제목·펜스 판정을 이 명세에 맞추고(정규식 `s` 플래그), 주석 안의 백슬래시를 정했다. 네 번 모두 표본의 해시 2개는 그대로다. S2 부터는 동결한다):

0. 입력은 정책 본문 파일의 바이트를 UTF-8 로 디코딩한 텍스트다(WHATWG 의 UTF-8 decode without BOM). BOM(U+FEFF)은 지우지 않고 글자로 남고, UTF-8 이 아닌 바이트는 WHATWG 의 최대 부분 단위마다 U+FFFD 가 되며, 유니코드 정규화는 하지 않는다([rules.md](rules.md#공통-규칙)의 입력). 그래서 BOM 바로 뒤의 `## 규칙` 이나 NFD 로 쓴 `규칙` 은 규칙 절의 시작이 아니다.
1. 본문을 줄로 나눈다. `\r\n`, `\r`, `\n` 이 각각 줄을 끝낸다(절 검사와 같은 줄 나누기다. [rules.md](rules.md#공통-규칙)). U+2028·U+2029 는 줄을 끝내지 않는 글자다. 이 절의 정규식은 JavaScript 의 `s` 플래그로 읽어 `.` 가 U+2028·U+2029 를 포함한 모든 글자에 맞는다(S1 4차 리뷰 R4-H3).
2. 본문 전체를 위에서부터 읽어 코드 블록, 코드 스팬, HTML 주석을 가른다([rules.md](rules.md#공통-규칙)의 판정. 공백은 스페이스와 탭뿐이고, 먼저 시작한 것이 이기고, 펜스는 들여쓰기와 상관없이 열지만 1칸 이상 들여 연 펜스는 그보다 덜 들여쓴 줄에서 끝나고, 펜스 없이 들여쓴 줄은 코드가 아니고, 코드 밖의 백슬래시 이스케이프를 따른다). 코드 블록·코드 스팬 밖의 HTML 주석만 지운다. 주석 안의 `\` 는 이스케이프가 아니고, 주석은 `<!--` 뒤에 처음 나오는 `-->` 에서 닫힌다(S1 4차 리뷰 R4-L4). 줄의 첫 글자로 시작한 주석은 여러 줄(빈 줄 포함)에 걸칠 수 있고, 줄 중간에서 시작한 주석은 같은 줄에서 닫혀야 한다. 코드 안의 `<!--`·`-->` 와 주석은 글자 그대로 남아 해시에 든다(`` `<!--` `` 를 쓴 규칙도, 코드 블록 안의 주석 예시도 바꾸면 해시가 바뀐다). 주석이 든 줄 가운데 주석을 지운 뒤 빈 줄인 것은 절의 줄에서 아예 뺀다(빈 줄로 남기지 않는다). 여러 줄 주석 안에 통째로 든 줄은 원래 빈 줄이어도 뺀다. 그래서 줄 전체가 주석인 줄(여러 줄 주석 포함)을 다른 주석 밖에, 그리고 그 앞에 닫히지 않아 글자로 남은 `<!--` 가 없는 곳에 더하거나 빼도 해시가 바뀌지 않는다(이미 있는 여러 줄 주석 안에 `-->` 가 든 줄을 넣으면 그 주석이 일찍 닫혀 바뀔 수 있고, 앞에 글자로 남은 `<!--` 가 있으면 더한 줄의 `-->` 가 그것을 닫아 바뀔 수 있다. 그 `<!--` 줄은 이미 렌더러와 갈리는 줄이다. S1 5차 리뷰 R5-N3). 그 밖의 주석은 바꿀 수 있다: 빈 줄에 주석을 얹으면 그 빈 줄이 빠지고, `가 <!-- m --> 나` 는 공백 두 칸이 남은 `가  나` 이고, 주석 뒤에 펜스 표시가 오는 줄은 펜스를 열지 않는다. 한 줄 안의 주석은 그 자리에서 지운다(`1. 가 <!-- 메모 -->` 는 `1. 가`).
3. 절을 찾는다. 2단계의 코드 블록 밖 줄 중 처음으로 `^##[ \t]+규칙[ \t]*$` 인 줄이 시작이다. 그 다음 줄부터 다음 `## ` 제목 줄(2단계의 코드 블록 밖에서 `^##[ \t]+[^ \t]` 에 맞는 줄, 곧 `##` 와 스페이스·탭 1개 이상 다음에 스페이스·탭이 아닌 글자가 오는 줄. NBSP 와 폭 없는 글자는 글자다. `##` 뒤에 스페이스·탭만 있는 줄과 `###` 는 경계가 아님) 앞까지, 다음 제목이 없으면 파일 끝까지가 절이다. 제목은 2단계에서 주석을 지운 줄로 판정한다(`<!-- x -->## 근거` 와 `## 규칙<!-- x -->` 는 제목이다. 펜스를 주석을 지우기 전 줄 모양으로 판정하는 것과 다르다). 코드 블록과 주석 안의 `## ` 줄은 제목이 아니다. 코드 블록 판정은 2단계의 것을 그대로 쓰고 다시 하지 않는다. `## 규칙` 이 없으면 절은 빈 텍스트다.
4. 절의 줄마다 줄 끝의 스페이스와 탭을 지운다. 앞 공백, 줄 안의 공백, 줄 끝의 다른 공백 문자(NBSP 등)는 그대로 둔다.
5. 연속된 빈 줄(스페이스·탭뿐인 줄)을 하나로 줄이고, 절의 앞뒤 빈 줄을 모두 지운다.
6. 줄을 `\n` 으로 잇는다(마지막에 줄바꿈 없음). 이 텍스트의 UTF-8 바이트의 SHA-256 을 `sha256:` + 소문자 16진수 64자로 쓴다. 절이 비어 있으면 빈 텍스트의 해시다.

- 동결(2026-12-07, 오너 확인): S1 5차 리뷰 뒤 위 알고리즘과 그 결과를 동결했다. 이후 렌더러와 갈리는 줄을 더 찾으면 표시(`policy-body-ambiguous`)를 더해 막고 해시는 바꾸지 않는다. 해시를 바꾸려면 오너 결정과 기록된 해시를 옮기는 절차가 함께 있어야 한다. 2026-12-08 오너 결정(S1 6차 리뷰)으로 승인·시행 본문에서 문장 중간 주석과 자동 링크가 아닌 코드 밖 원시 `<` 를 표시로 금지했다. 위 2단계가 줄 중간 주석을 지우는 읽기는 그대로다(해시 결과와 계약은 바뀌지 않는다).
- 렌더러와 검사가 다르게 읽을 수 있는 줄([rules.md](rules.md#공통-규칙)의 정책 본문의 Markdown 부분집합 밖의 줄)이 있어도 해시 판정은 위와 같다. 그런 줄은 `policy-body-ambiguous` 가 문제로 낸다(S1 3차 리뷰 N-H1, 4차 리뷰). 필수 5개가 아닌 `## ` 절(이름 뒤 NBSP, 보이지 않는 제목 포함)은 해시 경계이지만 `section-order` 가 문제로 낸다(N-H2).
- `approve` 와 `amend` 가 기록하고 `reopen` 이 지운다.
- 파일 이동(승격)으로는 바뀌지 않는다.
- CLI 가 규칙 절을 고치는 경우(close 의 참조 치환, rekey)는 CLI 가 다시 계산한다.

## 명령

[계획](../plan.md#데이터-api-설정-변경)의 명령 표를 계약으로 옮긴 것이다. 모든 명령은 거부 조건에 걸리면 아무것도 쓰지 않고 이유를 stderr 로 내고 종료 코드 1 로 끝난다. 입력값 검증(제목, 이름, 표 칸)은 [layout.md](layout.md#템플릿-파일과-변수)에 있다. "오늘" 은 실행 환경의 로컬 시간대(Node.js 로컬 달력 날짜) 기준 `YYYY-MM-DD` 다.

| 명령 | 하는 일 | 거부 조건 |
| --- | --- | --- |
| `domain add <CODE> <folder> --name` | registry `domains` 에 `{ name, folder }` 를 더하고 `docs/glossary/<folder>.md` 를 용어집 템플릿으로 만든다 | 코드가 `^[A-Z]{2,8}$` 가 아니거나 `TODO`·`TBD` 임, `folder` 가 소문자 kebab-case 가 아니거나 `questions`·`decisions`·`readme`, 같은 코드가 이미 있음, 다른 영역이 같은 `folder` 를 씀, 용어집 파일 경로가 이미 있거나 대소문자·디스크(디렉터리·무시 파일·깨진 링크 포함)·심볼릭 링크 충돌, `--name` 검증 실패 |
| `change new <slug> --title` | id `<오늘>-<slug>` 의 변경 폴더를 템플릿 4개로 만든다(`createdAt` 은 오늘) | `slug` 가 소문자 kebab-case 가 아님, 같은 id 경로가 `docs/changes/` 나 `archive/` 에 이미 있거나 대소문자·디스크·심볼릭 링크 충돌, `--title` 검증 실패 |
| `change status [<id>]` | stdout 으로 출력한다. id 가 없으면 열린 변경이 없을 때 `열린 변경이 없다`, 있으면 id 코드 단위 오름차순으로 한 줄에 하나씩 `<id>\t<title>` 을 출력한다. id 가 있으면 `id`, `title`, `createdAt`, `policies`(registry `change` 로 찾아 키 순, `<KEY> (<상태>) <제목>`, 없으면 `없음`), `retires`(`<KEY> -> <supersededBy 또는 없음>`, 없으면 `없음`), `dropped`(`<KEY>`, 없으면 `없음`)를 차례로 출력한다 | id 가 열린 변경이 아님 |
| `change close <id> [--dry-run]` | 아래 [`change close` 의 순서](#change-close-의-순서) | 그 절 |
| `change retire <id> <KEY> [--superseded-by <KEY>]` | 변경의 `retires` 에 `{ key, supersededBy }` 를 더한다(없으면 `null`) | 변경이 열려 있지 않음, `KEY` 가 `시행` 이 아님, `KEY` 가 열린 변경의 `retires` 에 이미 있음, `KEY` 가 같은 변경의 `retires[].supersededBy` 로 이미 지정됨, `supersededBy` 가 `KEY` 자신, `supersededBy` 가 같은 변경의 `retires` 에 이미 있음, `supersededBy` 가 이 변경의 `초안`·`승인` 정책도 기존 `시행` 정책도 아님(`retires-invalid` 와 같은 조건) |
| `policy new <DOMAIN> <name> --title --change <id>` | [키 번호](#키-번호와-키-충돌)로 키를 발급하고 `docs/draft-policies/<folder>/<name>.md` 와 `questions/`, `decisions/` 3파일을 템플릿으로 만들고 registry 에 `초안` 으로 등록한다 | 영역이 없음, 변경이 열려 있지 않음, `name` 이 소문자 kebab-case 가 아니거나 소문자 키 모양이거나 `readme`, 두 정책 루트 중 어디든 같은 경로(대소문자 무시·디스크·심볼릭 링크 포함)가 있음, 다음 번호가 999 를 넘음, `--title` 검증 실패 |
| `policy decide <KEY> --decision --decider --reason [--question <번호>]` | 결정 파일 표에 `오늘, 결정, 결정자, 근거` 행을 더한다. `--question` 이 있으면 그 번호의 질문 행을 지우고, 남은 질문이 없으면 질문 파일 본문을 `없음` 으로 바꾼다. `초안`·`승인` 상태에서만 쓸 수 있고 `시행` 정책은 거부한다(시행 정책의 뜻이 같은 손질은 `policy amend`, 규칙 변경은 새 키로 대체). 결정 파일과 질문 파일만 바뀌어 `rulesHash` 와 상태는 그대로다(규칙 절을 고쳤으면 `amend`) | `KEY` 가 `policies` 에 없음, `시행` 정책임, 결정자가 `decider-is-agent` 패턴에 맞음, 질문 번호가 없음, 표 칸 검증 실패 |
| `policy approve <KEY>` | 위 전이 표의 `초안 → 승인`: 메타 `상태`·`승인일`(오늘), registry `status`·`rulesHash` | `초안` 이 아님. 미결 질문이 `없음` 이 아님, 사람 결정 행(형식이 맞고 결정자가 에이전트가 아닌 행, [rules.md](rules.md) `approved-incomplete`) 0개, `승인` 으로 판정했을 때 `placeholder-left`·`missing-section`·`empty-section`·`section-order`·`policy-body-ambiguous`·`separated-section` 이 하나라도 남(어긴 것을 모두 출력) |
| `policy reopen <KEY>` | `승인 → 초안`: 메타 `상태` 를 되돌리고 `승인일`, `rulesHash` 를 지운다 | `승인` 이 아님 |
| `policy drop <KEY> --reason` | 3파일을 지우고 `retired` 에 `{ key, title, was, date: 오늘, change: 정책의 change, supersededBy: null }` 을 더하고 그 변경의 `change.json` `dropped` 에 키를 더한다. `--reason` 은 해당 변경의 `docs/changes/<change>/decisions.md` 표에 `\| <오늘> \| <KEY> 포기 \| 사용자 \| <reason> \|` 행으로 기록한다(`없음` 이면 표로 바꿈) | `초안`·`승인` 이 아님, `--reason` 검증 실패([layout.md](layout.md#템플릿-파일과-변수)의 표 칸 검증), 키가 열린 변경의 `retires[].supersededBy` 에 있음(그 변경의 `change.json` 에서 항목을 먼저 고친다. `retires-invalid` 가 남지 않게), 참조 대상 파일([config.md](config.md#코드-테스트-참조-분류))에 `policy:KEY` 가 남음(위치 목록 출력) |
| `policy amend <KEY> --decider --reason` | 사람이 규칙 절을 손질한 뒤 실행한다. 결정 파일에 `\| <오늘> \| 규칙 절 손질 \| <decider> \| <reason> \|` 행을 더하고 `rulesHash` 를 다시 계산한다 | `승인`·`시행` 이 아님, 결정자가 에이전트, 규칙 절 해시가 그대로임(손질한 것이 없음), 표 칸 검증 실패, 손질 직후 승인·시행 본문 규칙(`policy-body-ambiguous`, `section-order`, `missing-section`, `empty-section`, `placeholder-left`, `separated-section`) 위반이 남(어긴 것을 모두 출력) |
| `policy rekey <OLD> [<NEW>] --change <id>` | [키 번호와 키 충돌](#키-번호와-키-충돌) | 그 절 |

## `change close` 의 순서

`close <id> [--dry-run]`. `--dry-run` 은 1~4 만 하고 무엇이 승격·삭제·은퇴·치환되는지 출력한다.

1. 거부 조건 확인: 이미 보관된 id 또는 보관 대상 경로(`archive/<id>`)의 디스크·대소문자·심볼릭 링크 충돌, `초안` 에 미결 질문이 남음(버릴 것이면 `policy drop` 을 쓰라고 안내), 열린 변경 4파일(`change.json`, `proposal.md`, `tasks.md`, `decisions.md`) 누락, `proposal.md`·`tasks.md` 에 `{{` 가 남음, `decisions.md` 형식 오류 또는 AI 에이전트 결정자(`change-invalid`).
2. 결과를 메모리 오버레이에서 만든다. 순서를 지킨다.
   1. 승격 자격 판정: 지금 상태(치환 전)에서 `승인` + 코드 참조 + 테스트 참조가 있는 정책만 `시행` 대상이다. 옛 키의 참조를 물려받아 자격을 얻지 못하게 하기 위해서다.
   2. 승격: 본문 메타 `상태`·`시행일`, 3파일 이동. 이동 전에 대상 경로(`docs/policies/<folder>/<이름>.md` 와 그 `questions/`, `decisions/` 파일)가 오버레이·디스크(대소문자 무시, 상위 파일, 빈 디렉터리, `.gitignore` 파일, 심볼릭 링크·깨진 링크 포함)에서 충돌하거나 다른 정책의 `path` 가 대상 본문 경로(대소문자 무시)이면 거부 조건이다(다른 변경이 같은 이름의 정책을 먼저 시행한 경우 포함). 충돌 경로를 모두 출력하고 종료 코드 1 로 끝난다. 오버레이 이동 오류(내부 오류 2)로 두지 않는다. 고치는 법은 `policy rekey` 가 아니라 이 정책의 파일 이름을 바꾸는 것이다. v1 은 별도 이름 변경 명령을 두지 않고, 초안 정책 3파일 이름과 `registry.json` 의 `path`, 3파일 안의 상호 링크 및 이를 가리키는 문서 상대 링크를 새 이름으로 고친 뒤 `dh check --fast` 와 `dh change close` 를 다시 실행한다.
   3. 나머지 초안·승인: 삭제 + 은퇴.
   4. `retires` 의 시행 정책: 삭제 + 은퇴. `supersededBy` 가 있으면 `policy:옛키` 를 `policy:새키` 로 치환한다. 치환 범위는 참조 대상 파일 전부에서 이 변경 폴더와 `archive/` 를 뺀 것이고, Markdown 코드 스팬·코드 블록 안과 NUL 바이트·엄격한 UTF-8 디코딩 실패 바이너리 파일은 건드리지 않는다. 치환 또는 링크 수정으로 `## 규칙` 절의 `rulesHash` 가 실제로 바뀌었고 기존 `rulesHash` 가 편집 전 본문과 일치했던 정책만 `rulesHash` 를 다시 계산하고 그 목록을 출력한다(사전 변조된 `rulesHash` 는 덮어쓰지 않는다).
   5. 링크 고치기: 이동되는 파일(정책 3파일, 변경 폴더)을 가리키는 다른 문서의 상대 링크와, 이동되는 파일 안에서 밖을 가리키는 상대 링크를 새 위치에 맞게 고친다(세그먼트별 퍼센트 인코딩 유지: 일반 링크 `%`, `#`, `?`, `(`, `)`, 모든 `\s` 공백; 꺾쇠 링크 `%`, `#`, `?`, `<`, `>`).
   6. `change.json` 에 `result` 기록, 폴더를 `archive/` 로 이동.
3. 거부 조건 확인: 삭제되는 키의 참조가 남음(대체 키가 없는 은퇴), `supersededBy` 의 새 정책이 `시행` 이 되지 못함, 삭제되는 파일을 가리키는 링크가 남음(목록 출력).
4. 오버레이 상태에 핵심 검사를 돌린다. 실패하면 디스크를 건드리지 않고 문제를 출력해 종료 코드 1.
5. 통과하면 디스크에 쓴다. 쓰기 전에 모든 대상 경로와 상위 디렉터리의 심볼릭 링크·저장소 루트 경계 및 결과 오버레이·디스크의 대소문자 공존 충돌을 검사해 위반 시 디스크를 건드리지 않고 거부한다. 건드릴 파일의 원본을 실제 디스크 파일명 대소문자 그대로 임시 디렉터리에 먼저 복사하고, registry 를 마지막에 쓰며, 쓰는 중 오류가 나면 원본 파일명으로 되돌리고 임시 디렉터리를 정리한다.

## `init` 의 거부 조건

`init <dir>` 이 쓰려는 경로(새 git 저장소를 초기화할 때의 `.git` 포함) 중 하나라도 이미 있으면 아무것도 쓰지 않고 그 목록을 출력해 종료 코드 1 로 끝난다. 기존 경로 충돌 검사에는 대소문자 무시·심볼릭 링크·깨진 링크·상위/하위 경로 충돌이 포함된다. 그 밖의 규칙:

- `README.md` 와 `LICENSE` 는 `init` 이 쓰지 않으므로 있어도 된다.
- `.gitignore` 는 없으면 마커 블록(`# >>> doc-harness >>>` ~ `# <<< doc-harness <<<`)으로 만들고, 일반 파일로 이미 있으면(마커 블록이 없을 때) 원본 바이트를 그대로 유지한 채 `Buffer.concat` 으로 끝에 덧붙인다(비-UTF-8 주석 등 기존 바이트 손상 방지). `.gitignore` 가 심볼릭 링크·디렉터리·대소문자 변형이거나 마커가 이미 있으면 충돌로 거부한다.
- 대상이 다른 git 저장소의 하위 폴더이거나 `.git/` 내부·bare 저장소 내부이면 거부한다(종료 코드 1. 훅이 git 최상위를 기준으로 삼기 때문). 기존 git 저장소 루트 판정은 `git rev-parse --show-prefix` 가 빈 문자열인지로 확인해 대소문자 무시 파일 시스템의 철자 변형 경로에서도 기존 루트를 인정하되, `.git` 이 심볼릭 링크인 디렉터리는 거부한다.
- 대상 경로가 심볼릭 링크·비디렉터리이거나 상위 경로에 비디렉터리·깨진 심볼릭 링크·순환 심볼릭 링크(`ELOOP`)가 있으면 거부한다(종료 코드 1).
- `--stack none` 이 기본값이다. `--stack ts-pnpm` 은 스택 템플릿 11개(`.github/workflows/check.yml`(두 job 에 `pnpm` 활성화 및 `pnpm install --frozen-lockfile` 포함, 기본 프로젝트 워크플로를 대체), `package.json`, `tsconfig.json`, `eslint.config.ts`, `.prettierrc.json`, `.prettierignore`, `knip.json`, `vitest.config.ts`, `.dependency-cruiser.cjs`, `src/example.ts`, `src/example.test.ts`), `ts-pnpm` 스택 `config.json`([config.md](config.md#ts-pnpm-스택-기본-설정)), `.gitignore` 마커 블록(`.claude/settings.local.json`, `node_modules`, `coverage`, `dist`), `manifest.json` (`"stack": "ts-pnpm"`)을 설치하며, `--owner` 를 지정하면 스택 보호 경로 8개도 `.github/CODEOWNERS` 에 함께 적는다. 모든 스택 파일이 기존 경로 충돌 검사 대상이다. 그 밖의 알 수 없는 `--stack` 값은 사용법 오류(종료 코드 2)다.
- `--owner @핸들` 은 GitHub 사용자/팀 핸들 형식(`^@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:/[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?)?$`)을 검증하고, 어기면 거부(종료 코드 1, 디스크 무변경)한다.
- git 저장소가 아니면 `git init -b <baseRef>` 를 한다.
- 커밋하지 않고 다음 할 일을 출력한다.
- 쓰는 파일: [layout.md](layout.md)의 프로젝트 레이아웃, 자기 자신을 복사한 `tooling/doc-harness/dh.mjs`, `config.json`, `manifest.json`, `--owner` 가 있으면 `.github/CODEOWNERS`, 세 에이전트 어댑터 파일([adapters.md](adapters.md): `CLAUDE.md`, `.claude/settings.json`, `.claude/skills/dh-*`, `.codex/hooks.json`, `.gemini/settings.json`), `--stack ts-pnpm` 이면 스택 템플릿 11개(`.github/workflows/check.yml` 대체 포함).

## `upgrade` 의 동작과 거부 조건

사용법: `upgrade [<dir>] [--dry-run] [--allow-downgrade]` (설치형 CLI 에서는 `doc-harness upgrade [<dir>] ...` 또는 `npx @yangga/doc-harness@latest upgrade [<dir>] ...`).

- **인자 규칙:** 위치 인자 `<dir>` 은 선택이다(생략 시 현재 작업 디렉터리 `cwd` 가 속한 git 작업 트리 최상위를 대상으로 한다). 위치 인자가 2개 이상이거나, 빈 문자열(`""`)이거나, 정의하지 않은 옵션·중복 플래그가 들어오면 사용법을 stderr 로 내고 종료 코드 `2` 로 끝난다.
- **사전 가드(거부 조건 — 디스크 무변경, stderr 출력, 종료 코드 `1`):** 아래 조건 중 하나라도 어기면 디스크를 바꾸지 않고 이유를 stderr 로 출력해 종료 코드 `1` 로 끝난다. 반면 git 실행 파일 부재(`ENOENT`), `safe.directory` 거부, 파일 시스템 권한 오류 등 진짜 시스템 오류와 사용법 오류는 종료 코드 `2` 다.
  - `<dir>` 을 명시했을 때 대상 경로가 없거나, 디렉터리가 아니거나, 심볼릭 링크이거나, 상위 경로에 비디렉터리(`ENOTDIR`)·깨진 심볼릭 링크(`ENOENT`)·순환 심볼릭 링크(`ELOOP`)가 있음.
  - `LC_ALL=C`·`LANG=C`·`LANGUAGE=C` 환경의 `git rev-parse --show-toplevel --show-prefix` 가 git 저장소 아님(`not a git repository`) 또는 `.git` 내부·bare 저장소(`must be run in a work tree`)를 반환함, `<dir>` 을 명시했는데 저장소 루트가 아닌 하위 디렉터리임(`prefix !== ''`), 또는 대상 저장소 루트의 `.git`(대소문자 무시)이 심볼릭 링크임.
  - `tooling/doc-harness/manifest.json` 또는 `tooling/doc-harness/config.json` 이 저장소 루트 아래 일반 파일(전 세그먼트 대소문자 일치·비심볼릭·저장소 루트 내부)로 존재하지 않음(미초기화 저장소).
  - `tooling/doc-harness/manifest.json` 엄격 파싱(`parseJson`) 실패: JSON 구문 오류, 최상위가 JSON 객체가 아님, 허용 4키(`version`, `sourceCommit`, `stack`, `dhSha256`) 외 미등록 키 또는 중복 키 존재, `version`·`sourceCommit`·`dhSha256` 이 비어 있지 않은 문자열이 아님, `stack` 이 `"none"` 또는 `"ts-pnpm"` 이 아님, `version` 이 `"0.0.0-dev"` 도 유효한 SemVer 2.0.0 형식도 아님([config.md](config.md#manifestjson)).
  - SemVer 2.0.0 다운그레이드 차단: 실행 중인 번들과 설치된 `manifest.json` 의 `version` 이 모두 비교 가능한 SemVer 2.0.0(`0.0.0-dev` 제외, `+build` 메타데이터 무시, 정식 > prerelease, 숫자 식별자 < 비숫자 식별자)이고 실행 버전 < 설치 버전인데 `--allow-downgrade` 를 지정하지 않음.
  - Phase 1 사전 경로 안전성 검증(`HarnessSyncValidationError`) 실패: 쓰기 대상의 상위 경로 대소문자 불일치·심볼릭 링크·비디렉터리, 파일 자리의 디렉터리/특수 파일 충돌, 저장소 루트 탈출 등.
- **`--dry-run`:** 사전 가드와 Phase 1 경로 안전성 검증을 통과한 뒤 디스크를 수정하지 않고 사후 `doctor` 도 실행하지 않는다. 변경 예정 항목이 없으면 stdout 에 `이미 최신 상태다 (<version> <sourceCommit>)` 를 출력하고(프로젝트 내부 `tooling/doc-harness/dh.mjs` 자기 번들을 직접 실행한 경우 `npx @yangga/doc-harness@latest upgrade` 안내 1줄 추가), 변경 예정 항목이 있으면 전후 버전·커밋·스택 요약(`upgrade 미리보기 (디스크 무변경)`)과 변경 예정 상대 경로 목록을 stdout 에 출력한 뒤 종료 코드 `0` 으로 끝난다.
- **비-`--dry-run` 실행:**
  - 변경 항목이 있으면 임시 파일 + `renameSync` 원자 교체로 하네스 소유 파일(`.agents/skills/dh-*/**`, `docs/policies/_template/**`, `tooling/doc-harness/dh.mjs` 실행 권한 `0o755`), `.claude/skills/dh-*`(기존 심볼릭 링크 또는 복사 모드 보존 및 대소문자 변형 정리), `tooling/doc-harness/manifest.json`(항상 마지막 기록, 기존 `stack` 값 보존)을 갱신하고 stdout 에 갱신된 파일 목록과 다음 할 일(`git diff`, `node tooling/doc-harness/dh.mjs check`, 커밋)을 출력한다. 커밋은 자동으로 하지 않는다.
  - 변경 항목이 없으면 디스크를 건드리지 않고 stdout 에 `이미 최신 상태다 (<version> <sourceCommit>)` 를 출력한다(자기 번들 실행 시 안내 1줄 추가).
  - **사후 `doctor` 일관 검증:** 변경 여부(`hasChanges`)와 무관하게 항상 `runDoctor({ fix: false })` 를 실행해 진단 문제를 stderr 로 출력한다. 오류가 없으면 `0`(`doctor-git-hooks` 경고만 있는 경우 포함), 오류가 있으면 `1` 로 끝나므로 1차 실행과 2차 재실행의 진단 결과와 종료 코드가 항상 일치한다.
  - 작업 트리가 dirty 여도 차단하지 않으며, 프로젝트 소유 파일(`config.json`, `AGENTS.md`, `CLAUDE.md`, 에이전트 훅 설정, `lefthook.yml`, `.github/**`, `.gitattributes`, `.gitignore`, 문서·정책·변경·용어집·코드)은 변경하지 않는다.
- **범위 경계:** 현재 실행 중인 번들의 `harnessOwnedFiles()` 에 대한 추가·덮어쓰기(및 `dh.mjs`·`.claude/skills/dh-*`·`manifest.json` 동기화)만 수행하며, 과거 버전에서 폐지된 구 하네스 소유 파일은 자동으로 삭제하지 않는다.
