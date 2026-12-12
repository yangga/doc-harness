# 작업 절차

사람과 AI 에이전트가 변경 하나를 처음부터 끝까지 진행하는 절차다. 정책 규칙은 [정책 문서](../policies/README.md), 검사 구성은 [하네스](harness.md) 에 있다.

## 변경 진행 순서

1. **변경 열기**: 작업을 작은 변경 단위로 나누어 변경 폴더를 만든다.
   - `node tooling/doc-harness/dh.mjs change new <slug> --title "<제목>"`
   - 제안서(`proposal.md`)와 할 일(`tasks.md`)을 작성하고, 필요한 정책 초안을 `node tooling/doc-harness/dh.mjs policy new <DOMAIN> <name> --title "<제목>" --change <id>` 로 만든다. 새 영역이 필요하면 원칙적으로 사람에게 확인받은 뒤 `node tooling/doc-harness/dh.mjs domain add` 를 실행한다(단, `docs/policies/registry.json` 의 `domains` 가 비어 있는 `{}` 초기 상태의 새 정책 요청에 한해 추천 영역으로 먼저 추가해 초안 본문·미결 질문·`node tooling/doc-harness/dh.mjs check --fast` 까지 마친 뒤 영역과 정책 질문을 함께 확인받으며, 사람이 다른 영역을 택하면 미사용 초안은 `node tooling/doc-harness/dh.mjs policy drop` 으로 포기하고 보호 경로인 `registry.json` 항목과 `docs/glossary/<folder>.md` 정리는 사람에게 요청한다).
2. **질문·결정**: 정해지지 않은 사항은 정책의 미결 질문 파일에 선택지와 추천으로 적고, 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
   - 사람의 답은 `node tooling/doc-harness/dh.mjs policy decide <KEY> --decision "<결정>" --decider "<사람 이름>" --reason "<근거>" [--question <번호>]` 로 기록한다.
3. **승인**: 미결 질문이 모두 풀려 `없음` 이 되고 사람 결정이 기록되면 `node tooling/doc-harness/dh.mjs policy approve <KEY>` 로 정책을 승인한다.
   - 구현 중 새로운 질문이 생기면 임의로 진행하지 않고 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 로 `초안` 으로 되돌린 뒤 다시 사람에게 묻는다.
4. **TDD 구현 및 참조**: 승인된 정책의 규칙마다 테스트를 먼저 쓰고 실패를 확인한 뒤 구현한다.
   - 정책을 구현하는 코드와 검증하는 테스트에 `policy:KEY` 참조 주석을 남긴다.
5. **문서·용어집·색인 동기화**: 바뀐 코드와 관련된 `docs/` 문서, [용어집](../glossary/README.md), [문서 색인](../README.md) 이 서로 맞는지 확인하고 함께 갱신한다.
6. **검사 통과**: 커밋·푸시 전에 `node tooling/doc-harness/dh.mjs check` 를 실행해 핵심 검사, 진단, 자가 검증, 프로젝트 검사가 모두 통과하는지 확인한다.
7. **변경 닫기**: 먼저 `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 으로 승격·삭제·은퇴·치환 결과를 확인한다. 삭제될 초안이나 은퇴할 정책이 있으면 사람의 확인을 받은 뒤 `node tooling/doc-harness/dh.mjs change close <id>` 로 닫는다. 포기할 초안은 `policy drop` 으로 미리 정리한다.

## 늘 지킬 제약

- `--no-verify` 를 쓰지 않는다. git 훅을 우회해 커밋하거나 푸시하지 않는다.
- 검사를 통과시키려고 규칙, 테스트, `tooling/doc-harness/config.json` 설정을 약화하지 않는다. 규칙이 실제 요구와 충돌하면 사람에게 알리고 결정한다.
- 보호 경로(하네스·정책·설정 파일, [하네스](harness.md#보호-경로))를 수정해야 할 때는 먼저 사람의 승인을 요청한다.
- [AGENTS.md](../../AGENTS.md) 는 상시 규칙과 고정 지도만 유지해 가볍게 두고, 상세 절차는 `docs/engineering/` 에 둔다.
