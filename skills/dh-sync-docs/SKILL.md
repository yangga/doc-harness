---
name: dh-sync-docs
description: 코드 변경과 docs 문서, 용어집, 문서 지도가 서로 맞는지 점검하고 어긋난 곳을 고친다. 구현을 마친 뒤 검사 전에 쓴다.
---

# dh-sync-docs

바뀐 코드와 정책을 기준으로 용어집, 일반 문서와 변경 문서, 문서 지도, `승인`·`시행` 정책 본문이 서로 맞는지 점검하고 어긋난 곳을 고친다.

## 실행 순서

1. **변경 범위 파악**
   - 이번 변경에서 바뀐 코드·테스트와 `node tooling/doc-harness/dh.mjs change status <id>` 로 확인한 관련 정책 목록을 기준으로 점검 대상을 정리한다.
2. **용어집(`docs/glossary/<영역 폴더>.md`) 점검과 갱신**
   - 새로 도입된 도메인 용어와 코드 식별자를 해당 영역 용어집에 추가하고, 이름이 바뀌거나 삭제된 식별자를 갱신해 `stale-code` 를 막는다.
   - 표 형식(`용어 | 코드 | 정의 | 쓰지 않는 말`), 코드 칸(백틱으로 감싼 식별자를 쉼표로 구분하거나 `없음`), 중복 용어(`duplicate-term`), 중복 코드(`duplicate-code`), 쓰지 않는 말과 용어 충돌(`avoid-is-term`)을 점검한다.
   - 기존 용어의 이름이나 정의를 바꾸거나 용어를 삭제해야 하면 임의로 고치지 않고 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
3. **일반 문서와 변경 문서(`docs/` 및 `docs/changes/<id>/`) 점검과 갱신**
   - 바뀐 동작·계약·절차가 `docs/engineering/` 등 관련 문서와 `docs/changes/<id>/proposal.md`·`tasks.md` 에 정확히 반영됐는지 확인하고 어긋난 곳을 고친다.
   - 용어집의 쓰지 않는 말(`avoided-word`)이 문서 본문에 들어가지 않았는지 점검한다.
   - 문서 간 상대 링크와 앵커가 깨지지 않았는지(`broken-link`, `broken-anchor`) 확인한다.
4. **문서 지도(`docs/README.md`) 점검과 갱신**
   - 새 문서를 더하거나 문서 위치를 옮겼으면 `docs/README.md` 색인을 갱신한다.
   - 상시 규칙과 고정 지도가 담긴 보호 경로 `AGENTS.md` 는 바꾸지 않는다(수정이 꼭 필요하면 사람에게 요청한다).
5. **`승인`·`시행` 정책 본문과의 일치 확인**
   - 코드 변경과 관련 `승인`·`시행` 정책의 `## 규칙` 절이 서로 맞는지 대조한다.
   - 뜻이 바뀌지 않는 문장 손질이나 오탈자 수정이면 사람의 확인을 받아 본문을 고친 뒤 `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"` 로 결정 기록과 `rulesHash` 를 갱신한다. 단, `docs/policies/**` 는 보호 경로이므로 편집 가드가 막으면 우회하지 않고 사람에게 요청한다.
   - 규칙의 뜻이 달라졌다면 임의로 정책을 고치지 않고 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받은 뒤 새 키로 대체 초안을 만든다([dh-change](../dh-change/SKILL.md)).
6. **빠른 검사로 정합성 확인**
   - 동기화를 마치면 `node tooling/doc-harness/dh.mjs check --fast` 를 실행해 용어집·링크·참조·정책 정합성이 모두 통과하는지 확인한다.

## 호출할 CLI 명령

```sh
# 열린 변경의 관련 정책 확인
node tooling/doc-harness/dh.mjs change status <id>

# 승인·시행 정책에서 뜻이 바뀌지 않는 오탈자·문장 손질 반영 (사람 확인 후 실행)
node tooling/doc-harness/dh.mjs policy amend <KEY> --decider "<사람 이름>" --reason "<이유>"

# 용어집·링크·참조·정책 정합성 빠른 검사
node tooling/doc-harness/dh.mjs check --fast
```

## 멈추고 사람에게 물어야 하는 조건

다음 상황에서는 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

- 기존 용어의 이름이나 정의를 바꾸거나 용어를 삭제해야 할 때
- 코드 변경과 `승인`·`시행` 정책의 규칙이 어긋나 뜻 변경(새 키 대체 초안)인지 문장 손질(`node tooling/doc-harness/dh.mjs policy amend`)인지 판단하거나 확인을 받아야 할 때
- 보호 경로(`docs/policies/**`, `AGENTS.md` 등)를 수정해야 하거나 편집 가드가 막을 때

## 완료 기준

- `docs/glossary/<영역 폴더>.md` 에 새 용어와 바뀐 코드 식별자가 반영되어 있고 표 형식·중복·`stale-code` 위반이 없다.
- 관련 `docs/` 문서와 `docs/changes/<id>/proposal.md`·`tasks.md` 가 바뀐 코드와 일치하고 `avoided-word`·`broken-link`·`broken-anchor` 위반이 없다.
- 새 문서나 이동된 문서가 `docs/README.md` 색인에 반영되어 있으며 `AGENTS.md` 는 임의로 변경하지 않았다.
- 코드 변경과 `승인`·`시행` 정책 본문이 서로 일치한다.
- `node tooling/doc-harness/dh.mjs check --fast` 가 종료 코드 0 으로 통과한다.
