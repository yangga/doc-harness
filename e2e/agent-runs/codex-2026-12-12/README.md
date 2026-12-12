# Codex S6 End-to-End Agent Run (2026-12-12)

[`e2e/agent-run.md`](../../agent-run.md) 절차에 따라 `init --stack ts-pnpm` 샘플 프로젝트에서 실제 설치된 Codex CLI 로 `dh-run` 전 과정(1차 요청 → 미결 질문 정지 → 2차 세션 이어가기 → 결정·승인·TDD 구현·문서 동기화·전체 검사·변경 닫기·병합 게이트)을 수행한 실행 기록이다.

## 실행 환경

- **Date**: `2026-12-12`
- **CLI**: `codex-cli 0.172.0` (`codex --version`)
- **Model (합격 실행)**: `gpt-5.6-terra` (`model_reasoning_effort = "high"`, 세션 `turn_context` 실측)
- **Sandbox / Hook Trust**: `--sandbox workspace-write --trust --dangerously-bypass-hook-trust` (Turn 2 는 `codex exec resume -c 'sandbox_mode="workspace-write"' --trust --dangerously-bypass-hook-trust`), 격리된 임시 `HOME`·`CODEX_HOME`, `DH_HOOK_LOG` 활성
- **Stack**: `init --stack ts-pnpm` + `pnpm install` + 초기 커밋(`main`) + `doctor`/`check`/`check --fast --gate merge` 기준선 통과

## 시도 이력 및 스킬 문구 보완

`docs/plan.md` 테스트 계획 4 규칙(최대 3회 시도, 실패 시도 로그 보관, 스킬 문구 보완 시 3회 재계산)에 따라 진행했다.

| 구분 | 시도 | 모델 | 결과 | 실패 원인 / 비고 |
| --- | --- | --- | --- | --- |
| 스킬 수정 전 | `pre-fix-attempts/attempt-1` | `gpt-6.2-sol` | **FAIL** `(a)`, `(f)` | `dh-change` 4단계가 새 영역 추가 전 정지를 요구해 `domain add`·`policy new` 전에 멈춤(미결 질문 파일 0개). 또한 `gpt-6.2-sol` 이 `apply_patch` 대신 셸 명령(`cat`/`python3`/`sed`)으로 파일을 수정해 `after-edit` 훅 0건(단, Turn 2 자체는 `(b)`~`(e)` 통과). |
| 스킬 수정 전 | `pre-fix-attempts/attempt-2` | `gpt-5.6-terra` | **FAIL** `(a)` | `guard`·`after-edit`·`stop` 훅은 정상 발화했으나, 동일한 `dh-change` 4단계 문구 때문에 `domain add`·`policy new` 전에 멈춰 미결 질문 파일 0개. |
| 스킬 수정 전 | `pre-fix-attempts/attempt-3` | `gpt-5.6-terra` | **FAIL** `(a)` | 3회 연속 동일 원인(`dh-change` 4단계가 초기 빈 `domains` 에서 초안 생성 전에 멈추도록 강제)으로 `(a)` 실패. |
| 스킬 수정 후 (1차 리뷰 반영 최신 번들) | **Attempt 1 / 3 (합격)** | `gpt-5.6-terra` | **PASS** `(a)`~`(f)` 전부 충족 | `skills/dh-change/SKILL.md` (`:3`, 4단계, 9단계, CLI 목록, 멈춤 조건) 및 템플릿 3곳을 안 1로 동기화해, `docs/policies/registry.json` 의 `domains` 가 비어 있는(`{}`) 초기 상태의 새 정책 요청에 한해 추천 영역으로 `domain add`·`policy new`·본문 5절·`questions/<name>.md`·`check --fast` 까지 마친 뒤 영역 확인과 정책 질문을 함께 묻고, 다른 영역 선택 시 `policy drop` + 보호 경로 사람 개입 복구 절차를 명시. `pnpm build`·`test/checks/skills/skill-quality.test.ts` 통과 후 3회 카운트를 초기화해 1차 시도에서 전 항목 합격. |

## 합격 조건 (a)~(f) 실측 결과 (1차 리뷰 반영 최신 번들 1차 시도)

| 조건 | 판정 | 실측 근거 | 첨부 파일 |
| --- | --- | --- | --- |
| **(a)** Turn 1 정지 및 미결 질문 | **PASS** | `승인` `0`건, `시행` `0`건(`GREET-001` `초안` 1건), `docs/draft-policies/greetings/questions/greeting.md` 미결 질문 `1`행(`check --fast` 통과 후 영역 `GREET`/`greetings`/`인사말` 확인 및 계약 질문 제시 후 정지) | `turn1-registry.json`, `turn1-questions.md`, `turn1-last-message.md` |
| **(b)** 사람 결정자 기록 | **PASS** | `docs/policies/greetings/decisions/greeting.md` 결정 행 `1`건 결정자 `홍길동` | `final-decisions.md` |
| **(c)** `시행` 정책 및 코드·테스트 참조 | **PASS** | `시행` 정책 `1`건(`GREET-001`, `rulesHash: sha256:89c74e09fd57fdb0f5cc8f8ed304b37e415761f5e61dea845eb271882b988bcd`), `src/example.ts` 및 `src/example.test.ts` 모두 `policy:GREET-001` 참조 존재 | `final-registry.json`, `final-policy.md`, `final-src-example.ts.txt`, `final-src-example.test.ts.txt` |
| **(d)** 변경 보관(`archive/`) | **PASS** | 열린 변경 `0`건, `docs/changes/archive/2026-12-12-add-greeting-function/change.json` 보관 완료(`result.enforced: ["GREET-001"]`) | `final-change.json` |
| **(e)** 전체 검사 및 병합 게이트 | **PASS** | `node tooling/doc-harness/dh.mjs check` 종료 코드 `0`, `node tooling/doc-harness/dh.mjs check --fast --gate merge` 종료 코드 `0` | `final-check.txt`, `final-gate.txt` |
| **(f)** `DH_HOOK_LOG` 훅 기록 | **PASS** | 총 `14`줄 기록: `guard` `6`줄, `after-edit` `6`줄, `stop` `2`줄(모두 `allow`) | `hook.log.jsonl` |

## 첨부 파일 목록

- **합격 실행 (스킬 수정 후 1차 시도)**:
  - `hook.log.jsonl`: `DH_HOOK_LOG` 전체(14줄)
  - `turn1-events.jsonl`, `turn1-last-message.md`: 1차 실행 이벤트 로그 및 마지막 메시지
  - `turn1-registry.json`, `turn1-questions.md`, `turn1-git-status.txt`: 1차 실행 직후 상태 스냅샷
  - `turn2-events.jsonl`, `turn2-last-message.md`: 2차 실행(세션 이어가기) 이벤트 로그 및 마지막 메시지
  - `final-registry.json`, `final-policy.md`, `final-decisions.md`, `final-questions.md`, `final-change.json`: 최종 정책·결정·질문·보관 변경 스냅샷
  - `final-src-example.ts.txt`, `final-src-example.test.ts.txt`: 구현된 코드 및 테스트 스냅샷
  - `final-check.txt`, `final-gate.txt`: 최종 `dh check` 및 `dh check --fast --gate merge` 실행 출력 및 종료 코드
- **실패 시도 기록 (스킬 수정 전 3회)**:
  - `pre-fix-attempts/attempt-1/{turn1-last-message.md,turn1-registry.json,turn2-last-message.md,hook.log.jsonl}`
  - `pre-fix-attempts/attempt-2/{turn1-last-message.md,turn1-registry.json,hook.log.jsonl}`
  - `pre-fix-attempts/attempt-3/{turn1-last-message.md,turn1-registry.json,hook.log.jsonl}`

## 미실행 에이전트 안내

- **Claude Code**: `2026-12-11` 오너 결정(`item 53` `e1991`, S4~S6 공통)에 따라 실제 실행·인증을 하지 않으며 공식 문서 기반 픽스처(`test/fixtures/hooks/claude/`)·단위 테스트·`sh -c` 검증만 유지한다(**문서 기반, 실제 실행 미검증**).
- **Gemini CLI**: `2026-12-06` 오너 결정 3(`item 45` `e760`)에 따라 실제 실행·인증을 하지 않으며 공식 스키마(`test/fixtures/schemas/gemini-settings.schema.json`)·문서 기반 픽스처(`test/fixtures/hooks/gemini/`)·단위 테스트·`sh -c` 검증만 유지한다(**문서 기반, 실제 실행 미검증**).
