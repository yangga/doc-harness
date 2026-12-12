# AGENTS.md

이 프로젝트의 AI 에이전트 상시 규칙과 문서 지도다. 이 파일은 항상 가볍게 두고, 상세 규칙은 아래 문서에 둔다.

## 늘 지킬 것

- 작업을 시작하기 전에 `docs/policies/registry.json` 에서 관련 정책을 찾아 읽는다. `시행` 정책은 코드, 다른 문서, 추정보다 우선한다.
- 정책과 `docs/` 가 답하지 않는 결정은 임의로 내리지 않는다. 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다. 에이전트는 결정자가 될 수 없다.
- 정책은 승인된 뒤 TDD(테스트 먼저 작성, 실패 확인, 구현)로 구현하고, 코드와 테스트에 `policy:KEY` 참조를 남긴다.
- 작업을 마치기 전에 `node tooling/doc-harness/dh.mjs check` 를 통과시킨다. `--no-verify` 를 쓰지 않고, 통과시키려고 규칙이나 설정을 약화하지 않는다.
- 보호 경로(하네스·정책·설정 파일)는 사람의 승인 없이 바꾸지 않는다. 코드를 바꾸면 같은 변경에서 `docs/`, 용어집, `docs/README.md` 도 함께 갱신한다.

## 문서 지도

| 찾는 것 | 문서 |
| --- | --- |
| 정책과 의사결정 규칙 | [정책 문서](docs/policies/README.md) |
| 용어와 용어집 규칙 | [용어집](docs/glossary/README.md) |
| 작업 절차 | [작업 절차](docs/engineering/workflow.md) |
| 하네스(검사, 훅, 자가 검증, 한계) | [하네스](docs/engineering/harness.md) |
| 그 밖의 문서 색인 | [문서 색인](docs/README.md) |
