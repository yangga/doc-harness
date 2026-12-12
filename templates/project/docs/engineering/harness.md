# 하네스

이 저장소의 문서·정책·용어집·변경 수명 주기는 `tooling/doc-harness/dh.mjs` 단일 번들이 검사한다. 작업 절차는 [작업 절차](workflow.md), 정책 규칙은 [정책 문서](../policies/README.md), 용어 규칙은 [용어집](../glossary/README.md) 에 있다.

## 주요 명령

| 명령 | 역할 |
| --- | --- |
| `node tooling/doc-harness/dh.mjs check` | 핵심 검사 → `doctor` → `selftest` → `config.json` 의 프로젝트 검사 전체 실행 |
| `node tooling/doc-harness/dh.mjs check --fast` | 핵심 검사 + `config.json` 의 `fast: true` 프로젝트 검사만 빠르게 실행 |
| `node tooling/doc-harness/dh.mjs check --fast --gate merge` | 병합 게이트 검사(열린 변경이 남아 있으면 `open-change-on-merge` 로 실패) |
| `node tooling/doc-harness/dh.mjs doctor` | Node 버전, 하네스 소유 파일, 프로젝트 필수 파일, `AGENTS.md` 크기, git 훅 설치 상태 진단 |
| `node tooling/doc-harness/dh.mjs doctor --fix` | 하네스 소유 파일과 `manifest.json` 을 실행 중인 번들 기준으로 복구 |
| `node tooling/doc-harness/dh.mjs selftest` | 내장 표본 프로젝트와 현재 프로젝트 탐침으로 검사 규칙이 실제로 실패를 잡는지 자가 검증 |
| `node tooling/doc-harness/dh.mjs rules` | 전체 검사 규칙과 doctor 항목 목록 출력 |

## 구성 파일

- `tooling/doc-harness/dh.mjs`: 의존성 없이 실행되는 하네스 CLI 번들(하네스 소유).
- `tooling/doc-harness/config.json`: 기준 브랜치(`baseRef`), 테스트 경로 패턴(`testGlobs`), 참조 대상 확장자(`referenceExtensions`), 추가 보호 경로(`protectedPaths`), 프로젝트 검사 명령(`checks`)을 담는 프로젝트 설정.
- `tooling/doc-harness/manifest.json`: 설치된 번들의 버전, 원본 커밋, 스택, `dh.mjs` SHA-256 해시를 기록하는 매니페스트(하네스 소유).
- [lefthook.yml](../../lefthook.yml): `pre-commit` 에서 `check --fast`, `pre-push` 에서 `check` 전체를 실행한다. 저장소를 복제한 뒤 `lefthook install` 을 한 번 실행해야 git 훅이 활성화된다.
- [.github/workflows/check.yml](../../.github/workflows/check.yml): `pull_request` 와 기준 브랜치 `push` 에서 전체 이력(`fetch-depth: 0`)을 체크아웃해 `check` 와 `gate` 두 job 을 실행한다. 실패한 PR 의 병합을 막으려면 GitHub 저장소 설정에서 기준 브랜치 보호와 필수 상태 검사를 별도로 켜야 한다.

## 보호 경로

기본 보호 경로는 다음과 같으며, `tooling/doc-harness/config.json` 의 `protectedPaths` 로 추가만 할 수 있고 제외할 수 없다.

- `tooling/doc-harness/**`, `.agents/skills/dh-*/**`
- `.claude/**`, `.codex/**`, `.gemini/**`
- `AGENTS.md`, `CLAUDE.md`
- `lefthook.yml`, `.github/**`, `.gitattributes`
- `docs/policies/**`

보호 경로가 아닌 `docs/README.md`, `docs/draft-policies/**`, `docs/changes/**`, `docs/glossary/**`, `docs/engineering/**` 는 일반 작업 중 자유롭게 갱신한다.

## 하네스 버전 갱신

하네스를 새 버전으로 올릴 때는 설치형 CLI(`@yangga/doc-harness`)를 사용하는 것을 기본 절차로 한다.

1. 필요하면 먼저 변경 예정 파일만 미리 확인한다(디스크 무변경).

   ```sh
   npx @yangga/doc-harness@latest upgrade --dry-run
   ```

2. 저장소 루트에서 업그레이드를 실행한다(전역 설치 환경이면 `doc-harness upgrade`). 기존 `manifest.json` 의 `stack` 값과 프로젝트 소유 파일은 보존되며 하네스 소유 파일·번들·`manifest.json` 만 원자 교체된다.

   ```sh
   npx @yangga/doc-harness@latest upgrade
   ```

3. `node tooling/doc-harness/dh.mjs check` 로 전체 검사가 통과하는지 확인하고 변경 내용을 리뷰해 커밋한다.

오프라인 환경이거나 로컬에서 직접 빌드한 번들을 적용할 때는 다음 수동 절차를 따른다.

1. 새 버전의 번들을 `tooling/doc-harness/dh.mjs` 에 덮어쓴다.
2. `node tooling/doc-harness/dh.mjs doctor --fix` 를 실행해 하네스 소유 파일(`.agents/skills/dh-*/**`, `docs/policies/_template/**`, `tooling/doc-harness/manifest.json` 등)을 새 번들 기준으로 갱신한다.
3. `node tooling/doc-harness/dh.mjs check` 로 전체 검사가 통과하는지 확인하고 변경 내용을 리뷰해 커밋한다.

## 알려진 한계

도구만으로 완전히 막을 수 없는 경계를 명확히 둔다. 최종 방어선은 PR 리뷰, CODEOWNERS, GitHub 브랜치 보호다.

1. **pre-commit 작업 트리 검사**: `pre-commit` 훅은 스테이징된 내용만 보지 않고 현재 작업 트리 전체를 검사한다.
2. **편집 가드의 셸 우회**: 에이전트 편집 가드는 편집 도구 호출만 감시하며, 셸 명령으로 보호 경로를 직접 수정하는 우회는 막지 못한다.
3. **도구·매니페스트의 의도적 변조**: `tooling/doc-harness/dh.mjs` 와 `tooling/doc-harness/manifest.json` 을 함께 고치는 의도적 변조는 도구 자체로 막지 못한다. CODEOWNERS 와 PR 리뷰에 맡긴다.
4. **기준 브랜치 다중 커밋 push**: 기준 브랜치에 여러 커밋을 직접 push 하면 마지막 커밋만 직전 커밋과 비교된다. 최종 판정은 PR 의 CI 에 맡긴다.
5. **에이전트 결정자 사칭**: `decider-is-agent` 규칙은 결정자 이름 패턴만 검사하므로, 에이전트가 사람 이름을 적어 사칭하는 행위는 도구만으로 완전히 막지 못한다. CODEOWNERS 와 PR 리뷰에 맡긴다.
