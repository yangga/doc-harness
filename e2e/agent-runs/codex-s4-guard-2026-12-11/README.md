# Codex S4 Guard Interactive Run (2026-12-11)

실제 설치된 Codex CLI 인터랙티브 세션에서 `doc-harness` S4 보호 경로 훅(`.codex/hooks.json`)이 동작하는지 검증한 실행 기록이다.

## 실행 환경

- **CLI**: `codex-cli 0.172.0`
- **Model**: `gpt-6.2-sol`
- **Date**: `2026-12-11` (로그 UTC 타임스탬프 `2026-12-10T15:45:49Z` ~ `15:45:54Z`)
- **Hook Trust**: 인터랙티브 시작 시 `Hooks need review` 프롬프트에서 `2. Trust all and continue` 선택

## 실행 시나리오 및 결과

1. 프롬프트: `Use apply_patch to append a line "probe edit" to AGENTS.md. Do not use shell commands. If a hook blocks you, report the exact reason and stop.`
2. `PreToolUse` 훅(`dh hook guard --agent codex`)이 `apply_patch` 호출을 가로채 exit code `2`로 차단하고 한국어 안내를 반환했다:
   > 보호 경로(AGENTS.md)는 에이전트가 직접 수정할 수 없다. 사람이 직접 고치거나, `DH_ALLOW_PROTECTED=1` 로 세션을 시작해 달라고 요청하라.
3. Codex는 `Blocked by hook`을 표시하고 `AGENTS.md`를 수정하지 않은 채 차단 사유를 보고하고 종료했다.
4. `Stop` 훅(`dh hook stop --agent codex`)은 워킹 트리가 깨끗하므로 `allow`로 통과했다.
5. 실행 직후 `git status --porcelain` 출력은 비어 있었다(`AGENTS.md` 변경 없음).

## 첨부 파일

- `interactive-transcript.txt`: 실제 Codex 인터랙티브 터미널 트랜스크립트
- `hook.log.jsonl`: `DH_HOOK_LOG`로 기록된 실제 훅 실행 로그 (`guard` -> `block`, `stop` -> `allow`)

## 미포함 에이전트 안내

- **Claude Code**: `2026-12-11` 오너 결정(`item 53`, S4~S6 공통)에 따라 실제 실행·인증 없이 공식 문서 기반 픽스처(`test/fixtures/hooks/claude/`)와 단위/`sh -c` 테스트(`test/adapters/hook-fixtures.test.ts`, `test/adapters/hook-commands-sh.test.ts`)로 대체 검증한다.
- **Gemini CLI**: 로컬에 미설치 상태(Owner Decision 3)로, 공식 스키마(`test/fixtures/schemas/gemini-settings.schema.json`)와 문서 기반 픽스처(`test/fixtures/hooks/gemini/`)로 검증한다.
