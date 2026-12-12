---
name: dh-decide
description: 사람의 답을 정책의 결정 기록에 하나씩 남기고 모든 질문이 풀리면 정책을 승인한다. 답을 지어내지 않으며, 구현 중 새 질문이 생기면 승인을 되돌리고 멈춰 묻는다. 미결 질문에 답을 받았을 때나 구현 중 새 질문이 생겼을 때 쓴다.
---

# dh-decide

사람이 답한 결정만 정책의 결정 기록에 남기고, 미결 질문이 모두 풀리고 본문이 완성되면 정책을 승인한다. 구현 중 새 질문이 생기면 승인을 `초안` 으로 되돌리고 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

## 실행 순서

1. **정책 상태와 미결 질문 확인**
   - `docs/policies/registry.json` 과 대상 정책 3파일(본문 `<name>.md`, `questions/<name>.md`, `decisions/<name>.md`)을 읽는다.
   - `node tooling/doc-harness/dh.mjs policy decide` 는 `초안`·`승인` 상태에서만 허용되고 `시행` 정책은 거부된다.
     - `승인`·`시행` 정책에서 뜻이 바뀌지 않는 오탈자 수정이나 문장 손질은 사람이 본문을 고친 뒤 `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"` 로 결정 행을 추가하고 `rulesHash` 를 갱신한다(`rulesHash` 가 실제로 바뀌어야 하며 승인·시행 본문 규칙을 모두 통과해야 한다).
     - `시행` 정책의 규칙(뜻)을 바꾸려면 `node tooling/doc-harness/dh.mjs policy decide` 나 `node tooling/doc-harness/dh.mjs policy amend` 를 쓰지 않고 새 키로 대체 초안을 만든 뒤 `node tooling/doc-harness/dh.mjs change retire <id> <OLD_KEY> --superseded-by <NEW_KEY>` 로 등록한다([dh-change](../dh-change/SKILL.md)).
2. **사람의 답과 결정자 이름 확인**
   - 답을 절대 지어내지 않는다. 결정자는 반드시 사람 이름이어야 하며, 에이전트 이름(`decider-is-agent` 대상)은 쓸 수 없다.
   - 미결 질문에 대한 답이나 결정자(사람 이름)를 아직 받지 않았으면 진행을 멈추고 선택지와 추천을 제시해 사람의 답과 결정자 이름을 함께 받는다.
3. **결정 기록 남기기**
   - 사람이 답한 항목마다 `node tooling/doc-harness/dh.mjs policy decide <KEY> --decision "<결정>" --decider "<사람 이름>" --reason "<근거>" [--question <번호>]` 를 실행해 하나씩 기록한다.
   - `--question <번호>` 를 주면 해당 번호의 미결 질문 행이 지워지고, 남은 질문이 없으면 질문 파일 본문이 `없음` 으로 바뀐다.
   - **표 칸 입력 제약**: `--decision`, `--decider`, `--reason` 은 모두 비어 있지 않은 한 줄이어야 하며 `|`, `{{`, `}}`, `<!--`, `-->`, `TODO`, `TBD` 및 잘못된 `policy:` 참조를 쓸 수 없다.
   - 정책에 붙지 않는 변경 수준의 결정은 해당 변경 폴더의 `docs/changes/<id>/decisions.md` 에 날짜(`YYYY-MM-DD`)·결정·결정자(사람 이름)·근거 4열 표로 기록한다.
4. **본문 반영과 승인 전 점검**
   - 결정된 내용을 정책 본문(`docs/draft-policies/<folder>/<name>.md`)에 반영한다.
   - 승인 전에 다음 항목을 모두 확인한다.
     - 미결 질문 파일(`questions/<name>.md`)이 `없음` 한 줄이고, 결정 기록 파일(`decisions/<name>.md`)에 사람 결정 행이 1건 이상 있다.
     - 본문에 자리표시자(`{{`, `TODO`, `TBD`)가 남아 있지 않다(`placeholder-left`).
     - 필수 5개 절(`## 목적`, `## 적용 범위`, `## 규칙`, `## 근거`, `## 강제 수단`)이 빠짐없이 올바른 순서로 한 번씩 있고 비어 있지 않다(`missing-section`, `empty-section`, `section-order`).
     - 미결 질문이나 결정 기록이 본문에 섞여 있지 않다(`separated-section`).
     - 본문이 정책 본문 Markdown 부분집합 규칙을 지킨다(`policy-body-ambiguous`, [dh-change](../dh-change/SKILL.md) 참고).
5. **정책 승인**
   - 점검을 마쳤으면 `node tooling/doc-harness/dh.mjs policy approve <KEY>` 를 실행해 `초안` → `승인` 으로 전이하고 `승인일` 과 `rulesHash` 를 기록한다.
6. **구현 중 새 질문이 생겼을 때 되돌리기**
   - 구현하는 도중 정책에 없는 결정이나 새 질문이 생기면 임의로 가정해 코드를 쓰지 않고 즉시 멈춘다.
   - `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 로 `승인` → `초안` 으로 되돌린 뒤 질문 파일(`questions/<name>.md`)에 새 질문을 추가하고, 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
   - 이때 이미 코드·테스트에 달린 `policy:KEY` 참조 때문에 `draft-reference` 가 나더라도 참조를 지우지 말고, 사람의 답을 받아 `node tooling/doc-harness/dh.mjs policy decide` 와 `node tooling/doc-harness/dh.mjs policy approve` 를 다시 실행해 해소한다.
7. **빠른 검사 확인**
   - `node tooling/doc-harness/dh.mjs check --fast` 를 실행해 결정 기록과 승인 결과가 모두 통과하는지 확인한다.

## 호출할 CLI 명령

```sh
# 사람의 결정 기록 (미결 질문 번호를 함께 넘기면 해당 질문 행 제거)
node tooling/doc-harness/dh.mjs policy decide <KEY> --decision "<결정>" --decider "<사람 이름>" --reason "<근거>" --question <번호>
node tooling/doc-harness/dh.mjs policy decide <KEY> --decision "<결정>" --decider "<사람 이름>" --reason "<근거>"

# 미결 질문이 없고 본문이 완성된 초안 정책 승인
node tooling/doc-harness/dh.mjs policy approve <KEY>

# 구현 중 새 질문이 생겼을 때 승인 정책을 초안으로 되돌리기
node tooling/doc-harness/dh.mjs policy reopen <KEY>

# 승인·시행 정책에서 뜻이 바뀌지 않는 오탈자·문장 손질 반영
node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"

# 결정·승인 결과 빠른 검사
node tooling/doc-harness/dh.mjs check --fast
```

## 멈추고 사람에게 물어야 하는 조건

다음 상황에서는 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

- 미결 질문에 대한 사람의 답이 아직 없거나, 결정자(사람 이름)를 아직 받지 않았을 때
- 답의 뜻이 모호해 본문 규칙으로 옮기기 어렵거나, 새로운 분기·예외 결정이 추가로 필요할 때
- 구현 중 새 질문이 생겨 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 로 `초안` 으로 되돌리고 질문 파일에 새 질문을 추가했을 때
- `시행` 정책을 고쳐야 할 때(뜻이 같은 문장 손질이라 `node tooling/doc-harness/dh.mjs policy amend` 를 쓸지, 뜻이 바뀌어 새 키로 대체 초안을 만들지 판단 포함)
- 보호 경로(`docs/policies/**` 등)를 수정해야 하거나 편집 가드가 막을 때

## 완료 기준

- 사람이 답한 모든 결정이 사람 이름의 결정자와 함께 정책 결정 기록(`decisions/<name>.md`) 또는 변경 결정 기록(`docs/changes/<id>/decisions.md`)에 남아 있다.
- 승인 대상 정책은 미결 질문이 `없음` 이고 본문에 결정 내용이 반영되어 `node tooling/doc-harness/dh.mjs policy approve <KEY>` 로 `승인` 상태가 되었다(새 질문으로 되돌린 경우에는 `초안` 상태로 전환하고 질문을 추가해 사람에게 물었다).
- `node tooling/doc-harness/dh.mjs check --fast` 가 종료 코드 0 으로 통과한다(새 질문으로 `reopen` 해 사람 답을 기다리는 중인 경우는 제외).
