# 정책 문서

정책 문서는 코드와 테스트가 따르는 단일 기준(SSOT)이다. 정책은 코드와 테스트로 확인할 수 있는 규칙만 다룬다. 절차나 운영 규칙은 `docs/engineering/` 에 둔다.

정책 하나는 본문, 미결 질문(`questions/`), 결정 기록(`decisions/`) 세 파일로 이루며, 키와 파일의 대응은 [registry.json](registry.json) 이 관리한다. 모든 규칙은 `node tooling/doc-harness/dh.mjs check` 로 검사한다.

## 우선순위

- `시행` 정책은 코드, 다른 문서, 대화 중의 추정보다 우선한다.
- 코드나 다른 문서가 `시행` 정책과 다르면 임의로 어느 쪽을 고치지 않는다. 차이를 사람에게 알리고 어느 쪽을 따를지 묻는다.
- `초안` 정책은 아직 결정되지 않은 것이다. 코드는 `초안` 정책을 참조할 수 없다.
- 정책이 다루지 않는 결정은 아래 [의사결정 규칙](#의사결정-규칙)에 따라 사람에게 묻는다.

## 의사결정 규칙

- 작업을 시작하기 전에 [registry.json](registry.json) 에서 관련 정책을 찾아 읽는다.
- 정책과 `docs/` 가 답하지 않는 결정은 임의로 내리지 않는다. 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다. 답을 기다리는 동안 그 결정에 기대는 코드를 쓰지 않는다.
- 반드시 물어야 하는 것: 동작·사양, 수치·한도, 데이터 형식·스키마, 외부 계약, 의존성·라이브러리 선택, 보안·비용·운영에 영향을 주는 것, 되돌리기 어려운 것, 작업 범위를 넓히거나 줄이는 것, 새 영역 추가(단, [registry.json](registry.json) 의 `domains` 가 비어 있는 `{}` 초기 상태의 새 정책 요청에 한해 추천 영역으로 초안과 미결 질문을 먼저 만든 뒤 확인을 받으며, 사람이 다른 영역을 택하면 미사용 초안은 `node tooling/doc-harness/dh.mjs policy drop` 으로 포기하고 보호 경로인 `registry.json` 항목과 `docs/glossary/<folder>.md` 정리는 사람에게 요청한다), 기존 `시행` 정책의 변경·대체·은퇴.
- 묻지 않아도 되는 것: 기존 정책·문서·코드의 관례로 답이 정해지는 것, 바깥에 드러나지 않는 내부 구현 세부(지역 변수 이름, 내부 함수 분리 등). 판단이 서지 않으면 묻는다.
- 사람의 답은 `node tooling/doc-harness/dh.mjs policy decide` 로 결정 기록 파일에 날짜·결정·결정자(사람 이름)·근거와 함께 남긴다. 에이전트는 결정자가 될 수 없다.

## 수명 주기

정책의 상태는 `초안`, `승인`, `시행` 셋뿐이며 `폐기` 상태는 없다. 삭제된 정책은 [registry.json](registry.json) 의 `retired` 은퇴 목록에 기록하고, 은퇴한 키는 다시 쓰지 않는다.

```text
policy new ──▶ 초안 (docs/draft-policies/, 열린 변경에 소속)
초안 ── policy decide(반복) + policy approve ──▶ 승인 (같은 위치, 규칙 절 해시 기록)
승인 ── policy reopen ──▶ 초안 (구현 중 새 질문이 생겼을 때)
승인 ── change close (코드 참조 1곳 이상, 테스트 참조 1곳 이상) ──▶ 시행 (docs/policies/ 로 이동)
초안·자격 없는 승인 ── change close ──▶ 3파일 삭제, retired 에 기록
초안·승인 ── policy drop ──▶ 즉시 3파일 삭제, retired 에 기록
시행 ── change retire + change close ──▶ 3파일 삭제, retired 에 기록 (대체 키가 있으면 supersededBy 함께 기록)
```

- **승인과 되돌리기**: 미결 질문이 모두 풀려 `없음` 이 되고 사람 결정이 1건 이상이며 자리표시자·빈 절이 없으면 `node tooling/doc-harness/dh.mjs policy approve <KEY>` 로 `승인` 한다. 구현 중 새 질문이 생기면 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 로 `초안` 으로 되돌린 뒤 다시 묻는다.
- **포기(`drop`)**: 더 진행하지 않을 `초안`·`승인` 정책은 남은 참조를 지운 뒤 `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"` 로 즉시 삭제하고 `retired` 에 남긴다.
- **규칙 절 손질(`amend`)**: `승인`·`시행` 정책의 뜻이 바뀌지 않는 문장 다듬기나 오탈자 수정은 사람이 수정한 뒤 `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<이름>" --reason "<이유>"` 로 결정 기록과 규칙 절 해시를 갱신한다.
- **대체와 은퇴(`retires`·`supersededBy`)**: `시행` 정책의 뜻이 바뀌면 새 키의 초안을 만들고 `node tooling/doc-harness/dh.mjs change retire <id> <OLD_KEY> --superseded-by <NEW_KEY>` 로 등록한다. 변경을 닫을 때 옛 정책은 삭제되어 `retired` 에 `supersededBy` 와 함께 남고, 코드·문서의 참조는 새 키로 바뀐다. 대체 없이 없앨 때는 `--superseded-by` 없이 등록한다.
- **키 충돌 해소(`rekey`)**: 병렬 브랜치에서 같은 키가 발급되었을 때는 `node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>` 로 키와 참조를 바꾼다.

## 파일 구조

```text
docs/policies/
  README.md
  registry.json
  _template/
    policy.md
    questions/policy.md
    decisions/policy.md
  <영역 폴더>/
    <이름>.md
    questions/<이름>.md
    decisions/<이름>.md

docs/draft-policies/
  <영역 폴더>/
    <이름>.md
    questions/<이름>.md
    decisions/<이름>.md
```

| 경로 | 역할 |
| --- | --- |
| [registry.json](registry.json) | 영역(`domains`), 활성 정책(`policies`), 은퇴 정책(`retired`) 등록부 |
| [docs/policies/](../policies/) | `시행` 정책 3파일 |
| [docs/draft-policies/](../draft-policies/) | `초안`·`승인` 정책 3파일 |
| [본문 템플릿](_template/policy.md) | 정책 본문 템플릿(`docs/policies/_template/policy.md`) |
| [미결 질문 템플릿](_template/questions/policy.md) | 미결 질문 템플릿(`docs/policies/_template/questions/policy.md`) |
| [결정 기록 템플릿](_template/decisions/policy.md) | 결정 기록 템플릿(`docs/policies/_template/decisions/policy.md`) |

- 정책 본문은 `# <KEY>. <제목>`, 메타 목록, 다섯 필수 절(`목적`, `적용 범위`, `규칙`, `근거`, `강제 수단`)로 구성한다. 추가 설명은 `근거` 아래에 하위 제목으로 둔다.
- 정책은 코드 파일 이름이나 식별자 대신 [용어집](../glossary/README.md) 의 용어와 개념으로 쓴다.
- 미결 질문과 결정 기록은 본문에 섞어 쓰지 않고 각각 `questions/<이름>.md` 와 `decisions/<이름>.md` 에 분리한다.

## 코드와 문서에서 참조하기

정책을 구현하거나 검증하는 코드와 테스트에는 주석으로 정책 키를 남긴다.

```text
// policy:GREET-001 인사말은 비어 있지 않아야 한다.
```

- 표기는 `policy:KEY` 처럼 `policy:` 바로 뒤에 공백 없이 `<영역>-<세 자리 번호>` 를 쓴다.
- `승인` 정책은 코드와 테스트에서 참조할 수 있고, 코드 참조 1곳 이상과 테스트 참조 1곳 이상이 있으면 변경을 닫을 때 `시행` 으로 승격한다.
- `초안` 정책은 `docs/` 밖(코드·테스트)에서 참조할 수 없고, 은퇴한 키는 보관된 변경 밖에서 참조할 수 없다.
- Markdown 문서에서 예시로 `policy:KEY` 나 `policy:GREET-001` 을 쓸 때는 반드시 코드 스팬이나 코드 블록 안에 적어 실제 참조로 오인되지 않게 한다.
- 전체 작업 흐름은 [작업 절차](../engineering/workflow.md), 검사 구조는 [하네스](../engineering/harness.md) 를 본다.
