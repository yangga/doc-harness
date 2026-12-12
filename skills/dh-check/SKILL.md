---
name: dh-check
description: 하네스 검사와 진단을 돌리고 규칙 ID 별로 원인을 고친다. 키 충돌은 키를 바꿔 푼다. 규칙이나 설정을 약화하지 않고, 보호 경로가 막으면 사람에게 요청한다. 구현과 문서 동기화를 마친 뒤, 또는 검사가 실패했을 때 쓴다.
---

# dh-check

하네스 검사(`check`), 진단(`doctor`), 자가 검증(`selftest`)을 실행해 실패한 규칙 ID 마다 원인을 고치고 모두 통과할 때까지 반복한다. 규칙·테스트·설정은 약화하지 않으며 보호 경로가 막으면 우회하지 않고 사람에게 요청한다.

## 실행 순서

1. **검사와 진단 실행**
   - 작업 중 빠른 확인은 `node tooling/doc-harness/dh.mjs check --fast`(핵심 검사 63개 + `config.checks` 중 `fast: true` 항목)를 실행한다.
   - 구현과 문서 동기화를 마친 뒤에는 `node tooling/doc-harness/dh.mjs check`(핵심 검사 63개 → `doctor` → `selftest` → `config.checks` 전부)를 실행한다.
   - 변경을 닫은 뒤 병합 전에는 `node tooling/doc-harness/dh.mjs check --fast --gate merge` 로 병합 게이트(`open-change-on-merge` 포함)까지 확인한다.
   - 환경·설치 상태만 따로 볼 때는 `node tooling/doc-harness/dh.mjs doctor`, git 훅 경고까지 실패로 보려면 `node tooling/doc-harness/dh.mjs doctor --strict`, 하네스 소유 파일을 내장본으로 되돌릴 때는 사람 확인 뒤 `node tooling/doc-harness/dh.mjs doctor --fix` 를 실행한다.
   - 자가 검증만 따로 돌릴 때는 `node tooling/doc-harness/dh.mjs selftest`, 전체 70개 ID(검사 규칙 63개 + `doctor` 항목 7개)와 요약을 보려면 `node tooling/doc-harness/dh.mjs rules` 를 실행한다.
2. **실패 출력 해석과 우선순위 정리**
   - 문제 줄은 `파일:줄 규칙ID 메시지` 형식으로 stderr 에 출력된다(종료 코드 0 통과, 1 위반·거부, 2 사용법·내부 오류).
   - `config-invalid` 나 `registry-invalid` 가 나면 다른 규칙이 건너뛰어지거나 연쇄 실패하므로 먼저 고친다.
   - 아래 **규칙 ID 별 고치는 법** 표를 보고 규칙 ID 마다 원인을 고친다.
3. **특수 충돌 해소**
   - 병렬 브랜치가 같은 정책 키를 발급받아 `registry-invalid`(충돌 표식)나 `duplicate-key` 가 나면 아래 **병렬 브랜치 키 충돌 해소 절차**에 따라 `node tooling/doc-harness/dh.mjs policy rekey` 로 푼다.
   - `node tooling/doc-harness/dh.mjs change close <id>` 에서 승격 대상 경로가 이미 차 있어 거부되면 아래 **승격 경로 충돌 시 파일 이름 변경 절차**를 따른다.
4. **규칙·설정 약화 금지 및 보호 경로 차단 대응**
   - `--no-verify` 를 쓰지 않고, 검사를 통과시키려고 테스트·규칙·`tooling/doc-harness/config.json` 설정을 약화하지 않는다.
   - 보호 경로 수정이 필요하거나 편집 가드가 차단하면 셸로 우회하지 않고 아래 절차에 따라 사람에게 요청한다.
5. **통과할 때까지 재실행**
   - 수정할 때마다 `node tooling/doc-harness/dh.mjs check --fast` 로 빠르게 확인하고, 마지막에는 `node tooling/doc-harness/dh.mjs check` 가 종료 코드 0 으로 통과할 때까지 반복한다.

## 규칙 ID 별 고치는 법

핵심 검사 규칙 63개와 `doctor` 항목 7개(총 70개 ID)별 조치 방법이다.

### 정책 규칙 (28개)

| 규칙 ID | 고치는 법 |
| --- | --- |
| `registry-invalid` | `docs/policies/registry.json` 의 JSON 문법 오류, git 충돌 표식, 잘못된 필드 형(`status`·`was`·`title`·`rulesHash`·`date`·`change`)을 고친다. 병렬 브랜치 충돌이면 아래 키 충돌 해소 절차를 따른다(보호 경로 차단 시 사람에게 요청). |
| `domain-format` | `docs/policies/registry.json` 의 `domains.<CODE>` 코드를 대문자 2~8자(`TODO`·`TBD` 제외)로, 값을 비어 있지 않은 `name` 과 소문자 kebab-case `folder`(`questions`·`decisions`·`readme` 제외) 객체로 고친다. |
| `duplicate-key` | `policies` 배열의 중복 키를 제거한다. 병렬 브랜치 키 충돌이면 기준 브랜치 병합을 중단하고 아래 **병렬 브랜치 키 충돌 해소 절차**에 따라 `node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>` 로 자기 브랜치 키를 바꾼다. |
| `key-format` | `policies[].key`, `retired[].key`, `retired[].supersededBy`(`null` 제외)를 `<영역 대문자 2~8자>-<숫자 3자리>`(예: `GREET-001`) 형식으로 고친다. |
| `unknown-domain` | 오타인 영역 코드를 바로잡거나, 새 영역이 필요하면 사람에게 확인을 받은 뒤 `node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name "<영역 이름>"` 으로 등록한다. |
| `path-format` | `policies[].path` 를 `docs/policies/<영역 폴더>/<kebab-case>.md` 또는 `docs/draft-policies/<영역 폴더>/<kebab-case>.md` 형식으로 고친다(폴더 `questions`·`decisions` 금지, 소문자 키 모양 파일 이름 금지). |
| `domain-folder` | 정책 3파일을 `domains.<CODE>.folder` 폴더로 옮기고 `path` 를 맞춘다. 두 영역이 같은 `folder` 를 선언했다면 영역마다 서로 다른 폴더를 쓰도록 고친다. |
| `duplicate-path` | 같은 `path` 를 가리키는 두 정책 중 하나의 3파일 이름, `registry.json` 의 `path`, 상호 링크를 다른 소문자 kebab-case 이름으로 바꾼다. |
| `missing-file` | 빠진 본문·`questions/<이름>.md`·`decisions/<이름>.md` 파일을 `docs/policies/_template/` 형식에 맞춰 복구하거나, 포기할 초안이면 `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"` 로 정리한다. |
| `unregistered-file` | 정책 루트(`docs/policies/`, `docs/draft-policies/`)의 미등록 `.md` 파일이 불필요하면 삭제한다. 새 정책이라면 대상 경로 충돌을 피하기 위해 먼저 미등록 파일 내용을 별도로 옮겨 둔 뒤 기존 파일을 삭제하고 `node tooling/doc-harness/dh.mjs policy new <DOMAIN> <name> --title "<제목>" --change <id>` 로 정식 생성해 내용을 반영한다(`README.md`, `docs/policies/_template/**` 는 예외). |
| `title-mismatch` | 정책 3파일의 첫 `# ` 제목을 `registry.json` 의 `key`·`title` 에 맞춰 본문 `# <KEY>. <제목>`, 질문 `# <KEY> 미결 질문`, 결정 `# <KEY> 결정 기록` 으로 고친다. |
| `missing-meta` | 본문 제목 아래에 `- 키:`, `- 상태:`, `- 영역:`, `- 미결 질문:`, `- 결정 기록:`(`시행` 정책은 `- 승인일: YYYY-MM-DD` 포함) 줄을 채우고, 질문·결정 파일에는 `- 정책:` 줄을 채운다. |
| `meta-mismatch` | 본문과 질문·결정 파일의 메타 줄 값을 `docs/policies/registry.json` 및 파일 경로에서 계산한 기대값과 일치시킨다. |
| `effective-date` | `시행` 정책 본문에 `- 시행일: YYYY-MM-DD` 메타 줄을 넣는다(정상 절차에서는 `node tooling/doc-harness/dh.mjs change close <id>` 가 자동 기록한다). |
| `missing-section` | `승인`·`시행` 정책 본문에 빠진 필수 절(`## 목적`, `## 적용 범위`, `## 규칙`, `## 근거`, `## 강제 수단`)을 추가한다. |
| `empty-section` | 비어 있는 필수 절에 주석 외의 실제 내용을 채운다. |
| `section-order` | 필수 5개 절을 `목적 → 적용 범위 → 규칙 → 근거 → 강제 수단` 순서로 한 번씩만 두고, 그 밖의 `## ` 절은 제거하거나 `## 근거` 아래 `###` 하위 제목으로 옮긴다. |
| `separated-section` | 정책 본문에 섞인 `미결 질문`·`결정 기록` 절이나 질문·결정 표를 각각 `questions/<이름>.md`, `decisions/<이름>.md` 로 옮긴다. |
| `placeholder-left` | `승인`·`시행` 정책 3파일에 남은 `{{`, `TODO`, `TBD` 를 제거한다. `승인` 정책은 실제 내용으로 채우거나 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 로 `초안` 으로 되돌린 뒤 미결 질문 파일로 옮기고, `시행` 정책은 사람 확인 뒤 뜻이 유지되는 문장 정리면 `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"`(보호 경로 차단 시 사람 요청), 규칙 뜻이 바뀌면 새 키 대체 초안으로 처리한다. |
| `questions-table` | 미결 질문 파일 본문을 `없음` 한 줄로 두거나, 열이 `번호 \| 질문 \| 선택지 \| 추천` 인 표(1행 이상, 표 뒤 다른 줄 없음)로 고친다. |
| `question-row-invalid` | 미결 질문 표의 모든 행에서 4칸(`번호`, `질문`, `선택지`, `추천`)이 빠짐없이 채워지도록 고친다. |
| `open-questions-in-active` | `시행` 정책에는 `node tooling/doc-harness/dh.mjs policy decide` 가 거부되고 `docs/policies/**` 는 보호 경로라 편집 가드가 차단한다. 규칙 뜻 변경이 필요하면 새 키 대체 초안을 만들고, 기존 `시행` 정책 파일 복구(사람 결정 기록 추가 및 질문 파일 `없음` 복구)가 필요하면 사람에게 직접 수정하거나 `DH_ALLOW_PROTECTED=1` 로 처리해 달라고 요청한다. |
| `decision-table` | 결정 기록 파일 본문을 열이 `날짜 \| 결정 \| 결정자 \| 근거` 인 표(표 뒤 다른 줄 없음)로 고친다. |
| `decision-row-invalid` | 결정 기록 표의 모든 행을 `YYYY-MM-DD` 날짜와 비어 있지 않은 `결정`, `결정자`, `근거` 4칸으로 고친다. |
| `decider-is-agent` | 결정자 칸에 적힌 에이전트 이름을 지우고, 실제로 사람에게 답을 받아 사람 이름으로 다시 기록한다. |
| `no-decision-in-active` | `시행` 정책의 결정 기록 표에 형식이 맞고 결정자가 사람인 결정 행을 1행 이상 남긴다(사람에게 확인 필요). |
| `malformed-reference` | `policy:` 뒤 값을 `<영역 대문자 2~8자>-<숫자 3자리>` 형식의 실제 키로 고치거나, 설명용 예시라면 백틱 코드 스팬이나 코드 블록으로 감싼다. |
| `unknown-reference` | `docs/policies/registry.json` 에 등록된 정책 키로 고치거나, 오타·잘못된 `policy:KEY` 참조를 제거한다. |

### 수명 주기 규칙 (15개)

| 규칙 ID | 고치는 법 |
| --- | --- |
| `status-location` | `시행` 정책 3파일은 `docs/policies/` 아래에, `초안`·`승인` 정책 3파일은 `docs/draft-policies/` 아래에 두고 `path` 를 맞춘다(상태 전이는 `node tooling/doc-harness/dh.mjs policy approve <KEY>`, `node tooling/doc-harness/dh.mjs policy reopen <KEY>`, `node tooling/doc-harness/dh.mjs change close <id>` CLI 를 사용한다). |
| `draft-without-change` | `초안`·`승인` 정책은 먼저 `docs/policies/registry.json` 의 `change` 를 실제 열린 변경 폴더(`docs/changes/<id>/`)로 맞춘다(보호 경로 차단 시 사람 요청). 포기할 초안이라면 이처럼 `change` 를 열린 변경 폴더에 연결한 뒤에 `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"` 를 실행하고, `시행` 정책에서는 `change` 필드를 제거한다. |
| `approved-incomplete` | 미결 질문(`없음`), 사람 결정 행, `- 승인일:`, `rulesHash` 중 빠진 항목을 채운다. 필요하면 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 로 되돌린 뒤 조건을 채우고 `node tooling/doc-harness/dh.mjs policy approve <KEY>` 를 다시 실행한다. |
| `policy-body-changed` | `승인`·`시행` 정책의 `## 규칙` 절이 `rulesHash` 와 다르다. 뜻이 같은 문장 손질이면 사람 확인 뒤 `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"`, 승인 취소 후 수정이면 `node tooling/doc-harness/dh.mjs policy reopen <KEY>`, 규칙 뜻 변경이면 원복 후 새 키로 대체 초안을 만든다. `시행` 정책에 `rulesHash` 가 없으면 사람 확인 뒤 복구한다. |
| `policy-body-ambiguous` | `승인`·`시행` 정책 본문의 해당 줄을 Markdown 부분집합 규칙(0열 ATX 제목, 줄 머리·같은 들여쓰기 펜스, 0~3칸 줄 머리 줄 전체 주석, 한 줄 코드 스팬 및 표 안 `\|` 이스케이프, 코드 밖 원시 `<` 금지 및 `\<`/`&lt;`·코드 스팬 사용, 인라인 링크만 사용)에 맞게 고친다([dh-change](../dh-change/SKILL.md) 참고). |
| `enforced-without-code-ref` | `시행` 정책을 구현하는 코드 파일에 `policy:KEY` 참조 주석을 달거나, 은퇴할 정책이면 `node tooling/doc-harness/dh.mjs change retire <id> <KEY>` 로 열린 변경의 `retires` 에 등록한다. |
| `enforced-without-test-ref` | `시행` 정책을 검증하는 테스트 파일(`config.testGlobs` 일치)에 `policy:KEY` 참조 주석을 달거나, 은퇴할 정책이면 열린 변경의 `retires` 에 등록한다. |
| `draft-reference` | `docs/` 밖 파일이 `초안` 정책을 참조하고 있다. 사람 결정을 받아 `node tooling/doc-harness/dh.mjs policy approve <KEY>` 로 승인하거나, 아직 구현 전이라면 코드·테스트의 참조를 제거한다. |
| `retired-reference` | 은퇴한 정책 키의 참조를 제거하거나, 대체 키(`supersededBy`)가 있으면 새 키 `policy:NEW` 로 바꾼다. |
| `retired-key-reused` | `policies` 와 `retired` 양쪽에 있는 키는 재사용할 수 없다. 현재 브랜치에서 새로 은퇴한 키(기준 registry `retired` 에 없는 키)를 쓰는 새 `초안`·`승인` 정책이면 아래 **병렬 브랜치 키 충돌 해소 절차**에 따라 `node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>` 로 새 키를 발급받는다. 기준 registry(`merge-base`)의 `retired` 에 이미 있는 키는 `node tooling/doc-harness/dh.mjs policy rekey` 가 종료 코드 1로 거부되므로 `retired` 항목을 보존한 채 `node tooling/doc-harness/dh.mjs policy new <DOMAIN> <name> --title "<제목>" --change <id>` 로 새 키 초안을 만들어 내용을 이관하고, 중복 등록된 `policies` 항목과 구 3파일을 정리한다(보호 경로 수정 시 사람 요청). |
| `registry-key-dropped` | 기준 브랜치 registry 에 있던 키가 사라졌다. 지워진 키를 `policies` 또는 `retired` 로 복원한다(포기는 `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"`, 시행 정책 은퇴는 `node tooling/doc-harness/dh.mjs change retire <id> <KEY>` + `node tooling/doc-harness/dh.mjs change close <id>` 로 `retired` 에 남긴다). |
| `retired-missing` | `change.json` 의 `result.retired` 또는 `dropped` 에 적힌 키가 `registry.json` 의 `retired` 에 없다. 빠진 은퇴 항목을 `registry.json` 의 `retired` 에 복구한다. |
| `retires-invalid` | 열린 변경 `change.json` 의 `retires` 항목에서 `key` 가 실제 `시행` 정책인지, `supersededBy` 가 자기 자신이 아닌 이 변경의 `초안`·`승인` 정책 또는 기존 `시행` 정책인지 확인해 고친다. |
| `change-invalid` | 변경 폴더 이름을 `YYYY-MM-DD-<slug>`(소문자 kebab-case)로 맞추고, `change.json` 의 6개 필드 순서·형식(`id`, `title`, `createdAt`, `retires`, `dropped`, `result`; 열린 변경은 `result: null`, 보관된 변경은 `result` 필수), 4파일 존재, `decisions.md` 형식(`없음` 또는 사람 결정자 4열 표)을 고친다. |
| `open-change-on-merge` | 병합 게이트 모드에서 열린 변경 폴더가 남아 있다. [dh-close](../dh-close/SKILL.md) 절차에 따라 `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 확인 뒤 `node tooling/doc-harness/dh.mjs change close <id>` 로 닫는다. |

### 용어집 규칙 (14개)

| 규칙 ID | 고치는 법 |
| --- | --- |
| `glossary-file-name` | `docs/glossary/` 아래 용어집 파일 이름(`.md` 앞)을 소문자 kebab-case 로 바꾼다. |
| `glossary-domain` | 용어집 파일의 `- 영역: <CODE> (<영역 이름>)` 줄을 `docs/policies/registry.json` 의 `domains` 값과 정확히 일치시킨다. |
| `glossary-title` | 용어집 파일의 첫 `# ` 제목을 `# 용어집: <영역 이름>` 으로 고친다. |
| `glossary-table` | 열이 `용어 \| 코드 \| 정의 \| 쓰지 않는 말` 인 표 하나만 두고, 표 뒤에 따로 나온 용어 행을 표 안으로 합치거나 제거한다. |
| `glossary-row-invalid` | 용어 표의 모든 행이 4칸 모두 비어 있지 않도록 채운다(코드나 쓰지 않는 말이 없으면 `없음` 입력). |
| `glossary-code-format` | 코드 칸을 `없음` 또는 백틱으로 감싼 값을 쉼표로 이은 목록(예: `` `Order`, `Order.total` ``)으로 고친다. |
| `glossary-domain-folder` | 용어집 파일 이름을 해당 영역의 `domains.<CODE>.folder` 에 맞춰 `docs/glossary/<folder>.md` 로 바꾼다. |
| `glossary-domain-duplicate` | 한 영역에 용어집 파일이 둘 이상이므로 내용을 하나로 합치고 중복 파일을 삭제한다. |
| `glossary-domain-missing` | `registry.json` 의 영역에 대응하는 `docs/glossary/<folder>.md` 용어집 파일을 만든다. |
| `duplicate-term` | 둘 이상의 용어 행에 중복 정의된 용어를 한 곳으로 정리한다(기존 용어 변경·삭제는 사람에게 확인). |
| `duplicate-code` | 같은 코드 값이 여러 용어에 쓰였으므로 정확한 한 용어에만 남긴다. |
| `stale-code` | 코드 칸의 식별자가 테스트가 아닌 코드 파일 어디에도 없다. 바뀐 실제 식별자로 갱신하거나 더 이상 쓰지 않으면 코드 칸에서 제거한다(기존 용어 변경·삭제는 사람에게 확인). |
| `avoid-is-term` | `쓰지 않는 말` 칸의 단어가 정식 `용어` 로도 정의되어 있다. 사람에게 확인해 정식 용어와 쓰지 않는 말 중 유지할 쪽을 정리한다. |
| `avoided-word` | 문서 문장에 용어집의 `쓰지 않는 말` 이 쓰였다. 해당 용어집이 지정한 정식 `용어` 로 고친다(코드 식별자·원문 인용이면 코드 스팬으로 감싼다). |

### 그 밖 규칙 (6개)

| 규칙 ID | 고치는 법 |
| --- | --- |
| `broken-link` | 깨진 Markdown 상대 링크의 경로 오타를 고치거나 이동·삭제된 대상 파일에 맞게 수정한다. |
| `broken-anchor` | Markdown 링크의 `#앵커` 를 대상 문서의 실제 제목 앵커(소문자, 구두점 제거, 공백은 `-`)와 일치시킨다. |
| `skill-invalid` | `.agents/skills/<이름>/SKILL.md` 의 한 줄짜리 YAML frontmatter 를 복구하고 `name`(디렉터리 이름과 일치, 1~64자 소문자·숫자·단일 하이픈)과 `description`(1~1024자)을 맞춘다. 하네스 기본 스킬이면 사람 확인 뒤 `node tooling/doc-harness/dh.mjs doctor --fix` 로 복원한다. |
| `skill-unknown-command` | 스킬 본문에서 `node tooling/doc-harness/dh.mjs` 뒤에 적은 명령을 실제 CLI 가 지원하는 명령으로 고친다. 하네스 기본 스킬이면 사람 확인 뒤 `node tooling/doc-harness/dh.mjs doctor --fix` 로 복원한다. |
| `config-invalid` | `tooling/doc-harness/config.json` 의 JSON 문법, `schema: 1`, 허용 키·형식, 코드 확장자를 포함한 비어 있지 않은 `referenceExtensions`, 유효한 브랜치 이름 `baseRef`(`origin/`·`refs/`·`HEAD` 금지), 코드를 테스트로 오분류하지 않는 `testGlobs` 를 바로잡는다(보호 경로 차단 시 사람에게 요청). |
| `base-ref-missing` | `.github/workflows/check.yml` 의 checkout 단계에 `fetch-depth: 0` 이 있는지, `tooling/doc-harness/config.json` 의 `baseRef` 가 실제 기준 브랜치 이름과 일치하는지 확인해 고친다(보호 경로 차단 시 사람에게 요청). |

### `doctor` 항목 (7개)

| 규칙 ID | 고치는 법 |
| --- | --- |
| `doctor-node-version` | 실행 환경의 Node.js 버전을 22 이상으로 전환한 뒤 다시 실행한다. |
| `doctor-harness-file-changed` | 하네스 소유 파일(`.agents/skills/dh-*/**`, `docs/policies/_template/**`, `tooling/doc-harness/dh.mjs`)이나 `tooling/doc-harness/manifest.json` 이 내장본·실행 번들과 다르다. 사람 확인 뒤 `node tooling/doc-harness/dh.mjs doctor --fix` 로 되돌린다. |
| `doctor-harness-file-missing` | 빠졌거나 경로 대소문자가 다른 하네스 소유 파일을 사람 확인 뒤 `node tooling/doc-harness/dh.mjs doctor --fix` 로 복구한다. |
| `doctor-adapter-missing` | 누락되었거나 필수 내용이 빠진 프로젝트 소유 파일(`AGENTS.md` 의 필수 절과 고정 문서 지도 링크 5개, `CLAUDE.md` 앞머리 평문 영역의 `@AGENTS.md` 줄과 Claude 전용 질문 안내 줄, 에이전트 훅 설정 파일 `.claude/settings.json`·`.codex/hooks.json`·`.gemini/settings.json` 의 필수 훅 항목과 `context.fileName`·`hooksConfig`, `lefthook.yml`, `.github/workflows/check.yml` 의 `check`·`gate` job, `tooling/doc-harness/config.json`)을 복구한다. 보호 경로이므로 편집 가드가 막으면 사람에게 요청한다. |
| `doctor-claude-skill-link` | `.claude/skills/dh-*` 의 상대 심볼릭 링크 또는 내장본 복사본이 없거나 다르다. 사람 확인 뒤 `node tooling/doc-harness/dh.mjs doctor --fix` 로 다시 만든다. |
| `doctor-agents-size` | `AGENTS.md` 크기가 32 KiB(32768 바이트)를 넘는다. 상세 규칙을 `docs/engineering/` 등 하위 문서로 옮겨 가볍게 줄인다(보호 경로이므로 사람에게 요청). |
| `doctor-git-hooks` | `lefthook` 이 설치되지 않았거나 git 훅(`pre-commit`·`pre-push`)이 걸려 있지 않은 경고다(`node tooling/doc-harness/dh.mjs doctor --strict` 에서는 실패). 사람이 `lefthook` 을 설치하고 `lefthook install` 을 실행하도록 안내한다. |

## 병렬 브랜치 키 충돌 해소 절차

다른 브랜치와 같은 정책 키를 발급받아 기준 브랜치를 병합할 때 `registry-invalid`(git 충돌 표식) 또는 `duplicate-key` 가 발생하면 다음 순서로 푼다.

1. 기준 브랜치 병합을 중단하고 자기 브랜치 상태로 되돌린다.
2. 자기 브랜치에서 `node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>` 를 실행한다.
   - 대상은 해당 변경에 속한 `초안`·`승인` 정책만 가능하다(`시행` 정책, 기준 registry 에 이미 있는 키, 얕은 클론, 기준 ref 부재·`merge-base` 부재 시 거부된다).
   - `<NEW>` 를 생략하면 다음 번호를 자동으로 부여한다.
   - 이 명령은 `docs/policies/registry.json`, 정책 3파일의 제목·메타, `docs/changes/<id>/change.json` 의 `retires[].supersededBy`, 기준 ref 대비 이 브랜치가 바꾼 파일 안의 `policy:OLD` 참조를 한꺼번에 치환하고, 편집으로 규칙 절이 실제로 바뀌었고 기존 해시가 편집 전 본문과 일치했던 정책의 `rulesHash` 만 다시 계산한다.
3. `node tooling/doc-harness/dh.mjs policy rekey` 결과를 자기 브랜치에 커밋한다(커밋하지 않으면 다음 단계의 기준 브랜치 병합이 미커밋 `docs/policies/registry.json` 때문에 거부된다).
4. 기준 브랜치를 다시 병합한다. 같은 영역의 인접 줄에서 `docs/policies/registry.json` 충돌이 나면 기존 키와 새 키 두 항목을 키 순으로 모두 유지한다(`docs/policies/registry.json` 은 보호 경로이므로 편집 가드가 막으면 진행을 멈추고 사람에게 요청한다).
5. 병합을 마친 뒤 `node tooling/doc-harness/dh.mjs check` 통과를 확인한다.

## 승격 경로 충돌 시 파일 이름 변경 절차

`node tooling/doc-harness/dh.mjs change close <id> --dry-run` 또는 `node tooling/doc-harness/dh.mjs change close <id>` 를 실행했을 때 `docs/policies/<folder>/<name>.md` 대상 경로(또는 `questions/`·`decisions/` 경로)가 이미 차 있어 거부되면(다른 변경이 같은 이름의 정책을 먼저 시행한 경우 등), `node tooling/doc-harness/dh.mjs policy rekey` 가 아니라 파일 이름을 바꿔야 한다(v1 에는 별도 이름 변경 명령이 없다).

1. 초안 정책 3파일(`docs/draft-policies/<folder>/<name>.md`, `questions/<name>.md`, `decisions/<name>.md`)의 이름을 새 소문자 kebab-case 이름(소문자 키 모양·`readme` 제외)으로 바꾼다.
2. `docs/policies/registry.json` 의 `path`, 정책 3파일 안의 상호 링크(`- 미결 질문:`, `- 결정 기록:`, `- 정책:`), 그리고 이 파일들을 가리키는 다른 문서의 상대 링크를 새 이름으로 고친다(`docs/policies/registry.json` 은 보호 경로이므로 편집 가드가 막으면 진행을 멈추고 사람에게 요청한다).
3. `node tooling/doc-harness/dh.mjs check --fast` 를 확인한 뒤 [dh-close](../dh-close/SKILL.md) 절차에 따라 `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 결과를 확인하고(삭제·은퇴 항목이 있으면 사람 확인 후) `node tooling/doc-harness/dh.mjs change close <id>` 로 변경을 닫는다.

## 규칙·설정 약화 금지 및 보호 경로 차단 대응

- `--no-verify` 를 쓰지 않는다.
- 검사를 통과시키려고 테스트·규칙·`tooling/doc-harness/config.json`(`testGlobs`, `referenceExtensions`, `protectedPaths`, `checks`, `baseRef`)을 약화하지 않는다.
- 기본 보호 경로(`tooling/doc-harness/**`, `.agents/skills/dh-*/**`, `.claude/**`, `.codex/**`, `.gemini/**`, `AGENTS.md`, `CLAUDE.md`, `lefthook.yml`, `.github/**`, `.gitattributes`, `docs/policies/**`)와 `config.protectedPaths` 수정이 필요하거나 편집 가드가 차단하면 셸로 우회해 덮어쓰지 않는다.
- 즉시 진행을 멈추고 수정이 필요한 파일과 이유, 권장 변경안을 제시해 사람에게 직접 수정하거나 `DH_ALLOW_PROTECTED=1` 로 세션을 시작해 달라고 요청한다.

## 호출할 CLI 명령

```sh
# 빠른 검사 / 전체 검사 / 병합 게이트 검사
node tooling/doc-harness/dh.mjs check --fast
node tooling/doc-harness/dh.mjs check
node tooling/doc-harness/dh.mjs check --fast --gate merge

# 설치 진단 / 하네스 소유 파일 복구 / 엄격 진단
node tooling/doc-harness/dh.mjs doctor
node tooling/doc-harness/dh.mjs doctor --fix
node tooling/doc-harness/dh.mjs doctor --strict

# 자가 검증 / 전체 70개 규칙·진단 ID 목록 조회
node tooling/doc-harness/dh.mjs selftest
node tooling/doc-harness/dh.mjs rules

# 병렬 브랜치 키 충돌 해소
node tooling/doc-harness/dh.mjs policy rekey <OLD> --change <id>
node tooling/doc-harness/dh.mjs policy rekey <OLD> <NEW> --change <id>

# 정책·영역·변경 수정에 쓰는 보조 명령
node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"
node tooling/doc-harness/dh.mjs policy reopen <KEY>
node tooling/doc-harness/dh.mjs policy approve <KEY>
node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"
node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name "<영역 이름>"
node tooling/doc-harness/dh.mjs change retire <id> <KEY>
node tooling/doc-harness/dh.mjs change close <id>
```

## 멈추고 사람에게 물어야 하는 조건

다음 상황에서는 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

- 보호 경로(`tooling/doc-harness/**`, `.agents/skills/dh-*/**`, `.claude/**`, `.codex/**`, `.gemini/**`, `AGENTS.md`, `CLAUDE.md`, `lefthook.yml`, `.github/**`, `.gitattributes`, `docs/policies/**` 및 `config.protectedPaths`) 수정이 필요하거나 편집 가드가 막을 때(사람이 직접 수정하거나 `DH_ALLOW_PROTECTED=1` 로 세션을 시작하도록 요청)
- `policy-body-changed` 나 정책 충돌에서 뜻이 같은 문장 손질(`node tooling/doc-harness/dh.mjs policy amend`)인지 규칙 뜻 변경(새 키 대체 초안)인지 판단이 필요할 때
- `decider-is-agent`, `no-decision-in-active`, `open-questions-in-active`, `approved-incomplete`, `unknown-domain`, `avoid-is-term` 등 사람의 결정이나 기존 용어 변경·삭제가 필요할 때
- `doctor-harness-file-changed`, `doctor-harness-file-missing`, `doctor-claude-skill-link` 복구를 위해 `node tooling/doc-harness/dh.mjs doctor --fix` 를 실행하거나, `doctor-git-hooks` 로 `lefthook install` 이 필요할 때
- `config-invalid`, `base-ref-missing`, `doctor-adapter-missing`, `doctor-agents-size` 로 설정·워크플로·어댑터 파일 수정이 필요할 때

## 완료 기준

- 실패했던 모든 규칙 ID 와 `doctor` 항목의 원인을 규칙·테스트·`tooling/doc-harness/config.json` 을 약화하지 않고 해소했다.
- `node tooling/doc-harness/dh.mjs check` 가 종료 코드 0 으로 통과한다(변경을 닫은 뒤 병합 전이라면 `node tooling/doc-harness/dh.mjs check --fast --gate merge` 도 통과한다).
- 보호 경로 수정이나 사람 결정이 필요한 항목이 있으면 셸로 우회하지 않고 진행을 멈춰 선택지와 추천을 제시했다.
