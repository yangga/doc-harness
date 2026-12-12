---
name: dh-run
description: 문서 하네스로 변경 하나를 처음부터 끝까지 진행한다. 읽기, 변경 작성, 결정, 구현, 문서 동기화, 검사, 닫기를 순서대로 부르고 사람이 답해야 하는 곳에서만 멈춘다. 기능을 추가하거나 바꾸라는 요청을 받았을 때 쓴다.
---

# dh-run

문서 하네스 절차에 따라 변경 하나를 처음부터 끝까지 진행한다. 사람이 답해야 하는 곳에서만 멈추고, 결정이 이미 `시행` 정책이나 `docs/` 문서에 있으면 멈추지 않고 이어 진행한다.

## 실행 순서

1. **문서와 상태 읽기**
   - `AGENTS.md`, `docs/README.md`, `docs/policies/registry.json` 을 먼저 읽는다.
   - 요청과 관련된 `시행` 정책 3파일(본문, `questions/`, `decisions/`)과 관련 용어집(`docs/glossary/`)을 읽는다.
   - `시행` 정책은 코드, 다른 문서, 대화 중의 추정보다 우선한다. 코드나 다른 문서가 `시행` 정책과 충돌하면 임의로 어느 쪽도 고치지 않고 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
   - `node tooling/doc-harness/dh.mjs change status` 로 현재 열린 변경을 확인한다.
2. **변경과 정책 초안 작성 — [dh-change](../dh-change/SKILL.md)**
   - 요청을 한 PR 안에 닫을 수 있는 작은 변경으로 나눈다.
   - 변경 폴더, `proposal.md`, `tasks.md`, 정책 초안(본문·미결 질문·결정 기록)을 작성하고, 기존 `시행` 정책과 충돌하면 대체·은퇴를 등록한다.
3. **질문이 있으면 멈추고 묻기**
   - 미결 질문이 있거나 정책과 `docs/` 가 답하지 않는 결정이 있으면 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
   - 답을 기다리는 동안 그 결정에 기대는 코드를 쓰지 않는다.
   - 결정이 이미 `시행` 정책이나 `docs/` 문서에 있으면 멈추지 않고 다음 단계로 이어 진행한다.
4. **결정 기록과 정책 승인 — [dh-decide](../dh-decide/SKILL.md)**
   - 사람의 답을 `node tooling/doc-harness/dh.mjs policy decide` 로 하나씩 기록한다. 답을 지어내지 않으며 에이전트는 결정자가 될 수 없다.
   - 미결 질문이 모두 풀려 `없음` 이 되고 사람 결정이 1건 이상 기록되면 `node tooling/doc-harness/dh.mjs policy approve` 로 정책을 승인한다.
5. **TDD 구현과 정책 참조 — [dh-implement](../dh-implement/SKILL.md)**
   - 승인된 정책의 규칙마다 TDD(테스트 먼저 작성 → 실패 확인 → 구현)로 구현한다.
   - 정책을 구현하는 코드와 검증하는 테스트에 `policy:KEY` 참조 주석을 남긴다.
   - 구현 중 새로운 질문이 생기면 임의로 진행하지 않고 `node tooling/doc-harness/dh.mjs policy reopen` 으로 `초안` 으로 되돌린 뒤 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
6. **문서·용어집·지도 동기화 — [dh-sync-docs](../dh-sync-docs/SKILL.md)**
   - 바뀐 코드와 관련된 `docs/` 문서, `docs/glossary/` 용어집, `docs/README.md` 문서 지도가 서로 맞는지 점검하고 어긋난 곳을 수정한다.
7. **전체 검사 통과 — [dh-check](../dh-check/SKILL.md)**
   - `node tooling/doc-harness/dh.mjs check` 를 실행한다.
   - 실패하면 규칙 ID 별로 원인을 고치고 통과할 때까지 재실행한다.
   - `--no-verify` 를 쓰지 않고, 통과시키려고 규칙·테스트·`tooling/doc-harness/config.json` 설정을 약화하지 않는다.
   - 보호 경로(하네스·정책·설정 파일)를 수정해야 하거나 편집 가드가 막으면 우회하지 않고 사람에게 요청한다.
8. **변경 닫기 — [dh-close](../dh-close/SKILL.md)**
   - PR 리뷰 승인 시점을 고려한다. PR 리뷰를 먼저 받아야 하면 변경을 열린 상태로 보고하고 리뷰 승인 뒤에 닫을지 사람에게 확인한다.
   - 닫을 때는 먼저 `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 결과를 사람에게 보인다.
   - 삭제될 초안이나 은퇴할 정책이 있으면 사람의 확인을 받은 뒤 `node tooling/doc-harness/dh.mjs change close <id>` 로 닫는다(포기할 초안은 미리 `node tooling/doc-harness/dh.mjs policy drop` 으로 정리한다).
   - 닫은 뒤 `node tooling/doc-harness/dh.mjs check --fast --gate merge` 통과를 확인한다.
9. **보고**
   - 변경 id, 승격·은퇴한 정책 키, 실행한 검사 결과, 남은 확인 사항(PR 리뷰 뒤 닫기 여부, 사람이 처리할 항목 등)을 요약해 보고한다.

## 호출할 CLI 명령

```sh
# 1. 열린 변경 확인
node tooling/doc-harness/dh.mjs change status
node tooling/doc-harness/dh.mjs change status <id>

# 2. 변경·영역·정책 초안 작성 (dh-change)
node tooling/doc-harness/dh.mjs change new <slug> --title "<제목>"
node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name "<영역 이름>"
node tooling/doc-harness/dh.mjs policy new <DOMAIN> <name> --title "<제목>" --change <id>
node tooling/doc-harness/dh.mjs change retire <id> <OLD_KEY> --superseded-by <NEW_KEY>

# 3. 결정 기록·승인·재개 (dh-decide)
node tooling/doc-harness/dh.mjs policy decide <KEY> --decision "<결정>" --decider "<사람 이름>" --reason "<근거>" [--question <번호>]
node tooling/doc-harness/dh.mjs policy approve <KEY>
node tooling/doc-harness/dh.mjs policy reopen <KEY>

# 4. 검사 (dh-check)
node tooling/doc-harness/dh.mjs check
node tooling/doc-harness/dh.mjs check --fast

# 5. 변경 닫기와 병합 게이트 확인 (dh-close)
node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"
node tooling/doc-harness/dh.mjs change close <id> --dry-run
node tooling/doc-harness/dh.mjs change close <id>
node tooling/doc-harness/dh.mjs check --fast --gate merge
```

## 멈추고 사람에게 물어야 하는 조건

다음 상황에서는 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.

- 미결 질문이 남아 있거나, 정책과 `docs/` 가 답하지 않는 결정(동작·사양, 수치·한도, 데이터 형식·스키마, 외부 계약, 의존성 선택, 보안·비용·운영 영향, 되돌리기 어려운 결정, 작업 범위 증감, 새 영역 추가, 기존 `시행` 정책의 변경·대체·은퇴)이 필요할 때
- 코드나 다른 문서가 `시행` 정책과 충돌할 때(임의로 어느 쪽도 고치지 않음)
- 구현 중 새 질문이 생겨 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 로 정책을 `초안` 으로 되돌렸을 때
- 보호 경로(하네스·정책·설정 파일)를 수정해야 하거나 편집 가드가 막을 때
- `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 결과에 삭제될 초안이나 은퇴할 정책이 있을 때
- PR 리뷰를 먼저 받고 승인 뒤에 변경을 닫아야 할지 확인이 필요할 때

다음 상황에서는 멈추지 않고 이어 진행한다.

- 기존 `시행` 정책, `docs/`, 코드의 관례로 답이 이미 정해지는 사항
- 바깥에 드러나지 않는 내부 구현 세부(지역 변수 이름, 내부 함수 분리 등). 다만 판단이 서지 않으면 묻는다.

## 완료 기준

- 승인된 정책의 모든 규칙이 TDD 로 구현되었고, 코드와 테스트에 `policy:KEY` 참조가 남아 있다.
- 관련 `docs/` 문서, `docs/glossary/` 용어집, `docs/README.md` 문서 지도가 바뀐 코드와 일치한다.
- `node tooling/doc-harness/dh.mjs check` 가 종료 코드 0 으로 통과한다.
- 변경을 닫기로 한 경우: `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 확인과 사람 확인을 거쳐 변경이 `docs/changes/archive/<id>/` 로 닫혔고, `node tooling/doc-harness/dh.mjs check --fast --gate merge` 가 통과한다. PR 리뷰를 먼저 받기 위해 열린 상태로 두기로 한 경우에는 `node tooling/doc-harness/dh.mjs check` 통과 상태와 리뷰 승인 뒤 닫기 절차를 보고한다.
- 변경 id, 승격·은퇴한 정책 키, 실행한 검사 결과, 남은 확인 사항을 보고했다.
