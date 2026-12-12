---
name: dh-change
description: 요청을 작은 변경으로 나누고 변경 폴더, 제안서, 할 일, 정책 초안과 미결 질문을 만든다. 필요한 영역이 없으면 사람에게 묻고 추가하며(초기 빈 영역 상태의 새 정책 요청만 예외로 추천 영역 초안을 먼저 만들고 확인), 기존 시행 정책과 부딪히면 대체 초안을 만든다. 새 작업을 시작할 때 쓴다.
---

# dh-change

새 요청을 작은 변경 단위로 나누고 변경 폴더, 제안서, 할 일, 정책 초안과 미결 질문을 작성한다.

## 실행 순서

1. **변경을 작게 나누고 열린 변경 확인하기**
   - 병합 게이트 규칙(`open-change-on-merge`) 때문에 열린 변경 폴더가 남으면 기본 브랜치에 병합할 수 없다. 요청을 한 PR 안에서 구현·검사·닫기까지 끝낼 수 있는 작은 변경 단위로 나눈다.
   - `node tooling/doc-harness/dh.mjs change status` 로 현재 열린 변경이 있는지 확인한다(특정 변경 상세는 `node tooling/doc-harness/dh.mjs change status <id>`).
2. **변경 폴더 열기**
   - `node tooling/doc-harness/dh.mjs change new <slug> --title "<제목>"` 으로 `docs/changes/YYYY-MM-DD-<slug>/` 폴더를 만든다.
   - `<slug>` 는 소문자 kebab-case 를 쓴다. `--title` 은 한 줄 문자열이어야 하며 앞뒤 공백, 제어 문자, `[`, `]`, `|`, `\`, `<`, 백틱, `{{`, `}}`, `<!--`, `-->`, `TODO`, `TBD` 및 잘못된 `policy:` 참조를 쓸 수 없다.
3. **제안서와 할 일 작성**
   - `docs/changes/<id>/proposal.md` 의 세 절(`## 배경`, `## 변경 내용`, `## 범위 밖`)을 채운다. 범위 밖 항목이 없으면 `없음` 을 쓰고 자리표시자(`{{...}}`)를 남기지 않는다.
   - `docs/changes/<id>/tasks.md` 에 이 변경의 체크리스트를 작성한다(자리표시자 금지).
4. **영역 확인과 추가**
   - `docs/policies/registry.json` 의 `domains` 에서 필요한 영역이 있는지 확인한다.
   - 필요한 영역이 없으면:
     - **예외(`docs/policies/registry.json` 의 `domains` 가 비어 있는 `{}` 초기 상태이고 요청이 새 정책 작성을 포함할 때만)**: 추천 영역으로 `node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name "<영역 이름>"` 을 먼저 실행한 뒤 아래 5~9단계로 이어가 정책 초안 본문(필수 5개 절·Markdown 부분집합), `docs/draft-policies/<folder>/questions/<name>.md`(영역 코드·폴더·이름 확인 질문과 정책 미결 질문을 함께 기재), `node tooling/doc-harness/dh.mjs check --fast` 통과 확인까지 마치고, 그다음 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다. 사람이 다른 영역을 택하면 미사용 초안은 `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"` 로 포기(`retired`·`dropped` 에 기록 남음)하고 새 영역·초안을 만들되, `docs/policies/registry.json`(보호 경로 `docs/policies/**`)의 미사용 영역 항목과 `docs/glossary/<folder>.md` 정리는 편집 가드가 막으므로 사람에게 직접 수정하거나 `DH_ALLOW_PROTECTED=1` 세션을 시작해 달라고 요청한다.
     - **이미 등록된 영역이 1개 이상 있거나 그 밖의 모든 경우**: 임의로 영역을 추가하지 않고 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받은 뒤 `node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name "<영역 이름>"` 을 실행한다.
   - `<CODE>` 는 대문자 2~8자(`TODO`·`TBD` 제외), `<folder>` 는 소문자 kebab-case(`questions`·`decisions`·`readme` 금지, 다른 영역과 중복 금지), `--name` 은 `--title` 과 같은 입력 제약을 따른다.
5. **정책 대상 판별과 초안 생성**
   - 코드와 테스트로 검증할 수 있는 규칙만 정책으로 둔다. 작업 절차나 운영 규약은 정책이 아니라 `docs/engineering/` 에 둔다.
   - `node tooling/doc-harness/dh.mjs policy new <DOMAIN> <name> --title "<제목>" --change <id>` 로 `docs/draft-policies/<folder>/` 아래 3파일(본문 `<name>.md`, `questions/<name>.md`, `decisions/<name>.md`)을 만든다.
   - `<name>` 은 소문자 kebab-case 이며 `readme` 와 소문자 키 모양(예: `greet-001`)은 쓸 수 없다. `--title` 은 앞뒤 공백, 제어 문자, `[`, `]`, `|`, `\`, `<`, 백틱, `{{`, `}}`, `<!--`, `-->`, `TODO`, `TBD` 및 잘못된 `policy:` 참조를 쓸 수 없다.
6. **정책 본문과 미결 질문 작성**
   - 본문(`docs/draft-policies/<folder>/<name>.md`)에는 필수 5개 절(`## 목적`, `## 적용 범위`, `## 규칙`, `## 근거`, `## 강제 수단`)을 이 순서로 한 번씩 쓴다. 추가 내용(개념 모델 등)은 `## 근거` 아래 `###` 하위 제목으로만 쓰고 다른 `## ` 절은 쓰지 않는다.
   - `## 규칙` 은 번호를 붙여 코드·테스트로 확인할 수 있는 문장으로 쓰고, 수치에는 단위를 붙인다. 코드 파일 이름이나 식별자 대신 `docs/glossary/` 용어집의 용어와 개념을 쓴다.
   - `## 강제 수단` 에는 수단 종류(린트, 단위 테스트, 통합 테스트, 런타임 검사, 리뷰 등)와 검사 명령만 쓰고 코드·테스트 파일 이름은 쓰지 않는다.
   - 미결 질문과 결정 기록은 본문에 섞어 쓰지 않고 별도 파일에 둔다. 본문 작성 시 아래 **정책 본문 Markdown 부분집합 규칙** 6항목을 반드시 지킨다.
   - 미결 질문 파일(`docs/draft-policies/<folder>/questions/<name>.md`)은 사람이 결정해야 할 사항이 있으면 `번호 | 질문 | 선택지 | 추천` 4열 표(4칸 모두 비어 있지 않음)로 적고, 질문이 없으면 표 대신 `없음` 한 줄만 쓴다.
7. **기존 `시행` 정책과 충돌 시 처리**
   - 요청이 기존 `시행` 정책의 규칙(뜻)을 바꾸거나 충돌하면 임의로 진행하지 않고 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
   - 규칙의 뜻이 바뀌면 새 키로 대체 정책 초안을 만들고 `node tooling/doc-harness/dh.mjs change retire <id> <OLD_KEY> --superseded-by <NEW_KEY>` 로 등록한다.
   - 대체 정책 없이 기존 `시행` 정책을 없애기만 할 때는 `node tooling/doc-harness/dh.mjs change retire <id> <OLD_KEY>` 로 등록한다.
   - 규칙의 뜻이 바뀌지 않는 오탈자 수정이나 문장 손질은 대체 초안을 만들지 않고, 사람이 수정한 뒤 `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"` 로 결정 기록과 규칙 절 해시를 갱신한다.
8. **정책에 붙지 않는 결정 기록**
   - 정책 초안에 속하지 않지만 이 변경에서 내린 결정은 `docs/changes/<id>/decisions.md` 에 기록한다.
   - 기록할 결정이 없으면 `없음` 한 줄만 두고, 있으면 `없음` 대신 `날짜 | 결정 | 결정자 | 근거` 4열 표(날짜 `YYYY-MM-DD`, 결정자는 사람 이름만)로 적는다.
9. **초안 단계 검사 확인**
   - 작성을 마치면 `node tooling/doc-harness/dh.mjs check --fast` 를 실행해 초안 단계 검사가 통과하는지 확인한다.
   - 4단계 예외(`domains` 가 `{}` 인 초기 상태)로 추천 영역·초안을 먼저 만들었거나 미결 질문이 남아 있으면 `node tooling/doc-harness/dh.mjs check --fast` 통과를 확인한 뒤 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

## 정책 본문 Markdown 부분집합 규칙

`승인`·`시행` 정책 본문은 검사기, `rulesHash`, 렌더러가 같게 읽도록 다음 6항목의 부분집합으로만 작성한다(어기면 `policy-body-ambiguous` 로 승인과 검사가 막힌다).

1. **제목**: 0열 ATX 제목(`#`~`######` + 공백 + 이름)만 사용한다. 필수 5개 외 `## ` 절, setext 밑줄(문단 바로 아래 `===`·`---`), 들여 쓴 제목, 목록·인용 안의 제목, 이름 없는 제목을 쓰지 않는다. 구분선 `---` 은 위에 빈 줄을 둔다.
2. **펜스**: 줄 머리에서 열고 여는 줄과 같은 들여쓰기로 닫는다. 들여 연 펜스 안에서는 여는 줄보다 덜 들여쓴 비어 있지 않은 줄로 펜스가 조기 종료되지 않게 한다. 목록·인용 표시 뒤나 문단 바로 아래 4칸 이상 들여쓰기 펜스, GFM 표 구분 행 바로 위의 `|` 포함 펜스를 쓰지 않는다. 백틱 펜스의 정보 문자열에 백틱·U+2028·U+2029 를 쓰지 않는다.
3. **주석**: 0~3칸 들여 줄 머리에서 여는 줄 전체 주석만 허용한다(닫는 `-->` 뒤 텍스트 금지). 문장 중간 주석, 주석 안 `--!>`, 닫히지 않은 `<!--`, 4칸 이상 들여쓰기 코드 줄의 주석, 들여 연 주석의 빈 줄 넘김, GFM 표 구분 행 바로 위의 `|` 포함 줄 머리 주석을 쓰지 않는다.
4. **코드 스팬**: 같은 줄에서 닫는다. 링크 주소·제목 안에 백틱을 쓰지 않는다. 표 행의 코드 스팬 안에서는 이스케이프하지 않은 `|` 를 쓰지 않고 `\|` 로 이스케이프한다.
5. **`<` (원시 꺾쇠와 HTML)**: 코드 밖에서 원시 `<` 를 쓰지 않는다(HTML 태그·블록, `<…>` 링크 주소, 비교 기호 `a < b`, `<이름>` 모두 금지). 안전한 자동 링크(`<https://…>`, `<a@b.c>`)만 예외다. `<` 를 글자로 쓰려면 코드 스팬에 넣거나 `\<`, `&lt;` 를 사용한다.
6. **링크**: 인라인 링크(`[글](주소)`)만 사용한다. 링크 참조 정의(`[이름]: 주소`)와 각주 정의(`[^1]: …`)를 쓰지 않는다. 링크 주소 안 `\` 뒤 줄바꿈·탭 및 중첩 `](` 를 쓰지 않는다.

## 호출할 CLI 명령

```sh
# 열린 변경 목록·상세 확인
node tooling/doc-harness/dh.mjs change status
node tooling/doc-harness/dh.mjs change status <id>

# 변경 폴더 열기
node tooling/doc-harness/dh.mjs change new <slug> --title "<제목>"

# 새 영역 추가 (원칙적으로 사람 확인 후 실행; domains 가 {} 인 초기 새 정책 요청만 예외로 먼저 실행 후 확인)
node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name "<영역 이름>"

# 정책 초안 3파일 생성
node tooling/doc-harness/dh.mjs policy new <DOMAIN> <name> --title "<제목>" --change <id>

# 미사용 초안 포기 (초기 빈 domains 예외에서 사람이 다른 영역을 택했을 때)
node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"

# 기존 시행 정책 대체 또는 은퇴 등록
node tooling/doc-harness/dh.mjs change retire <id> <OLD_KEY> --superseded-by <NEW_KEY>
node tooling/doc-harness/dh.mjs change retire <id> <OLD_KEY>

# 뜻이 바뀌지 않는 승인·시행 정책 문장 손질 (대체 초안 대신 사용)
node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"

# 초안 단계 빠른 검사
node tooling/doc-harness/dh.mjs check --fast
```

## 멈추고 사람에게 물어야 하는 조건

다음 상황에서는 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

- 요청 범위가 커서 여러 작은 변경으로 나눌 기준을 정해야 하거나 작업 범위를 넓히고 줄여야 할 때
- 필요한 영역이 `docs/policies/registry.json` 에 없어 새 영역 코드·폴더·이름을 확인받아야 할 때(이미 등록된 영역이 1개 이상이면 영역 추가 전에 바로 멈추고 묻는다. `domains` 가 `{}` 인 초기 상태의 새 정책 요청에 한해 4~9단계로 초안 본문·`questions/<name>.md`·`node tooling/doc-harness/dh.mjs check --fast` 를 마친 뒤 영역 확인과 정책 미결 질문을 함께 묻는다)
- 기존 `시행` 정책의 규칙을 바꾸거나 대체·은퇴해야 할 때(뜻이 바뀌는 대체인지 문장 손질인지 포함)
- 정책 본문을 채우려는데 동작·사양, 수치·한도, 데이터 형식, 외부 계약, 의존성, 보안·비용·운영 영향 등 정책과 `docs/` 가 답하지 않는 결정이 있을 때(추측해 채우지 않고 미결 질문 파일에 적는다)

## 완료 기준

- 열린 변경 폴더(`docs/changes/<id>/`)에 `change.json`, `proposal.md`, `tasks.md`, `decisions.md` 가 모두 채워져 있고 자리표시자(`{{...}}`)가 남아 있지 않다.
- 필요한 정책 초안 3파일이 `docs/draft-policies/<folder>/` 에 생성되어 필수 5개 절과 Markdown 부분집합 규칙을 지키고 있으며, 미결 질문 파일이 `없음` 또는 4열 질문 표로 정리되어 있다.
- 기존 `시행` 정책과 충돌하는 항목이 있으면 `change.json` 의 `retires` 에 대체 키 또는 은퇴가 등록되어 있다.
- `node tooling/doc-harness/dh.mjs check --fast` 가 종료 코드 0 으로 통과한다.
