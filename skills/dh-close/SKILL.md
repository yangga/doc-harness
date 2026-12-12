---
name: dh-close
description: 변경을 닫기 전에 결과를 미리 보여 주고, 삭제될 초안이나 은퇴할 정책이 있으면 사람의 확인을 받은 뒤 닫는다. 포기할 초안은 따로 지운다. 변경의 할 일을 마쳤을 때 쓴다.
---

# dh-close

열린 변경의 선행 조건을 점검하고 닫기 미리보기(`--dry-run`)를 사람에게 보인 뒤, 삭제·은퇴 항목의 확인을 거쳐 변경을 닫고 병합 게이트 통과까지 확인한다.

## 선행 점검

닫기 전에 다음 다섯 가지를 먼저 확인한다.

1. **변경 상태 확인**: `node tooling/doc-harness/dh.mjs change status <id>` 로 이 변경에 속한 정책(`초안`·`승인`), `retires`, `dropped` 목록을 확인한다.
2. **제안서·할 일 정리**: `docs/changes/<id>/proposal.md` 와 `docs/changes/<id>/tasks.md` 에 자리표시자 `{{` 가 남아 있지 않은지 확인하고, 완료한 할 일 체크리스트를 정리한다.
3. **변경 결정 기록 형식 확인**: `docs/changes/<id>/decisions.md` 가 `없음` 한 줄이거나 결정자가 사람인 4열 표(`날짜 | 결정 | 결정자 | 근거`) 형식인지 확인한다.
4. **포기할 초안·승인 정책 사전 정리**: 미결 질문이 남아 있거나 구현하지 않고 포기할 `초안`·`승인` 정책은 먼저 코드·문서의 남은 `policy:KEY` 참조를 모두 제거한 뒤 `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"` 로 미리 정리한다. 포기할 키가 열린 변경 `change.json` 의 `retires[].supersededBy` 에 적혀 있으면 `change.json` 에서 그 항목을 먼저 조정한다.
5. **PR 리뷰 승인 시점 확인**: PR 리뷰를 먼저 받기로 한 워크플로이거나 열려 있는 PR의 리뷰 승인 전인 경우, 지금 변경을 닫을지 리뷰 승인 뒤에 닫을지 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

## 실행 순서

1. **닫기 미리보기 실행 (`--dry-run`)**
   - `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 을 실행해 출력 4절을 사람에게 그대로 보여 준다.
     - `enforced`: 승격(`승인` → `시행`)되어 `docs/policies/` 로 이동할 정책 목록(치환 전 시점에 `승인` 상태이면서 코드 참조 1곳 이상·테스트 참조 1곳 이상인 정책만 승격)
     - `retired`: 삭제·은퇴될 `초안` 정책, 참조가 부족한 미구현 `승인` 정책, `retires` 에 오른 기존 `시행` 정책, 사전에 `node tooling/doc-harness/dh.mjs policy drop` 으로 정리한 `dropped` 키 목록
     - `replaced`: `supersededBy` 에 따라 `policy:옛키` → `policy:새키` 로 참조가 치환될 파일과 건수 목록
     - `rehashed`: 참조 치환이나 링크 수정으로 규칙 절 해시(`rulesHash`)가 재계산될 정책 목록
   - 승격 대상 경로(`docs/policies/<folder>/<name>.md` 등)가 이미 차 있으면 `--dry-run` 단계에서 이미 거부된다. 이 경우 `node tooling/doc-harness/dh.mjs policy rekey` 가 아니라 [dh-check](../dh-check/SKILL.md) 의 **승격 경로 충돌 시 파일 이름 변경 절차**를 따라 파일 이름을 바꾼 뒤 1단계부터 다시 실행한다.
2. **삭제·은퇴 항목 사람 확인**
   - 미리보기 결과에 삭제될 `초안`·미구현 `승인` 정책이나 은퇴할 `시행` 정책이 하나라도 있으면 진행을 멈추고 목록과 선택지·추천을 제시해 사람의 확인을 받는다.
   - 승격되어야 할 `승인` 정책이 삭제 대상에 들어 있으면 닫지 말고 코드·테스트의 `policy:KEY` 참조를 보강한다([dh-implement](../dh-implement/SKILL.md) 참고).
3. **변경 닫기 실행**
   - 삭제될 초안·승인 정책이나 은퇴할 시행 정책이 있으면 사람 확인을 받은 뒤(없으면 바로) `node tooling/doc-harness/dh.mjs change close <id>` 로 변경을 닫는다.
   - 승격 대상 경로(`docs/policies/<folder>/<name>.md` 등)가 이미 차 있어 거부되면 `node tooling/doc-harness/dh.mjs policy rekey` 가 아니라 [dh-check](../dh-check/SKILL.md) 의 **승격 경로 충돌 시 파일 이름 변경 절차**를 따라 파일 이름을 바꾼 뒤 1단계(`--dry-run`)부터 다시 실행한다.
   - 그 밖의 거부 조건(은퇴 키의 남은 참조, 삭제될 파일을 가리키는 링크, 대체 새 정책의 승격 실패, 내부 핵심 검사 실패)이 나오면 디스크는 변경되지 않으므로 원인을 고친 뒤 1단계부터 다시 실행한다.
4. **전체 검사와 병합 게이트 확인**
   - 닫은 뒤 `node tooling/doc-harness/dh.mjs check` 와 `node tooling/doc-harness/dh.mjs check --fast --gate merge` 를 실행해 전체 검사와 병합 게이트(`open-change-on-merge` 포함)가 모두 통과하는지 확인한다.
5. **diff 확인과 결과 보고**
   - 닫기 커밋에는 `policy:KEY` 참조 치환, 이동된 문서·정책을 가리키는 상대 링크 갱신 결과, 정책 파일 이동·삭제, `docs/changes/archive/<id>/` 이동이 담기므로 닫기 뒤 최종 diff 에서 상대 링크 수정과 보관 이동까지 한 번 더 확인한다.
   - 변경 id, 승격된 정책 키, 은퇴·삭제된 정책 키, 참조 치환 및 `rulesHash` 재계산 결과, 검사 통과 결과를 요약해 보고한다.

## 호출할 CLI 명령

```sh
# 1. 열린 변경의 정책·retires·dropped 확인
node tooling/doc-harness/dh.mjs change status <id>

# 2. 미결 질문이 남았거나 포기할 초안·승인 정책 미리 정리 (남은 참조 제거 후 실행)
node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"

# 3. 닫기 미리보기 (사람에게 결과 출력)
node tooling/doc-harness/dh.mjs change close <id> --dry-run

# 4. 변경 닫기 (삭제·은퇴 항목이 있으면 사람 확인 후 실행)
node tooling/doc-harness/dh.mjs change close <id>

# 5. 닫은 뒤 전체 검사와 병합 게이트 확인
node tooling/doc-harness/dh.mjs check
node tooling/doc-harness/dh.mjs check --fast --gate merge
```

## 멈추고 사람에게 물어야 하는 조건

다음 상황에서는 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

- PR 리뷰를 먼저 받기로 한 워크플로이거나 열려 있는 PR의 리뷰 승인 전이어서 지금 닫을지 리뷰 승인 뒤에 닫을지 확인이 필요할 때
- `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 결과에 삭제될 `초안`·미구현 `승인` 정책이나 은퇴할 `시행` 정책이 있을 때
- 포기할 정책을 `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"` 로 지우거나 `change.json` 의 `retires[].supersededBy` 를 조정해야 할 때
- 승격 경로 충돌 등으로 보호 경로(`docs/policies/registry.json` 등)를 수정해야 하거나 편집 가드가 막을 때

## 완료 기준

- 선행 점검(`proposal.md`·`tasks.md` 자리표시자 제거 및 체크리스트 정리, `decisions.md` 형식 확인, 포기 정책 사전 정리, 해당 시 PR 리뷰 시점 확인)을 마쳤다.
- `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 결과를 사람에게 보였고, 삭제·은퇴 항목이 있으면 사람 확인을 받았다.
- `node tooling/doc-harness/dh.mjs change close <id>` 가 성공해 변경이 `docs/changes/archive/<id>/` 로 보관되었고 승격 대상 정책이 `docs/policies/` 에 `시행` 상태로 등록되었다.
- `node tooling/doc-harness/dh.mjs check` 와 `node tooling/doc-harness/dh.mjs check --fast --gate merge` 가 모두 종료 코드 0 으로 통과한다.
- 참조 치환과 파일 삭제가 담긴 최종 diff 를 확인하고 결과를 보고했다.
