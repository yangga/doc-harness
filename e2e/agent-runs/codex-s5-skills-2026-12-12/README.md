# Codex S5 Skills Headless Discovery Run (2026-12-12)

`doc-harness` S5에서 제공하는 7개 스킬(`.agents/skills/dh-*/SKILL.md`)이 실제 설치된 Codex CLI의 헤드리스 스킬 발견 경로에서 모두 인식되는지 검증한 실행 기록이다.

## 실행 환경

- **CLI**: `codex-cli 0.172.0`
- **doc-harness**: `0.1.0 249bcde0ee0d743486b0de36c3d2cb4ca7df43a8` (`node dist/dh.mjs --version`)
- **Date**: `2026-12-12`
- **실행 방법**: `docs/spec/adapters.md` 에 기록된 헤드리스 방식(`codex debug prompt-input "check"`, API 호출 없음). 사용자 개인 스킬·승인 프리픽스 혼입을 막기 위해 빈 임시 `HOME`·`CODEX_HOME` 으로 격리해 실행했다.

## 실행 절차 및 결과

1. `pnpm build` 로 `dist/dh.mjs` 를 새로 빌드하고 `node dist/dh.mjs --version` 및 `codex --version` 을 기록했다.
2. 빈 임시 디렉터리(`/tmp/dh-s5-codex-cKsmlk`)에 `node dist/dh.mjs init "$TMPDIR"` 를 실행해 초기화했다(종료 코드 `0`).
3. 임시 디렉터리에서 `node tooling/doc-harness/dh.mjs check --fast` 를 실행했다:
   - 종료 코드: `0`
   - `stdout`: 비어 있음(`skill-invalid`, `skill-unknown-command`, `broken-link`, `broken-anchor` 모두 `0`건)
   - `stderr`: 커밋 전 초기 저장소 안내(`dh: base registry comparison skipped (no-commits)`)만 출력
4. 임시 디렉터리에서 `HOME="$FAKE_HOME" CODEX_HOME="$FAKE_HOME/.codex" codex debug prompt-input "check"` 를 실행했다:
   - 종료 코드: `0`, `stderr` 비어 있음
   - 출력 JSON의 `<skills_instructions>` 블록(`### Skill roots`: `r1 = /private/tmp/dh-s5-codex-cKsmlk/.agents/skills`, `### Available skills`)에 S5 7개 스킬이 모두 경로·설명과 함께 표시되었다.
5. 검증 완료 후 임시 디렉터리를 삭제했다.

| 스킬 이름 | 설치 경로 | `### Available skills` 표시 경로 | 표시 여부 |
| --- | --- | --- | --- |
| `dh-run` | `.agents/skills/dh-run/SKILL.md` | `r1/dh-run/SKILL.md` | 표시됨 |
| `dh-change` | `.agents/skills/dh-change/SKILL.md` | `r1/dh-change/SKILL.md` | 표시됨 |
| `dh-decide` | `.agents/skills/dh-decide/SKILL.md` | `r1/dh-decide/SKILL.md` | 표시됨 |
| `dh-implement` | `.agents/skills/dh-implement/SKILL.md` | `r1/dh-implement/SKILL.md` | 표시됨 |
| `dh-sync-docs` | `.agents/skills/dh-sync-docs/SKILL.md` | `r1/dh-sync-docs/SKILL.md` | 표시됨 |
| `dh-check` | `.agents/skills/dh-check/SKILL.md` | `r1/dh-check/SKILL.md` | 표시됨 |
| `dh-close` | `.agents/skills/dh-close/SKILL.md` | `r1/dh-close/SKILL.md` | 표시됨 |

## 첨부 파일

- `codex-prompt-input.txt`: `codex debug prompt-input "check"` 원본 `stdout` 전체(JSON 배열, 73,413 bytes)
- `skills-instructions.txt`: `codex-prompt-input.txt` 에서 추출한 `<skills_instructions>` 블록 전문(`### Skill roots` 및 `### Available skills`)

## 미포함 에이전트 안내

- **Claude Code**: 오너 결정(`e1991`, `2026-12-11` `item 53`, S4~S6 공통)에 따라 실제 실행·인증하지 않으며 공식 문서 기반 픽스처(`test/fixtures/hooks/claude/`)·단위 테스트·`sh -c` 검증만 유지한다(실제 실행 미검증).
- **Gemini CLI**: 오너 결정(`e760`, `2026-12-06` 오너 결정 3, `item 45`)에 따라 실제 실행·인증하지 않으며 공식 스키마(`test/fixtures/schemas/gemini-settings.schema.json`)·문서 기반 픽스처(`test/fixtures/hooks/gemini/`)·단위 테스트·`sh -c` 검증만 유지한다(실제 실행 미검증).
