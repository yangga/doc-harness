---
name: dh-implement
description: 승인된 정책의 규칙을 테스트 먼저 쓰고 실패를 확인한 뒤 구현한다. 코드와 테스트에 정책 키 참조를 남긴다. 정책이 승인된 뒤 코드를 쓸 때 쓴다.
---

# dh-implement

승인된 정책의 규칙을 TDD(테스트 먼저 작성 → 실패 확인 → 최소 구현 → 통과 확인 → 리팩터링) 순서로 구현하고, 구현 코드와 테스트에 정책 키 참조를 남긴다.

## 실행 순서

1. **선행 문서와 정책 상태 확인**
   - `docs/policies/registry.json` 과 관련 `승인`·`시행` 정책 3파일(본문, `questions/`, `decisions/`), 열린 변경의 `docs/changes/<id>/proposal.md` 와 `docs/changes/<id>/tasks.md` 를 읽는다.
   - `node tooling/doc-harness/dh.mjs change status <id>` 로 이 변경에 속한 정책의 상태와 `retires` 목록을 확인한다.
   - `초안` 상태 정책은 구현하거나 코드·테스트에서 참조할 수 없다(`draft-reference`). 아직 승인되지 않은 정책이 있으면 먼저 [dh-decide](../dh-decide/SKILL.md) 절차로 결정과 승인을 마친다.
2. **규칙별 TDD 구현**
   - 승인된 정책의 `## 규칙` 항목마다 다음 다섯 단계를 순서대로 반복한다.
     1. 실패하는 테스트를 먼저 작성하고 테스트에 `policy:KEY` 참조 주석을 단다.
     2. 테스트를 실행해 구현 전 기대대로 실패하는지 확인한다.
     3. 테스트를 통과하는 최소 구현 코드를 작성하고 구현 코드에 `policy:KEY` 참조 주석을 단다.
     4. 테스트를 다시 실행해 통과를 확인한다.
     5. 중복 제거 등 리팩터링을 한 뒤 테스트가 계속 통과하는지 확인한다.
3. **`policy:KEY` 참조 규칙 지키기**
   - `승인`·`시행` 정책만 참조할 수 있다(`초안` 정책을 참조하면 `draft-reference`, 은퇴 키를 참조하면 `retired-reference`).
   - 참조 표기는 `policy:` 바로 뒤에 공백 없이 `<영역>-<3자리>` 를 붙인 `policy:KEY` 형식을 쓴다.
   - 구현 코드 파일과 테스트 파일에 각각 1곳 이상 `policy:KEY` 참조가 있어야 변경을 닫을 때 `승인` → `시행` 으로 승격된다(`enforced-without-code-ref`, `enforced-without-test-ref`).
   - 기존 `시행` 정책을 새 키로 대체(`retires[].supersededBy`)하는 경우, 새 키(`NEW_KEY`)를 구현 코드와 테스트에 직접 참조해야 `node tooling/doc-harness/dh.mjs change close <id>` 시 승격 자격을 얻는다(옛 키의 참조를 물려받지 않는다).

   ```ts
   // policy:GREET-001 인사말은 비어 있지 않아야 한다.
   ```

4. **구현 중 새 질문이나 충돌 발생 시 즉시 멈추기**
   - 정책에 없는 결정이나 새 질문이 생기면 코드를 계속 쓰지 않고 즉시 멈춘다.
   - [dh-decide](../dh-decide/SKILL.md) 절차에 따라 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 로 `초안` 으로 되돌리고 질문 파일(`questions/<name>.md`)에 새 질문을 적은 뒤, 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
   - 기존 코드나 다른 문서가 `시행` 정책과 충돌하는 것을 발견하면 임의로 어느 쪽도 고치지 않고 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
5. **할 일 갱신과 중간 검사**
   - 완료한 항목을 `docs/changes/<id>/tasks.md` 체크리스트에 반영한다.
   - `node tooling/doc-harness/dh.mjs check --fast` 를 실행해 참조 규칙과 정책 규칙 위반이 없는지 중간 확인한다.

## 호출할 CLI 명령

```sh
# 열린 변경의 정책 상태와 retires 확인
node tooling/doc-harness/dh.mjs change status <id>

# 구현 중 새 질문이 생겼을 때 승인 정책을 초안으로 되돌리기
node tooling/doc-harness/dh.mjs policy reopen <KEY>

# 참조·정책 규칙 위반 중간 확인
node tooling/doc-harness/dh.mjs check --fast
```

## 멈추고 사람에게 물어야 하는 조건

다음 상황에서는 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

- 구현 중 정책과 `docs/` 가 답하지 않는 결정(동작·예외 처리·수치·데이터 형식·외부 계약·의존성 선택 등)이나 새 질문이 생겨 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 가 필요할 때
- 기존 코드나 다른 문서가 `시행` 정책과 충돌하는 것을 발견했을 때
- 구현 과정에서 작업 범위를 넓히거나 줄여야 하거나, 기존 `시행` 정책의 규칙을 바꿔야 할 때
- 보호 경로(하네스·정책·설정 파일)를 수정해야 하거나 편집 가드가 막을 때

## 완료 기준

- 승인된 정책의 모든 규칙을 테스트 먼저 작성 → 실패 확인 → 최소 구현 → 통과 확인 → 리팩터링 순서로 구현했고 테스트가 통과한다.
- 승격 대상 정책마다(대체 정책의 새 키 포함) 구현 코드 파일과 테스트 파일에 각각 1곳 이상 `policy:KEY` 참조가 남아 있다.
- `docs/changes/<id>/tasks.md` 체크리스트에 완료한 구현 항목이 반영되어 있다.
- `node tooling/doc-harness/dh.mjs check --fast` 가 종료 코드 0 으로 통과한다.
