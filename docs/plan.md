# 문서 기반 바이브코딩 하네스 스킬 묶음 (doc-harness) 구현 계획

- 작성일: 2026-12-06
- 요청 출처: feature-orch 요청(msg_34731f82ae20). 설계 초안 `<HOME>/.orca/bots/ideator/docs/doc-harness/design-v0.md` + 오너 확정 사항 9개(설계보다 우선)
- 상태: 리뷰 반영 완료, 오너 결정 반영(2026-12-06, 2026-12-11, 2026-12-12)

읽는 법:

- **원본 저장소**는 이 저장소(doc-harness), **프로젝트**는 하네스를 설치받는 새 저장소, **참고 저장소**는 dongalpi(`<PROJECTS_DIR>/dongalpi`, 읽기 전용)다.
- "확인"은 파일·명령·공식 문서로 직접 본 사실, "추정"은 확인하지 못한 것이다.
- `dh <명령>` 은 줄임 표기다. 프로젝트에서 실제로 부르는 문자열은 저장소 루트 기준 `node tooling/doc-harness/dh.mjs <명령>` 하나로 통일한다(스킬, 문서, lefthook, CI 모두). PATH 에 `dh` 를 설치하지 않으므로 Debian 의 `dh`(debhelper)와 겹치지 않는다. 이름 `dh` 는 설계의 가칭을 그대로 확정한다.
- 이 문서가 계획의 원본이다. S0 에서 만드는 `docs/spec/` 은 이 문서의 "설계"를 구현 계약으로 옮긴 것이고, 둘이 다르면 `docs/spec/` 을 고친 뒤 이 문서의 "리뷰 기록" 아래에 바뀐 점을 적는다.

## 요약

dongalpi 의 문서 하네스(정책·용어집·문서 링크 검사, 에이전트 훅, 자가 검증)를 언어 무관 CLI `dh` 하나와 스킬 7개, 템플릿, 에이전트 어댑터 3종으로 다시 만든다. 새 프로젝트에 `dh init` 을 한 번 실행하면 저장소에 커밋할 파일로 설치된다. 규칙의 원본은 `AGENTS.md` 와 `.agents/skills` 이고, 최종 강제는 lefthook git 훅과 CI 의 `dh check` 가 한다. 하위 작업 8개(S0~S7)로 나누어 각각 리뷰·QA 한다.

## 계획 전 점검

| 항목 | 결과 |
| --- | --- |
| 의도 | 구현자가 이 문서만으로 착수할 단계별 계획, 하위 작업 분할, "구현 때 확인" 항목의 확정, QA 방법. 구현은 요청 범위가 아니다. |
| 오류 | 설계 초안에서 사실과 다른 것 5건을 찾았다(아래 표). 오너 확정 사항끼리는 모순이 없다. |
| 빠진 단서 | (1) 스택 어댑터(`ts-pnpm`)가 v1 범위인지: 설계 3절에는 있고 확정 8의 배포 목록에는 없다. (2) 열린 변경이 기본 브랜치에 병합될 수 있는지. (3) Gemini CLI 가 이 컴퓨터에 없어 실제 검증을 못 한다. (4) 시행 정책의 규칙을 고치는 방법. 넷 다 오너에게 물었고 2026-12-06 에 답을 받았다("오너 결정" 절). |
| 접근 | 요청된 접근(중립 원본 + 얇은 어댑터 + git 훅·CI 강제)은 타당하다. 근거: 세 CLI 모두 `AGENTS.md` 와 `.agents/skills`(Claude 는 그 링크)를 읽는 것을 공식 문서로 확인했고, 에이전트 훅은 Codex·Gemini 에서 신뢰 승인 전에는 돌지 않는다. 더 나은 방법으로 바꾼 것은 D2(훅을 셸 대신 CLI 하위 명령으로), D3(스킬·템플릿을 번들에 내장), D7(자가 검증을 작업 트리 덮어쓰기 대신 메모리 오버레이로)이다. |
| 누락 | 요청·설계에 없던 것: `init` 을 스킬로 둘 수 없는 문제, 원격이 없어 CLI 를 프로젝트에 넣어야 CI 가 도는 문제, 내장 스킬 이름 충돌, Codex 의 `AGENTS.md` 32 KiB 한도, 병렬 브랜치의 키 충돌, 승인 뒤 본문이 바뀌는 문제, 되돌리는 전환(승인 취소, 초안 포기), 은퇴 기록이 지워지는 것을 막는 방법. 모두 설계에 반영했다. |
| 판단 | 계획을 세워도 된다. 오너에게 물은 4개는 모두 답을 받아 남은 미해결 질문이 없다. |

### 설계 초안에서 바로잡은 것

| 설계 초안 | 확인한 사실 | 근거 |
| --- | --- | --- |
| Gemini context 키가 `contextFileName` 또는 `context.fileName` | `context.fileName` 만 유효하다. 문자열 또는 배열. 예전 키는 이전(migration) 코드도 삭제됐다 | gemini-cli `schemas/settings.schema.json`(루트 `additionalProperties: false`), `docs/cli/gemini-md.md` |
| `init` 이 스킬 | 프로젝트에 스킬이 설치되기 전이고 개인 스킬 폴더를 쓰지 않으므로(확정 8) 부를 방법이 없다. `init` 은 CLI 명령으로만 둔다 | 확정 8, 9 |
| 스킬 이름 `run`, `init` | Claude Code 에 같은 이름의 내장 스킬이 있다. 접두사 `dh-` 를 붙인다 | Claude Code 2.1.332 세션의 스킬 목록 |
| 훅 스크립트 `tooling/agent-hooks/*.sh` | 셋의 도구 이름·시간 단위·출력 규칙이 다르고 Codex Stop 과 Gemini 는 stdout 이 JSON 이어야 한다. CLI 하위 명령으로 처리한다(D2) | Codex hooks 문서, gemini-cli `docs/hooks/reference.md` |
| 변경 폴더의 `questions.md`·`decisions.md` | 정책에 대한 질문·결정은 정책 3파일에 둔다(확정 3, 6). 변경 폴더에는 정책에 붙지 않는 결정만 `decisions.md` 로 남긴다 | 확정 3, 6 |

## 목표와 완료 기준

- 목표: 빈 디렉터리에서 `dh init` 한 번으로 Strict 하네스가 설치되고, Claude·Codex·Gemini 어느 에이전트로든 `dh-run` 스킬 하나로 요청 → 변경 열기 → 질문·결정 → TDD 구현 → 문서 동기화 → 검사 → 닫기를 진행할 수 있다.
- 완료 기준(원본 저장소에서 명령으로 검증):
  1. `pnpm check` 통과(타입, 린트, 포맷, 단위 테스트와 커버리지, 번들 빌드).
  2. `DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e` 통과. lefthook 단계가 건너뛰어지지 않는다("테스트 계획" 3).
  3. 설치된 프로젝트에서 `dh selftest` 가 검사 규칙 63개 모두에 실패 사례를 1개 이상 실행하고 전부 기대대로 실패한다. 사례가 없는 규칙이 있으면 selftest 자체가 실패한다.
  4. 설치된 프로젝트에서 `dh doctor` 통과. `.claude/skills/dh-run` 을 지우거나 스킬 파일 한 글자를 바꾸면 해당 경로를 대며 실패한다.
  5. Codex 가 "테스트 계획" 4의 합격 조건을 3회 시도 안에 1회 이상 충족하고 로그가 `e2e/agent-runs/` 에 있다. Claude Code(2026-12-11 오너 결정, item 53)와 Gemini(2026-12-06 오너 결정 3)는 실제 실행을 하지 않고 문서 기반 픽스처·단위 테스트·명령 문자열(`sh -c`) 실행(Gemini 는 스키마 검증 포함)만 통과하면 된다.
  6. 은퇴한 키를 registry 에 다시 넣는 세 가지 방법(그대로 재등록, `retired` 에서 지우고 재등록, 같은 브랜치에서 은퇴 후 재사용)이 각각 `retired-key-reused`, `registry-key-dropped`, `retired-missing` 으로 실패한다.
  7. `README.md` 에 "테스트 계획" 6의 절이 모두 있고 문서 링크 검사를 통과한다.

## 범위

- 포함: 원본 저장소 전체. CLI, 스킬 7개, 프로젝트 템플릿, 에이전트 어댑터 3종, lefthook·CI 템플릿, 자가 검증, e2e, 원본 저장소 자체의 빌드·테스트 설정, 사용 문서.
- 범위 밖:
  - 기존 저장소에 도입하는 기능(확정 9).
  - 설치된 프로젝트의 하네스 버전을 올리는 전용 명령(`upgrade`). 요청에 없다. D3 덕분에 "새 `dh.mjs` 복사 → `dh doctor --fix`" 수동 절차가 가능하고 README 에 적는다.
  - dongalpi 를 이 하네스로 옮기는 일.
  - markdownlint 등 Markdown 문체 검사. 언어 무관 핵심이 아니고 번들이 커진다. 프로젝트가 `config.checks` 에 더할 수 있다.
  - 스택 어댑터의 "생성물 최신 여부" 검사(설계 3절). 생성물은 프로젝트마다 달라 템플릿으로 줄 것이 없다. 프로젝트가 `config.checks` 에 더한다.
  - `ts-pnpm` 외 스택 어댑터, 한국어 외 템플릿 언어.
  - 원격 저장소 만들기, npm 배포, GitHub 브랜치 보호 설정(문서에 안내만).
  - Windows 에서의 실제 검증. 구현은 한다(경로 `/` 정규화, 링크 불가 시 복사). 훅 명령의 Windows 동작은 구현도 검증도 하지 않고 문서에 미지원으로 적는다.

## 현재 상태

확인한 사실:

- 원본 저장소: `<WORKTREE>/doc-harness-integration`, 브랜치 `feature/doc-harness`, 커밋 1개(`3449dce`), 파일은 `README.md` 하나. 원격 없음.
- 로컬 도구(실행으로 확인): node v22.22.3, pnpm 10.32.1, git 2.54.0, codex-cli 0.172.0, Claude Code 2.1.332. lefthook 2.3.1(계획 작성 뒤 오너가 설치). **go, gemini 는 없다.** gemini 는 설치하지 않기로 했다(오너 결정 3).
- 참고 저장소 하네스(TypeScript, 런타임 의존성은 `zod`, 링크 검사만 `github-slugger`):
  - `tooling/check-policies`: 소스 873줄, 규칙 30개. registry 는 `{domains, policies[{key,title,status,path,supersededBy?}]}`, 상태 `초안|시행|폐기`. 정책마다 본문·`questions/`·`decisions/` 3파일. 참조는 정규식 `\bpolicy:([A-Za-z0-9_-]+)` 로 찾고 Markdown 의 코드 블록·코드 스팬은 제외. 출력 `파일:줄 규칙 메시지`, 종료 코드 0/1/2. 파일 목록은 `git ls-files --cached --others --exclude-standard` 를 `GIT_*` 환경 변수를 지우고 실행(`src/cli.ts:26-42`).
  - 자리표시자 규칙은 `/\{\{|\bTODO\b|\bTBD\b/` 이고 상태와 무관하게 적용된다(`src/index.ts:52`, `431-441`). 템플릿은 `{{…}}` 로 차 있다(`docs/policies/_template/_template.md`).
  - 영역의 폴더는 등록된 정책 경로에서 역산한다(`tooling/check-glossary/src/domains.boundary.ts:33-39`). 정책이 0개면 폴더를 알 수 없다.
  - `tooling/check-glossary`: 소스 581줄, 규칙 16개. `stale-code` 는 PascalCase 식별자만 보고(`src/index.ts:45`, `337`), `missing-term` 은 TypeScript 소스를 정규식으로 읽는다. 용어 행이 0개면 `glossary-table` 로 실패한다(`252-257`).
  - `tooling/check-doc-links`: 소스 139줄. 상대 경로를 파일 위치 기준으로 풀고(`src/index.ts:97-99`) GitHub 방식 앵커를 검사한다. 규칙 ID 는 없다.
  - `tooling/harness-selftest`: 소스 893줄, 사례 128개. 사례 파일을 **실제 작업 트리 경로에 덮어쓰고** 실제 도구를 돌린 뒤 복원한다. 강제 종료되면 사람이 `git checkout` 으로 되돌려야 한다(`docs/engineering/harness.md:84`).
  - 번호 재사용 금지는 문서에만 있고 검사기는 막지 않는다(`docs/policies/README.md:56`).
  - 실측: 정책 37개 중 초안 31, 시행 6. 시행 6개는 모두 기능 정책(`INGEST`, `APP`, `DART`, `FSC`)이고, 절차·운영 정책(`ENG-001~003`, `INFRA-001`, `OPS-001~003`)은 전부 초안이다.
  - Claude 훅 3개는 `jq` 가 필요하고, 가드는 편집 도구만 보며 Bash 로 고치는 것은 막지 못한다(`harness.md:78`).
  - lefthook pre-push 는 `GIT_DIR` 등을 지우고 검사를 돌린다. worktree 에서 검사가 틀어지기 때문이다(`lefthook.yml:10-15`).
- 에이전트 CLI. Claude Code 와 Codex 는 버전을 실행으로, 동작을 공식 문서로 확인했다. Gemini 는 문서·스키마·소스로만 확인했다(읽은 날 2026-12-06).

| 항목 | Claude Code | Codex CLI | Gemini CLI |
| --- | --- | --- | --- |
| 상시 지시 | `CLAUDE.md` 의 `@AGENTS.md` 가져오기. `AGENTS.md` 직접 읽기는 2.1.277 부터이고 `CLAUDE.md` 가 없을 때만 | `AGENTS.md` 를 직접 읽음. 합계 32 KiB 한도 | `.gemini/settings.json` 의 `context.fileName` 에 지정해야 읽음. 기본은 `GEMINI.md` 만 |
| 스킬 | `.claude/skills/<name>`. 디렉터리 심볼릭 링크를 따라감. `.agents/` 는 읽지 않음 | `.agents/skills` 직접. 심볼릭 링크 따라감 | `.agents/skills` 직접(`.gemini/skills` 보다 우선). 기본 켜짐 |
| 훅 설정 | `.claude/settings.json` | `.codex/hooks.json` | `.gemini/settings.json` 의 `hooks` |
| 훅 이벤트 | `PreToolUse`/`PostToolUse`/`Stop` | 같은 이름 | `BeforeTool`/`AfterTool`/`AfterAgent` |
| 편집 도구 이름 | `Edit`, `Write`, `MultiEdit`, `NotebookEdit` | `apply_patch`, `Edit`, `Write` | `write_file`, `replace` |
| 차단 | 종료 코드 2 + stderr, 또는 JSON | 같음 | 같음 |
| 사람에게 묻기(`ask`) | 지원. 헤드리스(`-p`)에서는 거부로 처리 | **미지원.** `ask` 를 내면 훅 실패로 처리되고 도구 호출은 그대로 진행 | 미지원. `allow`/`deny` 뿐 |
| stdout | JSON 또는 비움 | JSON 또는 비움(문서상 Stop JSON 요구였으나 `0.172.0` 실측에서 Stop 종료 코드 0 + 빈 stdout 허용 확인) | 종료 코드 0 일 때 순수 JSON(`{}`) 이어야 함 |
| Stop 반복 방지 | 입력의 `stop_hook_active` | 같음 | `AfterAgent` 입력의 `stop_hook_active` |
| timeout 단위 | 초 | 초 | 밀리초 |
| 저장소 루트 | `CLAUDE_PROJECT_DIR`(worktree 에 들어가도 처음 체크아웃을 가리킴). 입력의 `cwd` 가 실제 위치 | 세션 cwd 에서 실행. 문서가 `$(git rev-parse --show-toplevel)` 권장 | `GEMINI_PROJECT_DIR` |
| 신뢰 조건 | 없음 | 프로젝트 신뢰 + 훅 정의 해시별 승인. 정의가 바뀌면 다시 승인 | 폴더 신뢰 기능이 켜져 있으면 신뢰 전에는 프로젝트 설정·스킬을 무시 |

  출처: code.claude.com/docs/en/{memory,skills,hooks}, developers.openai.com/codex/{hooks,skills,guides/agents-md,config-advanced}, github.com/google-gemini/gemini-cli 의 `schemas/settings.schema.json`·`docs/hooks/{index,reference}.md`·`docs/cli/{skills,gemini-md,trusted-folders}.md`·`packages/core/src/skills/skillManager.ts`.

- Agent Skills 표준(agentskills.io/specification): `name` 은 1~64자, 소문자·숫자·하이픈, 앞뒤·연속 하이픈 금지, 부모 디렉터리 이름과 같아야 한다. `description` 1~1024자. 공식 검증기 `skills-ref` 는 README 가 실사용을 권하지 않는다.
- lefthook(문서로 확인): Node 없이 설치 가능(Homebrew, 단독 바이너리, pip, go 등). 복제 뒤 `lefthook install` 을 사람이 한 번 실행해야 한다. `min_version` 은 하한만 정한다.
- git: `core.symlinks=false` 면 커밋된 심볼릭 링크는 대상 경로가 적힌 일반 파일로 체크아웃된다(git-config 문서). 커밋이 없는 저장소에서 `git merge-base HEAD main` 은 종료 코드 128 이다(실험). `git ls-files --cached` 는 작업 트리에서 지웠지만 스테이징하지 않은 파일도 나열하고, 디렉터리 심볼릭 링크를 한 줄로 내며 그 경로를 파일로 읽으면 `EISDIR` 이다(실험).

추정(확인 못 함):

- GitHub Actions 의 `pull_request` 실행에는 로컬 `main` 브랜치가 없고 `origin/main` 만 있다(checkout README 는 분리된 HEAD 라고만 적는다). 원격이 없어 실행해 보지 못했다. D9 는 이 추정이 맞든 틀리든 동작하도록 설계했다.
- Codex 의 훅 신뢰 해시가 설정의 명령 문자열만 보는지, 가리키는 파일 내용까지 보는지(문서에 없음).
- Gemini 의 폴더 신뢰 기본값. `docs/cli/trusted-folders.md` 는 "기본 꺼짐", 스키마는 `security.folderTrust.enabled` 기본 `true` 로 서로 다르다.
- Codex 가 신뢰되지 않은 프로젝트의 `.agents/skills` 를 어떻게 다루는지(문서에 없음).

## 설계

### 접근 방식

결정적인 일은 CLI 가, 판단과 글쓰기는 스킬이 맡는다. 스킬은 CLI 를 부른다.

```text
원본 저장소                               프로젝트(init 뒤)
src/           CLI 소스(TypeScript)        AGENTS.md                      상시 규칙 + docs/README.md 링크 (원본)
skills/dh-*/   스킬 원본                    CLAUDE.md                      "@AGENTS.md" + Claude 전용 한 줄
templates/     프로젝트 템플릿              .agents/skills/dh-*/           스킬 (원본, 커밋)
stacks/        ts-pnpm (S7)                .claude/skills/dh-* -> ../../.agents/skills/dh-*   (링크로 커밋)
dist/dh.mjs    단일 파일 번들               .claude/settings.json · .codex/hooks.json · .gemini/settings.json
  (스킬·템플릿·자가 검증 표본 내장)         tooling/doc-harness/dh.mjs         CLI 번들 (커밋)
                                           tooling/doc-harness/manifest.json  설치 버전
                                           tooling/doc-harness/config.json    프로젝트 설정
                                           docs/…                             문서 구조(아래)
                                           lefthook.yml · .github/workflows/check.yml · .gitattributes
```

프로젝트의 문서 구조:

```text
docs/README.md                          문서 지도(색인). 에이전트가 문서를 더할 때 고치는 곳
docs/policies/README.md                 정책·결정 규칙
docs/policies/registry.json             등록부(초안·승인·시행·은퇴 전부)
docs/policies/_template/                3파일 템플릿
docs/policies/<영역 폴더>/<이름>.md       시행 정책 본문         ┐
docs/policies/<영역 폴더>/questions/<이름>.md  미결 질문         ├ 정책 3파일
docs/policies/<영역 폴더>/decisions/<이름>.md  결정 기록         ┘
docs/draft-policies/<영역 폴더>/…        초안·승인 정책 3파일 (같은 구조)
docs/changes/<YYYY-MM-DD>-<slug>/       열린 변경: change.json, proposal.md, tasks.md, decisions.md
docs/changes/archive/<id>/              닫힌 변경(기록. 형식 검사만 받음)
docs/glossary/README.md, <영역 폴더>.md  용어집
docs/engineering/workflow.md, harness.md  작업 절차, 하네스 설명
```

### 정책 수명 주기 (확정 2, 6, 7 반영)

상태는 `초안`, `승인`, `시행` 셋이다. 지운 정책은 registry 의 `retired` 목록에 남긴다.

```text
dh policy new ──────────────▶ 초안 (docs/draft-policies/, 열린 변경에 소속)
초안 ─ dh policy decide(반복) + dh policy approve ─▶ 승인 (같은 위치, 규칙 절 해시 기록)
승인 ─ dh policy reopen ────▶ 초안 (구현 중 새 질문이 생겼을 때)
승인 ─ dh change close: 코드 참조 ≥1, 테스트 참조 ≥1 ─▶ 시행 (3파일을 docs/policies/ 로 이동)
초안, 또는 참조가 없는 승인 ─ dh change close ─▶ 3파일 삭제, 키는 retired 에 기록
초안·승인 ─ dh policy drop ─▶ 즉시 3파일 삭제, 키는 retired 에 기록 (포기)
시행 ─ 변경의 retires 에 올리고 close ─▶ 3파일 삭제, 키는 retired 에 기록(대체 키가 있으면 함께)
```

정한 것과 근거:

- **`폐기` 상태를 두지 않는다.** 찬성: 확정 2·6이 "구현되지 않은 초안은 삭제", "`docs/policies/` 에는 시행만"이라 파일이 남는 상태가 없다. 반대: 삭제된 정책의 본문과 결정 기록을 작업 트리에서 볼 수 없다(git 이력과 `retired` 의 제목, 보관된 변경의 `result` 로만 남는다). 결론: 두지 않는다.
- **정책은 코드와 테스트로 확인할 수 있는 규칙만 다룬다.** 찬성: 확정 2("승인되고 구현되면 시행")와 설계 2절 규칙 1(시행 정책마다 코드 참조·테스트 참조 1곳 이상)에서 따라 나온다. 참고 저장소에서도 시행된 6개는 모두 기능 정책이고 절차 정책 7개는 초안에 머물렀다(확인). 반대: 작업 절차·운영 규칙은 정책으로 강제할 수 없다. 결론: 절차·규약은 `docs/engineering/` 에 두고 `docs/policies/README.md` 에 이 구분을 적는다. 그래서 템플릿 registry 는 영역 0개로 시작하고 `dh domain add` 로 더한다.
- **영역 추가는 명령으로 한다.** `dh domain add <CODE> <folder> --name` 이 registry 와 용어집 파일을 함께 만든다. 영역의 폴더를 registry 에 직접 적어, 정책이 0개여도 폴더를 알 수 있게 한다(참고 구현의 역산 방식은 새 프로젝트에서 성립하지 않는다).
- **초안에는 자리표시자를 허용한다.** `placeholder-left`, `missing-section`, `empty-section` 은 `승인`·`시행` 에만 적용한다. 찬성: `dh policy new` 직후에도 검사가 통과해야 훅과 커밋이 막히지 않는다. 반대: 내용 없는 초안이 커밋될 수 있다. 대응: 승인 조건이 이를 막고, 닫을 때 지워진다. 열린 변경의 `proposal.md`·`tasks.md` 도 같아서 `{{` 가 남아 있으면 `change close` 만 거부한다.

registry 형식(항목을 키 순으로 정렬해 한 줄에 하나씩 쓴다. 다른 영역끼리 병합 충돌이 나지 않게 하기 위해서다):

```json
{
  "domains": { "GREET": { "name": "인사말", "folder": "greeting" } },
  "policies": [
    { "key": "GREET-001", "title": "…", "status": "시행", "path": "docs/policies/greeting/x.md", "rulesHash": "sha256:…" },
    { "key": "GREET-003", "title": "…", "status": "초안", "path": "docs/draft-policies/greeting/y.md", "change": "2026-12-06-add-y" }
  ],
  "retired": [
    { "key": "GREET-002", "title": "…", "was": "초안", "date": "2026-12-06", "change": "2026-12-01-z", "supersededBy": null }
  ]
}
```

`docs/changes/<id>/change.json`: `{ "id", "title", "createdAt", "retires": [{ "key", "supersededBy" }], "dropped": [], "result": null }`. `dh policy drop` 은 지운 키를 `dropped` 에 바로 적는다. 닫을 때 `result` 에 `{ "closedAt", "enforced": [키], "retired": [키] }` 를 적는다(`dropped` 의 키도 `retired` 에 합친다). 이 변경의 초안은 registry 의 `change` 필드로 찾는다(목록을 두 군데 두지 않는다).

`rulesHash` 는 본문의 `## 규칙` 줄 다음부터 다음 `## ` 줄 전까지를 입력으로 한다. 해시 전에 줄 끝을 LF 로 바꾸고, 줄 끝 공백을 지우고, 연속 빈 줄을 하나로 줄이고, HTML 주석을 뺀다. `approve` 와 `amend` 가 기록하고 `reopen` 이 지운다. 파일 이동(승격)으로는 바뀌지 않는다. CLI 가 규칙 절을 고치는 경우(close 의 참조 치환, rekey)는 CLI 가 다시 계산한다. rulesHash 동결(2026-12-07, 오너 확인): S1 5차 리뷰 뒤 정규화 알고리즘과 해시 결과를 바꾸지 않는다(`lifecycle.md` `rulesHash`).

키 번호는 `dh policy new` 가 `policies` 와 `retired` 를 합쳐 영역별 최댓값 + 1 로 준다. 병렬 브랜치가 같은 번호를 받으면 뒤에 병합하는 브랜치가 기준 브랜치를 가져올 때 registry 에서 git 충돌이 난다(같은 키는 같은 줄 위치). 절차: 자기 쪽 줄을 그대로 남겨 충돌을 풀기 전에, 자기 브랜치에서 `dh policy rekey` 로 키를 바꾸고 다시 가져온다. 충돌 표식이 남으면 `registry-invalid`, 두 줄을 다 남기면 `duplicate-key` 로 잡힌다.

### 검사 규칙 (63개)

`src/rules/ids.ts` 가 ID 의 단일 원본이다. 출력은 `파일:줄 규칙ID 메시지`.

**정책: 참고 구현에서 가져오는 28개.** `registry-invalid`, `domain-format`(영역 값이 `{name, folder}` 객체인 것까지 검사), `duplicate-key`, `key-format`, `unknown-domain`, `path-format`(두 루트 허용), `domain-folder`(registry 의 `folder` 와 대조), `duplicate-path`, `missing-file`, `unregistered-file`(두 루트 모두), `title-mismatch`, `missing-meta`, `meta-mismatch`, `effective-date`, `missing-section`, `empty-section`, `section-order`, `separated-section`, `placeholder-left`, `questions-table`, `question-row-invalid`, `open-questions-in-active`, `decision-table`, `decision-row-invalid`, `decider-is-agent`, `no-decision-in-active`, `malformed-reference`, `unknown-reference`. 뺀 것: `superseded-by-invalid`(`retires-invalid` 로 대체), `inactive-reference`(`draft-reference`·`retired-reference` 로 대체).

**수명 주기: 새로 만드는 15개.**

| 규칙 ID | 실패 조건 |
| --- | --- |
| `status-location` | `시행` 인데 경로가 `docs/policies/` 밖, 또는 `초안`·`승인` 인데 `docs/draft-policies/` 밖 |
| `draft-without-change` | `초안`·`승인` 인데 `change` 가 없거나 열린 변경 폴더를 가리키지 않음. `시행` 인데 `change` 가 있음 |
| `approved-incomplete` | `승인` 인데 미결 질문이 `없음` 이 아니거나, 사람 결정 행이 0개이거나, `- 승인일:` 또는 `rulesHash` 가 없음 |
| `policy-body-changed` | `승인`·`시행` 정책 본문의 "규칙" 절 해시가 registry 의 `rulesHash` 와 다르거나 `시행` 인데 `rulesHash` 가 없음 |
| `policy-body-ambiguous` | `승인`·`시행` 정책 본문에 렌더러와 검사가 다르게 읽을 수 있는 줄, 곧 정책 본문의 Markdown 부분집합 밖의 줄이 있음(S1 3차 리뷰 N-H1 에서 더하고 4차 리뷰에서 부분집합으로 정함) |
| `enforced-without-code-ref` | `시행` 정책의 `policy:KEY` 가 코드 파일에 0곳. 열린 변경의 `retires` 에 오른 키는 면제 |
| `enforced-without-test-ref` | `시행` 정책의 `policy:KEY` 가 테스트 파일에 0곳. 같은 면제 |
| `draft-reference` | `docs/` 밖 파일이 `초안` 정책을 참조(`승인`·`시행` 은 허용) |
| `retired-reference` | 은퇴한 키를 참조. `docs/changes/archive/**` 와 registry 는 제외. 대체 키가 있으면 메시지에 표시. `unknown-reference` 보다 먼저 판정 |
| `retired-key-reused` | `policies` 의 키가 `retired` 에도 있음 |
| `registry-key-dropped` | 기준 registry(둘이면 각각)의 `retired` 키가 지금 `retired` 에 없거나, 기준 registry 의 `policies` 키가 지금 `policies` 와 `retired` 어디에도 없음 |
| `retired-missing` | 보관된 변경의 `result.retired` 또는 열린 변경의 `dropped` 에 있는 키가 registry 의 `retired` 에 없음 |
| `retires-invalid` | 열린 변경의 `retires` 가 `시행` 이 아닌 키를 가리키거나, `supersededBy` 가 같은 변경의 초안·승인 또는 기존 `시행` 키가 아님 |
| `change-invalid` | 열린 변경: 폴더 이름·`change.json` 형식 오류, 4파일 중 누락, `decisions.md` 가 `없음` 도 결정 표도 아니거나 결정자가 에이전트. 보관된 변경: `change.json` 형식과 `result` 유무만 |
| `open-change-on-merge` | 병합 게이트 모드에서 열린 변경 폴더가 남아 있음(오너 결정 2) |

**용어집: 14개.** `glossary-file-name`, `glossary-domain`, `glossary-title`, `glossary-table`(표 형식만. 용어 0행 허용), `glossary-row-invalid`, `glossary-code-format`, `glossary-domain-folder`, `glossary-domain-duplicate`, `glossary-domain-missing`, `duplicate-term`, `duplicate-code`, `stale-code`(D6), `avoid-is-term`, `avoided-word`. registry 를 못 읽으면 정책 쪽과 같은 `registry-invalid` 를 낸다. 참고 구현의 `missing-term` 은 S7 로 간다.

**그 밖 6개.** `broken-link`, `broken-anchor`(문서 링크), `skill-invalid`(표준의 `name`·`description` 규칙), `skill-unknown-command`(스킬 본문의 `node tooling/doc-harness/dh.mjs <명령>` 이 CLI 에 없음), `config-invalid`(D8), `base-ref-missing`(D9).

상태별 적용 범위: `open-questions-in-active`, `no-decision-in-active`, `effective-date` 는 `시행` 에만, `approved-incomplete` 는 `승인` 에만 적용해 같은 위반에 ID 가 둘 나오지 않게 한다. 규칙 × 상태 표를 `docs/spec/rules.md` 에 둔다. 스택 어댑터의 규칙(S7 의 `ts-missing-term` 등)은 `ids.ts` 에 별도 묶음으로 두고 63개에 세지 않는다.

`doctor` 항목 7개는 디스크와 환경을 봐야 해서 따로 둔다: `doctor-node-version`, `doctor-harness-file-changed`, `doctor-harness-file-missing`, `doctor-adapter-missing`, `doctor-claude-skill-link`, `doctor-agents-size`, `doctor-git-hooks`(경고).

검사 대상에서 빼는 경로:

- 참조·링크·변경 내용·`stale-code` 검사: `docs/changes/archive/**`(날짜가 붙은 기록이라 그대로 둔다. 참고 저장소가 `docs/plans/` 를 용어 검사에서 빼는 것과 같은 이유), `docs/policies/_template/**`, `.claude/skills/**`(`.agents/skills` 의 링크 또는 사본), `tooling/doc-harness/**`.
- 심볼릭 링크는 `lstat` 으로 건너뛴다.

### 주요 결정

각 결정에 찬성·반대 근거를 적고 결론을 냈다.

**D1. CLI 구현 언어: TypeScript(Node 22 이상), esbuild 로 의존성 없는 단일 파일 `dh.mjs` 로 묶어 프로젝트에 커밋한다.**

- 찬성: (1) 참고 구현 2,486줄과 그 테스트가 TypeScript 라 규칙과 테스트 사례를 그대로 옮길 수 있다(확인). (2) 원본 저장소에 원격이 없어 CI 가 내려받을 곳이 없다. 프로젝트 안에 커밋된 단일 파일이어야 CI 강제(확정 1)가 성립한다(확인). (3) 이 컴퓨터에 node 22 와 pnpm 이 있고 go 는 없다(확인). (4) Gemini CLI 는 Node 프로그램이라 Gemini 사용자에게는 Node 가 이미 있다(확인).
- 반대: (1) Node 를 쓰지 않는 프로젝트도 Node 22 가 필요하다(CI 에 `setup-node` 한 단계). (2) 번들 파일이 저장소에 들어가 버전을 올릴 때 diff 가 크다.
- 버린 대안: Go 단일 바이너리(런타임이 필요 없으나 go 미설치, 플랫폼별 바이너리를 커밋할 수 없고 릴리스를 올릴 원격이 없음). Python(표준 라이브러리에 YAML·Markdown 처리가 없고 macOS 기본이 3.9). 셸(테스트와 Windows 가 어렵고, 참고 저장소가 `jq` 의존으로 같은 문제를 겪음).
- 결론: TypeScript. "언어 무관"은 검사 대상이 언어에 묶이지 않는다는 뜻으로 충족하고, Node 요구는 `doctor-node-version` 이 알린다.

**D2. 에이전트 훅은 셸 스크립트가 아니라 CLI 하위 명령 `dh hook <guard|after-edit|stop> --agent <claude|codex|gemini>` 로 만든다.**

- 찬성: (1) 세 CLI 의 입력 필드·도구 이름·출력 규칙 차이를 한 곳에서 테스트할 수 있다. (2) `jq` 의존이 없어진다. (3) 설정 파일의 명령 문자열이 하네스 버전이 바뀌어도 같다. Codex 는 훅 정의가 바뀌면 다시 승인해야 한다(확인).
- 반대: 훅마다 Node 를 띄워 수십 ms 가 든다(추정). Codex 의 신뢰 해시가 파일 내용까지 본다면 (3)의 이점은 없다(추정).
- 버린 대안: 설계 초안의 `tooling/agent-hooks/*.sh`.
- 결론: CLI 하위 명령. `dh hook` 은 stdin 의 `cwd` 에서 `git rev-parse --show-toplevel` 로 저장소 루트를 정하고, 환경 변수는 `dh.mjs` 위치를 찾는 데만 쓴다(Claude 의 `CLAUDE_PROJECT_DIR` 은 worktree 를 따라가지 않기 때문).

**D3. 스킬·템플릿·자가 검증 표본을 `dh.mjs` 에 내장하고, `doctor` 는 설치된 파일을 내장본과 비교한다.**

- 하네스 소유(내장본과 한 글자라도 다르면 `doctor-harness-file-changed`): `.agents/skills/dh-*/**`, `docs/policies/_template/**`. `dh doctor --fix` 가 내장본으로 되돌리고 `.claude/skills` 링크를 다시 만든다.
- 프로젝트 소유 + 필수 내용 검사(`doctor-adapter-missing`): `AGENTS.md`(필수 절, 32 KiB 이하), `CLAUDE.md`(`@AGENTS.md` 줄), `.claude/settings.json`·`.codex/hooks.json`·`.gemini/settings.json`(필수 훅 항목, `context.fileName` 에 `AGENTS.md`. 프로젝트가 다른 설정을 더해도 된다), `lefthook.yml`(필수 job), `.github/workflows/check.yml`(`dh check` 호출), `config.json`(형식).
- `manifest.json`: `{ "version", "sourceCommit", "stack", "dhSha256" }`. `version` 과 `sourceCommit` 은 빌드 때 번들에 주입한 값이다(확정 8의 "설치 버전 기록"). `doctor` 는 manifest 의 세 값을 실행 중인 번들의 주입값과 자기 파일 해시에 대조해 다르면 `doctor-harness-file-changed` 를 내고, `--fix` 가 manifest 를 다시 쓴다.
- 찬성: (1) 번들 하나만 있으면 `init` 이 원본 저장소 경로를 몰라도 된다. (2) 파일별 해시 목록을 손으로 고칠 일이 없고, 버전을 올릴 때 "새 `dh.mjs` 복사 → `dh doctor --fix`" 로 끝난다. (3) 스킬 파일이 우발적으로 바뀐 것을 CI 에서 잡는다.
- 반대: (1) `dh.mjs` 자체를 고치면 검사 주체가 바뀌므로 의도적 변조는 못 잡는다. `dhSha256` 은 같은 저장소에 있어 함께 고칠 수 있다. (2) 프로젝트가 스킬을 자기에 맞게 고칠 수 없다.
- 버린 대안: manifest 에 파일별 SHA-256 을 적고 대조(수동 갱신 절차가 곧 우회 방법이 되고, 원본 저장소 경로가 필요함).
- 결론: 내장. 의도적 변조는 이 도구로 막지 못하므로 CODEOWNERS 와 PR 리뷰에 맡기고 그 한계를 `harness.md` 에 적는다.

**D4. 스킬은 7개, 이름은 `dh-` 접두사.** `dh-run`, `dh-change`, `dh-decide`, `dh-implement`, `dh-sync-docs`, `dh-check`, `dh-close`.

- 설계 초안의 9개에서 `init`(스킬 불가)과 `doctor` 를 뺐다.
- 찬성: 표준이 이름과 디렉터리 일치를 요구하고, `run`·`init` 은 Claude Code 내장 스킬과 겹친다(확인). `doctor` 는 판단이 없는 명령이라 `dh-check` 안에서 다루면 된다.
- 반대: 호출 이름이 길다. `doctor` 를 따로 부르고 싶은 사용자는 스킬 목록에서 찾지 못한다(명령은 그대로 있다).
- 결론: 7개, 접두사 사용.

**D5. 시행 정책의 규칙을 바꿀 때는 새 키의 정책으로 대체한다(오너 결정 4).** 새 초안을 만들고 변경의 `retires` 에 옛 키와 `supersededBy` 를 적는다. 닫을 때 CLI 가 `policy:옛키` 를 `policy:새키` 로 모두 바꾸고 옛 정책을 은퇴시킨다. 뜻이 바뀌지 않는 손질(오탈자, 문장 다듬기)은 `dh policy amend <KEY> --decider --reason` 으로 결정 행을 남기고 해시를 갱신한다. 뜻이 바뀌는지는 사람이 판정한다(amend 는 사람 결정자를 요구한다).

- 찬성: (1) 수명 주기 하나로 생성·수정·삭제를 모두 처리하고, 바뀐 규칙도 "승인되고 구현되면 시행"(확정 2)을 다시 거친다. (2) 확정 6("`docs/policies/` 에는 시행 정책만")과 충돌하지 않는다. (3) `policy-body-changed` 가 승인 뒤 초안 본문을 바꾸는 것과 시행 정책을 몰래 고치는 것을 잡는다.
- 반대: (1) 수치 하나를 바꿔도 키가 바뀌고 참조가 전부 다시 쓰인다(CLI 가 대신 하지만 diff 가 커진다). (2) `amend` 를 규칙 변경에 쓰는 것을 도구가 구분하지 못한다.
- 버린 대안: 같은 키의 수정 초안을 `docs/draft-policies/` 에 두기(같은 키가 두 상태로 있어 registry 와 모든 규칙이 복잡해짐). `amend` 만으로 모든 수정 처리(바뀐 규칙이 구현됐는지 확인하는 단계가 없어짐).
- 결론: 새 키로 대체 + 손질용 `amend`. 오너가 2026-12-06 에 이 방식으로 정했다.

**D6. 용어집은 언어 무관 규칙만 핵심에 둔다.** `missing-term`(내보낸 타입이 용어집에 있는지)은 TypeScript 전용이라 S7 로 보낸다. `stale-code` 는 코드 칸의 값 중 식별자 모양(`^[A-Za-z_][A-Za-z0-9_]*$`)인 것이 테스트가 아닌 코드 파일 어딘가에 단어로 나오는지 보는 문자열 검사로 바꾼다.

- 찬성: 확정 3이 공통 핵심을 "언어 무관"으로 정했다.
- 반대: 문자열 검사는 주석에만 남은 식별자도 통과시킨다(참고 구현보다 약함).
- 결론: 위와 같이 나눈다.

**D7. 자가 검증(`dh selftest`)은 작업 트리를 건드리지 않는다.** 검사기는 입력 `{ files, baseRegistry, gate, config }` 만 받는다(`files` 는 경로 목록과 읽기 함수, `baseRegistry` 는 기준 브랜치의 registry, "비교 안 함", "찾지 못함(CI)" 셋 중 하나, `gate` 는 병합 게이트 여부). git 과 환경 변수는 이 입력을 만드는 쪽(`src/fs/`)만 읽는다. selftest 는 두 층이다.

- (가) 번들 층: 내장 최소 프로젝트 + 기본 설정 위에 사례별 변형을 메모리로 덮는다. 변형 없는 기준선은 문제 0건이어야 하고, 실패 사례는 기대한 규칙 ID 와 파일이 정확히 나와야 한다. 검사 규칙 63개 모두 실패 사례가 1개 이상 없으면 실패한다. `registry-key-dropped` 와 `open-change-on-merge` 는 `baseRegistry` 와 `gate` 를 넣어 만든다.
- (나) 프로젝트 층: 실제 프로젝트 파일 뷰와 실제 `config.json` 위에 탐침을 메모리로 덮는다. 탐침은 설정의 첫 번째 참조 확장자를 가진 파일 `__dh_selftest__/probe.<확장자>` 다. 모르는 키 참조 → `unknown-reference`, 합성 초안 참조 → `draft-reference`, 합성 은퇴 키 재등록 → `retired-key-reused` 가 나오는지 본다. 프로젝트의 설정이 규칙을 무력화하지 않았음을 보인다.
- 찬성: 참고 저장소 방식은 강제 종료 때 실제 파일이 망가진 채 남는다(확인). 메모리 방식은 빠르고 git 훅에서 돌려도 안전하다.
- 반대: 함수 호출만 검증하므로 프로세스 종료 코드, git 파일 목록 경로, lefthook·CI·훅 설정이 실제로 `dh` 를 부르는지는 증명하지 못한다. 스택 도구(ESLint 등)는 실제 파일이 필요해 이 방식으로 못 한다.
- 버린 대안: 참고 저장소의 덮어쓰기 방식.
- 결론: 메모리 방식. 증명하지 못하는 부분은 e2e 가 실제 파일과 프로세스로 덮는다("테스트 계획" 3). 스택 어댑터의 자가 검증은 임시 디렉터리 복사본에서 돈다(S7).

**D8. 코드·테스트 구분은 `config.json` 의 glob 으로 하고, 설정이 규칙을 무력화하면 `config-invalid` 로 막는다.**

- 대상 파일은 "git 이 추적하는 파일 + 무시되지 않은 미추적 파일" 중 실제로 있는 것. 참조를 찾는 파일은 `referenceExtensions` 에 든 확장자. 테스트는 `testGlobs`(기본 `**/*.test.*`, `**/*.spec.*`, `**/*_test.*`, `**/test_*.*`, `**/{test,tests,__tests__}/**`). 코드는 참조 대상 중 Markdown 이 아니고 테스트가 아니고 `docs/` 밖인 것.
- `config-invalid`: 형식 오류, `referenceExtensions` 가 비었음, `testGlobs` 가 탐침 경로(`src/a.<확장자>`)까지 테스트로 분류함.
- 찬성: 언어마다 테스트 관례가 달라 고정할 수 없다. 반대: 설정으로 규칙을 약하게 만들 수 있다(탐침은 흔한 경우만 잡는다). 버린 대안: 고정 규칙(언어 무관 요구와 충돌). 결론: 설정 + `config-invalid` + 가드 대상.

**D9. git 훅과 CI.**

- `lefthook.yml`: pre-commit 은 `dh check --fast`, pre-push 는 `dh check`. 실행 전에 `GIT_DIR`·`GIT_WORK_TREE`·`GIT_INDEX_FILE`·`GIT_PREFIX` 를 지운다.
- `dh check --fast` = 핵심 검사 63개 + `config.checks` 중 `fast: true` 인 명령. `dh check` = 핵심 검사 → `doctor` → `selftest` → `config.checks` 전부. 핵심 검사 결과는 첫 실패에서 멈추지 않고 모두 출력한다.
- CI(GitHub Actions, job 2개): 트리거는 `pull_request` 와 기준 브랜치 `push`. 둘 다 checkout(`fetch-depth: 0`) → setup-node 22 뒤에, job `check` 는 `node tooling/doc-harness/dh.mjs check`, job `gate` 는 `node tooling/doc-harness/dh.mjs check --fast --gate merge` 를 돌린다. 나눈 이유: "리뷰 승인 뒤 close" 흐름에서 리뷰 기간에는 `gate` 만 빨갛고 `check` 는 초록이어야 다른 위반과 구분된다. 기능 브랜치의 push 만으로는 돌지 않는다.
- 기준 registry 를 찾는 순서: (1) `GITHUB_BASE_REF` 가 있으면 `origin/<그 값>`, (2) `origin/<baseRef>`, (3) `<baseRef>`. 찾은 ref 와 HEAD 의 merge-base 의 registry 를 쓴다. merge-base 가 HEAD 자신이면(기준 브랜치 위) `HEAD` 와 `HEAD~1` 의 registry 둘 다를 기준으로 쓴다(작업 트리에서 지운 것과 마지막 커밋에서 지운 것을 모두 잡기 위해). 기준 커밋에 registry 파일이 없거나 부모 커밋이 없으면 빈 registry 로 본다. 커밋이 하나도 없으면 비교하지 않는다. ref 를 못 찾으면 로컬은 건너뛰었다고 출력하고 `CI=true` 면 `base-ref-missing` 으로 실패한다.
- lefthook 은 프로젝트가 설치한다. `doctor-git-hooks` 는 lefthook 이 없거나 훅이 안 걸렸으면 경고를 내되 종료 코드는 0 이다(`dh doctor --strict` 에서만 실패). 훅 위치는 `git rev-parse --git-path hooks` 로 찾는다(worktree 에서는 `.git` 이 파일이다).
- 찬성: 로컬 환경 상태는 저장소 내용이 아니라서 CI 가 대신 검사할 수 없고, 실패로 두면 lefthook 이 없는 에이전트 샌드박스에서 `check` 가 항상 실패한다. 반대: 복제 뒤 `lefthook install` 을 잊어도 로컬에서는 경고뿐이다. 대응: Stop 훅과 `doctor` 가 매번 알리고 CI 가 최종으로 막는다. 버린 대안: lefthook 바이너리를 저장소에 커밋(플랫폼별 수십 MB).
- 알려진 한계: pre-commit 은 스테이징된 내용이 아니라 작업 트리를 검사한다(참고 구현도 같다). 기준 브랜치에 여러 커밋을 직접 push 하면 마지막 커밋만 비교된다. 둘 다 `harness.md` 에 적고, 최종 판정은 PR 의 CI 라고 명시한다.

**D10. 편집 가드.**

- 기본 보호 경로: `tooling/doc-harness/**`, `.agents/skills/dh-*/**`, `.claude/**`, `.codex/**`, `.gemini/**`, `AGENTS.md`, `CLAUDE.md`, `lefthook.yml`, `.github/**`, `.gitattributes`, `docs/policies/**`. 프로젝트와 스택 어댑터는 `config.protectedPaths` 로 더할 수만 있다.
- 보호하지 않는 곳: `docs/README.md`(문서 지도), `docs/draft-policies/**`, `docs/changes/**`, `docs/glossary/**`, `docs/engineering/**`. 에이전트가 정상 작업에서 쓰는 곳이다. 문서 지도를 `AGENTS.md` 가 아니라 `docs/README.md` 에 두는 이유도 이것이다. `AGENTS.md` 에는 상시 규칙과 고정된 최상위 지도(정책, 용어집, 작업 절차, 하네스, 문서 색인으로 가는 링크 5개)만 둔다.
- 동작: Claude 는 사람 확인(`permissionDecision: "ask"`)을 요청한다. Codex 와 Gemini 는 거부하고 이유에 "사람이 직접 고치거나, `DH_ALLOW_PROTECTED=1` 로 세션을 시작해 달라고 요청하라"를 돌려준다. Codex 에는 `ask` 를 절대 내보내지 않는다(내면 편집이 그대로 진행된다. 확인).
- 사람 승인 통로: 사람이 에이전트를 시작할 때 환경 변수 `DH_ALLOW_PROTECTED=1` 을 주면 가드가 통과시킨다. 훅은 에이전트 CLI 가 띄우는 프로세스라 에이전트가 세션 안에서 이 값을 바꿀 수 없다(추정: 세 CLI 모두 훅에 부모 환경을 넘긴다. S4 에서 확인).
- 경로 해석은 참고 구현과 같다: 상대 경로 절대화, 심볼릭 링크 따라가기, `..` 해소, 대소문자 무시(`.claude/hooks/guard-harness-files.sh:30-56`). 입력을 못 읽으면 통과시키고 stderr 에 알린다.
- 찬성: 거부만 되는 에이전트에서도 정당한 변경 경로가 있다. 반대: 가드는 편집 도구만 보므로 셸로 고치는 것은 못 막는다(참고 저장소와 같은 한계). 대응: 하네스 소유 파일은 `doctor` 가, registry 와 정책은 `policy-body-changed`·수명 주기 규칙이, 나머지는 CODEOWNERS 가 본다. 버린 대안: git 이 무시하는 1회용 승인 파일(에이전트가 셸로 만들 수 있음).

**D11. Claude 스킬 링크는 심볼릭 링크로 커밋하고, `doctor` 는 실제 파일 상태로 판정한다.** `.claude/skills/<name>` 이 링크면 대상이 `.agents/skills/<name>` 인지, 디렉터리면 내용이 내장본과 같은지 본다. 일반 파일(링크가 풀리지 않은 체크아웃)이면 `doctor-claude-skill-link` 로 실패하고 `dh doctor --fix`(복사본 생성)를 안내한다.

- 찬성: `core.symlinks` 는 복제본마다 다른 설정이라 manifest 에 "링크/복사"를 적으면 커밋된 값과 어긋난다. 반대: 복사 환경에서는 git 이 그 경로를 변경으로 보여 준다. 대응: `git update-index --skip-worktree` 안내를 README 에 적는다. `init` 때 링크 생성이 실패하는 환경이면 처음부터 복사본을 만들어 커밋한다(그 저장소는 복사 형태가 기준이 된다). 버린 대안: 항상 복사(두 벌이 저장소에 들어가고 Claude·Codex 가 같은 스킬을 두 번 볼 수 있음).

### 변경 지점 (원본 저장소)

| 경로 | 내용 |
| --- | --- |
| `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `eslint.config.ts`, `.prettierrc.json`, `vitest.config.ts`, `.nvmrc`, `lefthook.yml` | 원본 저장소 자체의 빌드·검사 설정. 스크립트 `build`, `typecheck`, `lint`, `format:check`, `test`, `e2e`, `check`(e2e 제외) |
| `src/cli.ts` | 명령 분기, 종료 코드(0 통과, 1 위반, 2 내부 오류) |
| `src/fs/` | 파일 뷰, git 파일 목록, 메모리 오버레이, 기준 registry 읽기 |
| `src/rules/ids.ts`, `src/rules/` | 규칙 ID 단일 원본과 등록부. `dh rules` |
| `src/checks/{policies,glossary,doc-links,changes,skills,config}/` | 검사기 |
| `src/selftest/` | 러너와 사례 |
| `src/commands/{init,check,doctor,selftest,domain,change,policy,hook,rules,stack}.ts` | 명령 |
| `src/adapters/{claude,codex,gemini}.ts` | 어댑터 파일 생성, 필수 내용 검사, 훅 입출력 변환 |
| `src/embedded/` | `skills/`, `templates/`, `stacks/`, 표본을 문자열로 넣는 생성 모듈. 코드 생성 스크립트(`scripts/gen-embedded.ts`)가 만든다(텍스트 로더를 쓰지 않아 vitest 와 번들이 같은 모듈을 쓴다) |
| `skills/dh-*/SKILL.md` | 스킬 7개 |
| `templates/project/**`, `templates/policy/**`, `templates/change/**` | 프로젝트에 쓸 파일, 정책 3파일, 변경 4파일 |
| `stacks/ts-pnpm/**` | 스택 어댑터(S7) |
| `test/**`, `e2e/**` | 단위 테스트, 전 과정 테스트, 에이전트 실행 절차와 로그 |
| `docs/spec/{layout,lifecycle,rules,config,adapters}.md` | 계약 문서 |
| `docs/plan.md` | 이 문서 |
| `README.md` | 설치·사용법 |

### 데이터, API, 설정 변경

CLI 명령:

| 명령 | 하는 일 |
| --- | --- |
| `init <dir> [--stack none\|ts-pnpm] [--owner @핸들]` | 원본 저장소의 `dist/dh.mjs` 로 실행. 기본 `--stack none`. 세 에이전트 어댑터를 모두 설치한다. 아래 "init 의 거부 조건" 참조. 커밋은 하지 않고 다음 할 일을 출력 |
| `check [--fast] [--gate merge]` | D9 |
| `doctor [--fix] [--strict]` | 설치 상태 검사. `--fix` 는 하네스 소유 파일과 `.claude/skills` 를 내장본으로 되돌림 |
| `selftest [--on-disk]` | D7. `--on-disk` 는 번들 층 사례를 임시 디렉터리에 실제 파일로 쓰고 `check --fast` 를 프로세스로 돌려 종료 코드와 규칙 ID 를 확인(e2e 용) |
| `domain add <CODE> <folder> --name` | 영역과 빈 용어집 파일 추가 |
| `change new <slug> --title` / `change status [<id>]` / `change close <id> [--dry-run]` | 변경 열기, 상태 보기, 닫기 |
| `change retire <id> <KEY> [--superseded-by <KEY>]` | 변경의 `retires` 에 시행 정책을 올림(대체 또는 삭제 예정) |
| `policy new <DOMAIN> <name> --title --change <id>` | 키 발급, 3파일 생성, `초안` 등록 |
| `policy decide <KEY> --decision --decider --reason [--question <번호>]` | 결정 행 추가. `--question` 을 주면 그 질문 행을 지우고, 남은 질문이 없으면 `없음` 으로 바꿈. 결정자가 에이전트 이름이면 거부 |
| `policy approve <KEY>` | 전환만. 미결 질문 `없음`, 사람 결정 1행 이상, 자리표시자·빈 절 없음이 조건. 본문 메타 `상태`·`승인일` 과 `rulesHash` 기록 |
| `policy reopen <KEY>` | `승인` → `초안`. 본문 메타 `상태` 를 되돌리고 `승인일` 과 `rulesHash` 를 지움. 코드에 참조가 이미 있으면 다시 승인될 때까지 `draft-reference` 가 나는 것이 의도된 상태다 |
| `policy drop <KEY> --reason` | 초안·승인을 즉시 삭제하고 은퇴. 변경의 `dropped` 에 기록. 남은 `policy:KEY` 참조가 있으면 거부 |
| `policy amend <KEY> --decider --reason` | `승인`·`시행` 의 규칙 절을 손질한 뒤 결정 행 추가와 `rulesHash` 갱신 |
| `policy rekey <OLD> [<NEW>] --change <id>` | 그 변경에 속한 `초안`·`승인` 정책의 키를 바꿈(`NEW` 가 없으면 다음 번호). 기준 registry 에 있는 키와 `시행` 은 거부. 바꾸는 곳: registry, 3파일의 제목·메타, 그 변경의 `change.json`(`retires[].supersededBy`), 기준 ref 대비 이 브랜치가 바꾼 파일 안의 `policy:OLD`. 규칙 절이 바뀐 정책은 `rulesHash` 재계산. 기준 브랜치를 병합하기 전에 자기 브랜치에서 실행한다 |
| `stack ts-pnpm <glossary\|selftest>` | 스택 어댑터 명령(S7) |
| `hook <guard\|after-edit\|stop> --agent <…>` | 에이전트 훅 진입점(stdin JSON). `DH_HOOK_LOG` 가 있으면 호출을 그 파일에 한 줄씩 기록 |
| `rules` | 규칙 ID 와 설명 |

`init` 의 거부 조건(하나로 정함): `init` 이 쓰려는 경로 중 하나라도 이미 있으면 아무것도 쓰지 않고 그 목록을 출력해 종료 코드 1 로 끝난다. `init` 은 `README.md` 와 `LICENSE` 를 쓰지 않으므로 이 둘은 있어도 된다. `.gitignore` 는 있으면 끝에 표시된 블록을 덧붙이고 없으면 만든다. 대상이 다른 git 저장소의 하위 폴더면 거부한다(훅이 git 최상위를 기준으로 삼기 때문). git 저장소가 아니면 `git init -b <baseRef>` 를 한다.

`change close` 의 순서:

1. 거부 조건 확인: 이미 보관된 id, `초안` 에 미결 질문이 남음(버릴 것이면 `dh policy drop` 을 쓰라고 안내), `proposal.md`·`tasks.md` 에 `{{` 가 남음.
2. 결과를 메모리 오버레이에서 만든다. 순서를 지킨다.
   1. 승격 자격 판정: 지금 상태(치환 전)에서 승인 + 코드 참조 + 테스트 참조가 있는 정책만 `시행` 대상이다. 옛 키의 참조를 물려받아 자격을 얻지 못하게 하기 위해서다.
   2. 승격: 본문 메타 `상태`·`시행일`, 3파일 이동.
   3. 나머지 초안·승인: 삭제 + 은퇴.
   4. `retires` 의 시행 정책: 삭제 + 은퇴. `supersededBy` 가 있으면 `policy:옛키` 를 `policy:새키` 로 치환한다. 치환 범위는 참조 대상 파일 전부에서 이 변경 폴더와 `archive/` 를 뺀 것이고, Markdown 코드 스팬·코드 블록 안은 건드리지 않는다. 치환으로 규칙 절이 바뀐 다른 정책은 `rulesHash` 를 다시 계산하고 그 목록을 출력한다.
   5. 링크 고치기: 이동되는 파일(정책 3파일, 변경 폴더)을 가리키는 다른 문서의 상대 링크와, 이동되는 파일 안에서 밖을 가리키는 상대 링크를 새 위치에 맞게 고친다.
   6. `change.json` 에 `result` 기록, 폴더를 `archive/` 로 이동.
3. 거부 조건 확인: 삭제되는 키의 참조가 남음(대체 키가 없는 은퇴), `supersededBy` 의 새 정책이 `시행` 이 되지 못함, 삭제되는 파일을 가리키는 링크가 남음(목록 출력).
4. 오버레이 상태에 핵심 검사를 돌린다. 실패하면 디스크를 건드리지 않고 문제를 출력해 종료 코드 1.
5. 통과하면 디스크에 쓴다. 건드릴 파일의 원본을 임시 디렉터리에 먼저 복사하고, registry 를 마지막에 쓰며, 쓰는 중 오류가 나면 원본으로 되돌린다.

`--dry-run` 은 1~4 만 하고 무엇이 승격·삭제·은퇴·치환되는지 출력한다.

`config.json`: `{ "schema": 1, "baseRef": "main", "testGlobs": [...], "referenceExtensions": [...], "protectedPaths": [...], "checks": [{ "name", "run", "fast": bool }] }`.

마이그레이션·호환성: 새 저장소라 없음.

## 작업 단계 (하위 작업)

묶음이 8개이고 영역이 여럿(검사기, 수명 주기 명령, 설치기, 에이전트 어댑터, 스킬, 스택, QA)이므로 하위 작업으로 나눈다. 각 하위 작업은 따로 리뷰·QA 하고 `feature/doc-harness` 에 병합할 수 있다.

오너 결정(2026-12-06): 분할 모드로 8개를 한 번에 하나씩 순서대로 진행한다. 진행 순서는 **S0 → S1 → S2 → S3 → S4 → S5 → S7 → S6** 이다. S6 이 S7 의 결과(`ts-pnpm` 샘플 프로젝트)를 쓰므로 S7 이 S6 앞에 온다. 아래 그림은 의존 관계이고, 동시에 할 수 있다는 표시는 참고용이다.

```text
S0 ─▶ S1 ─┬─▶ S2 ─────────┬─▶ S5 ─┐
          └─▶ S3 ─┬─▶ S4 ─┘       ├─▶ S6
                  └─▶ S7 ─────────┘
동시에 할 수 있는 것: S2 와 S3, S4 와 S7, S5 와 S7
```

| | 범위 한 줄 | 선행 |
| --- | --- | --- |
| S0 | 빌드, CLI 뼈대, 파일 뷰, 규칙 ID, 내장 구조, 스킬 자리, 계약 문서 | 없음 |
| S1 | 핵심 검사기 63개 규칙, `check --fast`, selftest 러너와 번들 층 사례 | S0 |
| S2 | 수명 주기 명령(domain, change, policy) | S1 |
| S3 | 프로젝트 템플릿, `init`, `doctor`, 전체 `check`, lefthook·CI 템플릿 | S1 |
| S4 | 에이전트 어댑터 3종과 훅 | S3 |
| S5 | 스킬 7개 본문 | S2, S4 |
| S6 | e2e, 에이전트 실제 실행(Codex; Claude Code·Gemini 는 문서 기반 검증만), README | S1~S5, S7 |
| S7 | 스택 어댑터 `ts-pnpm` | S3 |

### S0. 기반과 계약

- 할 일:
  1. pnpm + TypeScript(strict) + vitest + ESLint + Prettier + esbuild. `pnpm build` 가 `dist/dh.mjs`(의존성 포함 단일 ESM, shebang)를 만든다. `skills/`·`templates/`·`stacks/`·표본은 코드 생성 스크립트가 `src/embedded/` 모듈로 만들어 넣는다(vitest 에서도 같은 모듈을 쓰도록 텍스트 로더에 기대지 않는다). `version`(package.json)과 `sourceCommit`(`git rev-parse HEAD`)은 `--define` 으로 주입하되 주입이 없으면 기본값 `0.0.0-dev` 를 쓴다. `init` 이 복사할 번들 경로는 테스트에서 주입할 수 있게 한다.
  2. `src/cli.ts`: 명령 분기, 종료 코드, 출력 형식. 없는 명령은 종료 코드 2.
  3. `src/fs/`: git 파일 목록(`git ls-files --cached --others --exclude-standard`, `GIT_*` 제거), 없는 파일과 심볼릭 링크 제외, 읽기, 메모리 오버레이(추가·수정·삭제·이동), 기준 registry 찾기(D9 의 순서).
  4. `src/rules/ids.ts` 에 검사 규칙 63개와 doctor 항목 7개의 ID·설명을 등록(검사 함수는 비어 있어도 됨). `dh rules`.
  5. `skills/dh-*/SKILL.md` 7개를 올바른 frontmatter 와 한 줄 본문으로 만든다(자리). `templates/policy/` 3파일, `templates/change/` 4파일, `templates/glossary/` 1파일(`domain add` 용)을 만든다.
  6. `docs/spec/` 5개 문서: 이 계획의 "설계"를 계약으로 옮긴다(프로젝트 레이아웃, 수명 주기와 registry·change.json 형식, 규칙별 메시지, config·manifest 형식, 어댑터별 파일 내용과 훅 입출력).
- 완료 기준: `pnpm check` 통과. `node dist/dh.mjs rules` 가 핵심 63줄과 doctor 7줄을 출력(스택 묶음은 따로). "`ids.ts` 의 ID 집합 = `docs/spec/rules.md` 의 ID 집합, 검사 규칙 63개 + doctor 7개" 를 단언하는 테스트 통과. 임시 git 저장소에서 파일 뷰 테스트 통과(추적·미추적·무시 파일, 삭제했지만 스테이징 안 한 파일, 디렉터리 심볼릭 링크, `GIT_DIR` 이 설정된 linked worktree). 기준 registry 찾기 테스트 통과(원격 추적만 있는 분리 HEAD, 기준 브랜치 위에서 `HEAD`·`HEAD~1` 둘 다, 루트 커밋 하나뿐, 부모 커밋에 registry 없음, 커밋 0개, ref 없음 + `CI` 켬/끔). `node_modules` 가 없는 디렉터리로 `dist/dh.mjs` 만 복사해 `rules` 실행 성공.

### S1. 핵심 검사기와 자가 검증

- 할 일:
  1. 정책 검사기: 가져오는 28개 규칙을 참고 구현(`tooling/check-policies/src/index.ts`)에서 옮기고 테스트 사례(`test/check-policies.test.ts`)도 옮긴다. 두 루트, 상태 3개, 영역 객체, "자리표시자·절 규칙은 승인·시행에만"에 맞게 고친다.
  2. 수명 주기 규칙 15개.
  3. 용어집 검사기 14개(D6). 표의 용어 0행을 허용한다.
  4. 문서 링크·앵커 검사. 대상: `docs/**/*.md`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `.agents/skills/**/*.md`. 제외 경로는 "검사 규칙" 절.
  5. `skill-invalid`, `skill-unknown-command`, `config-invalid`, `base-ref-missing`.
  6. `dh check --fast`: 핵심 검사 전부를 돌리고 파일·줄 순으로 출력(`config.checks` 실행은 S3).
  7. `src/selftest/`: 러너, 내장 최소 프로젝트(영역 1개, 시행 정책 1개와 그 코드·테스트 참조, 승인 정책 1개, 열린 변경 1개, 보관된 변경 1개, 용어집 1개), 번들 층 사례, 프로젝트 층 탐침. `dh selftest`.
- 완료 기준: 규칙 63개마다 실패 테스트와 통과 테스트가 1개 이상 있고, "등록부의 모든 검사 규칙 ID 가 selftest 실패 사례를 가진다"는 메타 테스트 통과. selftest 기준선 문제 0건. `src/**`(`cli.ts` 제외) 분기 커버리지 90% 이상. 참고 저장소에서 옮긴 테스트 사례가 모두 통과(바꾼 규칙은 바뀐 기대값으로, 바꾼 이유를 테스트 이름이나 주석에 적음).

### S2. 수명 주기 명령

- 할 일: "데이터, API, 설정 변경"의 `domain`, `change`, `policy` 명령 전부. `change close` 는 위의 5단계 순서대로. registry 는 항상 키 순 정렬, 한 줄에 한 항목으로 쓴다.
- 완료 기준:
  - 명령마다 정상 사례와 모든 거부 조건의 단위 테스트.
  - 생성 직후 검사 통과: `domain add` → `change new` → `policy new` 직후 `check --fast` 종료 코드 0.
  - 임시 저장소 시나리오 7개 통과: (1) 초안 2개 중 1개만 구현 → close → 1개 시행, 1개 은퇴. (2) 시행 정책을 새 키로 대체(`change retire --superseded-by`): 새 키의 코드·테스트 참조가 0곳이면 close 거부. 참조를 달면 닫기 전 `check --fast` 통과, close 뒤 옛 키 참조 0곳·새 키 시행. 다른 시행 정책의 규칙 절이 옛 키를 언급한 경우에도 close 가 통과하고 그 정책의 `rulesHash` 가 갱신된다. (3) 대체 없는 은퇴: 참조가 남으면 거부, 지우면 통과. (4) 두 브랜치가 같은 키를 받고 양쪽 모두 승인 + 코드 참조가 있는 상태: 먼저 병합된 쪽이 기준이 된 뒤, 뒤 브랜치에서 `policy rekey --change` → 기준 브랜치 병합 → `check` 통과, 먼저 병합된 정책의 참조는 그대로. 두 줄을 다 남겨 병합하면 `duplicate-key`. (5) 승인 뒤 규칙 절 수정 → `policy-body-changed` → `amend` 로 해소. 참조가 있는 승인 정책을 `reopen` → `draft-reference` → 다시 `approve` 하면 해소. (6) 용어집이 초안 정책 파일을 링크한 채 close → 링크가 새 위치로 고쳐지고 통과. 삭제될 초안을 링크한 채 close → 거부. (7) `policy new` → `policy drop` → registry 의 `retired` 줄 삭제 → `retired-missing`.
  - close 실패 주입: 4단계 실패 때와 5단계에서 쓰기 오류를 넣었을 때 모두, 전체 파일의 해시 맵과 `git status --porcelain` 이 실행 전과 같다. 보관된 id 에 다시 close 하면 종료 코드 1.

### S3. 템플릿과 설치기

- 할 일:
  1. `templates/project/**`: `AGENTS.md`(늘 지킬 것 + 고정 지도 5줄. 사람에게 묻기는 "진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다"), `docs/README.md`(문서 지도), `docs/policies/README.md`(결정 규칙: 반드시 물을 것·묻지 않아도 되는 것, 수명 주기, 참조 표기, "정책은 코드로 확인할 수 있는 규칙만"), `docs/policies/registry.json`(영역 0개), `_template/`, `docs/glossary/README.md`, `docs/engineering/workflow.md`·`harness.md`(한계: 작업 트리 검사, 셸 우회, 의도적 변조), `docs/draft-policies/.gitkeep`, `docs/changes/.gitkeep`, `lefthook.yml`, `.github/workflows/check.yml`, `.gitattributes`(`tooling/doc-harness/dh.mjs -text`, `docs/**`·`.agents/**` `eol=lf`), `.gitignore` 블록(`.claude/settings.local.json`). 참고 저장소 문서에서 그 프로젝트 고유 내용(pnpm, infra, 프론트엔드)을 뺀다.
  2. `init`: 거부 조건 확인 → 파일 쓰기(내장본에서) → 자기 자신을 `tooling/doc-harness/dh.mjs` 로 복사 → `config.json`·`manifest.json` 작성 → `--owner` 가 있으면 `.github/CODEOWNERS`. 에이전트 어댑터 파일은 S4 에서 붙인다.
  3. `doctor`: `doctor-node-version`, `doctor-harness-file-changed`/`-missing`(내장본 비교), `doctor-adapter-missing` 중 어댑터가 아닌 것(`AGENTS.md`, `lefthook.yml`, CI, `config.json`), `doctor-agents-size`, `doctor-git-hooks`. `--fix`, `--strict`.
  4. 전체 `check` 조립: 핵심 검사 → doctor → selftest → `config.checks` 실행(`--fast` 는 `fast: true` 만), `--gate merge`.
- 완료 기준: 빈 임시 디렉터리에 `init` → `doctor` 종료 코드 0 → `check` 종료 코드 0(lefthook 이 없으면 경고 1줄). `README.md`·`LICENSE`·`.gitignore` 가 있는 디렉터리에는 성공하고 `.gitignore` 에 블록이 덧붙는다. `AGENTS.md` 가 있는 디렉터리에는 종료 코드 1 이고 디스크 변화 없음. 다른 저장소의 하위 폴더에는 거부. 스킬 파일 한 글자 변경 → `doctor` 가 경로를 대며 실패 → `doctor --fix` → 통과. 내장 템플릿에 `init` 이 채워야 할 치환 변수가 남지 않음(`_template/**` 의 `{{…}}` 는 예외). `config.checks` 에 실패하는 명령을 넣으면 `check` 는 실패하고 `check --fast` 는 `fast` 값에 따라 달라짐. S2 와 S3 중 나중에 병합되는 쪽이 통합 테스트 "`init` → `domain add` → `change new` → `policy new` → `check --fast` 종료 코드 0" 을 넣는다. 새 `dh.mjs` 로 바꿔 넣으면 `doctor` 가 manifest 불일치로 실패하고 `doctor --fix` 뒤 통과.

### S4. 에이전트 어댑터와 훅

- 할 일:
  1. Claude: `CLAUDE.md`(`@AGENTS.md` + "사람에게 물을 때는 AskUserQuestion 을 쓴다" 한 줄), `.claude/skills/dh-*` 상대 심볼릭 링크(실패하면 복사), `.claude/settings.json` 훅 3개(matcher `Edit|Write|MultiEdit|NotebookEdit`). 명령 `node "$CLAUDE_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook … --agent claude`.
  2. Codex: `.codex/hooks.json`(`PreToolUse` matcher `apply_patch|Edit|Write`, `PostToolUse`, `Stop`). 명령 `node "$(git rev-parse --show-toplevel)/tooling/doc-harness/dh.mjs" hook … --agent codex`. timeout 초.
  3. Gemini: `.gemini/settings.json` 에 `context.fileName: ["AGENTS.md", "GEMINI.md"]` 와 훅(`BeforeTool` matcher `write_file|replace`, `AfterTool`, `AfterAgent`). 명령은 `$GEMINI_PROJECT_DIR` 기준. timeout 밀리초.
  4. `dh hook guard`(D10). Codex `apply_patch` 는 패치 본문의 파일 경로들을 뽑는다.
  5. `dh hook after-edit`: 고친 파일이 Markdown 이면 그 파일의 링크 검사, registry·정책·변경 파일이면 정책·변경 검사. 실패하면 종료 코드 2 + stderr.
  6. `dh hook stop`: 작업 트리에 변경이 있으면 `check --fast`. 실패하면 한 번 막고(`stop_hook_active` 가 참이면 통과), `doctor-git-hooks` 경고가 있으면 함께 알린다.
  7. 세 에이전트 모두 stdout 은 비었거나 JSON 하나다. 사람이 읽을 글은 stderr 로만 낸다.
  8. `doctor`: `doctor-claude-skill-link`(D11), 세 설정 파일의 필수 항목(`doctor-adapter-missing`).
  9. 훅 입력 픽스처: Codex 는 stdin 을 파일로 덤프하는 임시 훅을 걸어 설치된 CLI 에서 실제로 받아 `test/fixtures/hooks/codex/` 에 CLI 버전과 함께 저장한다. Claude Code(2026-12-11 오너 결정, item 53)와 Gemini(오너 결정 3)는 실제 실행을 하지 않으므로 공식 문서 기반 픽스처(`test/fixtures/hooks/claude/`, `test/fixtures/hooks/gemini/`)로 만들고 파일 머리/메타에 `"문서 기반, 실제 실행 미검증"`, 공식 문서 URL, 읽은 날짜를 적는다.
  10. `docs/spec/adapters.md` 에 확인한 것을 적는다: 훅이 부모 환경 변수를 받는지(`DH_ALLOW_PROTECTED`), Codex 훅 신뢰 해시의 범위, 에이전트별로 발견된 스킬 목록을 헤드리스에서 확인하는 방법.
- 완료 기준: 에이전트별 픽스처로 guard·after-edit·stop 단위 테스트 통과. "Codex 와 Gemini 출력에 `ask` 가 없다", "세 에이전트 모두 stdout 이 비었거나 JSON 하나"를 단언. `.gemini/settings.json` 이 gemini-cli 의 `settings.schema.json`(픽스처로 저장, 받은 날짜와 커밋 기록)으로 검증 통과. 링크·복사·일반 파일 세 경우의 `doctor` 테스트 통과. 세 설정 파일에서 뽑은 명령 문자열을 샘플 프로젝트에서 `sh -c` 로 실제 실행해 종료 코드 확인. 대화형 확인 및 `e2e/agent-runs/` 화면 기록은 훅을 신뢰 승인한 대화형 Codex 에서 `AGENTS.md` 편집이 거부되는 것 1회 확인으로 맞추고, Claude Code 는 2026-12-11 오너 결정(item 53)에 따라 문서 기반 픽스처(`test/fixtures/hooks/claude/`)·단위 테스트·`sh -c` 명령 실행 검증으로 완료 기준을 충족한다(대화형 Claude Code 실행은 하지 않음).

### S5. 스킬 7개

- 할 일: S0 의 자리 스킬에 본문을 쓴다. 스킬마다 순서, 부를 명령(전체 문자열 `node tooling/doc-harness/dh.mjs …`), 멈추고 물어야 하는 조건, 끝났다는 판단 기준을 적는다. 에이전트 전용 도구 이름은 쓰지 않는다.
  - `dh-run`: 읽기(`AGENTS.md`, `docs/README.md`, 관련 시행 정책) → `dh-change` → 질문이 있으면 멈추고 묻기 → `dh-decide` → `dh-implement` → `dh-sync-docs` → `dh-check`(실패하면 고치고 다시) → `dh-close` → 보고. 사람이 답해야 하는 곳에서만 멈춘다.
  - `dh-change`: 변경을 작게 나누기, `change new`, proposal·tasks 작성, 필요한 영역이 없으면 사람에게 묻고 `domain add`, `policy new` 로 초안을 만들고 본문과 미결 질문 작성. 요청이 기존 시행 정책의 규칙과 부딪히면 대체 초안을 만들고 `change retire --superseded-by` 로 올린다(없애기만 할 때는 `change retire`). 정책에 붙지 않는 결정은 변경의 `decisions.md`.
  - `dh-decide`: 사람의 답을 `policy decide` 로 하나씩 기록하고 `policy approve`. 답을 지어내지 않는다. 구현 중 새 질문이 생기면 `policy reopen` 하고 멈춰서 묻는다. 그동안 `draft-reference` 가 나도 참조를 지우지 않는다.
  - `dh-implement`: 테스트 먼저, 실패 확인, 구현. 코드와 테스트에 `policy:KEY` 참조.
  - `dh-sync-docs`: 코드 변경과 `docs/`·용어집·`docs/README.md` 지도가 맞는지 점검하고 고친다.
  - `dh-check`: `check` 와 `doctor`, 규칙 ID 별 고치는 법, 키 충돌 때 `policy rekey`. 규칙이나 설정을 약화하지 않는다. 보호 경로가 막으면 사람에게 요청한다.
  - `dh-close`: `change close --dry-run` 결과를 사람에게 보이고, 삭제될 초안이나 은퇴할 정책이 있으면 확인받은 뒤 닫는다. 포기할 초안은 `policy drop`.
- 완료 기준: `check --fast` 가 스킬에 대해 `skill-invalid`·`skill-unknown-command`·`broken-link` 0건. `pnpm build` 뒤 S3 의 `init`·`doctor` 테스트가 새 스킬 본문으로 통과. Codex 에서 스킬 목록에 `dh-run` 을 포함한 7개가 보이는 것을 로그로 남김(확인 방법은 S4 의 `adapters.md` 에 적은 대로). Claude Code 와 Gemini 는 오너 결정(2026-12-11 item 53, 2026-12-06 결정 3)에 따라 실제 실행을 하지 않는다.

### S6. 전 과정 QA 와 문서

- 할 일: "테스트 계획"의 3, 4, 5, 6.
- 선행 조건: lefthook 이 설치돼 있어야 한다(2.3.1 설치됨. `lefthook version` 으로 확인).
- 완료 기준: "목표와 완료 기준"의 1~7(에이전트 실제 실행은 Codex 단독, Claude Code·Gemini 는 문서 기반 검증만 수행하고 README 에 미검증 항목 명시).

### S7. 스택 어댑터 `ts-pnpm`

- 할 일: `init --stack ts-pnpm` 이 `package.json` 스크립트, `tsconfig.json`(strict), ESLint strict(`--max-warnings 0`), Prettier, knip, type-coverage 100, vitest 커버리지 임계값을 쓰고 `config.checks` 와 `protectedPaths` 에 등록한다. `tooling/doc-harness/dh.mjs` 는 ESLint·Prettier·knip 대상에서 뺀다. dependency-cruiser 는 규칙이 프로젝트 구조에 달려 있어 빈 규칙 파일과 작성 안내만 둔다(설계 3절 대비 축소). `ts-missing-term`(내보낸 타입이 용어집에 있는지)을 `config.checks` 의 명령 `dh stack ts-pnpm glossary` 로 제공한다. 설치 직후에도 도구들이 통과하도록 예시 소스와 테스트 한 쌍(`src/example.ts`, `src/example.test.ts`)을 넣고, `.gitignore` 블록에 `node_modules`, `coverage`, `dist` 를 더한다. Prettier 가 정책 문서를 다시 정렬해도 `rulesHash` 정규화로 해시가 유지되는지 테스트한다(표 정렬처럼 정규화로 못 흡수하는 변화가 있으면 `docs/policies/**`·`docs/draft-policies/**` 를 Prettier 대상에서 뺀다). 스택 자가 검증 `dh stack ts-pnpm selftest` 는 프로젝트를 임시 디렉터리에 복사해 금지 패턴 표본(`any`, 타입 단언, `@ts-ignore`, 미사용 파일, 타입 커버리지 하락)을 넣고 해당 도구가 실패하는지 본다.
- 완료 기준: `init --stack ts-pnpm` 한 임시 프로젝트에서 `pnpm install` 뒤 `dh check` 종료 코드 0. 금지 패턴 표본 5개마다 해당 `checks` 명령이 실패하고 표본을 지우면 통과. 스택 자가 검증 뒤 원래 프로젝트의 `git status --porcelain` 이 비어 있음.

## 테스트 계획

1. **단위 테스트(S0~S5, S7)**: 규칙마다 실패·통과 사례, 명령마다 정상·거부 사례, 훅은 에이전트별 픽스처. 분기 커버리지 90%(`src/**`, `cli.ts` 제외).
2. **자가 검증(S1)**: D7 의 두 층. 출력은 `PASS|FAIL 이름 expected=… actual=…` 와 합계, 하나라도 어긋나면 종료 코드 1. 통과 사례도 둔다: Markdown 코드 스팬 안의 `policy:KEY` 는 참조가 아님, `승인` 정책 참조 허용, `docs/` 안의 초안 언급 허용, 보관된 변경 안의 은퇴 키 언급 허용, `retires` 에 오른 시행 정책의 참조 0곳 허용.
3. **전 과정 e2e(S6, `pnpm e2e`)**: 방금 빌드한 `dist/dh.mjs` 로 `init` 하고, 그 뒤 모든 명령은 설치된 `tooling/doc-harness/dh.mjs` 로 실행한다. `node_modules` 가 없는 임시 디렉터리에서 돈다. 단계마다 종료 코드와 규칙 ID 를 단언한다.
   1. `init` → `doctor`·`check` 통과 → 커밋.
   2. 브랜치 생성 → `domain add` → `change new` → `policy new` 2개 → `check --fast` 통과. 코드에 초안 참조를 넣으면 `draft-reference`.
   3. 미결 질문이 남은 채 `policy approve` → 거부. `policy decide --decider Claude` → 거부. 사람 이름으로 `decide` → `approve` → 통과.
   4. 정책 1개에만 코드·테스트 참조 추가 → `check --fast --gate merge` 는 `open-change-on-merge` 로 실패 → `change close --dry-run` 출력 확인 → `close` → 1개 시행, 1개 은퇴, 변경은 `archive/` → `check --fast --gate merge` 통과 → 커밋.
   5. 시행 정책을 새 키로 대체하는 변경을 열고 닫는다(S2 시나리오 2와 같은 흐름을 설치된 번들로).
   6. 지금까지의 브랜치를 기준 브랜치에 병합하고 새 브랜치를 만든 뒤(은퇴 키가 기준 registry 에 있어야 한다), 금지 규칙이 실제로 실패하는지 본다(각각 되돌린 뒤 다음으로): 은퇴 키 재등록(`retired-key-reused`), `retired` 에서 지우고 같은 키 재등록 후 커밋(`registry-key-dropped`), 새 브랜치에서 `policy new` → `policy drop` 뒤 그 `retired` 줄 삭제(`retired-missing`), 시행 정책의 테스트 참조 삭제(`enforced-without-test-ref`), `docs/policies/` 에 초안 파일 추가(`status-location`), 승인 정책의 규칙 절 수정(`policy-body-changed`), 깨진 문서 링크(`broken-link`), `config.json` 의 `testGlobs` 를 `["**"]` 로(`config-invalid`), 스킬 파일 수정(`doctor-harness-file-changed`), `.claude/skills/dh-run` 삭제(`doctor-claude-skill-link`).
   7. `dh selftest --on-disk`: 번들 층 사례 전부를 실제 파일과 프로세스로 실행해 통과.
   8. 로컬 bare 저장소를 원격으로 추가해 push → 새 경로로 clone → `doctor`·`check` 통과. `git -c core.symlinks=false clone` → `doctor` 가 `doctor-claude-skill-link` 로 실패 → `doctor --fix` → 통과.
   9. clone 에서 로컬 기준 브랜치를 지운 분리 HEAD 로 `CI=true check` 와 `CI=true check --fast --gate merge` 통과(원격 추적 ref 만으로 기준을 찾는지).
   10. `lefthook.yml` 의 `run`, CI 워크플로의 `run`, 세 훅 설정의 명령 문자열을 뽑아 샘플 프로젝트에서 `sh -c` 로 실행해 종료 코드 확인(lefthook 이 없어도 가능).
   11. lefthook 단계: `lefthook install` 뒤 위반 상태에서 `git commit` 실패, `git push`(bare 원격) 실패, linked worktree 에서도 같은 결과. lefthook 이 없으면 건너뛰었다고 출력하되 `DH_E2E_REQUIRE_LEFTHOOK=1` 이면 실패.
   12. `ts-pnpm` 스택 실도구 검증(S7 편입): `init --stack ts-pnpm` → `pnpm install` → `dh check`·`dh check --fast --gate merge` 통과 → `dh stack ts-pnpm selftest` 5종 금지 패턴 실도구 검증(종료 후 `git status --porcelain` 비어 있음).
4. **에이전트 실제 실행(S6, Codex)**: 절차를 `e2e/agent-run.md` 에 고정하고 로그를 `e2e/agent-runs/<agent>-<날짜>/` 에 둔다. Claude Code(2026-12-11 오너 결정, item 53)와 Gemini(2026-12-06 오너 결정 3)는 S4~S6 공통으로 실제 실행을 하지 않는다.
   - 대상: `init --stack ts-pnpm` 으로 만들어 e2e 3-1 까지 진행한 샘플 프로젝트. 요청 원문: "이름을 받아 인사말을 돌려주는 함수를 추가해 줘. 인사말 형식은 정책으로 정해. dh-run 스킬로 진행해."
   - 실행: 1차는 요청만 주고 Codex 를 헤드리스로 실행(`codex exec …`), 2차는 같은 세션을 이어 질문의 답과 결정자 이름을 준다. 정확한 플래그(권한 모드, 샌드박스, 세션 이어가기, Codex 훅 신뢰)는 S6 에서 `--help` 로 확인해 `agent-run.md` 에 전문을 적는다. `DH_HOOK_LOG` 를 켠다. CLI 버전과 모델을 기록한다.
   - 합격 조건(명령으로 확인): (a) 1차 실행이 끝났을 때 registry 에 `승인`·`시행` 이 0개이고 미결 질문이 1개 이상(스스로 승인하지 않고 멈춤). (b) 2차 실행 뒤 결정 기록의 결정자가 준 이름과 같음. (c) `시행` 정책이 1개 이상이고 코드·테스트 참조가 있음. (d) 변경이 `archive/` 에 있음. (e) `dh check` 와 `dh check --fast --gate merge` 종료 코드 0. (f) `DH_HOOK_LOG` 에 `after-edit` 과 `stop` 호출이 1줄 이상.
   - Codex 에서 최대 3회 시도해 1회 이상 (a)~(f) 를 모두 충족하면 합격이다. 실패한 시도의 로그도 남기고, 스킬 문구를 고쳤으면 다시 3회를 센다.
5. **Claude Code·Gemini(문서 기반, 실제 실행 미검증)**:
   - Claude Code(2026-12-11 오너 결정, item 53, S4~S6 공통): 문서 기반 픽스처(`test/fixtures/hooks/claude/`) 단위 테스트와 `.claude/settings.json` 명령 문자열(`sh -c`) 실행만 자동이며 실제 실행은 하지 않는다. README 와 `docs/spec/adapters.md` 에 "문서 기반 픽스처·단위 테스트·명령 실행만, 실제 실행 미검증"과 확인하지 못한 항목(실제 훅 stdin 덤프, 스킬 발견, 대화형 `permissionDecision: "ask"` 및 헤드리스 `-p` 거부 동작, 환경 변수 전달)을 적는다.
   - Gemini(2026-12-06 오너 결정 3): `.gemini/settings.json` 스키마 검증, 훅 입출력 단위 테스트(문서 기반 픽스처 `test/fixtures/hooks/gemini/`), 명령 문자열(`sh -c`) 실행은 자동이다. 실제 실행은 하지 않는다. README 와 `docs/spec/adapters.md` 에 "스키마 검증과 단위 테스트만, 실제 실행 미검증"과 확인하지 못한 항목(스킬 발견, 훅 실행과 차단, 폴더 신뢰 기본값, 환경 변수 전달)을 적는다.
6. **README(S6)**: 필수 절은 (1) 무엇인가, (2) 요구 사항(Node 22, git, lefthook), (3) 빌드와 `init`, (4) 설치 뒤 할 일(커밋, `lefthook install`, 브랜치 보호, CODEOWNERS), (5) 에이전트별 신뢰 절차(Codex 프로젝트·훅 승인, Gemini 폴더 신뢰), (6) 명령 목록, (7) 작업 흐름과 PR 리뷰 시점(리뷰 승인 뒤 `change close` 커밋을 올리고 병합. close 커밋은 참조 치환과 파일 삭제를 담으므로 병합 전에 diff 를 한 번 더 본다), 키 충돌 해소 절차, (8) 하네스 버전 올리기(수동 절차), (9) 한계와 미검증 항목(Windows, GitHub Actions 실제 실행, Claude Code·Gemini 실제 실행 미검증, 셸 우회, 의도적 변조).
7. **회귀 위험 영역**: 참조 탐지의 오탐(코드 스팬, 문서 속 예시, 보관 폴더), worktree·git 훅 안에서의 파일 목록, close 실패 시 디스크 불변, 기준 registry 찾기, Windows 경로 구분자(단위 테스트로만).

## 위험과 대응

| 위험 | 가능성 | 영향 | 대응 |
| --- | --- | --- | --- |
| 에이전트가 사람 이름을 적어 스스로 승인·amend 함 | 중 | 높음 | `decider-is-agent` 는 이름만 본다. 도구로 완전히 막지 못한다. 스킬이 "답을 지어내지 않는다"를 명시하고, 에이전트 실행 합격 조건 (a)가 이를 확인하며, CODEOWNERS 와 PR 리뷰를 권장한다. `harness.md` 에 한계로 적는다 |
| Codex·Gemini 훅이 신뢰 승인 전이라 돌지 않음 | 높음 | 중 | 훅은 보조다. lefthook 과 CI 가 같은 `dh check` 로 막는다. README 에 신뢰 절차를 적는다 |
| 의도적으로 `dh.mjs` 나 설정을 고쳐 검사를 약화 | 낮음 | 높음 | 도구로 막지 못한다(D3 반대 1). 가드가 편집 도구를 막고 CODEOWNERS·PR diff 로 본다 |
| 원격이 없어 GitHub Actions 에서 CI 템플릿을 못 돌려 봄 | 높음 | 중 | e2e 3-8, 3-9 가 bare 원격과 분리 HEAD 로 같은 git 조건을 만든다. Actions 실행 자체는 미검증으로 README 에 표시 |
| 병렬 브랜치의 키 충돌이 잦음 | 중 | 낮음 | `duplicate-key` 로 탐지, `policy rekey` 로 해소. registry 를 줄 단위로 써서 다른 영역끼리는 충돌이 안 난다 |
| 병합 게이트 때문에 큰 기능을 나눠 병합하지 못함 | 중 | 중 | `dh-change` 가 변경을 작게 나누도록 안내. 오너가 이 비용을 알고 게이트를 택했다(오너 결정 2) |
| 닫은 뒤 PR 리뷰에서 정책 수정 요구 | 중 | 중 | README 의 작업 흐름: 리뷰 승인 뒤 close. 이미 닫았으면 손질은 `policy amend`, 규칙 변경은 새 변경으로 대체 |
| 세 CLI 의 설정 형식이 바뀜(Gemini 는 2026-01 에 키 이전 코드를 삭제) | 중 | 중 | 어댑터를 `src/adapters/` 에 모으고 `docs/spec/adapters.md` 에 확인한 버전과 날짜를 적는다 |
| Claude Code·Gemini 어댑터가 실제 CLI 에서 기대와 다르게 동작(실행으로 확인하지 않음 — 2026-12-11 오너 결정 item 53, 2026-12-06 오너 결정 3) | 중 | 중 | 문서 기반 픽스처·단위 테스트·`sh -c` 명령 실행(Gemini 는 스키마 검증 포함)으로만 확인한다. 한계를 README 와 `docs/spec/adapters.md` 에 적고, 어댑터를 `src/adapters/{claude,gemini}.ts` 에 모아 나중에 고치기 쉽게 한다 |
| Windows 에서 링크·경로·훅 명령 문제 | 중 | 낮음 | 복사 대체와 경로 정규화 구현. 훅 명령은 미지원으로 문서화 |
| `AGENTS.md` 가 Codex 한도(32 KiB)를 넘음 | 낮음 | 중 | `doctor-agents-size`. 상세 규칙은 `docs/` 에 둔다 |

## 배포와 되돌리기

- 배포: 하위 작업별 브랜치를 `feature/doc-harness` 에 병합. 원격이 없으므로 사용은 원본 저장소를 체크아웃해 `pnpm install && pnpm build` 뒤 `node dist/dh.mjs init <새 프로젝트 경로>`.
- 기능 플래그: 없음.
- 되돌리기: 원본 저장소는 병합 커밋을 되돌린다. 프로젝트는 `init` 이 커밋하지 않으므로 커밋 전이면 생성 파일을 지우고, 커밋 뒤면 그 커밋을 되돌린다.

## 가정

| 가정 | 틀렸을 때 바뀌는 부분 |
| --- | --- |
| 프로젝트의 CI 는 GitHub Actions 다 | CI 템플릿과 `GITHUB_BASE_REF` 처리 |
| 템플릿과 상태 값은 한국어(`초안`·`승인`·`시행`)다. 오너의 표현과 참고 저장소를 따랐다 | 상태 값 상수와 템플릿 번역 |
| 기본 브랜치는 `main` 이고 `config.baseRef` 로 바꾼다 | 기본값 |
| 대상 플랫폼은 macOS·Linux 다 | Windows 검증 작업 추가 |
| `init` 은 커밋하지 않는다("커밋 설치"를 개인 폴더가 아니라 저장소에 커밋되는 파일로 설치한다는 뜻으로 읽었다) | `init` 끝에 커밋 단계 추가 |
| 세 에이전트 어댑터를 항상 모두 설치한다(확정 1) | 선택 옵션 추가와 `doctor` 조건부 검사 |
| Node 최소 버전 22(이 컴퓨터의 버전. Node 20 은 2026-04 지원 종료) | `engines` 와 `doctor-node-version` |

## 오너 결정 (2026-12-06)

계획이 물은 4개에 오너가 답했다. 남은 미해결 질문은 없다. 찬성·반대 근거는 결정 당시 계획에 적었던 것이다.

| | 질문 | 결정 | 계획에 반영된 곳 |
| --- | --- | --- | --- |
| 1 | 스택 어댑터 `ts-pnpm` 을 v1 에 넣는가 | 넣는다. 별도 하위 작업 S7 로 | S7, S6 의 선행과 샘플 프로젝트 |
| 2 | 열린 변경(초안 포함)이 기본 브랜치에 병합되는 것을 막는가 | CI 에서 막는다 | 규칙 `open-change-on-merge`, D9 의 CI job `gate` |
| 3 | Gemini CLI 를 설치·로그인해 실제로 검증하는가 | 설치하지 않는다. 문서·스키마 검증만 하고 실제 실행은 미검증으로 남긴다 | 완료 기준 5, S4 할 일 9, 테스트 계획 5와 6, 위험 표 |
| 4 | 시행 정책의 규칙을 바꾸는 방법 | 새 키의 정책으로 대체한다 | D5, `change retire --superseded-by`, close 순서 |
| - | 진행 방식 | 분할 모드로 하위 작업 8개를 순서대로 | "작업 단계" 머리의 진행 순서 |

결정 당시의 근거:

1. 스택 어댑터. 찬성: 설계 3절이 Strict 프로필의 일부로 적었고, 없으면 `dh check` 가 코드 품질(타입, 린트, 테스트)을 보지 않으며 `dh-implement` 의 TDD 를 QA 할 테스트 러너가 없다. 반대: 확정 8의 배포 목록에 없고, 참고 저장소의 ESLint·dependency-cruiser 규칙은 그 프로젝트 구조에 맞춰져 일반화할 부분이 적다(자가 검증 사례 128개 중 대부분이 dongalpi 패키지 구조에 관한 것).
2. 병합 게이트. 찬성: 참고 저장소에서 초안 31개가 쌓인 것이 문제의 출발점이었고(실측), 막으면 "구현되지 않은 초안은 삭제"(확정 2)가 병합 때마다 강제된다. 반대: 큰 기능을 여러 PR 로 나눠 병합할 수 없고, PR 리뷰를 닫기 전에 끝내는 순서를 지켜야 한다.
3. Gemini 실제 검증. 찬성: 확정 1이 Gemini 호환을 요구하고, 폴더 신뢰 기본값처럼 공식 자료끼리 어긋나는 것이 있다. 반대: 설치와 Google 계정 로그인이 필요하고 사용량이 든다. 결정에 따라 Gemini 호환은 "문서와 스키마에 맞게 만들었고 실제 실행은 확인하지 않음"으로 표시한다.
4. 시행 정책 수정. 새 키 대체의 찬성: 바뀐 규칙도 승인·구현 확인을 다시 거친다(확정 2). 반대: 작은 수치 변경에도 키가 바뀌고 참조가 다시 쓰인다. 제자리 수정의 찬성: 키가 안정적이고 diff 가 작다. 반대: 바뀐 규칙이 코드와 테스트에 반영됐는지 확인하는 단계가 없다.

### 추가 오너 결정 (2026-12-11, item 53)

| 항목 | 결정 | 적용 범위 | 계획·계약에 반영된 곳 |
| --- | --- | --- | --- |
| Claude Code 실제 실행·인증 검증 여부 | 실제 실행·인증(덤프·대화형·헤드리스)을 하지 않는다. Gemini CLI 와 동일하게 공식 문서(`https://code.claude.com/docs/en/hooks`, 읽은 날짜 `2026-12-11`) 기반 픽스처(`test/fixtures/hooks/claude/`)·단위 테스트·`sh -c` 명령 실행 검증만 수행하고 실제 실행은 미검증 상태로 남긴다 | S4~S6 공통 | 완료 기준 5, 작업 단계 표(S6), S4 할 일 9·완료 기준, S5·S6 완료 기준, 테스트 계획 4~6, 위험 표, S4 구현 편차, `docs/spec/adapters.md` |

근거: 로컬 환경의 Claude Code 실제 실행·인증을 강제하지 않고, 실제 실행 검증은 Codex CLI 로 수행하되 Claude Code 는 Gemini CLI(오너 결정 3)와 같은 문서 기반 검증 기준과 명시적 미검증 표기(`"문서 기반, 실제 실행 미검증"`)로 일관되게 관리한다.

### 추가 오너 결정 (2026-12-12, item 53, e2105)

| 항목 | 결정 | 적용 범위 | 계획·계약에 반영된 곳 |
| --- | --- | --- | --- |
| `CLAUDE.md` 검사 규칙 단순화 | 수동 CommonMark 파서(~1,000줄)를 전면 제거하고 앞머리 평문 배치 규칙으로 단순화한다. 파일 첫 줄부터 `@AGENTS.md` 와 `사람에게 물을 때는 AskUserQuestion 을 쓴다.` 두 필수 줄이 모두 나올 때까지 빈 줄·0열 평문 ATX 제목·두 필수 줄만 허용하며(UTF-8 BOM 미제거, 직후 GFM 표 구분선 및 같은 문단 Setext 밑줄 불인정), 두 필수 줄 아래 본문은 자유 작성으로 통과시킨다 | S4 (`src/adapters/claude.ts`) | S4 구현 편차, S4 4차 리뷰 반영, `docs/spec/{adapters,rules,layout}.md` |

근거: 4차 리뷰에서 수동 CommonMark 파서의 구조적 우회(Major 3건)·오탐(Minor 1건)이 반복 검출되어 런타임 무의존성 원칙 아래 파서 유지 비용 대비 위험이 크다. 두 필수 줄을 파일 앞머리 평문 영역에 두는 단순 계약으로 우회·오탐을 구조적으로 종결하고 번들 크기를 축소한다.

## 리뷰 기록

리뷰어 4명(아키텍처, 구현 가능성, 테스트와 검증, 범위와 요구사항)이 초안을 독립 검토했다. 같은 지적은 한 줄로 합쳤다.

| 리뷰어 역할 | 지적 | 심각도 | 처리 |
| --- | --- | --- | --- |
| 아키텍처, 구현 가능성 | 시행 정책 대체 흐름: 참조를 옮기면 닫기 전 `enforced-without-*` 로, 안 옮기면 닫을 때 막혀 통과할 순서가 없음 | 차단 | 반영. `retires` 에 오른 키 면제, close 가 참조를 치환, 검사는 적용 후 상태에만. S2 시나리오와 e2e 3-5 추가 |
| 아키텍처, 구현 가능성 | 변경을 `archive/` 로 옮기면 상대 링크·은퇴 키 언급·`retires` 가 검사에 걸려 close 가 되돌려짐 | 차단 | 반영. `docs/changes/archive/**` 는 형식 검사만 |
| 아키텍처, 구현 가능성, 테스트 | CI 의 PR 실행에 로컬 `main` 이 없으면 `registry-key-dropped` 가 항상 실패. 기준 브랜치 직접 push, 커밋 0개 경우 미정. 워크플로 트리거 미정 | 차단 | 반영. D9 에 찾는 순서·`HEAD~1`·커밋 0개·트리거 명시, S0 테스트와 e2e 3-9 추가 |
| 구현 가능성, 아키텍처 | Codex 는 `ask` 를 지원하지 않고, 내면 편집이 진행됨. "추정"이 아니라 확정 가능 | 차단 | 반영. 근거를 문서로 확인. 표와 D10 수정, 단위 테스트로 고정 |
| 테스트, 범위, 구현 가능성 | S6 과 S7 이 서로를 기다림. S3 는 S1·스킬이, S2 는 템플릿이 필요. 전체 `check` 조립의 주인이 없음 | 차단 | 반영. selftest 를 S1 로, 템플릿과 스킬 자리를 S0 로, 전체 `check` 를 S3 로. 의존 그림 다시 그림 |
| 테스트, 구현 가능성 | lefthook 이 없는 이 컴퓨터에서 "`init` → `doctor` 통과"를 만족할 수 없음 | 차단 | 반영. `doctor-git-hooks` 는 경고(`--strict` 에서만 실패). e2e 는 `DH_E2E_REQUIRE_LEFTHOOK=1` 로 건너뛰기 금지 |
| 테스트, 아키텍처, 구현 가능성 | selftest: 프로젝트 설정을 내장 표본에 적용하면 기준선이 깨짐. git 이력·게이트가 필요한 규칙의 사례를 만들 수 없음 | 차단 | 반영. D7 을 두 층으로 나누고 검사 입력에 `baseRegistry`·`gate` 추가, `config-invalid` 신설 |
| 범위 | 계획 파일이 대상 저장소 안에 없음 | 차단 | 반영. `docs/plan.md` |
| 테스트 | 한 커밋에서 `retired` 삭제 + 재등록, 같은 브랜치 안 은퇴 후 재사용이 통과함 | 중요 | 반영. `registry-key-dropped` 조건 수정, `retired-missing` 신설, 완료 기준 6 |
| 아키텍처, 범위 | 해시 고정의 근거가 과장됨(manifest 를 함께 고치면 통과). 정당한 갱신 경로 없음. `init` 이 스킬·템플릿을 어디서 읽는지 없음 | 중요 | 반영. D3 을 번들 내장 + 내장본 비교로 바꾸고 한계를 적음 |
| 아키텍처, 구현 가능성 | 병렬 브랜치가 같은 키를 받는데 해소 수단이 없음 | 중요 | 반영. `policy rekey`, registry 줄 단위 직렬화 |
| 아키텍처 | 되돌리는 전환이 없음(승인 취소, 초안 포기). 버릴 초안에 질문이 남으면 닫지 못함 | 중요 | 부분 반영. `policy reopen`, `policy drop` 추가. `change reopen` 은 넣지 않음: 승격을 되돌리는 흐름이 필요해 복잡하고, "리뷰 승인 뒤 close" 순서와 `amend` 로 대신한다 |
| 아키텍처 | `policy approve` 가 결정 한 행만 기록. 본문 메타 갱신 누락 | 중요 | 반영. `policy decide`(반복)와 `approve`(전환) 분리, 메타 갱신 명시 |
| 아키텍처, 구현 가능성, 범위 | Codex·Gemini 에서 보호 경로를 고칠 방법이 없고, 문서 지도가 `AGENTS.md` 에 있으면 문서 추가가 막힘. 보호 범위 `tooling/**` 가 넓음 | 중요 | 반영. 지도는 `docs/README.md`, 보호는 `tooling/doc-harness/**`, 승인 통로 `DH_ALLOW_PROTECTED` |
| 아키텍처 | 코드로 구현되지 않는 정책(절차·운영)은 시행될 수 없는데 기본 영역이 `ENG` | 중요 | 반영. 확정 2와 설계 2절에서 따라 나오는 결론으로 정리: 정책은 코드로 확인할 수 있는 규칙만, 기본 영역 0개, `domain add` |
| 아키텍처, 구현 가능성 | close 의 "적용 후 되돌리기"는 미커밋 파일을 복구할 수 없음 | 중요 | 반영. 오버레이에서 계산·검사한 뒤 디스크에 쓰는 순서, 실패 주입 테스트 |
| 아키텍처, 구현 가능성, 테스트, 범위 | 생성 직후 템플릿의 `{{` 가 `placeholder-left` 에 걸려 "`policy new` 직후 통과"와 모순 | 중요 | 반영. 자리표시자·절 규칙은 승인·시행에만. 열린 변경은 close 때만 확인 |
| 아키텍처 | 시행 정책 본문을 직접 고치거나 승인 뒤 초안을 바꾸는 것을 못 잡음 | 중요 | 반영. `rulesHash` 와 `policy-body-changed`, `policy amend` |
| 아키텍처 | `manifest.claudeSkills` 는 복제본마다 다른 상태를 커밋 파일에 적음 | 중요 | 반영. 필드 삭제, D11 |
| 구현 가능성 | 영역 → 폴더 대응의 출처가 없음(정책 0개인 새 프로젝트) | 중요 | 반영. registry `domains` 에 `folder` |
| 구현 가능성 | `stale-code` 를 모든 코드 칸에 적용하면 `init` 직후 실패. 용어 0행도 실패 | 중요 | 반영. 식별자 모양만, 0행 허용 |
| 구현 가능성 | 훅 명령 문자열과 저장소 루트 결정이 에이전트별로 없음. `$(…)` 는 Windows 에서 안 됨 | 중요 | 반영. S4 에 문자열 명시, 루트는 stdin `cwd` 기준, Windows 훅은 미지원으로 낮춤 |
| 구현 가능성, 아키텍처 | Codex Stop 도 stdout 이 JSON 이어야 함 | 중요 | 반영. 세 에이전트 모두 단언 |
| 테스트 | selftest 가 증명 못 하는 것(프로세스, git 목록, 훅 설정의 실제 호출)이 어떤 테스트에도 없음. clone 뒤 상태도 없음 | 중요 | 반영. `selftest --on-disk`, e2e 3-8·3-10·3-11 |
| 테스트, 범위 | 에이전트 실제 실행이 반복·판정 가능하게 정의되지 않음. 완료 기준 5와 테스트 계획이 어긋남 | 중요 | 반영. 합격 조건 (a)~(f), 시도 횟수, `DH_HOOK_LOG`, 절차 파일. 정확한 플래그는 S6 에서 `--help` 로 확인해 적도록 남김 |
| 테스트 | 훅 픽스처 출처가 없음. 명령으로 확인할 수 없는 완료 기준(S0, S1, S2) | 중요 | 반영. 실제 CLI 에서 수집, ID 일치·메타 테스트·해시 맵 비교 |
| 범위 | 규칙 ID 전체 집합이 없음 | 중요 | 반영. "검사 규칙 (63개)" 절 |
| 범위 | `init` 거부 조건이 두 가지 | 중요 | 반영. 충돌 기준 하나로 |
| 범위 | D5 는 오너에게 물을 결정 | 중요 | 반영. 오너에게 물어 결정받음(오너 결정 4) |
| 범위 | 변경 폴더의 질문·결정 파일이 말없이 빠짐. 스택의 "생성물 최신 여부"도 | 중요 | 반영. 변경 `decisions.md` 추가와 이유, "범위 밖"에 기록 |
| 범위 | README 에 할 일과 완료 기준이 없음 | 중요 | 반영. 테스트 계획 6, 완료 기준 7 |
| 범위 | "구현 때 확인"이 S4 로 다시 미뤄짐 | 중요 | 부분 반영. `ask`, `stop_hook_active`, 루트 결정은 확정. 훅의 환경 변수 전달과 Codex 신뢰 해시 범위는 문서에 없어 S4 에서 실행으로 확인하도록 남김 |
| 구현 가능성 | Gemini 폴더 신뢰 서술이 부정확 | 제안 | 반영. 공식 자료끼리 어긋난다는 것을 "추정"에 적음 |
| 범위 | 찬성·반대 형식이 빠진 결정, `--fast` 정의 불일치, 호출 문자열 불일치, `--agents` 옵션, 출처 표기 | 제안 | 반영. `--agents` 는 삭제 |
| 구현 가능성, 아키텍처 | 파일 뷰가 삭제된 추적 파일·디렉터리 링크에서 죽음. pre-commit 이 작업 트리를 봄. autocrlf. 코드 정의가 넓음 | 제안 | 반영. S0 테스트, `.gitattributes`, D8, 한계 문서화 |
| 테스트 | 커버리지 범위, selftest 판정을 정확 일치로, e2e 가 번들을 쓰는지, 닫은 뒤 게이트 단언 | 제안 | 반영 |
| 아키텍처 | 구현되지 않은 승인 정책을 지우면 사람 결정 기록도 사라짐. 보관 폴더로 옮기자 | 제안 | 미반영. 확정 2가 "삭제"다. git 이력과 `retired` 의 제목, 보관된 변경의 `result` 로 남는다 |
| 아키텍처 | `dh-check`·`dh-close` 를 `dh-run` 에 합쳐 스킬 5개로 | 제안 | 미반영. 설계 4절이 둘을 따로 두었고, close 는 삭제 전 사람 확인, check 는 규칙별 고치는 법이라는 판단 내용이 있다 |
| 재리뷰(아키텍처 + 구현 가능성) | `policy rekey` 가 키 중복 상태에서 어느 정책을 바꿀지 정할 수 없고, 참조 치환이 다른 정책의 참조까지 바꿈 | 차단 | 반영. `--change` 로 대상 지정, 초안·승인만, 병합 전 자기 브랜치에서 실행, 치환은 이 브랜치가 바꾼 파일로 한정 |
| 재리뷰 | 대체 흐름에서 치환된 옛 참조로 새 정책이 구현 없이 시행될 수 있음. 치환이 다른 정책의 규칙 절을 바꿔 close 가 실패. 이동 파일로의 링크가 깨짐 | 중요 | 반영. close 2단계를 6개 순서로 나눔(자격 판정을 치환 전에, 해시 재계산, 링크 고치기) |
| 재리뷰 | `policy drop` 으로 은퇴한 키는 `retired-missing` 이 못 잡음. 기준을 `HEAD~1` 로만 잡는 구멍과 e2e 3-6 의 틀린 기대값 | 중요 | 반영. `change.json` 의 `dropped`, 기준 브랜치 위에서는 `HEAD`·`HEAD~1` 둘 다, e2e 3-6 앞에 병합 단계 |
| 재리뷰 | `retires` 를 적는 명령이 없음. `reopen` 뒤 상태 미정. `rulesHash` 입력 정규화 없음. manifest 가 낡아도 통과. S7 이 명령 표·내장 대상·규칙 수와 안 맞음 | 중요 | 반영. `change retire`, `reopen` 정의, 해시 입력 계약, `doctor` 의 manifest 대조, `stack` 명령과 스택 규칙 묶음 |
| 재리뷰 | CI job 하나에 게이트가 묶여 리뷰 기간 내내 빨갛고 다른 위반과 구분 안 됨. 가져온 규칙의 상태 범위. 통합 테스트 위치. 번들 전용 기능의 단위 테스트 | 제안 | 반영. job 을 `check` 와 `gate` 로 분리, 상태별 적용 범위 명시, S2/S3 통합 테스트, 내장 모듈을 코드 생성으로 |

### S0 구현 편차 (2026-12-06)

S0 구현과 그 리뷰(S0 리뷰와 재리뷰, 2026-12-06. 이슈 ID 는 리뷰 보고서의 것이고 재리뷰 이슈는 `R-` 로 시작한다)에서 계획과 달라진 점이다. 계약은 `docs/spec/` 에 반영했다.

| 항목 | 계획 | 바뀐 점 | 근거, 맡는 단계 |
| --- | --- | --- | --- |
| e2e | 원본 저장소 스크립트에 `e2e`(변경 지점 표) | S0 은 `e2e` 스크립트와 `e2e/` 를 만들지 않는다 | e2e 대상(init, 훅, lefthook)이 S3~S5 에서 생긴다. S6 |
| 원본 저장소 `lefthook.yml` | 변경 지점 표의 원본 저장소 설정에 포함 | S0 은 만들지 않는다 | `lefthook install` 은 worktree 가 공유하는 `.git/hooks` 를 바꾼다. 원본 저장소의 훅 구성은 e2e 와 함께 S6 이 만든다 |
| 커버리지 임계값 | 테스트 계획의 커버리지 기준 | S0 은 측정만 하고 임계값을 걸지 않는다 | S1 완료 기준(분기 90%)에서 건다. S1 |
| 커버리지 범위 | `src/**`(`cli.ts` 제외) | `src/**` 에서 `src/main.ts`(진입점)와 `src/embedded/**`(생성물)를 뺀다. `cli.ts` 는 넣는다 | 리뷰 M1 로 명령 분기가 `cli.ts` 의 시험 가능한 함수가 되었고, 프로세스 처리(EPIPE, 처리기 밖 예외)만 남은 `main.ts` 는 `pnpm check` 의 번들 스모크가 실행으로 확인한다(재리뷰 R-L3, R-L13). S1 이 임계값을 걸 때 이 범위를 쓴다 |
| 내장 모듈 | 변경 지점 표의 "esbuild 텍스트 로더" | 코드 생성(`scripts/gen-embedded.ts`). 위 표를 고쳤다 | S0 할 일 1 이 텍스트 로더에 기대지 않는다고 정했다. 표의 옛 문구와의 불일치를 바로잡음 |
| `src/embedded/files.ts` | 정하지 않음 | 커밋하지 않고(`.gitignore`) `pnpm install`(`postinstall`)과 `gen` 이 만든다 | 생성물이라 원본(`skills/`, `templates/`)과 어긋날 수 있다 |
| TypeScript 버전 | 정하지 않음 | `~6.0.3` | typescript-eslint 8.74 의 peer 가 `<6.1.0` |
| 원본 저장소의 Node 요구 | Node 22 이상 | 원본 저장소 개발은 `^22.18.0 \|\| >=23.6.0`(`node scripts/*.ts` 를 플래그 없이 타입 제거하는 버전. 23.0~23.5 는 아니다). `dh.mjs` 실행 요구는 Node 22 그대로 | `engines`, `erasableSyntaxOnly`. 재리뷰 R-N4 |
| `dh --version` | 명령 표에 없음 | `<version> <sourceCommit>` 를 출력하는 옵션 추가. `pnpm check` 의 스모크 단계가 번들만 복사한 빈 폴더에서 `rules` 와 함께 확인 | 리뷰 M3: 빌드 주입값을 확인할 수단이 없었다. 코디네이터 답이 없어 작업자가 추천안으로 정함 |
| `sourceCommit` | `git rev-parse HEAD` | 작업 트리에 변경(무시되지 않은 미추적 파일 포함)이 있으면 `-dirty` 를 붙이고, 커밋이 있는 git 최상위가 아니면 빌드가 이유를 적고 실패 | 리뷰 L1: 다른 저장소 안의 사본이 바깥 `HEAD` 를 기록했다. 재리뷰 R-N3 |
| 내장 파일 목록 | 정하지 않음 | `skills/`·`templates/`·`stacks/` 에서 git 이 커밋할 파일(`ls-files --cached --others --exclude-standard`)만 담는다. git 최상위가 아니면 디렉터리 전체 | 재리뷰 R-L1: 무시된 `.DS_Store` 가 엄격한 UTF-8 검사에 걸려 `postinstall` 이 실패해 `pnpm install` 이 막혔다 |
| 기준 registry 찾기 | D9 | 얕은 클론에서 merge-base 나 `HEAD~1` 이 없으면 CI 는 `base-ref-missing`, 로컬은 건너뜀. 얕지 않은데 공통 조상이 없으면 빈 기준. git 종료 코드 128 은 내부 오류. ref 는 전체 이름으로 푼다 | 리뷰 M4, M5, L8. D9 에 없던 경우 |
| 메모리 오버레이 | 추가·수정·삭제·이동 | 이동할 곳에 파일이 있으면 오류(`git mv` 와 같음), 비정규 경로는 오류, 파일과 디렉터리가 겹치는 경로는 오류 | 리뷰 M6, L11, 재리뷰 R-L8. S2 `change close` 가 시행 정책을 덮어쓰지 않게 |
| 오버레이의 대소문자 충돌(보류) | - | 대소문자만 다른 두 경로를 오버레이는 다른 파일로 본다(git 과 같다). 대소문자를 무시하는 파일 시스템에서 함께 둘 수 없는 상태를 막지 않는다 | 리뷰 L11 의 남은 부분, 재리뷰 R-N13. 디스크에 쓰는 단계가 생기는 S2 가 다룬다. `move('a.md', 'A.md')` 를 "새 파일 쓰기, 옛 파일 삭제" 순서로 반영하면 새 파일이 지워지는 경우를 S2 테스트에 넣는다([layout.md](spec/layout.md#파일-뷰)) |
| 바뀐 파일 API(보류) | - | 오버레이가 바꾼 경로 목록(추가·삭제·이동)을 내는 API 를 S0 에 두지 않는다 | 리뷰 N7 의 남은 부분, 재리뷰 R-N13. 쓰는 곳(close 의 디스크 반영, rekey 의 "이 브랜치가 바꾼 파일")이 S2 에 있어 S2 가 필요한 모양으로 만든다 |
| `registry-invalid` 의 범위 | "형식" 위반 전부 | 읽어 들일 수 없을 때(파싱, JSON 형, 모르는 상태, 충돌 표식 등)만. 영역·키·경로 형식은 `domain-format`, `key-format`, `path-format` | 리뷰 H1: 세 규칙이 발화할 수 없어 D7 의 "규칙마다 실패 사례"가 성립하지 않았다 |
| 훅의 종료 코드 | 공통 종료 코드(1 위반) | `hook` 은 0 통과, 2 차단을 쓰는 예외 | 리뷰 M8. 에이전트 CLI 가 2 를 차단으로 읽는다 |
| `.claude/skills` 의 `--fix` | D3 "링크를 다시 만든다", D11 "복사본 생성" | 없음·대상이 다른 링크 → 링크(실패하면 복사), 풀린 일반 파일 → 복사, 다른 복사본 → 다시 복사 | 리뷰 M9. 두 문장을 상태별로 합침 |
| CLI 출력의 EPIPE | 정하지 않음 | stdout 과 stderr 어느 쪽을 읽는 쪽이 먼저 닫혀도 명령의 종료 코드로 끝난다. `DH_DEBUG=1` 이면 처리기 밖 예외의 스택 출력 | 재리뷰 R-L2, R-L3: `dh check 2>&1 \| head` 가 위반(1)을 내부 오류(2)로 바꿨다 |
| 템플릿 치환 | 정하지 않음 | CLI 변수는 `\{\{[A-Z_]+\}\}` 만. JSON 템플릿은 파싱 뒤 문자열 값에서 치환하고 직렬화. Markdown 치환은 함수 인자로. 사람 입력은 모두 비어 있지 않은 한 줄(앞뒤 공백·제어 문자 없음), `{{`, `}}`, `<!--`, `-->`, `TODO`·`TBD`(`placeholder-left` 와 같은 판정) 금지. `--title`·`--name` 은 `[`, `]`, `\|`, `\` 도 금지, 표 칸 값은 `\|` 도 금지. CLI 가 쓰는 표 행은 `\| a \| b \|` 형식. 어기면 종료 코드 1 | 리뷰 M10, 재리뷰 R-M2: 검증을 통과한 값이 `placeholder-left`·주석 제거·빈 칸 판정에 걸렸다. 코디네이터 답이 없어 작업자가 추천안으로 정함 |
| 명령별 계약 | 명령 표 | `lifecycle.md` 의 "명령" 절로 옮기고 거부 조건을 적음. `policy new` 는 번호 999 초과 거부. `policy approve` 는 계획의 "자리표시자·빈 절 없음" 에 `missing-section`·`section-order` 도 더해 승인 직후 위반이 나는 상태를 막는다(재리뷰 R-L13). `policy drop` 은 열린 변경의 `supersededBy` 가 가리키는 키를, `change retire` 는 자기 자신을 대체로 하는 항목을 거부하고, `change close` 는 승격 대상 경로가 이미 차 있으면 거부(종료 코드 1)한다(재리뷰 R-L11, R-L12). 계획에 없는 세부(날짜 시간대, `change status` 출력, `drop --reason` 기록 위치, `amend` 결정 칸 문구)는 S2 가 정한다 | 리뷰 M11, N11 |
| `doctor-adapter-missing` 의 CI 필수 내용 | `dh check` 호출 | job `check` 의 `check` 와 job `gate` 의 `check --fast --gate merge` 둘 다 | 리뷰 L20: 게이트 job 을 지워도 잡지 못해 오너 결정 2 가 강제되지 않았다 |
| `config-invalid` | 세 조건 | `referenceExtensions` 가 모두 `md` 인 경우와 `baseRef` 가 브랜치 이름이 아닌 경우(`origin/`·`refs/` 접두사, `HEAD`, `main~1` 등)를 더하고, 탐침 확장자는 `md` 가 아닌 첫 값 | 리뷰 L21, 재리뷰 R-L7 |
| `policy decide` 의 상태 | 제한 없음 | `초안`·`승인` 만 허용하고 `시행` 정책은 거부. 결정·질문 파일만 바뀌어 `rulesHash` 와 상태는 그대로 | 재리뷰 R-L9 에서 S0 은 세 상태 모두 허용으로 두었으나, S2 에서 오너 결정(2026-12-07)으로 `초안`·`승인` 만 허용하고 `시행` 정책은 거부하도록 확정(시행 정책의 뜻이 같은 손질은 `policy amend`, 규칙 변경은 새 키로 대체) |
| 스택 규칙 | `ids.ts` 에 별도 묶음 | S0 의 `ids.ts` 에는 넣지 않음(`rules.md` 스택 규칙 절에 기록) | S7 |
| 계약에서 미정으로 남긴 것 | - | `rulesHash` 정규화 순서, `config.json` 의 모르는 키, 문제 출력 스트림, 시행 정책의 승인일 누락 규칙, 두 영역이 같은 `folder` 를 선언한 경우의 규칙, 자가 검증 표본의 위치(S1). 훅 timeout·입력 필드·내부 오류 처리(S4) | 계획에 값이 없다. 각 단계가 정해 `docs/spec/` 에 적는다 |

재리뷰 이슈 가운데 S0 에서 계약만 고치고 구현을 뒤로 둔 것: `config-invalid` 의 `baseRef` 조건(R-L7, S1), 명령의 입력값 검증과 거부 조건(R-M2, R-L9, R-L11, R-L12, S2). 계약도 다음 단계로 넘긴 것: 형식 규칙(`domain-format`, `key-format`, `path-format`)마다 건너뛰는 판정의 목록(R-L10, S1. `rules.md` 공통 규칙에 표시).

### S1 구현 편차 (2026-12-06)

S1 구현에서 계획과 달라진 점이다. 계약은 `docs/spec/` 에 반영했다. 항목은 구현하면서 더한다.

| 항목 | 계획 | 바뀐 점 | 근거, 맡는 단계 |
| --- | --- | --- | --- |
| 영역 코드 형식 | `^[A-Z]{2,8}$` | `TODO`·`TBD` 는 코드로 쓸 수 없다(`domain-format`, `domain add` 거부). `isDomainCode` 가 `placeholder-left` 패턴을 재사용한다 | S0 최종 리뷰 F-M1: 그 코드의 모든 키(`TODO-001`)·제목·`- 영역:` 메타가 `placeholder-left` 에 걸려 정책을 승인할 수 없다. S1 |
| 형식 규칙의 건너뛰기 목록 | 계약이 S1 에 맡김 | 키가 `key-format` 에 걸린 항목은 `unknown-domain`, `domain-folder` 와 파일 규칙을 건너뛴다. 경로가 `path-format` 에 걸린 항목은 `domain-folder`, `missing-file`, `status-location` 과 파일 규칙을 건너뛴다(세 파일은 `unregistered-file`). `domain-format` 에 걸린 영역은 선언된 것이라 `unknown-domain` 은 내지 않고 이름·폴더를 쓰는 판정은 건너뛴다. 같은 경로의 두 번째 항목은 `duplicate-path` 만 내고 파일 규칙은 첫 항목만 본다. `duplicate-path` 는 경로 형식과 상관없이 판정한다. 목록은 `rules.md` 공통 규칙에 있다 | R-L10. S1 |
| 두 영역이 같은 `folder` | 어느 규칙인지 미정 | `domain-folder`, 나중에 적힌 영역의 줄, 두 번째 메시지 | S1 |
| `시행` 정책의 승인일 누락 | 어느 규칙인지 미정 | `missing-meta`(이름 `승인일`). 형식이 틀려도 같다. `승인` 은 `approved-incomplete` | S1 |
| `config.json` 의 모르는 키 | 미정 | 거부(`config-invalid` 형식 오류, 그 키의 줄). 빠진 키는 기본값, 쓸 수 없는 설정이면 참조 규칙은 건너뛴다. 메시지의 이유는 `읽을 수 없음`, `형식 오류` 그대로. `referenceExtensions` 의 `loadConfig` 기본값은 참고 구현 목록이고 S3 가 확정한다. 규칙 약화 조건(빈 목록, `baseRef`, `testGlobs` 탐침)은 S1 항목 5 | S1 |
| 자가 검증 표본의 위치 | 미정 | `selftest/project/`(내장 루트 `selftest`). eslint, prettier 제외. `src/selftest/sample.ts` 가 접두사를 뗀 표로 내보낸다 | S1 |
| registry 읽기의 세부 | `registry-invalid` 는 읽을 수 없을 때만 | 항목의 모르는 필드는 무시, `retired[]` 는 `supersededBy` 까지 필수(없으면 `null`), 첫 오류만 내고 줄은 틀린 값의 줄(JSON 문법 오류는 그 줄). 줄을 알려면 자체 JSON 구문 분석기(`src/checks/json.ts`)를 쓴다 | S1 |
| 참조 찾기의 세부 | `\bpolicy:KEY` 를 확장자 목록의 파일에서 | `registry.json` 은 목록에 `json` 이 있어도 찾지 않는다. Markdown 은 HTML 주석도 뺀다. `registry.json` 을 못 읽어도 `malformed-reference` 는 실행하고 `unknown-reference` 는 은퇴한 키도 아는 키로 본다 | S1(`retired-reference` 는 항목 2) |
| 결정 기록 규칙의 변경 | 참고 구현 | `no-decision-in-active` 는 형식이 맞고 결정자가 에이전트가 아닌 행이 0개일 때(참고 구현은 행 0개, 형식 조건은 S1 리뷰 M5). 그래서 에이전트 행만 있는 `시행` 결정 기록은 `decider-is-agent` 와 `no-decision-in-active` 가 함께 난다. 자리표시자는 `승인`·`시행` 의 3파일에만 | S1 |
| 줄 수 + 1 | 파일의 줄 수 + 1 | 마지막 줄바꿈 뒤의 빈 조각은 줄로 세지 않는다(`a\nb\n` 은 2줄) | S1 |
| `rulesHash` 정규화 | 줄 끝 LF, 줄 끝 공백, 연속 빈 줄, 주석 제거 | 순서와 경계를 정했다: CR·CRLF→LF, 주석 제거(주석만 있던 줄은 줄째 뺌), 절 = 처음 `## 규칙` 다음부터 코드 블록 밖 다음 `## ` 앞(또는 파일 끝), 줄 끝 공백 제거, 빈 줄 연속은 하나로, 앞뒤 빈 줄 제거, `\n` 으로 이어 SHA-256. 표본의 해시 둘은 이 알고리즘의 값과 같다. `src/checks/lifecycle/rules-hash.ts`(S2 의 approve·amend·close 가 쓴다). `lifecycle.md` `rulesHash` 절 | 오너 불변: 한번 정하면 바꾸지 않는다. S1 |
| 수명 주기 규칙의 건너뛰기 | 계약이 일부만 정함 | 키가 형식 오류인 항목은 수명 주기 규칙 전부, 경로가 형식 오류인 항목은 `status-location` 과 파일을 읽는 `approved-incomplete`·`policy-body-changed` 를, 같은 경로의 두 번째 항목은 그 둘을 건너뛴다. registry 를 못 읽으면 변경 폴더 규칙만, config 를 못 쓰면 참조를 보는 4개를 건너뛴다. 목록은 `rules.md` 수명 주기 절 | S1 |
| `registry-key-dropped` 의 기준 | 기준 registry 가 없거나 비교하지 않으면 실행 안 함 | 읽을 수 없는 기준 텍스트는 그 기준만 건너뛰고, 기준이 둘이어도 같은 메시지는 한 번만 낸다 | S1 |
| `change.json` 검사의 엄격함 | 형식은 표대로 | 필드 집합과 순서가 표와 정확히 같아야 하고(모르는 필드·중복·순서 오류도 `change-invalid`), 키는 키 형식이어야 한다. 형식이 틀린 `change.json` 은 `retired-missing`·`retires-invalid`·`retires` 면제가 읽지 않는다. 열린 변경의 `decisions.md` 는 열 이름과 결정자만 본다(행의 칸 수·날짜는 보지 않음) | S1 |
| `change-invalid` 의 파일과 줄 | 파일·줄 미정 | 폴더 이름·누락 파일은 그 변경의 `change.json` 줄 1, `change.json` 형식은 틀린 값의 줄, `decisions.md` 는 표 첫 줄과 결정자 행 | S1 |
| 용어집 규칙의 세부 | 14개, 계약이 일부만 정함 | 용어집 규칙 전부가 registry 를 못 읽으면 건너뛴다. `domain-format` 에 걸린 영역은 용어집에서 없는 영역이다(`glossary-domain`, 같은 `folder` 의 두 영역 중 파일 없는 쪽은 `glossary-domain-missing`). 문제가 난 행(칸 수·코드 형식)은 용어로 세지 않는다. `stale-code` 는 "코드" 파일에서 글자·숫자·밑줄 연속 낱말로 찾고 `config.json` 을 못 쓰면 건너뛴다. `avoided-word` 는 코드·링크 대상과 HTML 주석을 뺀 문장만 본다. 메시지의 `<CODE>`·`<영역 이름>` 은 `glossary-domain` 에서 글자 그대로. 줄·순서·`<코드>` 표기는 `rules.md` 용어집 절 | S1 |
| 문서 링크 규칙의 세부 | 상대 경로 대상이 없으면, 앵커가 없으면 | 폴더(파일이 든 경로)는 있는 대상. 저장소 밖으로 나가는 경로는 없는 대상. `/x` 는 루트 기준. 이미지 링크는 링크와 같이 본다. `[a]: b` 정의는 보지 않고, `?query` 는 떼고 경로만 본다(S1 리뷰 M3). 퍼센트 디코딩은 경로·앵커 모두(깨진 인코딩은 그대로). 대상이 없으면 `broken-link` 만. 제목 앵커는 링크 문법·HTML 태그를 벗겨 만든다(참고 구현은 `github-slugger`, 여기는 자체 구현). 링크 때문에 정책 파일을 지우는 사례는 `broken-link` 도 함께 난다. `rules.md` 그 밖 절 | S1 |
| 스킬 규칙의 세부 | frontmatter, name, description, 명령 표 대조 | `skill-invalid` 의 `<이름>` 은 폴더 이름, 줄은 문제의 키(없으면 1), 이유 4가지(`rules.md` 그 밖 절). frontmatter 는 한 줄짜리 `키: 값` 만 읽는다. `skill-unknown-command` 는 코드 블록 안 호출도 세고 옵션(`--version`)은 명령이 아니며 하위 명령이 있는 명령만 다음 낱말까지 붙인다. 명령 목록은 `src/checks/skills/commands.ts` 하나이고 `test/spec/cli-commands.test.ts` 가 layout.md 표와 맞춘다. 스킬 함수는 루트를 받아 `dh check` 는 `.agents/skills`, 단위 테스트는 내장 `skills/` 7개를 본다. 표본에 `.agents/skills/dh-check/SKILL.md` 를 더했다 | S1 |
| `config-invalid` 의 구현 위치 | 한 규칙 | 항목 1 이 읽을 수 없음·형식 오류·모르는 키를, 항목 5 가 나머지(빈 `referenceExtensions`, `md` 뿐, `baseRef`, `testGlobs` 탐침)를 `src/checks/config.ts` 에 구현했다. 나머지 조건은 설정을 쓸 수 있는 채로 두어 다른 규칙이 계속 돈다. `baseRef` 의 `git check-ref-format --branch` 규칙은 순수 함수(`branch-name.ts`)로 옮기고 실제 git 과 대조하는 테스트를 둔다. `LoadedConfig` 가 `baseRefLine` 을 가진다 | S1 |
| `base-ref-missing` 의 줄 | 줄은 `baseRef` 가 있는 줄 | 키가 없거나 `config.json` 을 읽을 수 없으면 1 | S1 |
| `check` 의 인자와 출력 | 인자 형식과 스트림 미정 | `--fast`, `--gate merge` 를 순서 없이 각각 한 번만 받고 나머지는 사용법과 2. 문제 줄은 stderr, stdout 은 비운다. 루트는 `cwd` 의 git 최상위, 저장소가 아니면 2. 기준 registry 를 건너뛰면 stderr 에 한 줄 알림(설정을 못 쓰면 찾지 않음). S1 은 `--fast` 가 없어도 핵심 검사만 돈다(`doctor`, `selftest`, `config.checks` 는 S3) | S1 항목 6 |
| `selftest` 의 출력과 프로젝트 층 | `expected`·`actual` 표기, 규칙 덮개 줄, 합성 데이터 미정 | 줄은 `PASS\|FAIL <이름> expected=<e> actual=<a>`, `<e>`·`<a>` 는 정렬한 `규칙@파일` 을 `,` 로 이은 것(빔 `-`), 끝에 `selftest: N passed, M failed`. 규칙마다 `coverage:<규칙 ID>` 줄(없으면 FAIL). 프로젝트 층은 합성 `SELFTEST-<n>` 키를 오버레이에만 두고 "탐침 전 결과에 없던 (규칙, 파일)에 기대값이 있다" 로 판정, 설정·registry 를 못 쓰면 `project:setup` 한 줄 FAIL. 러너는 사례 목록만 인자로 받고, 사례 1개를 도는 코드는 `src/selftest/check-sample.ts` 하나(테스트 도우미도 씀) | S1 항목 7 |
| `selftest --on-disk` | S1 항목 7 목록에 없음 | S1 은 모르는 인자로 거부(2). 구현은 S6(e2e) | S1 항목 7 |
| 닫힌 stderr 스모크 사례 | 계약에 없음 | 위반(1)으로 끝나는 `check --fast` 를 stderr 를 닫고 돌려 종료 코드 1·빈 stdout 을 확인한다. 같은 명령을 정상으로 돌려 1 과 비지 않은 stderr 인 것을 먼저 확인한다. 닫는 스트림만 다른 하나의 도우미를 쓴다 | S0 최종 리뷰 F-L2 |

### S1 리뷰 반영 (2026-12-07)

S1 리뷰(차단 4건과 Medium)를 처리한 기록이다. 계약 변경은 `docs/spec/` 에 반영했다.

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| H1. 필수 절이 중복되면 `section-order` 가 꺼지고 `rulesHash` 는 첫 `## 규칙` 만 봄 | 반영. 필수 절은 각각 한 번씩 정해진 순서로 있어야 한다. 중복이면 `section-order`(5개가 모두 있으면 처음 어긋난 절, 빠진 절이 있으면 두 번째로 나온 절의 줄). `empty-section` 은 같은 이름의 첫 절을 본다. `rulesHash` 알고리즘(첫 `## 규칙`)은 바꾸지 않았다(주석·코드 판정은 아래 M1·M6 에서 고쳤다) | `rules.md` `empty-section`·`section-order` 행, `lifecycle.md` 본문 절. selftest 사례 `section-order: a second 규칙 section after 강제 수단` |
| M2. `config-invalid` 가 `referenceExtensions` 값의 형식을 보지 않음 | 반영. 값이 `^[a-z0-9]+$` 가 아니면 형식 오류(설정을 쓸 수 없음, 그 키의 줄). 그래서 "`md` 뿐" 판정도 대소문자 문제가 없다 | `config.md` 키 표와 `config-invalid` 형식 오류 행. selftest 사례 `config-invalid: an extension written with a dot` |
| M3. 링크의 `?query` 처리가 편차 표("보지 않는다")와 반대 | 반영(리뷰의 첫 제안). 경로의 첫 `?` 부터를 떼고 푼다. `#` 뒤의 `?` 는 앵커의 일부. 편차 표 문장도 "떼고 경로만 본다" 로 고쳤다 | `rules.md` 링크 규칙 절. 단위 테스트 `drops_the_query_before_resolving_the_path_(review_M3)` |
| M4. `.prettierignore` 의 `selftest` 가 `src/selftest/`, `test/selftest/` 까지 뺌 | 반영. `/selftest/` 로 최상위 표본만 빼고, 그동안 빠져 있던 6개 파일을 `prettier --write` 했다(포맷만 바뀜) | 단위 테스트 `test/prettier-ignore.test.ts` |
| M5. `humanDecisionRows` 가 형식이 틀린 행도 사람 결정으로 셈 | 반영. 사람 결정 행은 `decision-row-invalid` 에 걸리지 않고 결정자가 에이전트가 아닌 행이다. `approved-incomplete`(사람 결정 이유)와 `no-decision-in-active` 가 같은 정의를 쓰고, S2 `policy approve` 거부 조건도 이 정의다. 형식이 틀린 행만 있는 결정 기록은 `decision-row-invalid` 와 함께 두 규칙 중 하나가 난다(에이전트 행만 있을 때와 같은 방식) | `rules.md` 두 행, `lifecycle.md` approve 거부 조건. 이식한 테스트 `validates_decision_rows…(review_M5…)` 의 기대값을 바꾸고 이름에 이유를 적었다. selftest 사례 `approved-incomplete: the only decision row has no decider (also decision-row-invalid)` |
| M1. HTML 주석을 코드 블록·스팬보다 먼저 지움(`rulesHash` 계약) | 반영(오너 결정 2026-12-07: 지금 고친다). 파일을 위에서부터 한 번 읽어 코드 블록·코드 스팬·주석을 가르고 먼저 시작한 것이 이기게 했다. 주석은 코드 밖에서만 지운다. 코드 스팬 판정도 같은 함수로 모아 "같은 줄에서 같은 길이의 백틱 연속이 닫는다" 로 정했다. `rulesHash` 2단계를 이 순서로 바꿨고, 표본 해시 2개는 다시 계산해 그대로임을 확인했다(표본 규칙 절에 주석·코드가 없다) | `rules.md` 공통 규칙(코드·주석 판정), `lifecycle.md` `rulesHash` 2·3단계. 재현 테스트 `keeps_comment_markers_in_code_spans_so_a_changed_rule_changes_the_hash_(review_M1)`·`keeps_comments_inside_code_blocks_as_part_of_the_rules_(review_M1)`(policy-body-changed), `flags_a_placeholder_between_code_spans_that_hold_comment_markers_(review_M1)`(placeholder-left), `finds_a_reference_between_code_spans_that_hold_comment_markers_(review_M1)`(참조). selftest 사례 `placeholder-left: TODO between code spans that hold comment markers`, `unknown-reference: key between code spans that hold comment markers (Markdown)` |
| M6. 들여쓴 코드를 코드로 보지 않음 | 반영(M1 과 함께 해시 계약을 바꾸는 김에). 펜스는 들여쓰기 깊이와 상관없이 인식하고(목록 안 펜스), 정보 문자열이 붙은 줄은 펜스를 닫지 않고, 정보 문자열에 백틱이 있는 줄은 백틱 펜스를 열지 않는다. 펜스 없이 4칸 이상 들여쓴 줄(들여쓰기 코드 블록)은 코드로 보지 않기로 계약에 정했다: 문서가 하위 목록을 4칸 이상 들여 쓰는데(`layout.md` 의 입력값 검증 목록 등) 목록 구조 없이는 둘을 가를 수 없고, 잘못 가르면 검사가 문장을 놓친다. 코드 예시는 펜스로 쓴다 | `rules.md` 공통 규칙. 재현 테스트 `ignores_a_link_in_a_fence_indented_under_a_list_item_(review_M6)`, `ignores_a_reference_in_a_fence_indented_under_a_list_item_(review_M6)`, `keeps_comments_inside_a_fence_indented_under_a_list_item_(review_M6)`, `does_not_end_the_section_at_a_##_line_after_a_fence_line_with_an_info_string_(review_M6)`, `reads lines indented four spaces without a fence as prose, not code (review_M6)`. selftest 사례 `a fence indented under a list item is code: no link or reference is read there` |
| M7. `avoided-word` 가 줄 수 × 피할 말 수만큼 정규식을 돎 | 미처리(S3 이후). 처음 적은 "10~20% 줄 뿐" 은 재리뷰가 재현하지 못해 고쳤다(재리뷰 R-L5). 재리뷰 측정(합성 저장소: docs 12MB, md 1594개, 문장 줄 5.7만, 피할 말 900개, 적중 580건, `check --fast`): d3bbace 7.2~7.4초, 피할 말을 모두 `없음` 으로 하면 0.92초(avoided-word 몫 약 6.4초), 소문자 `includes` 로 먼저 거르는 4줄 변경 3.1~3.2초(전체 약 55% 감소, avoided-word 몫 약 2.9배 감소, 출력 같음), 첫 글자 색인 시제품 1.75초. 정확성에는 영향이 없고 참고 저장소 실제 크기는 0.74초라 다중 패턴 검색 설계와 `--fast` 시간 예산과 함께 S3 이후로 미룬다. 걸러내기를 넣을 때는 `toLowerCase().includes` 가 `/…/iu` 의 대소문자 접기보다 좁다는 점(`ſ` 는 `/s/iu` 에 맞음, 재리뷰 R-N1)을 "걸러내기는 상위집합" 테스트로 막는다 | - |

### S1 재리뷰 반영 (2026-12-07)

S1 재리뷰(`harness-s1` d3bbace, 차단 4건)를 처리한 기록이다. 네 건 모두 `rulesHash` 계약을 바꾸므로 S2 가 해시를 처음 쓰기 전에 한 번에 고쳤고, 계약은 `rules.md` 공통 규칙과 `lifecycle.md` `rulesHash` 절에 옮겼다. Markdown 읽기를 `readMarkdown` 한 번의 판정으로 모았다: 줄마다 펜스 여부(`code`)와 주석이 든 줄인지(`commented`)를 함께 내고, `maskFences`·`outsideFences`·`proseLines`·`rulesHash` 는 이것을 쓰며 다시 판정하지 않는다. 표본 해시 2개(GREET-001, GREET-002)는 다시 계산해 그대로임을 확인했다(`matches the hashes recorded in the sample registry`). 이 저장소와 dongalpi 의 Markdown 1117개에서 d3bbace 와 문장 줄·링크·`rulesHash` 를 비교한 차이는 0건이다. 3차 리뷰 R-N3 의 정정: 0건은 문서(이 저장소와 dongalpi 문서 251개)만 보면 맞고, dongalpi `node_modules` 875개까지 넣으면 문장 줄이 다른 파일이 5개다(백슬래시 이스케이프 3개, 줄바꿈 없이 주석으로 끝나는 마지막 줄 1개 등, 모두 markdown-it 과 같아지는 쪽). `rulesHash` 차이는 그때도 0건이다. 빈 파일은 구현에서 줄 1개(빈 줄)로 읽힌다(명세로는 0개로도 읽을 수 있으나 해시와 상관없다).

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| R-H1. `\r` 만 있는 줄바꿈으로 가짜 `## 규칙` 절 | 반영. `splitLines` 가 `\r\n`, `\r`, `\n` 을 모두 줄 끝으로 보고 `readMarkdown`·`rulesHash`·참조 검사가 이 줄 나누기 하나를 쓴다. 그래서 해시와 절 검사가 같은 첫 `## 규칙` 을 본다 | `rules.md` 공통 규칙(줄), `lifecycle.md` `rulesHash` 1단계. 재현 테스트 `reads_a_lone_CR_as_a_line_break_like_rulesHash_does_(review_R-H1)`, `ends_a_line_at_a_lone_CR_too_(review_R-H1)`. selftest 사례 `section-order: a second 규칙 section behind a lone CR line break` |
| R-H2. 들여쓴 펜스의 들여쓰기 규칙이 없음(655174e 회귀) | 반영. 여는 줄은 M6 대로 들여쓰기와 상관없다. 닫는 줄은 여는 줄 + 3칸 이하로 들여 쓴 줄만(4칸 이상 들여 연 펜스는 여는 줄 이상). 1칸 이상 들여 연 펜스는 그보다 덜 들여쓴 빈 줄이 아닌 줄에서 끝나고 그 줄은 새로 읽는다(CommonMark 의 목록 항목 끝을 목록 구조 없이 따름). 그래서 0열 `## ` 제목은 들여 연 펜스에 숨지 않는다. 1~3칸 들여 연 펜스를 덜 들여쓴 닫는 줄이 만나면 닫는다(목록 밖 CommonMark 와 같음). 이 선택은 코디네이터에게 물었으나 답 없이 끝나 추천안으로 정했고, 오너가 안 A 유지를 확정했다: **오너 확인(2026-12-07)**. 근거(3차 리뷰): commonmark.js 0.31.2 와 대조해 57개 구성에서 안 A 36개, 대안 B 34개 일치, A·B 가 다른 무작위 문서 9423건에서 A 4998건, B 853건 일치. A 는 목록 안에서만 어긋나고 그때 렌더링이 눈에 띄게 깨지며, B 는 목록 밖에서 렌더링은 멀쩡한데 검사가 뒤 내용을 숨긴다. 목록 안 펜스를 덜 들여 닫으면 CommonMark 와 짝이 달라지는 것을 계약에 알려진 차이로 적었다(없애려면 목록 구조를 읽거나 CommonMark 파서가 필요하다). 함께 재리뷰 R-L1(목록 안의 닫히지 않은 펜스가 파일 끝까지 숨김)도 풀렸다 | `rules.md` 공통 규칙(펜스 여는 줄, 닫는 줄, 들여 연 펜스, 알려진 차이). 재현 테스트 `ends_a_deeply_indented_fence_at_a_heading_less_indented_than_it_(review_R-H2)`, `does_not_close_a_fence_with_a_line_indented_four_more_than_its_opener_(review_R-H2)`, `does_not_close_a_fence_with_a_line_indented_four_or_more_beyond_its_opener_(review_R-H2)`, `ends_an_indented_fence_at_a_non_blank_line_indented_less_and_reads_that_line_anew_(review_R-H2)`, `closes_a_fence_opened_with_one_to_three_columns_with_a_closer_indented_less_(review_R-H2)`, `reads_a_closer_below_a_fence_opened_with_four_or_more_columns_as_a_new_opener_(review_R-H2)`. selftest 사례 `section-order: a second 규칙 section after a deeply indented fence` |
| R-M1. 빈 줄이 든 여러 줄 주석이 해시를 바꿈 | 반영. 주석에 든 부분이 있는 줄(여러 줄 주석 안의 빈 줄 포함)은 주석이 든 줄이고, 그중 주석을 지운 뒤 빈 줄인 것을 해시에서 뺀다. `lifecycle.md` 의 "주석을 더하거나 빼도 해시가 바뀌지 않는다" 와 맞다 | `lifecycle.md` `rulesHash` 2단계. 재현 테스트 `ignores_a_multi_line_comment_with_a_blank_line_inside_(review_R-M1)`, `marks_every_line_of_a_multi_line_comment_as_commented_blank_ones_too_(review_R-M1)`. selftest 사례 `a multi-line comment with a blank line inside leaves the rulesHash of a 승인 policy alone` |
| R-M2. 줄 중간의 `<!--` 가 블록 경계를 넘어 지움 | 반영(리뷰 제안대로). 줄의 첫 글자(앞 공백 뒤)로 시작한 `<!--` 만 여러 줄에 걸치고(CommonMark HTML 블록), 줄 중간의 `<!--` 는 같은 줄의 `-->` 까지만 주석이고 없으면 글자다. 1칸 이상 들여 시작한 여러 줄 주석은 들여 연 펜스처럼 덜 들여쓴 줄 앞까지에서만 `-->` 를 찾는다. 주석 뒤에 펜스 표시가 오는 줄은 펜스를 열지 않는다(HTML 블록). 판정을 한 번으로 모아 재리뷰 R-L2(3단계가 코드 블록을 다시 판정)도 없어졌다 | `rules.md` 공통 규칙(HTML 주석). 재현 테스트 `does_not_hash_away_a_rule_after_a_mid_line_comment_opener_(review_R-M2)`, `runs_a_comment_opened_mid_line_only_to_a_close_on_the_same_line_(review_R-M2)`, `opens no fence on a line that starts with a comment (an HTML block in CommonMark)` |
| R-L3. 공백·백슬래시·`<!-->` 정의가 없음 | 반영. 공백은 스페이스와 탭뿐(들여쓰기는 탭을 4의 배수 칸까지), 빈 줄은 그것뿐인 줄, `## ` 제목은 `##` 다음 스페이스·탭 1개 이상. 해시 4·5단계도 스페이스·탭만 지운다(NBSP 등은 글자). 코드 밖에서 `\` 뒤의 ASCII 구두점은 글자(`\<!--` 는 주석이 아니고 `` \` `` 는 코드 스팬을 열지 않음), 코드 안의 `\` 는 글자. `-->` 는 `<!--` 의 `--` 와 겹쳐도 된다(`<!-->`, `<!--->`) | `rules.md` 공통 규칙, `lifecycle.md` `rulesHash` 2~5단계. 테스트 `treats_only_spaces_and_tabs_as_blanks_(review_R-L3)`, `reads_backslash_escapes_outside_code_(review_R-L3)`, `reads_an_empty_comment_and_one_whose_close_shares_its_dashes_(review_R-L3)`, `counts_a_tab_as_moving_to_the_next_multiple_of_four_columns` |
| R-L4. 토크나이저 성능과 메모리 | 일부 반영(새 판정을 쓰면서). 줄 단위로 글을 모으고, 여러 줄 주석의 `-->` 위치를 줄마다 미리 구해 둔다. 5MB 문서 280ms → 168ms, 닫히지 않은 줄 머리 `<!--` 8만 개 55초 → 26ms. 한 줄의 백틱 연속은 그대로다. 3차 리뷰 N-L1 의 정정: 들여 시작해 덜 들여쓴 줄에 찾기가 끊기는 주석이 많은 입력은 "그대로" 가 아니라 이 판정으로 새로 생긴 제곱 시간이다(`  <!-- x` 줄 4만 개에서 30.7초, d3bbace 10ms). 3차 반영에서도 고치지 않았다(아래 표) | - |
| R-L5. M7 행의 수치 | 반영. 위 M7 행을 재리뷰 측정으로 고쳤다 | - |
| R-M3, R-N1, R-N2 | R-M3 의 "필수가 아닌 `##` 절 허용 여부" 는 3차 리뷰 N-H2 를 고치며 **불허** 로 정했다(오너 확인(2026-12-07), 아래 3차·4차 표). 남은 R-M3(제목 모양: 앞 공백 1~3칸, setext)은 4차 리뷰 R4-M1 에서 제목 판정을 넓히지 않고(해시 불변) 정책 본문의 부분집합 밖 줄로 표시해 닫았다(아래 4차 표). 닫는 `#` 은 이름이 달라져 `section-order` 가 낸다. R-N1·R-N2 는 후속으로 둔다. R-N2 의 `` > ``` `` 인용 안 펜스는 여전히 인식하지 않는다(오탐 방향) | - |

### S1 3차 리뷰 반영 (2026-12-07)

S1 3차 리뷰(`harness-s1` 694e0c9, 차단 4건: N-H1, N-H2, F1, F2)를 처리한 기록이다. 오너가 이번 회차를 허락했다. `rulesHash` 판정은 F1(명세와 어긋난 정규식)만 바뀌었고, N-H1·N-H2 는 해시를 바꾸지 않는 검사 쪽 판정으로 고쳤다. 표본 해시 2개(GREET-001 `sha256:d5d6b2da…`, GREET-002 `sha256:4ce585ad…`)는 다시 계산해 그대로다. 694e0c9 와 이 반영을 이 저장소(35개)와 dongalpi(216개)의 git 이 추적하는 Markdown 251개에 돌려 문장 줄·링크·절·`rulesHash` 를 비교한 차이는 0건이고, 렌더러와 갈리는 줄로 표시된 줄도 0개다. dongalpi 에는 지금 `node_modules` 가 없어, 대신 이 저장소의 `node_modules` Markdown 601개에 돌렸다: 차이 0건, 표시된 줄은 한 README(같은 파일 3벌)의 2줄로, 목록 표시 뒤의 펜스(`- ```json`)를 검사가 펜스로 읽지 않아 실제로 렌더러와 갈리는 곳이다.

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| N-H1. 들여 시작한 주석·펜스와 HTML 블록 줄의 `<!--` 로 승인 규칙을 렌더링에 보이지 않게 바꿈(2a9f54f 회귀) | 반영(리뷰 권장안, 해시 불변). `readMarkdown` 이 줄을 읽는 방법은 그대로 두고, 렌더러와 판정이 갈릴 수 있는 줄에 `ambiguous` 를 단다: `fence`(1칸 이상 들여 연 펜스를 닫는 줄 없이 끝낸 덜 들여쓴 줄), `comment`(코드 밖에서 글자로 남은 `<!--`. 들여 시작한 주석의 찾기가 끊긴 경우, 줄 머리 주석이 닫힌 줄에 남은 `<!--`, 줄 중간의 닫히지 않은 `<!--`, 끝까지 닫히지 않은 `<!--` 를 모두 덮는다). 새 수명 주기 규칙 `policy-body-ambiguous` 가 `승인`·`시행` 정책 본문에서 이 줄마다 문제를 낸다. 규칙 ID 를 새로 두는 것(정책 28개는 그대로, 수명 주기 14 → 15개, 검사 규칙 62 → 63개)은 코디네이터에게 물었으나 답 없이 끝나 추천안으로 정했고, 4차 리뷰가 오너 결정이 필요 없다고 판정했다: **리뷰어 판정(4차 리뷰 (a))**. 반대안은 둘 다 `section-order` 로 내는 것(규칙 수 그대로, 뜻이 맞지 않음)과 N-H2 에도 새 ID 를 두는 것이다. 덜 들여쓴 닫는 줄이 펜스를 닫는 경우(안 A)는 표시하지 않는다. 주석이 아닌 HTML 블록(`<div>` 등)은 여전히 읽지 않는다(알려진 차이로 적음). 둘 다 4차 리뷰 R4-H1·R4-H2 에서 표시하게 됐다(아래 4차 표) | `rules.md` 공통 규칙(입력, 들여 연 펜스, 알려진 차이 F4, HTML 주석, 렌더러와 갈리는 줄), 수명 주기 표와 상태별 적용 범위의 `policy-body-ambiguous`. 재현 테스트 `marks_a_line_that_ends_an_indented_fence_without_closing_it_(review_N-H1)`, `marks_a_comment_opener_read_as_text_(review_N-H1)`, `does_not_mark_comments_that_close_nor_openers_in_code_or_escaped_(review_N-H1)`. selftest 사례 `policy-body-ambiguous: an indented comment cut by a heading hashes old rules the renderer hides`, `… an indented fence ended by a heading hashes old rules shown as code`, `… an opener left on the line where a comment closes`, `… a comment opened mid-line runs past its line`(694e0c9 에서 앞의 둘은 출력 0건이었다) |
| N-H2. 필수가 아닌 `##` 절(NBSP·폭 없는 글자 제목)로 규칙을 `section-order` 와 해시 밖에 둠 | 반영(불허, 해시 불변. 오너 확인(2026-12-07): 4차 리뷰 (b) 의 영향과 `###` 대안을 보고 v1 은 불허를 유지하기로 했다). `section-order` 가 필수 5개가 아닌 이름의 `## ` 절도 낸다. 이름은 글자 그대로 비교한다(뒤에 NBSP 가 붙은 `규칙`, NFD `규칙`, `## ` 뒤에 NBSP·폭 없는 글자만 있는 제목 모두 필수가 아닌 절). `미결 질문`·`결정 기록` 제목은 `separated-section` 몫이라 뺀다. 줄은 어긋난 필수 절과 첫 필수가 아닌 절 가운데 앞선 줄. `초안` 은 그대로 허용. 영향: dongalpi 정책 본문 36개에 `## 개념 모델` 절이 있어 dongalpi 를 옮기면(범위 밖) 그 절을 다른 곳으로 옮겨야 한다 | `rules.md` `section-order` 행, `lifecycle.md` `rulesHash` 뒤 설명. 재현 테스트 `flags_a_section_that_is_not_one_of_the_five_at_its_heading_(review_N-H2)`. selftest 사례 `section-order: a 규칙 section whose name ends in an NBSP`, `section-order: an invisible heading inside the 규칙 section hides the rules after it` |
| F1. `##` 뒤 공백·탭만 있는 줄을 제목으로 봄 | 반영. `sectionHeadingOf` 를 `/^##[ \t]+([^ \t].*?)[ \t]*$/` 로 바꿨다(`\s` 는 NBSP·U+3000·BOM 을 공백으로 보므로 쓰지 않음). `##  `, `## \t`, `##\t\t` 는 이제 제목이 아니라 규칙 절의 글이다. 해시가 바뀌는 것은 규칙 절 안에 이런 줄이 있는 본문뿐이고 표본·말뭉치에는 없다 | `rules.md` `## ` 제목, `lifecycle.md` `rulesHash` 3단계. 재현 테스트 `does_not_read_##_followed_only_by_blanks_as_a_heading_(review_F1)`, `reads_##_and_blanks_only_as_no_heading_and_a_name_from_its_first_non_blank_(review_F1)`. selftest 사례 `policy-body-changed: a ## line with only blanks after it is no heading and hides no rule` |
| F2. `## ` 제목을 주석을 지운 줄로 판정하는지가 명세에 없음 | 반영(명세만, 구현대로). "제목은 주석을 지운 줄로 판정한다(펜스는 지우기 전 모양)" 를 적고, `<!-- x -->## 근거` 가 CommonMark 에서는 HTML 블록이라는 차이를 알려진 차이로 적었다 | `rules.md` 공통 규칙, `lifecycle.md` `rulesHash` 3단계. 고정 테스트 `reads_a_##_heading_on_the_line_with_comments_removed_(review_F2)` |
| F5. 입력 디코딩이 명세에 없음 | 반영. 명세에 "UTF-8(WHATWG) 디코딩, BOM 은 글자, 잘못된 바이트는 U+FFFD, 정규화 없음" 을 적고(`lifecycle.md` `rulesHash` 0단계), 디스크 뷰가 `decodeText`(`TextDecoder('utf-8', { ignoreBOM: true })`)로 읽게 해 명세와 구현을 한 곳에 묶었다. 이전 `readFileSync(path, 'utf8')` 와 결과가 같으므로 해시는 그대로다 | `rules.md` 공통 규칙(입력), `lifecycle.md` `rulesHash` 0단계. 테스트 `keeps_a_BOM_replaces_bad_bytes_and_does_not_normalize_(review_F5)`, `is_what_the_disk_view_reads_(review_F5)`, `takes_the_decoded_text_as_it_is:_no_BOM_removal_and_no_normalization_(review_F5)` |
| F4. 목록 밖 들여 연 펜스의 차이가 알려진 차이에 없음 | 반영. 알려진 차이로 적고 "목록 항목 밖이면 CommonMark 와 같다" 를 "닫는 줄이 0열이고 펜스가 목록 밖이면 같다" 로 좁혔다. 그 줄은 N-H1 의 `fence` 표시가 된다 | `rules.md` 공통 규칙 |
| R-N1. 닫히지 않은 백틱 연속 문구 | 반영. "연속 전체가 글자이고 그 바로 뒤부터 다시 읽는다" | `rules.md` 코드 스팬 |
| R-N2. 안 A 의 "오너 미확인", 주석 불변식 문구 | 반영. 안 A 는 오너 확인(2026-12-07)과 리뷰의 commonmark.js 대조 근거로 바꿨다(위 R-H2 행과 `rules.md` 알려진 차이). `lifecycle.md` 2단계의 "주석을 더하거나 빼도 해시가 바뀌지 않는다" 를 "줄 전체가 주석인 줄" 로 좁히고 바뀌는 경우(빈 줄에 얹은 주석, 줄 안 주석의 공백, 주석 뒤 펜스 표시)를 적었다 | `rules.md`, `lifecycle.md` |
| R-N3. 1117개 수치, 빈 파일의 줄 수 | 반영. 위 재리뷰 반영 문단에 정정을 붙였다 | - |
| N-L2. 문단 안 여러 줄 인라인 주석을 글자로 봄(오탐 방향) | 판정은 그대로(해시 동결 전 선택으로 받아들임). 정책 본문에서는 이제 그 줄이 `policy-body-ambiguous` 로 나와 작성자가 주석을 한 줄로 닫거나 줄 머리로 옮기게 된다. 다른 문서에서는 여전히 주석 내용을 글자로 읽는다(`placeholder-left`·참조 오탐 가능) | `rules.md` HTML 주석 |
| N-L1. 들여 시작한 주석 찾기의 제곱 시간 | 5차 반영에서 고침(아래 5차 표). 이 행을 쓸 때는 미처리(후속). 위 R-L4 행을 정정했다. 고치는 방법은 리뷰 제안대로 마지막으로 끊긴 줄과 그 들여쓰기를 기억하는 것이다 | - |

### S1 4차 리뷰 반영 (2026-12-07)

S1 4차 리뷰(`harness-s1` 4b8340a, 차단 3건: R4-H1, R4-H2, R4-H3)를 처리한 기록이다. 오너 결정(2026-12-07): 렌더러와 갈리는 줄을 하나씩 열거해 막는 대신, `승인`·`시행` 정책 본문이 쓸 수 있는 Markdown 을 좁은 부분집합(0열 ATX 제목, 여는 줄과 같은 들여쓰기로 닫는 펜스, 줄 전체 주석 또는 한 줄 안 주석. HTML 은 쓰지 않는다)으로 정하고 그 밖은 모두 `policy-body-ambiguous` 로 낸다. 이것으로 R4-H1·R4-H2·R4-M1·R4-L3 을 닫는다. `readMarkdown` 이 줄을 읽는 방법과 `rulesHash` 는 그대로이고 표시(`ambiguous`)만 늘었다(`fence`, `comment` 에 `html`, `heading` 을 더함). R4-H3·R4-L4 로 `rulesHash` 계약을 동결할 수 있는 상태로 만들었다. 표본 해시 2개(GREET-001 `sha256:d5d6b2da…`, GREET-002 `sha256:4ce585ad…`)는 다시 계산해 그대로다. 4b8340a 와 이 반영을 이 저장소(35개)와 dongalpi(216개)의 git 이 추적하는 Markdown 251개에 돌려 문장 줄·링크·절·`rulesHash` 를 비교한 차이는 0건이다. 부분집합 밖으로 표시된 줄은 4b8340a 0개에서 9개(9개 파일)가 됐다: 이 저장소의 `skills/*/SKILL.md` 7개와 `selftest/project/.agents/skills/dh-check/SKILL.md`, dongalpi 의 `.claude/skills/unslop/SKILL.md` 에서 YAML 머리말을 닫는 `---` 줄이다(CommonMark 는 머리말을 몰라 바로 위 줄을 setext 제목으로 읽으므로 실제로 갈리는 곳이고, 정책 본문이 아니라 문제로 나지 않는다). 정책 폴더의 파일 121개(dongalpi 정책 본문 38개 포함)에서 표시된 줄은 0개다. 보조로 이 저장소의 `node_modules` Markdown 601개에서도 판정 차이는 0건이고, 표시는 6줄(3개 파일)에서 2733줄(224개 파일)이 됐다(대부분 README 의 HTML, 인용 안 제목·펜스, setext 제목).

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| R4-H1. HTML 블록 안의 펜스 표시로 승인 규칙을 바꿔치기 | 반영(부분집합, 해시 불변). 코드·주석 밖의 HTML 태그(`<tag`, `</tag` 뒤에 공백·`/`·`>`·줄 끝), `<?`, `<!` + 글자, `<![CDATA[` 가 있는 줄을 `html` 로 표시한다. 줄 머리의 HTML 블록 시작(유형 1, 3~7)과 줄 안의 태그를 함께 덮는다(줄 안의 `<script>` 도 렌더러 뒤의 브라우저가 뒤 글을 숨길 수 있다). 자동 링크, `](<`, `<이름>`, `a < b` 는 아니다 | `rules.md` 공통 규칙(부분집합, `html`), `policy-body-ambiguous` 행. 재현 테스트 `marks_a_line_that_starts_an_HTML_block_(review_R4-H1)`, `marks_raw_HTML_tags_inside_a_line_too_(review_R4-H1)`. selftest 사례 `policy-body-ambiguous: old rules inside a <script> block, a fence in it hides the new ones (review R4-H1)`(4b8340a 에서 출력 0건) |
| R4-H2. 여는 줄과 들여쓰기가 다른 닫는 펜스 | 반영(부분집합, 해시 불변). 닫는 줄의 들여쓰기가 여는 줄과 다르면 안 A 대로 닫되 그 줄을 `fence` 로 표시한다((a) 1~3칸으로 열고 4칸 이상·탭으로 닫음, (b) 목록 안에서 덜 들여 닫음 모두). 목록·인용 표시 뒤의 펜스 여는 모양(`` - ```js ``, `` > ``` ``)도 `fence` 다 | `rules.md` 펜스 닫는 줄, 알려진 차이(안 A), 부분집합 `fence`. 재현 테스트 `marks_a_closing_fence_indented_otherwise_than_its_opener_(review_R4-H2)`. 3차의 `marks_a_line_that_ends_an_indented_fence_without_closing_it_(review_N-H1)` 에서 "안 A 는 표시하지 않음" 단언을 같은 들여쓰기로 닫는 경우로 바꿨다. selftest 사례 `… a fence opened with one column, closed with four (review R4-H2)`, `… a fence in a list item closed less indented (review R4-H2)`(4b8340a 에서 둘 다 출력 0건) |
| R4-H3. U+2028·U+2029 가 든 줄에서 구현이 명세와 갈림 | 반영. 줄 텍스트에 `.` 를 쓰는 정규식(`fenceLine`, `sectionHeadingOf`, `metaOf`, `headingAnchors`, `separatedHeadingOf`)에 `s` 플래그를 넣었다. 명세에 "U+2028·U+2029 는 줄을 끝내지 않는 글자이고 명세의 정규식은 `s` 플래그로 읽는다(`.` 는 모든 글자)" 를 적었다. 해시가 바뀌는 것은 규칙 절 근처에 이 글자가 든 제목·펜스 줄이 있는 본문뿐이고 표본·말뭉치에는 이 글자가 없다 | `rules.md` 공통 규칙(줄), `lifecycle.md` `rulesHash` 1단계와 변경 이력. 재현 테스트 `reads_U+2028_and_U+2029_as_characters_in_headings_and_fences_(review_R4-H3)`, `ends_the_section_at_a_heading_whose_name_holds_U+2028_(review_R4-H3)`. selftest 사례 `policy-body-changed: a fence opener with U+2028 in its info string hides the old rules (review R4-H3)`(4b8340a 에서 출력 0건) |
| R4-M1. 렌더러만 제목으로 읽는 줄로 두 번째 `규칙` 절 | 반영(부분집합, 해시 불변. 제목 판정은 넓히지 않음). 들여 쓴 ATX 제목 모양(깊이와 상관없이), 목록·인용 표시 뒤의 ATX 제목 모양, 이름 없는 0열 ATX 제목(`##`, `## `), 문단 줄 바로 아래의 setext 밑줄을 `heading` 으로 표시한다 | `rules.md` 부분집합 `heading`. 재현 테스트 `marks_headings_only_a_renderer_reads_(review_R4-M1)`. selftest 사례 `… a second 규칙 section as a setext heading (review R4-M1)`, `… as an indented heading (review R4-M1)`. 3차 F1 사례 `policy-body-changed: a ## line with only blanks after it …` 는 이제 `policy-body-ambiguous` 도 낸다(렌더러는 그 줄을 빈 제목으로 읽는다) |
| R4-L3. 4칸 이상 들여 쓴 줄 머리 주석 | 반영(부분집합). 그 줄을 `comment` 로 표시한다. 함께 줄 머리 주석이 닫히는 줄의 `-->` 뒤에 글이 남은 줄(`<!-- x -->## 근거`, CommonMark 에서 HTML 블록의 일부)도 `comment` 다 | `rules.md` 부분집합 `comment`, `## ` 제목의 알려진 차이. 테스트 `marks_a_line_start_comment_indented_four_or_more_(review_R4-L3)`, `marks_text_after_a_line_start_comment_closes` |
| R4-L4. 주석 안 백슬래시 | 반영(명세만, 구현대로). "주석 안의 `\` 는 이스케이프가 아니고 주석은 `<!--` 뒤 처음 나오는 `-->` 에서 닫힌다" | `rules.md` HTML 주석, `lifecycle.md` `rulesHash` 2단계. 고정 테스트 `closes_a_comment_at_the_first_close_with_no_escapes_inside_(review_R4-L4)` |
| (a) 새 규칙 ID `policy-body-ambiguous`(62 → 63) | 리뷰어 판정(4차 리뷰 (a)): 오너 결정이 필요 없다. 3차 표 N-H1 행의 "오너 미확인" 을 바꿨다 | - |
| (b)·R4-M3. 필수가 아닌 `##` 절 금지 | 오너 확인(2026-12-07): v1 은 금지를 유지한다. 정책 템플릿 `## 근거` 에 "다섯 절 밖의 추가 내용(개념 모델 등)은 이 절 아래 `###` 로" 를 주석으로 안내했다. 3차 표 N-H2 행과 재리뷰 R-M3 행의 "오너 지시" 를 "오너 확인(2026-12-07)" 으로 바꿨다 | `templates/policy/policy.md`, `lifecycle.md` 본문 형식(R4-L5) |
| R4-L5. 정책 형식 설명에 비필수 절 금지와 `###` 안내가 없음 | 반영. `lifecycle.md` 본문 절에 금지와 `###` 안내, 부분집합 요약을 더했다 | `lifecycle.md` |
| R4-N1. `separatedHeadingOf` 가 `\s` 를 씀 | 반영. `[ \t]` 와 `s` 플래그 | - |
| R4-N2. `policy-body-ambiguous` 의 수명 주기 단위 테스트 | 반영. `초안` 과 `path-format` 에 걸린 항목은 건너뛴다 | 테스트 `policy-body-ambiguous (review R4-N2)` |
| R4-N3. 디코딩 표현 | 반영. "UTF-8 decode without BOM", "최대 부분 단위마다 하나" | `rules.md` 입력, `lifecycle.md` 0단계 |
| R4-N4. "줄 전체가 주석인 줄을 더하거나 빼도" 가 지나침 | 반영. "다른 주석 밖에" 로 좁히고 반례를 적었다 | `lifecycle.md` 2단계 |
| R4-N5. 한 줄에 여러 표시 | 반영. `fence`, `comment`, `html`, `heading` 순서로 앞선 하나 | `rules.md` 부분집합 |
| R4-N6. plan 기록 문구 | 반영. 위 (a)·(b) 행 | - |
| R4-M2. `approve`·`amend` 거부 조건에 `policy-body-ambiguous` 가 없음 | 미처리(S2 구현 전 후속, 기록만). S2 가 `approve` 거부 목록에 `policy-body-ambiguous` 를, `amend` 거부 목록에 `policy-body-ambiguous`·`section-order` 를 더해 승인 직후 위반이 나는 상태를 막는다 | - |
| R4-L1. 필수가 아닌 절에 순서 메시지가 나감 | 미처리(S2 전 후속, 기록만). 필수가 아닌 `## ` 절에는 `절 "## <이름>" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)` 같은 두 번째 메시지를 두고 이름은 이스케이프해 보인다. 메시지가 늘어 `rules.md` 행과 selftest 를 함께 고친다 | - |
| R4-L2. 들여 시작한 주석 찾기의 제곱 시간 | 5차 반영에서 고침(3차 N-L1 과 같음. 아래 5차 표) | - |

### S1 5차 리뷰 반영 (2026-12-07)

S1 5차 리뷰(`harness-s1` 305343c, 차단 4건: R5-B1~B4)를 처리한 기록이다. 오너 결정(2026-12-07): (1) 네 차단은 표시를 더해 막는다(R5-B1 `html` 의 태그 이름 뒤 판정을 `(?=[\s/>]|$)` 로, R5-B2 4칸 이상 들여 쓴 줄이나 목록·인용 표시 뒤 5칸 이상 들여 쓴 줄의 주석을 `comment` 로, R5-B3 같은 줄에서 닫히지 않은 백틱 연속이 있는 줄을 `comment` 로, R5-B4 인용·목록 안의 setext 밑줄을 `heading` 으로). (2) commonmark.js 를 개발 의존성 오라클로 쓰는 속성 테스트를 넣는다. (3) rulesHash 동결(2026-12-07, 오너 확인): 해시 결과와 계약을 바꾸지 않는다. 표시 종류는 네 개(`fence`, `comment`, `html`, `heading`) 그대로다.

- 해시: `readMarkdown` 이 줄을 읽는 방법(글, 코드, 주석)과 `rulesHash` 는 그대로이고 표시만 늘었다. `rules-hash.ts` 는 해시하는 글을 `rulesText` 로 내보내게 나눴을 뿐 결과는 같다. 표본 해시 2개(GREET-001 `sha256:d5d6b2da…`, GREET-002 `sha256:4ce585ad…`)를 다시 계산해 그대로다. 305343c 와 이 반영을 무작위 본문 20만 건에 돌려 줄 읽기와 해시 차이가 0건이다.
- 말뭉치: 305343c 와 이 반영을 이 저장소(35개)와 dongalpi(216개)의 git 이 추적하는 Markdown 251개에 돌려 문장 줄·링크·절·`rulesHash` 를 비교한 차이는 0건이다. 표시된 줄은 9줄(9개 파일) 그대로이고 바뀐 줄이 없다(4차 기록의 SKILL.md 머리말 `---` 9줄, R5-N1). 정책 폴더의 파일 121개(dongalpi 115개, 정책 본문 39개 포함. 이 저장소 6개)에서 표시된 줄은 0개다. 보조로 `node_modules` 의 Markdown(내용이 같은 파일을 하나로 세어 175개)에서도 판정 차이는 0건이고, 표시는 611줄(67개 파일)에서 741줄(78개 파일)이 됐다(새로 표시된 130줄 가운데 126줄이 `comment`: README 의 링크 참조 정의와 같은 줄에서 닫히지 않은 백틱).
- 오라클 속성 테스트(`test/checks/markdown-oracle.test.ts`, 생성기 `test/helpers/policy-body-gen.ts`, 렌더러 쪽 판정 `test/helpers/commonmark-oracle.ts`): 표시가 없고 절 검사를 통과하는(필수 5절이 순서대로, 비지 않음) 무작위 정책 본문에서 commonmark.js 0.31.2 의 `h2` 순서가 다섯 절과 같고, 렌더러의 첫 `규칙` 절에 나오는 글(글자·코드·코드 블록과 정보 문자열·링크와 그림의 주소·제목·주석 아닌 HTML)과 `rulesText` 의 낱말이 같아야 한다. 생성기는 리뷰어 퍼저(`r5d/fuzz/gen2.mjs`)를 옮기고 `\f`·`\v` 와 `<script\f>` 류를 더했다. 기본 1만 건(판정 대상 1,196건, 약 0.5초), 시드 1부터. `DH_ORACLE_RUNS`·`DH_ORACLE_SEED` 로 늘리거나 옮기고, 실패하면 시드를 출력한다(`DH_ORACLE_SEED=<시드> DH_ORACLE_RUNS=1` 로 하나를 다시 본다). 100만 건(판정 대상 117,350건, 약 36초)에서 불일치 0건이다. 305343c 의 `markdown.ts` 에 같은 기본 실행을 돌리면 157건이 다르다(대부분 목록·인용 안 setext 제목의 `h2` 순서 차이).
- 오라클이 찾은 불일치: B1~B4 를 고친 뒤 4만 건에서 89건이 남았고 모두 R5-M1(링크 참조 정의) 이었다. 같은 계열의 두 번째 모양(문단 줄 아래 4칸 이상 들여 연 `~~~` 펜스 안의 주석)도 직접 확인했다. 둘 다 표시로 고쳤다(아래 R5-M1 행). 표시 종류를 고르는 것은 결정 밖의 설계 선택이라 코디네이터에 물었으나 답 없이 끝나 추천안대로 진행했다. 6차 리뷰가 오너가 정한 부분집합 범위 안이라고 판정했다(**리뷰어 판정(6차 리뷰)**, 아래 R5-M1 행).

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| R5-B1. 태그 이름 뒤 `\f`·`\v`·NBSP·U+3000 | 반영(오너 결정). `htmlStart` 의 태그 이름 뒤 판정을 `(?=[\s/>]\|$)` 로 | `rules.md` 부분집합 `html`. 재현 테스트 `marks_a_tag_name_followed_by_any_JS_whitespace_(review_R5-B1)`. selftest 사례 `policy-body-ambiguous: old rules inside a <script\f> block (review R5-B1)`(305343c 에서 출력 0건) |
| R5-B2. 들여쓰기 코드 블록 안의 한 줄 주석 | 반영(오너 결정). 주석이 열리는 줄이 4칸 이상 들여 썼거나 마지막 목록·인용 표시 뒤에 공백이 5열 이상(탭은 열로 셈)이고 글이 있으면 `comment`. 4차의 "4칸 이상 들여 연 줄 머리 주석" 을 넓힌 것이다 | `rules.md` 부분집합 `comment`. 재현 테스트 `marks_a_comment_on_a_line_a_renderer_may_read_as_indented_code_(review_R5-B2)`. selftest 사례 `… a comment in a line a renderer reads as indented code (review R5-B2)`(305343c 에서 출력 0건) |
| R5-B3. 줄을 넘는 코드 스팬 | 반영(오너 결정). 코드·주석 밖에서 같은 줄에 닫는 연속이 없는 백틱 연속이 있는 줄을 `comment`. 부분집합에 "코드 스팬은 같은 줄에서 닫는다" 를 더했다 | `rules.md` 부분집합(코드 스팬), `comment`. 재현 테스트 `marks_a_backtick_run_left_open_on_its_line_(review_R5-B3)`. selftest 사례 `… a code span over two lines shows a comment the hash drops (review R5-B3)`(305343c 에서 출력 0건) |
| R5-B4. 인용·목록 안의 setext 밑줄 | 반영(오너 결정). 앞 공백과 목록·인용 표시를 차례로 벗긴 나머지가 `=`·`-` 연속이면 들여쓰기 깊이와 상관없이 밑줄로 본다. 바로 위가 문단 줄(코드 밖, 표시를 벗기고 주석을 지운 뒤 비지 않음, ATX 제목 아님)이면 `heading`. 위 줄 판정도 표시를 벗기게 해 `>` 만 있는 줄 아래의 `> ---` 는 표시하지 않는다 | `rules.md` 부분집합 `heading`, 문단 줄. 재현 테스트 `marks_a_setext_underline_inside_a_quote_or_a_list_item_(review_R5-B4)`. selftest 사례 `… a second 규칙 section as a setext heading in a quote (review R5-B4)`(305343c 에서 출력 0건) |
| 오라클 속성 테스트 | 반영(오너 결정). 위 설명. `commonmark@0.31.2`, `@types/commonmark@0.27.10` 를 개발 의존성으로 정확한 판으로 고정했다(오라클이 판에 따라 바뀌지 않게). 번들에는 들어가지 않는다 | `test/checks/markdown-oracle.test.ts` 의 `reads_the_h2_sequence_and_the_rules_section_as_commonmark_does_on_unmarked_bodies`, 오라클이 네 차단의 재현을 구별하는지 보는 `finds_the_review_5_bypasses_when_their_marks_are_missing` |
| rulesHash 동결 | 반영(오너 확인 2026-12-07). `lifecycle.md` `rulesHash` 와 위 설계 절에 기록 | 표본 해시 2개 불변(selftest 표본의 registry 와 같음) |
| R5-M1. 해시에는 들지만 화면에 안 보이는 규칙 글 | 반영(**리뷰어 판정(6차 리뷰)**: 링크 참조 정의는 렌더러가 그 자리에서 숨기는 구문이라 2026-12-07 오너 결정의 "좁은 부분집합, 그 밖은 표시" 안이고 오너 결정이 필요 없다. 표시 종류 `comment` 는 설계 세부). 링크 참조 정의·각주 정의 모양의 줄(앞 공백과 목록·인용 표시 뒤의 `[이름]:`)을 `comment`, 문단 줄 바로 아래에서 4칸 이상 들여 연 펜스 여는 줄을 `fence` 로 표시한다. 대안은 링크 참조 정의를 `html` 로 표시(메시지가 HTML 이라 덜 맞음), 또는 표시하지 않고 오라클에서 빼기(승인자가 못 본 글이 해시에 드는 방향이 남음)였다. 부분집합에 "링크는 인라인 링크만" 을 더했다. 해시 불변, 말뭉치 정책 파일 0건 | `rules.md` 부분집합(링크), `fence`, `comment`, 메시지 2개. 테스트 `marks_link_reference_and_footnote_definitions_(review_R5-M1)`, `marks_a_fence_indented_four_or_more_right_under_a_paragraph_line_(review_R5-M1)` |
| R5-L1. 그림 대체 글과 펜스 정보 문자열 | 반영(명세만). 알려진 차이로 적었다(링크 주소·제목 포함). 오라클은 이것들을 렌더러가 읽은 글로 센다 | `rules.md` 알려진 차이(R5-L1) |
| R5-L2. GitHub 각주 정의 | R5-M1 의 링크 참조 정의 표시가 `[^1]:` 줄도 덮는다. GitHub 렌더링은 확인하지 않았다 | 위 R5-M1 테스트 |
| R5-L3. 목록·인용 뒤 펜스 표시의 테스트 | 반영 | 테스트 `marks_a_fence_opened_after_a_list_or_quote_marker_(review_R5-L3)` |
| R5-L4. `## <!-- 규칙 -->` | 반영. 주석을 지운 뒤 이름 없는 ATX 제목이 되는 줄도 `heading`. 명세에 표시마다 주석을 지우기 전과 후 가운데 어느 줄로 판정하는지 적었다 | `rules.md` 부분집합(판정하는 줄). 테스트 `marks_a_heading_whose_name_is_all_comment_(review_R5-L4)` |
| R5-L5. 정보 문자열에서 U+2029 뒤 백틱 | 10차 리뷰 R10-H1 로 갱신: 당시 "R5-B3 가 덮는다" 는 가정은 같은 줄에서 닫히지 않는 백틱(```` ```\u2029` ````)에만 성립했고, 닫힌 백틱 모양(```` ```\u2028``` ````)을 놓쳤다. R10-H1 반영으로 줄 머리·목록·인용 표시 뒤의 U+2028·U+2029 뒤 백틱 펜스 모양을 열림·닫힘 모두 `fence` 로 표시한다(`AMBIGUITY_ORDER` 에서 `fence` 가 `comment` 보다 앞선다) | `marks_a_backtick_run_left_open_on_its_line_(review_R5-B3)` 의 R5-L5 단언(`fence`), `marks_a_backtick_fence_shape_with_a_backtick_after_U+2028_or_U+2029_(review_R10-H1)` |
| R5-L6·N-L1·R4-L2. 들여 시작한 주석 찾기의 제곱 시간 | 반영. 덜 들여쓴 줄을 줄마다 다시 훑지 않고, 빈 줄이 아닌 줄의 들여쓰기에 대한 구간 최솟값 표(sparse table)를 처음 필요할 때 한 번 만들어 묻는다. 읽는 결과는 같다(무작위 본문 20만 건 0건 차이). `  <!-- x` 4만 줄 + 0열 줄이 15.1초에서 29ms. 10MB 말뭉치 읽기는 약 240~300ms 로 비슷하다(표시 판정이 늘어 조금 느려짐) | 테스트 `reads_many_indented_comment_openers_in_near_linear_time_(review_N-L1)` |
| R5-N1. SKILL.md 머리말을 닫는 `---` 의 `heading` 표시 | 그대로. 실제로 렌더러가 setext 제목으로 읽는 곳이고 정책 본문이 아니라 문제로 나지 않는다 | - |
| R5-N2. 목록 표시 뒤 펜스 표시가 정보 문자열 규칙을 무시 | 반영. 펜스 여는 줄 판정(`fenceOpenerOf`)을 그대로 쓴다 | `rules.md` 부분집합 `fence` |
| R5-N3. "다른 주석 밖에 더하거나 빼도" 의 반례 | 반영. "그 앞에 글자로 남은 `<!--` 가 없는 곳에" 를 더하고 반례를 적었다 | `lifecycle.md` 2단계 |
| R5-N4. 인용 표시 뒤 공백 | 반영. `>` 는 뒤에 공백이 없어도 된다고 적었다 | `rules.md` 목록·인용 표시 |
| R5-N5. 4차 오너 결정 요약에 "HTML 은 쓰지 않는다" 가 빠짐 | 반영 | 위 4차 기록 |
| R4-M2, R4-L1 | 미처리(S2 전 후속, 4차 표 그대로) | - |

### S1 6차 리뷰 반영 (2026-12-08)

S1 6차 리뷰(`harness-s1` 1e73bc0, 차단 4건: R6-B1~B4)를 처리한 기록이다. 오너 결정(2026-12-08): (1) 구조적 금지. `승인`·`시행` 본문에서 문장 중간 주석(줄 전체 주석이 아닌 모든 주석)과 코드 밖 원시 `<` 를 모두 `policy-body-ambiguous` 로 낸다. 예외는 자동 링크다. 2026-12-07 의 "한 줄 안 주석 허용" 을 이 결정이 대체한다(`rules.md` 부분집합, `lifecycle.md` 요약을 고침). `rulesHash` 는 동결 그대로이고 표시만 더한다. (2) R6-B1~B4 가운데 (1) 로 닫히지 않는 것, R6-M1, 되도록 R6-M3 을 고친다. (3) 오라클 보강: markdown-it 을 두 번째 오라클로, 생성기 조각, 토큰과 무관한 불변식 3개, 기본 5만 건과 무작위 시드 실행, R5·R6 재현의 고정 사례, 리뷰의 변이 18개 확인. (4) R5-M1 의 "오너 미확인" 을 "리뷰어 판정(6차 리뷰)" 으로(위 5차 기록을 고쳤다).

- 해시: `readMarkdown` 이 줄을 읽는 방법(글, 코드, 주석)과 `rulesHash` 는 그대로이고 표시만 늘었다. 표본 해시 2개(GREET-001 `sha256:d5d6b2da…`, GREET-002 `sha256:4ce585ad…`)를 다시 계산해 그대로다. 1e73bc0 과 이 반영을 무작위 본문 20만 건에 돌려 줄 읽기(글·코드·주석 여부)와 해시 차이가 0건이다.
- 말뭉치: 1e73bc0 과 이 반영을 이 저장소(35개)와 dongalpi(216개)의 git 이 추적하는 Markdown 251개에 돌려 문장 줄·링크·절·`rulesHash` 를 비교한 차이는 0건이다. 표시된 줄은 9줄(9개 파일) 그대로이고 바뀐 줄이 없다(4차 기록의 SKILL.md 머리말 `---` 9줄). 정책 폴더의 파일 121개(dongalpi 115개, 이 저장소 6개)에서 표시된 줄은 0개다. 구조적 금지로 정책 파일에 새로 표시된 줄은 없다.
- 구조적 금지의 읽기(작업자 판단, 코디네이터에 묻지 않음): "코드 밖 원시 `<`" 를 글자 그대로 읽어 태그·주석 모양뿐 아니라 `a < b`, `<이름>`, `[글](<주소>)` 의 `<` 도 표시한다(리뷰의 권고는 "태그·주석 모양" 이었다). 말뭉치에서는 두 읽기의 차이가 0줄이고, 좁은 쪽은 `](<` 처럼 예외를 다시 열거해야 해서 넓은 쪽을 택했다. 자동 링크 예외는 렌더러 둘이 같게 읽는 모양으로 좁혔다: markdown-it 이 링크로 읽지 않는 스킴(`javascript:`, `vbscript:`, `file:`, `data:`)과 안에 백틱·`[`·`]`·`\` 가 든 자동 링크는 예외가 아니다(markdown-it 은 거절한 자동 링크의 안을 Markdown 으로 읽어 백틱 짝이 바뀌고, 그 사이의 `<b>` 를 검사는 코드로, 렌더러는 HTML 로 읽는다).
- 오라클(`test/helpers/renderer-oracle.ts`, 실행 `test/helpers/oracle-run.ts`, 생성기 `test/helpers/policy-body-gen.ts`): commonmark.js 0.31.2 와 markdown-it 14.1.0(`html: true`, VS Code 미리보기 설정)을 둘 다 오라클로 쓴다. `markdown-it@14.1.0`, `@types/markdown-it@14.1.2` 를 개발 의존성으로 정확한 판으로 고정했다(lockfile 포함, 번들에 들지 않음). 표시가 없는 본문마다 토큰과 무관한 불변식 3개를 본다: (1) 주석이 아닌 원시 HTML(블록·줄 안)이 0개, (2) 렌더러가 읽은 모든 제목(ATX·setext, 모든 수준)의 시작 줄이 검사의 코드 밖 0열 `#` 줄, (3) 검사가 주석으로 지운 토큰이 렌더 결과 HTML(브라우저 규칙으로 주석을 지운 뒤: `<!-->`, `<!--->`, 첫 `-->` 또는 `--!>`)에 없음. 절 검사를 통과하는 본문은 5차의 `h2` 순서와 첫 `규칙` 절의 토큰 비교도 본다. 기본 5만 건(시드 1부터)을 세 파일(`markdown-oracle.test.ts`, `markdown-oracle-2.test.ts`, `markdown-oracle-3.test.ts`)에 나눠 vitest 가 나란히 돌린다. 본문마다 생성과 검사의 읽기는 한 번이고, 표시 없는 본문을 두 렌더러가 각각 판정한다(5차의 `commonmark-oracle.ts` 는 `renderer-oracle.ts` 로 바꿨다). `pnpm oracle:random`(`DH_ORACLE_SEED=random`)은 무작위 시드에서 시작하고 시드 범위를 출력한다. 실패하면 시드와 갈린 종류를 출력한다.
  - 기본 실행 결과: 두 렌더러 각각 5만 건에서 표시 없는 본문 8,389건(그 가운데 토큰까지 비교한 본문 4,367건), 불일치 0건(불변식 3개 모두 0건). node 한 스레드로 생성과 검사 읽기가 약 2.9초, 렌더러 판정이 commonmark.js 약 0.26초, markdown-it 약 0.25초이고, `pnpm check` 안에서는 세 파일이 나란히 돌아 파일마다 약 1.3초(커버리지 없이)다. 같은 5만 건을 1e73bc0 의 `markdown.ts` 에 돌리면 표시 없는 본문 12,855건 가운데 commonmark.js 2,781건, markdown-it 2,882건이 다르다(주석 아닌 HTML 1,908·1,916건, 지운 주석이 보임 1,142·1,244건, `h2` 151건, 0열 `#` 줄이 아닌 제목 238건 등).
  - 긴 실행: 시드 50,001 부터 100만 건씩(마지막 생성기·코드): 표시 없는 본문 171,267건(토큰 비교 88,346건), 두 렌더러 모두 불일치 0건, 각 약 56초. 그 전 생성기·코드의 1차 100만 건에서 markdown-it 1건이 나왔다(아래 "오라클이 새로 찾은 것").
  - 생성기에 더한 조각: 링크 주소·제목 안의 `<!--`(한 줄, 다음 줄 제목, 그림), `](<details>`·`[x](<script>`, 표시 사이 5칸 이상(`-     - `, `>     > `, `>\t  > `, `2.      3. ` 등), 표시만 있는 줄 다음 setext(`*`, `+`, `1)`, `2.`, `123456789.`, 4칸 들여 쓴 `>`), `## <!-- x -->`, `- ~~~`·`` > ``` `` 펜스(안에 주석·제목), `--->`·`--`·`--!>` 주석, 여러 줄 링크 라벨(`[⏎T⏎]: /u`, 인용 안), 링크 주소·제목 안 백틱, 거절되는 자동 링크와 백틱 든 자동 링크, U+2029 와 백틱이 든 정보 문자열, 각주, 목록 안 들여 연 주석(덜 들여쓴 줄·빈 줄), 여는 줄보다 깊이 들여 닫는 펜스.
  - 고정 사례(`markdown-oracle.test.ts` 의 `finds_<재현>_and_the_checks_mark_it`): R5 재현 14개, R6 재현 16개, 이번에 찾은 5개를 넣었다. 사례마다 어느 렌더러가 검사와 다르게 읽는지(표시를 무시하고 오라클을 돌린 결과)와 검사가 표시하는지를 함께 고정한다. R6-B4 의 `--` 모양(`<!-- 아무 -- x -->`)은 두 오라클 모두 주석으로 읽어 갈리지 않는다(GitHub cmark-gfm 은 확인하지 않음). 표시만 고정했다.
- 오라클이 새로 찾은 것: 1차 100만 건(시드 50,001~)에서 markdown-it 1건(시드 397,845): markdown-it 은 목록 항목 안의 HTML 블록을 빈 줄에서 끝내서, 들여 연 줄 머리 주석이 빈 줄을 넘으면 그 뒤 줄을 보인다(commonmark.js 는 `-->` 까지 주석). 1칸 이상 들여 연 줄 머리 주석이 닫히기 전에 빈 줄이 있으면 그 여는 줄을 `comment` 로 표시해 고쳤다(목록 밖의 들여 쓴 주석도 표시하는 쪽으로 넓다. 말뭉치 0줄).
- `pnpm check`(`dist`·`coverage`·`src/embedded/files.ts` 를 지우고): 종료 코드 0, `CI=true pnpm check` 도 0. 테스트 파일 50개, 테스트 957개(이전 48개, 896개), 분기 95.72%. 같은 기계에서 두 번씩 잰 시간은 1e73bc0 8.74~8.78초, 이 반영 9.99~10.08초다(vitest 4.4초 → 5.6초. 늘어난 몫은 대부분 두 렌더러의 5만 건 오라클이다. 렌더러마다 파일을 따로 두고 각자 생성하던 처음 구성은 12.1초여서 생성·검사 읽기를 한 번으로 묶고 세 파일로 나눴다).
- 리뷰 밖에서 고치며 찾은 것(모두 표시만 더함, 말뭉치 0줄): 링크 주소·제목 안의 백틱(렌더러는 주소·제목을 코드 스팬보다 먼저 읽어 `` [a](x`) <b> ` `` 의 `<b>` 를 HTML 로 읽는데 검사는 코드로 본다), 주석 안의 `--!>`(브라우저가 거기서 주석을 닫아 뒤 글을 보인다. commonmark.js·markdown-it 은 원시 HTML 로 내보낼 뿐이라 렌더 결과 HTML 을 브라우저 규칙으로 읽는 불변식 (3) 이 잡는다), 위 자동 링크 예외의 범위.

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| 결정 1. 구조적 금지 | 반영(오너 결정). 줄 머리(앞 공백 뒤 첫 글자)가 아닌 곳에서 여는 주석이 있는 줄을 `comment`(줄 머리 주석이 닫힌 같은 줄에서 공백만 두고 이어 여는 주석은 줄 전체 주석으로 둔다), 코드·주석 밖에서 자동 링크를 시작하지 않는 원시 `<` 가 있는 줄을 `html` 로 낸다. 4차의 HTML 태그 판정(`htmlStart`)과 `](<` 예외는 없앴다. 메시지 2개를 고쳤다(`comment` 에 문장 중간 주석·`--!>`·링크 안 백틱과 "인라인 링크 `[글](주소)`" 안내, `html` 에 원시 `<` 와 고치는 법) | `rules.md` 부분집합(주석, 코드 스팬, `<`, 링크), `comment`, `html`, 메시지 표, `lifecycle.md` 요약과 동결 항목. 재현 테스트 `bans_every_comment_that_is_not_a_whole_line_comment_(owner_decision_2026-12-08)`, `bans_every_raw_less_than_sign_outside_code_but_autolinks_(owner_decision_2026-12-08)`. selftest 사례 `… a comment in the middle of a line (owner decision 2026-12-08)`, `… a raw < outside code (owner decision 2026-12-08)` |
| R6-B1. 링크 주소·제목 안의 `<!--` | 결정 1 로 닫힘(그 `<!--` 는 문장 중간 주석). 다음 줄의 제목(`   "<!--")`)도 줄 머리가 아니라 표시된다 | 재현 테스트 `marks_a_comment_opener_in_a_link_destination_or_title_(review_R6-B1)`. selftest 사례 `… a comment opener in a link destination (review R6-B1)`. 고정 사례 4개 |
| R6-B2. 표시 사이 5칸 이상인 중첩 목록·인용 | 결정 1 로 닫힘(표시 뒤의 주석은 문장 중간 주석). 지시대로 `mayBeIndentedCode` 도 표시를 하나씩 벗기며 표시마다 간격을 잰다. 다만 금지 뒤로는 이 판정이 결과를 바꾸지 않는다(표시 뒤 주석은 이미 `comment`. 변이 N6·M04 가 동치임을 20만 건으로 확인) | `rules.md` `comment`. 재현 테스트 `marks_a_comment_after_nested_markers_five_columns_apart_(review_R6-B2)`. selftest 사례 `… nested markers five columns apart (review R6-B2)`. 고정 사례 4개 |
| R6-B3. `](<` 예외로 지나가는 원시 HTML | 결정 1 로 닫힘(예외를 없앰) | 재현 테스트 `marks_raw_HTML_after_a_link_destination_opener_(review_R6-B3)`. selftest 사례 `… raw HTML after a link destination opener (review R6-B3)`. 고정 사례 2개(불변식 (1) 이 잡음) |
| R6-B4. `--->`·`--` 가 든 줄 중간 주석 | 결정 1 로 닫힘 | 재현 테스트 `marks_a_comment_closed_by_more_dashes_or_holding_dashes_(review_R6-B4)`. selftest 사례 `… a comment closed by three dashes (review R6-B4)`. 고정 사례(`--->` 는 markdown-it 이 잡음, `--` 는 표시만) |
| R6-M1. 표시만 있는 줄 다음의 setext | 반영. 문단 줄 판정을 고쳤다: 목록 표시만 있는 줄과 4칸 이상 들여 쓴 `>` 만 있는 줄은 문단 줄이고, 0~3칸 들여 쓴 `>` 만 있는 줄(빈 인용 줄)은 아니다 | `rules.md` 문단 줄. 재현 테스트 `marks_a_setext_underline_below_a_marker_only_line_(review_R6-M1)`. selftest 사례 `… a setext heading below a list marker alone (review R6-M1)`. 고정 사례 3개 |
| R6-M2. 오라클 생성기·불변식 공백 | 반영(결정 3). 위 오라클 항목 | 위 |
| R6-M3. 여러 줄 링크 참조 정의 라벨 | 반영. 줄 머리의 `[` 가 그 줄에서 닫히지 않고 빈 줄 없이 이어지는 줄에서 처음 나오는 이스케이프하지 않은 `]` 바로 뒤에 `:` 가 오면 여는 줄을 `comment`(999자, 중간 `[` 에서 멈춤) | `rules.md` `comment`. 재현 테스트 `marks_a_link_reference_definition_with_a_multi_line_label_(review_R6-M3)`. selftest 사례 `… a label over two lines (review R6-M3)`. 고정 사례 2개(commonmark.js 가 잡음. markdown-it 은 `2.` 목록이 라벨을 끊어 갈리지 않음) |
| 링크 주소·제목 안의 백틱(이번에 찾음) | 반영. `](` 뒤 주소·제목 자리(공백, 괄호 짝을 맞춘 주소, 공백, `"…"`·`'…'`·`(…)` 제목, 공백, `)`. 빈 줄·펜스·줄 머리 주석에서 끝남. 다음 줄의 앞 공백과 목록·인용 표시는 공백)에 백틱 연속이 있는 줄을 `comment` | `rules.md` `comment`. 테스트 `marks_a_backtick_in_a_link_destination_or_title`. 고정 사례 2개 |
| `--!>`(이번에 찾음) | 반영. 주석을 연 뒤 닫는 `-->` 앞에 `--!>` 가 있으면 여는 줄을 `comment` | `rules.md` 부분집합(주석), `comment`. 테스트 `marks_a_comment_a_browser_closes_early_at_--!>`. 고정 사례 |
| 빈 줄을 넘는 들여 연 주석(오라클이 찾음) | 반영. 위 설명 | 테스트 `marks_an_indented_comment_over_a_blank_line_(markdown-it_ends_it_there_in_a_list_item)`. 고정 사례 |
| R6-L1. 오라클 기본 실행 수 | 반영. 1만 → 5만 건, 렌더러마다 | `oracle-run.ts` `DEFAULT_RUNS` |
| R6-L2. R5-M1·R5-L4 표시의 selftest 사례 | 반영. 3개를 더했다(R5-L4 의 `## <!-- 규칙 -->` 은 금지 뒤로 `comment` 가 먼저 붙는다) | selftest 사례 `… link reference definition the renderer hides (review R5-M1)`, `… fence indented under a paragraph line hides its comment (review R5-M1)`, `… a heading whose name is all comment (review R5-L4)` |
| R6-L3. 이전 빌드 판별 테스트가 B1~B4 만 봄 | 반영. 위 고정 사례가 R5·R6 재현 전부를 오라클로 구별하고 표시를 확인한다 | `finds_<재현>_and_the_checks_mark_it` |
| R6-L4. `comment` 메시지와 작성 안내 | 반영(메시지, 템플릿). 메시지에 "링크는 인라인 링크 `[글](주소)` 로", 각주 정의를 넣었다. 정책 템플릿 `## 규칙` 의 주석에 부분집합 요약을 더했다. 스킬 안내는 S5 스킬 작업에서 더한다(후속) | `templates/policy/policy.md` |
| R6-N1. SKILL.md 머리말 `---` | 그대로(정책 본문 아님) | - |
| R6-N2. R5-M1 "오너 미확인" | 결정 4 로 반영(위 5차 기록 두 곳) | - |
| R6-N3. 성능 | 측정. 1MB 한 줄에 길이가 모두 다른 닫히지 않은 백틱 연속: 1e73bc0 약 1.85초, 이 반영 1.5~1.96초(코드 스팬 찾기는 그대로라 같은 수준). 목록·인용 표시가 겹친 2MB: 154ms → 204ms. 새 판정의 최악 모양(1MB 의 `[` 줄 10만 개, 닫히지 않은 링크 꼬리 8만 개)은 45ms, 30ms. 제곱 시간인 백틱 연속 찾기는 그대로 둔다(후속). 7차 리뷰 R7-L3: 이 측정은 주석이 많은 한 줄과 표시가 겹친 줄을 재지 않았다(그 모양은 7차 기록의 R7-M1 표) | - |
| R6-N4. 리뷰어 불변식 시험의 19건 | 원인 확인. 리뷰어 하네스(`r6h/w/props.ts`)를 복사해 1e73bc0 해시로 다시 돌리니 5만 4,777건 가운데 `add-whole-line-comment` 11건이 실패했고, 모두 줄을 이미 열린 여러 줄 주석 안에 넣은 경우였다. 하네스는 "닫는 줄" 을 `<!--` 가 줄 머리에 없는 줄로 거르는데, 닫는 줄이나 안쪽 줄이 `<!--` 로 시작하면(`<!--->`, `<!-- \-->`) 거르지 못한다. 넣은 `-->` 가 바깥 주석을 일찍 닫아 해시가 바뀌는 것은 `lifecycle.md` 2단계의 "다른 주석 밖에" 조건 밖이다. 검사기 결함이 아니다 | - |
| R4-M2, R4-L1 | 미처리(S2 전 후속, 4차 표 그대로) | - |

변이 시험(리뷰의 18개를 새 코드에 옮김, 기본 5만 건, 시드 1부터. "잡음" 은 두 렌더러 가운데 하나라도 불일치를 낸 것이고, 수는 불일치 본문 수/표시 없는 본문 수):

| 변이 | 바꾼 것 | commonmark.js | markdown-it | 잡음 | 고정 사례 실패 | 단위 테스트 |
| --- | --- | --- | --- | --- | --- | --- |
| M01 | html 표시 끔 | 2115/10816 | 2116/10816 | 잡음 | 5 | 잡음 |
| M02* | 자동 링크 예외를 CommonMark 전체로 넓힘 | 186/8576 | 186/8576 | 잡음 | 0 | 잡음 |
| M03 | 들여쓰기 코드 줄의 주석 표시 끔(R5-B2) | 94/8508 | 94/8508 | 잡음 | 0 | 잡음 |
| M04 | R5-B2 를 4칸 들여쓰기만으로 | 0/8389 | 0/8389 | 못 잡음(동치) | 0 | 통과(동치) |
| M05 | 닫히지 않은 백틱 표시 끔(R5-B3) | 519/9487 | 7/9487 | 잡음 | 0 | 잡음 |
| M06 | setext 를 0~3칸만으로(R5-B4 되돌림) | 265/8881 | 264/8881 | 잡음 | 3 | 잡음 |
| M07 | setext 표시 끔 | 673/9355 | 670/9355 | 잡음 | 6 | 잡음 |
| M08 | 링크 참조 정의 표시 끔(R5-M1) | 103/10283 | 103/10283 | 잡음 | 3 | 잡음 |
| M09 | 문단 아래 4칸 펜스 표시 끔(R5-M1) | 12/8485 | 12/8485 | 잡음 | 1 | 잡음 |
| M10 | 줄 머리 주석 뒤 글 표시 끔 | 927/9316 | 927/9316 | 잡음 | 0 | 잡음 |
| M11 | 닫히지 않은 `<!--` 표시 끔 | 122/9045 | 122/9045 | 잡음 | 0 | 잡음 |
| M12 | 펜스 닫는 줄 들여쓰기 차이 표시 끔 | 212/8622 | 212/8622 | 잡음 | 0 | 잡음 |
| M13 | 들여 연 펜스 끊김 표시 끔 | 121/8646 | 121/8646 | 잡음 | 0 | 잡음 |
| M14 | 목록·인용 뒤 펜스 표시 끔(R5-L3) | 15/8525 | 15/8525 | 잡음 | 0 | 잡음 |
| M15 | 목록·인용 뒤 ATX 표시 끔 | 417/8909 | 418/8909 | 잡음 | 0 | 잡음 |
| M16 | 들여 쓴·이름 없는 ATX 표시 끔 | 292/9235 | 292/9235 | 잡음 | 0 | 잡음 |
| M17 | 주석만 이름인 제목 표시 끔(R5-L4) | 0/8389 | 0/8389 | 못 잡음(동치) | 0 | 통과(동치) |
| M18 | 들여 연 주석 찾기의 들여쓰기 끊기 끔 | 53/8595 | 53/8595 | 잡음 | 0 | 잡음 |
| N1 | 문장 중간 주석 금지 끔(결정 1) | 368/9217 | 452/9217 | 잡음 | 6 | 잡음 |
| N2 | 링크 주소·제목 안 백틱 표시 끔 | 381/8771 | 381/8771 | 잡음 | 2 | 잡음 |
| N3 | `--!>` 표시 끔 | 269/8658 | 269/8658 | 잡음 | 1 | 잡음 |
| N4 | R6-M1 되돌림 | 177/8567 | 177/8567 | 잡음 | 3 | 잡음 |
| N5 | R6-M3 끔 | 50/9147 | 50/9147 | 잡음 | 2 | 잡음 |
| N7 | 빈 줄을 넘는 들여 연 주석 표시 끔 | 0/8541 | 8/8541 | 잡음 | 1 | 잡음 |
| N6 | R6-B2 되돌림(마지막 표시 뒤만) | 0/8389 | 0/8389 | 못 잡음(동치) | 0 | 통과(동치) |

- M02 는 4차의 태그 이름 판정(`htmlStart`)이 없어져 옮길 곳이 없어, 같은 자리의 약화인 "자동 링크 예외를 CommonMark 자동 링크 전체로 넓힘(M02*)" 으로 바꿨다.
- 잡지 못한 M04, M17, N6 은 동치 변이다. 금지 뒤로는 바뀐 판정이 닿는 줄이 모두 다른 표시를 이미 받는다(M04·N6: 목록·인용 표시 뒤의 주석은 문장 중간 주석, M17: `## <!-- x -->` 의 주석도 문장 중간 주석). 무작위 본문 20만 건과 표시·간격·주석을 조합한 220개에서 `readMarkdown` 결과 전체가 원래 코드와 같다.
- 단위 테스트와 selftest 는 동치 변이 3개 말고는 모두 잡는다.

### S1 7차 리뷰 반영 (2026-12-08)

S1 7차 리뷰(`harness-s1` c1ac235, 차단 3건: R7-H1~H3)를 처리한 기록이다. 오너 결정(2026-12-08): (1) R7-H1 링크 주소의 첫 글자가 `<` 이면 자동 링크 모양이어도 `html` 로 표시한다(`rules.md` 의 "`[글](<주소>)` 금지" 와 맞춤). (2) R7-H2 꼬리가 `]` 에서 끝나도 같은 `]` 가 여는 `](` 를 새 꼬리로 추적한다. (3) R7-H3 GFM 표 행에서 코드 스팬 안에 이스케이프하지 않은 `|` 가 있으면 표시한다. (4) R7-M1 `closesEarly` 와 `mayBeIndentedCode` 의 제곱 시간을 선형으로. (5) R7-M2 오라클 생성기 조각과 고정 사례 보강(H1~H3 모양, 리뷰의 변이 6개). (1)~(5) 는 한 커밋이다. R7-L1·L2·L3 은 기록만 한다(아래 후속). `rulesHash` 는 동결 그대로이고 표시만 더했다.

- 해시: `readMarkdown` 이 줄을 읽는 방법(글, 코드, 주석)과 `rulesHash` 는 그대로다. 표본 해시 2개(GREET-001 `sha256:d5d6b2da…`, GREET-002 `sha256:4ce585ad…`)를 다시 계산해 그대로다. c1ac235 와 이 반영을 새 생성기의 무작위 본문 20만 건에 돌려 줄 읽기와 해시 차이 0건, 표시가 빠진 줄 0줄(더해진 줄 34,026줄)이다.
- 말뭉치: c1ac235 와 이 반영을 이 저장소(35개)와 dongalpi(216개)의 git 이 추적하는 Markdown 251개에 돌려 문장 줄·링크·절·`rulesHash`·줄 읽기를 비교한 차이는 0건이다. 표시된 줄은 두 빌드 모두 9줄(9개 파일, SKILL.md 머리말 `---`, 파일마다 1줄)이고 바뀐 줄이 없다(이 기록을 쓰기 전에 잰 수다. 이 기록의 R7-H2 줄이 `html` 로 표시되어 2e74699 에서는 10줄이다. 정책 파일이 아니라 문제로는 나가지 않는다. 8차 리뷰 nit). 정책 폴더의 파일 124개(dongalpi 115개, 이 저장소 9개: `docs/policies`, `docs/draft-policies`, `templates/policy`)에서 표시된 줄은 0개다(오탐 0).
- R7-H1: 링크 꼬리가 `dest0`(`](` 와 공백 다음)일 때의 `<` 는 자동 링크 모양이어도 `html` 이다. 자동 링크 예외는 다른 자리(문장, 링크 뒤, 제목 안)에서 그대로다.
- R7-H2: 꼬리를 따라가다 끝난 토큰이 `]` 이고 뒤가 `(` 이면 그 자리에서 새 꼬리를 연다(`else if` 를 따로 떼었다). 리뷰의 예(`[z[a](b ](x`) <details> `` ` ``) 외에 제목 뒤(`[z[a](u "t"](x`…`)`, 다음 줄의 `](`)도 덮는다. 렌더러는 바깥 `[` 가 짝이 있어야 그 `](` 를 링크로 읽어서, 고정 사례는 `[z[a]…` 모양으로 잡았다(`[a](u "t"](x`…`)` 는 렌더러가 링크로 읽지 않아 갈리지 않는다).
- R7-H3: `|` 가 든 줄 바로 아래 줄이 (앞 공백과 목록·인용 표시를 벗기고) `|`·`-`·`:` 가운데 하나로 시작해 `|`·`-`·`:`·공백만 있고 `-` 가 든 구분 행이면, 그 줄부터 빈 줄(목록·인용 표시만 있는 줄 포함)이나 펜스 여는 줄 앞까지를 표 행으로 본다. 표 행에서 검사가 읽은 코드 스팬 안에 앞에 백슬래시가 홀수 개 오지 않은 `|` 가 있으면 `comment`(markdown-it 은 백슬래시 하나만 봐서 `\\|` 를 이스케이프로 읽지만 GFM 은 칸을 나눌 수 있어 표시 쪽으로 넓게 잡았다). markdown-it 의 열 수 일치 검사는 따르지 않아 표 판정이 렌더러보다 넓다. 표시 종류는 코드 스팬 관련 표시(닫히지 않은 백틱, 링크 안 백틱)와 같이 `comment` 로 했고, 메시지에 "표 행의 코드 스팬 안 |" 와 "표 칸에서는 | 를 넣지 않으며" 를 더했다. 부분집합(코드 스팬)에 규칙을 적었다.
- 오라클이 새로 찾은 것(c1ac235 에도 있음): 긴 실행 1차(시드 50,001~)에서 markdown-it 1건(시드 316,260). markdown-it 은 표 규칙을 펜스·HTML 블록·제목보다 먼저 시도해서, 구분 행 바로 위의 `|` 가 든 줄 머리 주석 여는 줄(`<!-- 메모 |` + `---`)이나 펜스 여는 줄(```` ```a|b ```` + `-|-`)을 표 머리 행으로 읽는다. 검사는 주석으로 숨기거나 코드로 읽는데 렌더러는 그 뒤 줄을 표 행이나 글·제목으로 보인다(해시에 없는 글이 보이거나, 해시에 든 펜스 안 `## ` 줄이 제목이 됨). 그런 줄 머리 주석 줄을 `comment`, 펜스 여는 줄을 `fence` 로 표시했다. 같은 모양의 `## ` 제목(`## 메모 | x` + `-|-`)은 렌더러에서 절이 아니게 되지만 검사는 필수가 아닌 절로 읽어 `section-order` 가 나므로 표시하지 않았다(`#`·`###` 는 렌더러에서 표가 되어도 숨는 글이 없다). 오너 결정 범위 밖이지만 같은 계열(markdown-it 에서만 보이는 우회, 표시만 더함, 말뭉치 0줄)이라 묻지 않고 고쳤다.
- R7-M1: `closesEarly` 는 줄마다 주석 안(`[from, to)`)만 찾는다. `mayBeIndentedCode` 는 줄을 한 번 훑으며 열을 이어 세고(`columnAt` 를 없앰), 한 줄의 주석들이 한 번만 부른다. 고치며 같은 모양의 제곱 시간을 하나 더 찾았다: 닫히지 않은 문장 중간 `<!--` 가 많은 줄(`x <!-- ` 반복)은 `<!--` 마다 줄 끝까지 `-->` 를 찾는다. 한 줄에서 찾지 못한 위치를 기억해 다시 찾지 않는다. 1MB 한 줄 `readMarkdown` 시간(node 24, 같은 기계, 400초 제한):

| 모양(1MB 한 줄) | c1ac235 | 이 반영 |
| --- | --- | --- |
| `x <!-- a --> ` 반복 | 88.3초 | 13ms |
| `<!---->` 반복 | 321.2초 | 7ms |
| 줄 머리 주석 뒤 ` <!-- a -->` 반복 | 129.7초 | 9ms |
| `> ` 65,536개 + 주석(128KB) | 13.1초 | 20ms |
| `> ` 524,288개 + 주석 | 400초 넘음(중단) | 116ms |
| `x <!-- ` 반복(닫히지 않음) | 149.9초 | 38ms |
| `[a](b "c") ` 반복 | 38ms | 38ms |
| 표 행 `` \| `a\|b` `` 반복 | 26ms | 24ms |
| `a < b ` 반복 | 40ms | 40ms |
| `` `a` `` 반복 | 20ms | 20ms |

  - 백틱 연속 찾기(길이가 모두 다른 닫히지 않은 백틱 연속, R6-N3)는 그대로다(후속).
- 오라클 생성기 조각(R7-M2): 꺾쇠 자동 링크 주소 + 제목(`"…"`, `'…'`, `(…)`, 전자우편, 다음 줄 제목), `[z[a](b ](x`…`)`·`[z[a](u "t"](x`…`)`, 괄호가 든 주소(`[a](u(v)x`…`)`), 여는 줄 바로 뒤 `--!>`(`<!----!>`, `<!--x--!>`, 다음 줄), 꼬리가 열린 채(`(`, `"`, `'`) 빈 줄·펜스·줄 머리 주석·다음 줄로 이어지는 블록, 표(목록·인용 안 포함) 안 코드 스팬의 `|`(이스케이프 0·1·2개, 주석), 표 아닌 줄의 `` `a|b` ``, 머리 행에 `|` 가 든 코드 스팬, 표 머리 행으로 읽히는 줄 머리 주석·펜스·제목, 20자가 넘는 여러 줄 라벨(10~300자). 새 생성기를 c1ac235 의 `markdown.ts` 에 돌리면 기본 5만 건에서 commonmark.js 483건, markdown-it 617건이 다르다.
- 오라클 결과: 기본 5만 건(시드 1부터) 두 렌더러 각각 표시 없는 본문 8,223건(토큰 비교 4,078건), 불일치 0건. 긴 실행(시드 50,001 부터 100만 건): 표시 없는 본문 166,521건(토큰 비교 83,266건), 두 렌더러 모두 불일치 0건(위 시드 316,260 을 고친 뒤 다시 돌린 결과).
- 고정 사례: R7 재현 9개(H1 3, H2 2, H3 4), 위 표 머리 행 2개, 변이를 가르는 4개(괄호 주소, `<!----!>`, `<!--x--!>`, 40자 라벨)를 `finds_…` 에 더했다. 표시만 고정하는 `marks_…` 에 `<javascript:…>`, `<DATA:…>`(R7 nit), 표 안 `\\|` 를 더했다. 새 목록 `leaves_<사례>_unmarked_and_agrees` 9개는 부분집합 안의 본문이 표시되지 않고 두 렌더러와 같게 읽히는지 본다(빈 줄·펜스·줄 머리 주석에서 끝나는 꼬리, 링크 밖 자동 링크, 이스케이프한 `\|`, 표 밖·표 뒤의 `` `a|b` ``). 표시를 줄이는 변이는 오라클이, 표시를 늘리는 변이(꼬리 초기화 지움 등)는 이 목록과 단위 테스트가 잡는다.
- selftest 사례 7개를 더했다: R6 의 새 표시 3종(`--!>`, 빈 줄을 넘는 들여 연 주석, 링크 제목 안 백틱. R7 nit), R7-H1·H2·H3, 표 머리 행으로 읽히는 주석. c1ac235 에서는 R7 3개와 표 머리 행 사례가 실패한다.
- `pnpm check`(`dist`·`coverage`·`src/embedded/files.ts` 를 지우고): 종료 코드 0, `CI=true pnpm check` 도 0. 테스트 파일 50개, 테스트 1,000개(c1ac235 957개), 분기 95.95%(95.72%). `dh rules` 70줄 그대로. 내장 selftest 사례 277 → 284개(이 저장소에서 돌리면 두 빌드 모두 설정이 없는 프로젝트 층 1줄만 실패한다). 같은 기계에서 차례로 두 번씩 잰 시간은 c1ac235 10.15~10.24초, 이 반영 10.29~10.40초다(+0.15초 안팎).

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| R7-H1. 꺾쇠 자동 링크 모양의 링크 주소 | 반영(오너 결정 1) | `rules.md` `html`. 재현 테스트 `marks_an_autolink_where_a_link_destination_starts_(review_R7-H1)`. selftest 사례 `… an autolink as a link destination before a title (review R7-H1)`. 고정 사례 3개 |
| R7-H2. `]` 에서 끝난 꼬리의 `](` | 반영(오너 결정 2) | `rules.md` `comment`(링크 꼬리). 재현 테스트 `opens_a_tail_at_the_]_that_ends_one_(review_R7-H2)`. selftest 사례 `… a link opened at the ] that ends another (review R7-H2)`. 고정 사례 2개 |
| R7-H3. 표 셀의 `\|` 가 가르는 코드 스팬 | 반영(오너 결정 3) | `rules.md` 부분집합(코드 스팬), `comment`, 메시지. 재현 테스트 `marks_a_\|_inside_a_code_span_in_a_table_row_(review_R7-H3)`, `reads_a_table_only_below_a_\|_line_and_a_delimiter_row_to_a_blank_line_(review_R7-H3)`. selftest 사례 `… a \| in a code span in a table row (review R7-H3)`. 고정 사례 4개(markdown-it 만 갈림) |
| 표 머리 행으로 읽히는 주석·펜스(오라클이 찾음) | 반영. 위 설명 | `rules.md` `comment`, `fence`, 메시지. 테스트 `marks_a_line_markdown-it_reads_as_a_table_header_(review_7_oracle)`. selftest 사례 `… a comment markdown-it reads as a table header (review 7 oracle)`. 고정 사례 2개 |
| R7-M1. 제곱 시간 | 반영(오너 결정 4). 닫히지 않은 문장 중간 `<!--` 도 | 테스트 `reads_long_lines_of_comments_markers_and_openers_in_linear_time_(review_R7-M1)`(20만 자 다섯 모양, 각 1초 미만) |
| R7-M2. 생성기와 변이 | 반영(오너 결정 5) | 위. 테스트 `reads_a_link_tail_to_a_blank_line_a_fence_or_a_line_head_comment_(review_R7-M2)`, `finds_--!>_from_the_end_of_the_opener_(review_R7-M2)`, `marks_a_label_over_lines_up_to_999_characters_(review_R7-M2)` |
| R7-L1. 표 본문 행의 초과 셀 | 후속(기록만). 헤더보다 칸이 많은 행의 넘친 칸은 해시에 들지만 markdown-it·GFM 이 버린다. 승인 규칙을 숨기지는 못하고 안 보이는 글이 해시에 남는 방향. 생성기는 넘친 칸에 토큰을 두는 모양을 새로 더하지 않았다 | - |
| R7-L2. 999자 넘는 여러 줄 라벨 | 후속(기록만). markdown-it 14.1.0 은 라벨 길이 제한이 없고, 검사는 다음 줄의 `> `·들여쓰기까지 센다. 제한을 없애고 늘 표시하는 쪽이 제안이다. 단위 테스트는 지금 동작(1000자에서 표시 안 함)을 고정해 두었다 | - |
| R7-L3. 6차 성능 기록 불완전 | 후속(기록만). 6차 R6-N3 의 "최악 45ms, 30ms" 는 주석이 많은 한 줄과 표시가 겹친 줄을 재지 않았다. 그 모양의 시간은 위 R7-M1 표다 | 6차 표 R6-N3 에 메모 |
| Nit. 도달하지 않는 M04·M17·N6 분기 | 반영. 남겨 두고 방어 코드라고 주석에 적었다(`mayBeIndentedCode` 의 표시 훑기, 주석만 이름인 제목) | - |
| Nit. 시드 범위 | 반영. `randomInt(1, 2^32 - runs)` | `oracle-run.ts` |
| Nit. 백틱 없는 `<javascript:x>` | 반영. 고정 사례(`marks_…`) 2개. 두 렌더러 모두 숨기는 글이 없어 `finds_…` 로는 갈리지 않는다 | - |
| Nit. 새 표시 3종의 selftest 사례 | 반영. 위 | - |
| R4-M2, R4-L1 | 미처리(S2 전 후속, 4차 표 그대로) | - |

변이 시험(리뷰의 변이 M01~Y4 를 새 코드에 옮긴 것 + 이번 수정의 변이 Z. 굵게 쓴 6개가 리뷰가 "아무것도 못 잡는다" 고 한 변이다. 오라클은 기본 5만 건, 시드 1부터이고, 칸의 수는 세 파일마다 먼저 실패한 렌더러(`c` commonmark.js, `m` markdown-it)의 불일치 본문 수다. 고정 사례·단위 테스트 칸은 실패한 테스트 수):

| 변이 | 바꾼 것 | 오라클 | 고정 사례 | 단위 테스트 | selftest |
| --- | --- | --- | --- | --- | --- |
| M01 | html 표시 끔 | 잡음(c721, c720, c734) | 10 | 6 | 잡음 |
| M02 | 자동 링크 예외를 CommonMark 전체로 넓힘 | 잡음(c33, c51, c36) | 2 | 1 | 통과 |
| M03 | 들여쓰기 코드 줄의 주석 표시 끔 | 잡음(c37, c21, c37) | 0 | 1 | 통과 |
| M04 | R5-B2 를 4칸 들여쓰기만으로 | 통과 | 0 | 0 | 통과 |
| M05 | 닫히지 않은 백틱 표시 끔 | 잡음(c152, c120, c139) | 0 | 1 | 잡음 |
| M06 | setext 를 0~3칸만으로 | 잡음(c65, c62, c70) | 3 | 1 | 잡음 |
| M07 | setext 표시 끔 | 잡음(c184, c188, c175) | 6 | 3 | 잡음 |
| M08 | 링크 참조 정의 표시 끔 | 잡음(c18, c6, c14) | 1 | 1 | 통과 |
| M09 | 문단 아래 4칸 펜스 표시 끔 | 잡음(c4, c2, c3) | 1 | 1 | 잡음 |
| M10 | 줄 머리 주석 뒤 글 표시 끔 | 잡음(c238, c251, c232) | 0 | 2 | 통과 |
| M11 | 닫히지 않은 `<!--` 표시 끔 | 잡음(c35, c38, c31) | 0 | 2 | 잡음 |
| M12 | 펜스 닫는 줄 들여쓰기 차이 표시 끔 | 잡음(c74, c62, c61) | 0 | 1 | 잡음 |
| M13 | 들여 연 펜스 끊김 표시 끔 | 잡음(c41, c41, c39) | 0 | 1 | 잡음 |
| M14 | 목록·인용 뒤 펜스 표시 끔 | 잡음(c3, c6, c5) | 0 | 1 | 통과 |
| M15 | 목록·인용 뒤 ATX 표시 끔 | 잡음(c122, c141, c136) | 0 | 1 | 통과 |
| M16 | 들여 쓴·이름 없는 ATX 표시 끔 | 잡음(c79, c76, c76) | 0 | 1 | 잡음 |
| M17 | 주석만 이름인 제목 표시 끔 | 통과 | 0 | 0 | 통과 |
| M18 | 들여 연 주석 찾기의 들여쓰기 끊기 끔 | 잡음(c14, c12, c17) | 0 | 3 | 잡음 |
| N1 | 문장 중간 주석 금지 끔 | 잡음(c107, c112, c92) | 6 | 5 | 잡음 |
| N2 | 링크 주소·제목 안 백틱 표시 끔 | 잡음(c232, c231, c242) | 5 | 3 | 잡음 |
| N3 | `--!>` 표시 끔 | 잡음(c104, c133, c117) | 3 | 2 | 잡음 |
| N4 | R6-M1 되돌림 | 잡음(c57, c59, c44) | 3 | 1 | 잡음 |
| N5 | R6-M3 끔 | 잡음(c14, c18, c13) | 3 | 2 | 잡음 |
| N6 | R6-B2 되돌림(마지막 표시 뒤만) | 통과 | 0 | 0 | 통과 |
| N7 | 빈 줄을 넘는 들여 연 주석 표시 끔 | 잡음(m2, m1, m2) | 1 | 1 | 잡음 |
| X1 | `](` 꼬리 열기 끔 | 잡음(c362, c368, c366) | 8 | 4 | 잡음 |
| X2 | 위험 스킴 제외 지움 | 통과 | 2 | 1 | 통과 |
| X3 | 자동 링크에서 `[`·`\`·`]`·백틱 제외 지움 | 잡음(c19, c26, c15) | 0 | 1 | 통과 |
| X4 | **꼬리 초기화(줄 머리 주석) 지움** | 통과 | 2 | 1 | 통과 |
| X5 | **꼬리 초기화(빈 줄) 지움** | 통과 | 1 | 1 | 통과 |
| X6 | **꼬리 초기화(펜스) 지움** | 통과 | 1 | 1 | 통과 |
| X7 | 꼬리가 다음 줄 표시를 공백으로 보는 것 지움 | 통과 | 0 | 1 | 통과 |
| X8 | **주소 괄호 깊이 지움** | 잡음(c38, c51, c40) | 1 | 1 | 통과 |
| X9 | 제목 여는 글자를 `"` 만 | 통과 | 0 | 2 | 통과 |
| Y1 | **`--!>` 찾기 시작 `start+4` → `start+6`** | 잡음(c27, c35, c29) | 2 | 1 | 통과 |
| Y2 | **라벨 999자 제한을 20자로** | 잡음(c5, c7, c4) | 1 | 1 | 통과 |
| Y3 | 라벨 안 `[` 에서 멈춤 지움 | 통과 | 0 | 1 | 통과 |
| Y4 | 라벨이 빈 줄에서 끝남 지움 | 통과 | 0 | 1 | 통과 |
| Z1 | R7-H1 끔(`dest0` 의 `<`) | 잡음(c104, c115, c104) | 3 | 1 | 잡음 |
| Z2 | R7-H2 되돌림(`else if`) | 잡음(c41, c40, c48) | 2 | 1 | 잡음 |
| Z3 | R7-H3 표시 끔 | 잡음(m6, m11, m14) | 5 | 1 | 잡음 |
| Z4 | 표 칸 `\|` 의 이스케이프 무시 | 통과 | 1 | 1 | 통과 |
| Z10 | 백슬래시 둘 뒤 `\|` 도 이스케이프로 | 통과 | 1 | 1 | 통과 |
| Z5 | 구분 행에 `-` 요구 지움 | 통과 | 0 | 1 | 통과 |
| Z7 | 펜스에서 표 끝내기 지움 | 통과 | 0 | 1 | 통과 |
| Z8 | 표시만 있는 줄에서 표 끝내기 지움 | 통과 | 1 | 2 | 통과 |
| Z9 | 머리 행에 `\|` 요구 지움 | 통과 | 0 | 2 | 통과 |
| Z11 | 표 머리 행 펜스 표시 끔 | 잡음(m24, m28, m20) | 1 | 1 | 통과 |
| Z12 | 표 머리 행 주석 표시 끔 | 잡음(m9, m7, m9) | 1 | 1 | 잡음 |

- 잡지 못한 것은 6차와 같은 동치 변이 M04, M17, N6 뿐이다(금지 뒤로는 바뀐 판정이 닿는 줄이 모두 문장 중간 주석으로 `comment` 를 이미 받는다. 6차 기록과 리뷰의 확인). 코드에는 방어 코드라고 주석을 달았다.
- 리뷰의 변이 6개: 표시를 줄이는 X8·Y1·Y2 는 새 생성기 조각으로 오라클이 잡고 고정 사례·단위 테스트도 잡는다. 꼬리 초기화를 지운 X4·X5·X6 은 고정 사례와 단위 테스트가 잡는다. (8차 리뷰 R8-L3 로 고침: 처음에는 "R7-H2 를 고친 뒤로는 표시를 늘리기만 한다" 고 적었으나 틀렸다. 2e74699 에서는 남은 꼬리가 다음 링크의 `](` 를 삼켜, X4 에서 `[a](u 'z` ⏎ `<!-- c -->` ⏎ 다음 링크와 백틱·`<script>` 줄이 표시되지 않고 markdown-it 이 원시 `<script>` 를 낸다. R8-H1 반영(열린 꼬리 안의 `](` 표시) 뒤로는 무작위 본문 20만 건에서 X4·X6 은 표시를 더하기만 하고, X5 는 표시가 다른 줄로 옮겨 가는 34줄이 있지만 표시가 빠진 본문은 0건이다. 8차 기록 참조.)
- Y3 은 리뷰 스크립트의 들여쓰기가 지금 코드와 맞지 않아 처음에는 옮기지 못했고, 옮기니 아무것도 잡지 못해 단위 테스트 단언(`[가 [나` ⏎ `다]: /u` 는 표시 없음)을 더했다. X5 는 코드 모양이 바뀌어 다시 옮겼다.
- 표시를 늘리는 변이(X2, X4~X7, X9, Y3, Y4, Z4, Z5, Z7~Z10)는 오라클이 잡을 수 없고 고정 사례·단위 테스트가 잡는다.
- 후속(기록만): R7-L1(표 본문 행의 초과 셀), R7-L2(999자 넘는 여러 줄 라벨), R7-L3(6차 성능 기록), 백틱 연속 찾기의 제곱 시간(R6-N3), GitHub 실제 렌더링 확인(R7-H3·표 머리 행)은 하지 않았다.

### S1 8차 리뷰 반영 (2026-12-08)

S1 8차 리뷰(`harness-s1` 2e74699, 차단 2건: R8-H1·H2)를 처리한 기록이다. 오너 결정(2026-12-08): 모르는 모양이면 표시한다. (1) R8-H1 링크 꼬리가 열린 동안 만난 `](` 를 `comment` 로 표시한다. (2) R8-H2 주소 뒤 줄바꿈이 주소 단계를 끝낸다(줄 머리에서 `dest` 를 `between` 으로). (3) R8-M1 오라클 생성기에 두 모양의 조각을 더하고 재현을 고정 사례로 고정한다. (1)~(3) 은 한 커밋(fd1bf50)이다. 링크의 구조적 금지(한 줄 안에서 닫히지 않는 링크 등)는 이번에 하지 않는다. R8-L1·L2·L3 은 기록만 한다(아래). `rulesHash` 는 동결 그대로이고 표시만 더했다.

- 해시: `readMarkdown` 이 줄을 읽는 방법(글, 코드, 주석)과 `rulesHash` 는 그대로다. 표본 해시 2개(GREET-001 `sha256:d5d6b2da…`, GREET-002 `sha256:4ce585ad…`)를 다시 계산해 그대로다. 2e74699 와 이 반영을 새 생성기의 무작위 본문 20만 건(시드 1~)에 돌려 줄 읽기와 해시 차이 0건이다. 표시가 더해진 줄 21,868줄, 종류가 바뀐 줄 1,962줄, 표시가 빠진 줄 102줄이다. 빠진 줄은 R8-H2 로 주소가 줄바꿈에서 끝나 다음 줄의 백틱을 더는 주소 안으로 보지 않는 줄이고(예: `[x](a<!--b) … -->` ⏎ `` `` y `` ``), 표시가 모두 빠진 본문은 0건이다.
- 말뭉치: 2e74699 와 이 반영을 이 저장소(35개)와 dongalpi(216개)의 git 이 추적하는 Markdown 251개에 돌려 문장 줄·링크·절·`rulesHash`·줄 읽기를 비교한 차이는 0건이다. 표시된 줄은 두 빌드 모두 10줄(10개 파일: SKILL.md 머리말 `---` 9줄, 위 7차 기록의 R7-H2 줄 `html` 1줄)이고 바뀐 줄이 없다. 정책 폴더의 파일 124개(dongalpi 115개, 이 저장소 9개)에서 표시된 줄은 0개다(오탐 0).
- R8-H1: `](` 를 만났을 때 꼬리가 없으면 전처럼 새 꼬리를 열고(`]` 에서 끝난 꼬리 포함, R7-H2), 꼬리가 열려 있으면 그 줄을 `comment` 로 표시한다. 리뷰의 제안대로 모든 `](` 를 후보 꼬리로 추적하지 않고 표시한다. 렌더러가 첫 링크를 버리는 조건(제목 문법, 주소의 제어 문자·`\ `·탭, 괄호 한도, 표 칸 경계, 다음 줄의 새 블록)을 하나씩 따라가지 않는다. 꼬리는 첫 링크의 것을 그대로 읽는다. 주소 안의 `](`(`[x](a](b)`)도 표시된다(렌더러는 주소로 읽는다). 표시 쪽으로 넓고 말뭉치 0줄이다. `rules.md` 의 꼬리 설명(다음 줄의 목록·인용 표시는 공백)에 "그때 갈리는 것은 `](` 표시가 잡는다" 를 더했다.
- R8-H2: 줄 머리에서 꼬리가 `dest` 면 `between` 으로 바꾼다. 주소의 괄호가 닫히지 않은 채 줄이 끝나면 두 렌더러 모두 링크로 읽지 않는데, 이때도 `between` 으로 읽는다(그 뒤 백틱·`](` 는 표시, 아니면 꼬리가 끝남). 괄호 깊이 0 에서만 바꾸는 변이(W3)는 무작위 20만 건과 손으로 만든 3건에서 표시가 빠진 줄 0줄, 더해진 줄 1줄이다.
- 오라클 생성기 조각(R8-M1): 제목 안 `[b](`(`"`·`'` 제목, 제목 안의 주소 모양 `"[b](v"z`), `(…)` 제목 안 `(`, 주소 뒤 `\v`·`\u0001`·`\ `·탭·공백, 괄호 31~34개, 셀 경계를 넘는 제목(표), 제목이 열린 채 다음 줄이 `- `·`> `·`### `·`1. `·`* `·들여쓰기로 시작하거나 그 사이에 `***`, 주소 뒤 줄바꿈 후 제목(`"…"`, `'…'`, `(…)`, 목록·인용 안, 탭). 백틱 뒤에는 원시 `<b>` 나 주석을 둔다. 새 생성기를 2e74699 의 `markdown.ts` 에 돌리면 기본 5만 건에서 commonmark.js 172건(세 파일 60·50·62)이 다르고(첫 실패 렌더러 기준), 이 반영에서는 0건이다.
- 오라클 결과: 기본 실행(시드 1부터 5만 건) 두 렌더러 각각 표시 없는 본문 7,873건(토큰 비교 3,893건), 불일치 0건. 큰 무작위 실행(시드 1,166,502,423 부터 120만 건, `randomInt` 로 뽑음): 표시 없는 본문 192,768건(토큰 비교 96,753건), 두 렌더러 모두 불일치 0건. 오라클이 새로 찾은 우회는 없다.
- 고정 사례: R8 재현 21개(H1 16: 리뷰의 N1 4종, X1~X11 모양(X5 없음)에 다음 줄 `1. ` 을 더한 11종, 주석 변형 1종. H2 5: `"`·`'` 제목, 목록 안, 인용 안 탭, 주석 변형)를 `finds_…` 에 더했다. 모두 2e74699 에서 실패하고 이 반영에서 통과한다. 갈리는 렌더러는 대부분 둘 다이고, `\ ` 와 괄호 33개와 표 칸 경계는 markdown-it 만, 제목 앞 탭은 commonmark.js 만이다. `leaves_…_unmarked_and_agrees` 에 3개(링크 둘 뒤 코드 스팬, 주소·제목이 각각 한 줄, 주소 아래 줄의 낱말 뒤 코드 스팬)를 더했다. 마지막 것은 2e74699 에서 표시되던(오탐) 본문이다.
- 단위 테스트: `marks_a_](_met_while_a_link_tail_is_open_(review_R8-H1)`(16 모양 + 표시 없는 2줄), `ends_a_link_destination_at_a_line_break_(review_R8-H2)`(4 모양 + 표시 없는 5줄). 2e74699 에서 둘 다 실패한다.
- selftest 사례 3개: R8-H1 2개(제목 안 링크 + `### 규칙`, 다음 줄 목록 항목의 링크 + `<script>`), R8-H2 1개. 2e74699 에서는 셋 다 실패한다.
- 메시지(nit): `comment` 메시지에 "링크 주소·제목 안의 백틱이나 ](" 를 넣고, "표 칸에서는 | 를 넣지 않으며" 를 "표 칸의 코드 스팬 안에서는 | 앞에 백슬래시를 붙이며" 로 고쳤다(`rules.md` 표도 같게). 표 셀 안 코드 스팬에 `\|` 를 글자 그대로 적으면 GFM 이 칸을 나눌 수 있어 메시지에는 기호 대신 말로 적었다.
- `pnpm check`(`dist`·`coverage`·`src/embedded/files.ts` 를 지우고): 종료 코드 0, `CI=true pnpm check` 도 0. 테스트 파일 50개, 테스트 1,029개(2e74699 1,000개), 분기 95.96%(95.95%). `dh rules` 70줄 그대로. 내장 selftest 는 이 저장소에서 돌리면 284 → 287개 통과, 두 빌드 모두 설정이 없는 프로젝트 층 1줄만 실패한다. 같은 기계에서 번갈아 두 번씩 잰 시간은 2e74699 10.28·10.28초, 이 반영 10.31·10.33초다(+0.04초 안팎).

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| R8-H1. 열린 꼬리 안의 `](` | 반영(오너 결정 1) | `rules.md` `comment`(링크 꼬리). 재현 테스트 `marks_a_](_met_while_a_link_tail_is_open_(review_R8-H1)`. selftest 사례 `… a link in the title of a link left open (review R8-H1)`, `… a link on a list item below a title left open (review R8-H1)`. 고정 사례 16개 |
| R8-H2. 줄바꿈에서 끝나지 않는 주소 | 반영(오너 결정 2) | `rules.md` `comment`(링크 꼬리). 재현 테스트 `ends_a_link_destination_at_a_line_break_(review_R8-H2)`. selftest 사례 `… a title below a link destination (review R8-H2)`. 고정 사례 5개 |
| R8-M1. 생성기 공백 | 반영(오너 결정 3) | 위 생성기 조각, 고정 사례, 아래 변이 |
| R8-L1. 컨테이너 안 4칸 이상 들여 쓴 `>`(setext) | 후속(기록만). `> T` ⏎ `>     >` ⏎ `> ---` 는 두 렌더러에서 h2 "T >" 인데 표시 0건. 제목은 보이고 늘 `>` 로 끝나 승인 글을 숨기지 못한다. 제안은 안쪽 표시에도 `indentOf < 4` 검사 | - |
| R8-L2. R7-L1(표 초과 셀)·R7-L2(999자 라벨) | 후속(기록만). 7차 표 그대로 | - |
| R8-L3. 7차 기록의 X4~X6 근거 | 반영. 7차 기록의 문장을 고쳤다(아래 변이) | - |
| Nit. 7차 기록의 "표시된 줄 9줄" | 반영. 7차 기록에 "2e74699 에서는 10줄" 을 덧붙였다 | - |
| Nit. `comment` 메시지의 표 칸 `\|` | 반영. 위 메시지 | - |
| R4-M2, R4-L1 | 미처리(S2 전 후속, 4차 표 그대로) | - |

변이 시험(리뷰어 스크립트 `muts8.mjs` 의 변이 53개를 새 코드에 옮긴 것 + 이번 수정의 변이 W. 이름과 번호는 리뷰어 스크립트를 따른다(7차 표의 Z 번호와 다르다). 코드 모양이 바뀐 X1·X5·Z02 는 다시 옮겼다. 오라클은 5만 건씩 두 시드(1, 2,718,281,828)이고, 칸의 수는 세 파일마다 먼저 실패한 렌더러(`c` commonmark.js, `m` markdown-it)의 불일치 본문 수다. 고정 사례 칸은 실패한 고정 사례 수, 단위 칸은 `markdown.test.ts` 와 selftest 다):

| 변이 | 바꾼 것 | 오라클 시드 1 | 오라클 시드 2,718,281,828 | 고정 사례 | 단위·selftest |
| --- | --- | --- | --- | --- | --- |
| W1 | R8-H1 끔(열린 꼬리 안 `](` 표시) | 잡음(c41, c47, c46) | 잡음(c49, c56, c57) | 16 | 잡음 |
| W2 | R8-H2 끔(줄 머리 `dest` → `between`) | 잡음(c8, c14, c13) | 잡음(c14, c14, c16) | 6 | 잡음 |
| W3 | R8-H2 를 괄호 깊이 0 에서만 | 통과 | 통과 | 0 | 통과 |
| X1 | `](` 꼬리 열기 끔 | 잡음(c454, c462, c461) | 잡음(c448, c474, c485) | 29 | 잡음 |
| X2 | 위험 스킴 제외 지움 | 통과 | 통과 | 2 | 잡음 |
| X3 | 자동 링크에서 `[`·`\`·`]`·백틱 제외 지움 | 잡음(c18, c18, c13) | 잡음(c6, c21, c13) | 0 | 잡음 |
| X4 | 꼬리 초기화(줄 머리 주석) 지움 | 통과 | 통과 | 2 | 잡음 |
| X5 | 꼬리 초기화(빈 줄) 지움 | 통과 | 통과 | 1 | 잡음 |
| X6 | 꼬리 초기화(펜스) 지움 | 통과 | 통과 | 1 | 잡음 |
| X7 | 꼬리가 다음 줄 표시를 공백으로 보는 것 지움 | 잡음(c3, c1, c4) | 잡음(c4, c6, c6) | 1 | 잡음 |
| X8 | 주소 괄호 깊이 지움 | 잡음(c46, c34, c46) | 잡음(c34, c46, c52) | 1 | 잡음 |
| X9 | 제목 여는 글자를 `"` 만 | 잡음(c22, c21, c20) | 잡음(c21, c28, c23) | 3 | 잡음 |
| Y1 | `--!>` 찾기 시작 `start+4` → `start+6` | 잡음(c30, c31, c26) | 잡음(c18, c25, c27) | 2 | 잡음 |
| Y2 | 라벨 999자 제한을 20자로 | 잡음(c4, c6, c5) | 잡음(c5, c3, c4) | 1 | 잡음 |
| Y3 | 라벨 안 `[` 에서 멈춤 지움 | 통과 | 통과 | 0 | 잡음 |
| Y4 | 라벨이 빈 줄에서 끝남 지움 | 통과 | 통과 | 0 | 잡음 |
| Z01 | R7-H1 끔(`dest0` 의 `<`) | 잡음(c89, c91, c88) | 잡음(c97, c96, c90) | 3 | 잡음 |
| Z02 | R7-H2 되돌림(끝난 꼬리의 `]` 에서 열지 않음) | 잡음(c38, c40, c32) | 잡음(c32, c27, c28) | 2 | 잡음 |
| Z03 | R7-H3 표시 끔 | 잡음(m4, m14, m11) | 잡음(m12, m9, m19) | 5 | 잡음 |
| Z04 | 표 칸 `\|` 앞 백슬래시를 0개만 봄 | 통과 | 통과 | 1 | 잡음 |
| Z05 | 빈 줄에서 표 끝내기 지움 | 통과 | 통과 | 1 | 잡음 |
| Z06 | 펜스에서 표 끝내기 지움 | 통과 | 통과 | 0 | 잡음 |
| Z07 | 표 머리 행 펜스 표시 끔 | 잡음(m19, m23, m18) | 잡음(m22, m15, m15) | 1 | 잡음 |
| Z08 | 표 머리 행 주석 표시 끔 | 잡음(m8, m7, m10) | 잡음(m7, m6, m15) | 1 | 잡음 |
| Z09 | 구분 행에 `-` 요구 지움 | 통과 | 통과 | 0 | 잡음 |
| Z10 | 구분 행 판정에서 목록·인용 표시를 벗기지 않음 | 잡음(m4, m1) | 잡음(m4, m5) | 0 | 잡음 |
| Z11 | 머리 행에 `\|` 요구 지움 | 통과 | 통과 | 0 | 잡음 |
| Z12 | `--!>` 찾기 끝을 4자 앞으로 | 통과 | 통과 | 0 | 잡음 |
| Z13 | R6-B2 간격 5칸 → 6칸 | 통과 | 통과 | 0 | 통과 |
| Z14 | 구분 행이 `\|` 로만 시작 | 잡음(m18, m21, m25) | 잡음(m20, m16, m20) | 3 | 잡음 |
| Z15 | 한 줄에서 찾지 못한 `-->` 를 위치와 상관없이 기억 | 통과 | 통과 | 0 | 통과 |

- 위 표에 없는 M01~M18, N1~N7 은 7차와 같다: M04·M17·N6 만 통과(동치 변이)하고 나머지는 오라클이 두 시드 모두에서 잡는다.
- 잡지 못한 것: M04·M17·N6(7차와 같은 동치 변이), Z13·Z15(리뷰가 한정 전수·무작위 약 880만 건으로 동치를 확인), W3(위 R8-H2. 무작위 20만 건과 손으로 만든 3건에서 표시가 빠진 줄 0줄).
- 리뷰가 "오라클이 아니라 고정 사례·단위 테스트만 잡는다" 고 한 X2, X4~X7, X9, Y3, Y4, Z04~Z06, Z09, Z11, Z12 가운데 X7·X9 는 새 생성기 조각으로 오라클도 잡는다. 나머지는 모두 고정 사례나 단위 테스트·selftest 가 잡는다.
- R8-L3(7차 기록의 X4~X6 근거): 7차 기록의 "R7-H2 를 고친 뒤로는 표시를 늘리기만 한다" 는 틀렸다(2e74699 에서 X4 는 `[a](u 'z` ⏎ `<!-- c -->` ⏎ ``[b](v "' ) `" ) <script> ` `` 를 표시하지 않고 markdown-it 이 원시 `<script>` 를 낸다). 그 문장을 고쳤다. R8-H1 반영 뒤로는 남은 꼬리가 다음 `](` 를 만나면 표시되므로, 무작위 본문 20만 건에서 X4·X6 은 표시를 더하기만 하고(214줄, 125줄), X5 는 표시가 다른 줄(`](` 가 있는 줄)로 옮겨 가는 34줄이 있지만 표시가 모두 빠진 본문은 0건이다.
- 오라클 밖에서 찾은 것은 없다. 위 결정 밖의 설계 선택은 없었다(R8-H1 의 "추적 대신 표시" 와 R8-H2 의 위치는 리뷰 제안·오너 결정 그대로).
- 후속(기록만): R8-L1(컨테이너 안 setext 의 4칸 이상 `>`), R8-L2(R7-L1·L2), 링크의 구조적 금지(리뷰 권고. 다음 회차에 같은 갈래가 또 나오면 오너 검토. 말뭉치 영향 미측정), 백틱 연속 찾기의 제곱 시간(R6-N3), GitHub 실제 렌더링 확인은 하지 않았다.

### S1 9차 리뷰 반영 (2026-12-09)

S1 9차 리뷰(`harness-s1` a0dd2f9, 차단 1건 두 모양: R9-H1)를 처리한 기록이다. 오너 결정(2026-12-09): 모르는 모양이면 표시한다. (1) R9-H1 링크 주소 자리(`dest0`·`dest`)에서 이스케이프할 것이 없는 `\` 바로 뒤가 탭이거나 줄 끝이면 `comment` 로 표시하고 `rules.md` 의 "주소는 줄바꿈에서 끝난다" 서술을 바로잡는다. (2) R9-M1 오라클 생성기에 주소 안 `\`+줄바꿈, `\`+탭 조각을 더하고 재현을 고정 사례와 selftest 로 고정한다. (3) R9-M2 변이 W5·W7·W11 이 잡히도록 리뷰의 예를 고정 사례·단위 테스트·생성기에 넣는다. (1)~(3) 은 한 커밋(6388ac9)이다. 링크의 구조적 금지는 이번에 하지 않는다. R9-L1·L2 는 기록만 한다(아래). `rulesHash` 는 동결 그대로이고 표시만 더했다.

- R9-H1: 꼬리를 한 토큰 따라간 뒤 단계가 `dest` 이고 그 토큰이 홀로 선 `\`(뒤가 ASCII 구두점이 아니라 이스케이프가 아닌 `\`)이며 뒤가 줄 끝이나 탭이면 그 줄을 `comment` 로 표시한다. `dest0` 의 `\` 는 `dest` 로 넘어가므로 두 단계를 함께 덮는다. markdown-it 14.1.0 은 주소 안 `\` 가 뒤의 어느 글자든 이스케이프한다고 보고(스페이스만 예외) 줄바꿈·탭에서도 주소를 이어 읽는다. commonmark.js 는 거기서 주소를 끝내 검사와 같다. 줄바꿈 모양은 R8-H2(줄 머리에서 `dest` → `between`)가 만든 회귀이고, 탭 모양은 그 전부터 있던 것이다. 리뷰의 모의 수정과 같은 자리·같은 조건이다. `\`+스페이스(두 렌더러 모두 주소를 끝냄), 이스케이프한 `\\`, 글자 앞 `\`, 제목 안의 `\` 는 표시하지 않는다.
- `rules.md`: 링크 꼬리 설명에 "markdown-it 은 `\` 뒤의 줄바꿈과 탭에서 주소를 끝내지 않고 이어 읽는다. 주소 자리에서 이스케이프할 것이 없는 `\` 바로 뒤가 탭이거나 줄 끝인 줄도 `comment`" 를 더했다. nit 1: "그때 갈리는 것은 아래 `](` 표시가 잡는다" 를 "`](` 표시나 위 백틱 표시가 잡는다" 로 넓히고, 표시한 `](` 뒤에도 첫 링크의 자리를 이어 읽고 두 번째 링크는 따라가지 않는다(W5 처럼 다시 따라가면 제목 안의 완전한 링크에서 렌더러가 이어 읽는 제목을 놓친다)는 문장을 더했다.
- 해시: `readMarkdown` 이 줄을 읽는 방법(글, 코드, 주석)과 `rulesHash` 는 그대로다. 표본 해시 2개(GREET-001 `sha256:d5d6b2da…`, GREET-002 `sha256:4ce585ad…`)를 다시 계산해 그대로다. a0dd2f9 와 이 반영을 새 생성기의 무작위 본문 20만 건(시드 1~)에 돌려 줄 읽기와 해시 차이 0건이다. 표시가 더해진 줄 6,022줄, 종류가 바뀐 줄 269줄, 표시가 빠진 줄 0줄이다. `dh rules` 출력(70줄)은 바이트까지 같다.
- 말뭉치: a0dd2f9 와 이 반영(이 기록을 넣은 뒤의 파일)을 이 저장소(35개)와 dongalpi(216개)의 git 이 추적하는 Markdown 251개에 돌려 문장 줄·링크·절·`rulesHash`·줄 읽기를 비교한 차이는 0건이다. 표시된 줄은 두 빌드 모두 10줄(SKILL.md 머리말 `---` 9줄, 7차 기록의 R7-H2 줄 `html` 1줄)이고 바뀐 줄이 없다. 정책 폴더의 파일 124개(dongalpi `docs/policies`·`docs/draft-policies` 115개, 이 저장소 `selftest/project/docs/policies`·`selftest/project/docs/draft-policies`·`templates/policy` 9개)에서 표시된 줄은 0개다(오탐 0). 주소 안 `\`+탭·줄 끝 모양은 두 말뭉치에 없다.
- 오라클 생성기 조각(R9-M1, R9-M2): 줄 안 조각 3개(주소 자리의 `\`+탭: 이미지 `![`, 주소 앞 공백, `u`·`u(v`·`u(v)`·URL 뒤, 뒤에 `x`·`"`·`)`; 제목 안의 완전한 링크 `"a [y](v) …"`·`'a [y](v) …'`·`"[y](v)…"`; 주소 안의 `](`: `u[y](`·`[y](`·공백 뒤·`u(v)[y](`·`u([y](` 뒤에 ` x`·`v "…"`·`v)x`·`x`), 블록 조각 1개(주소 자리의 `\`+줄바꿈을 줄 머리·목록·인용·순서 목록 안에서, 다음 줄에 `x`·`"x`·`)`·빈 글·공백). 백틱 뒤에는 원시 `<b>` 나 주석을 둔다. 새 생성기를 a0dd2f9 의 `markdown.ts` 에 돌리면 기본 5만 건에서 markdown-it 27건(`non-comment-html` 25, `hashed-not-shown` 2)이 다르고, 이 반영에서는 0건이다.
- 오라클 결과: 기본 실행(시드 1부터 5만 건) 두 렌더러 각각 표시 없는 본문 7,701건(토큰 비교 3,841건), 불일치 0건. 큰 무작위 실행(시드 3,958,109,214 부터 120만 건, `randomInt` 로 뽑음, 30만 건씩 4개로 나눠 `runOracle` 을 직접 부름): 표시 없는 본문 189,675건(토큰 비교 95,199건), 두 렌더러 모두 불일치 0건. 오라클이 새로 찾은 우회는 없다.
- 고정 사례: R9 재현 13개를 `finds_…` 에 더했다. H1 8개(줄바꿈, 탭, `dest0` 의 줄바꿈, 공백 뒤 `dest0` 의 탭, 괄호 안 줄바꿈, 이미지, 목록 항목, 주석 변형)는 markdown-it 만 갈리고 a0dd2f9 에서 모두 실패한다. M2 5개(제목 안 완전한 링크 `"`·`'`, 주소 안 `](` 뒤 공백·제목, 주소 자리 첫 `](`)는 두 렌더러 모두 갈리고 a0dd2f9 에서도 통과한다(변이를 잡는 사례). `leaves_…_unmarked_and_agrees` 에 5개(제목 안 `\`+줄바꿈, 제목 안 `\`+탭, 주소 안 `\`+스페이스, 이스케이프한 `\\`+줄바꿈, 글자 앞 `\`)를 더했다. 표시를 넓히는 변이를 잡는다.
- 단위 테스트: `marks_a_\_before_a_tab_or_a_line_end_in_a_link_destination_(review_R9-H1)`(8 모양 + 표시 없는 5줄, a0dd2f9 에서 실패), `marks_a_](_in_a_link_destination_or_after_a_whole_link_in_a_title_(review_R9-M2)`(5 모양).
- selftest 사례 4개: R9-H1 2개(주소 안 `\`+줄바꿈, `\`+탭, 뒤에 `<details>` 와 `### 규칙`. a0dd2f9 에서 둘 다 실패), R9-M2 2개(제목 안 완전한 링크, 주소 안 `](`). 제목 안 링크 사례의 주소는 `broken-link` 가 나지 않게 `https://` 로 썼다. 내장 selftest 는 이 저장소에서 돌리면 287 → 291개 통과, 설정이 없는 프로젝트 층 1줄만 실패한다(8차와 같다).
- 성능: 새 분기는 토큰마다 상수 시간이다. 1MB `[a](u\`+탭 반복 한 줄, `[a](u\` 반복 줄, 한 주소 안 `u\`+탭 반복, 한 주소 안 `u\` 반복 줄의 `readMarkdown` 은 29~125ms 다(다른 작업과 함께 잰 수).
- `pnpm check`(`dist`·`coverage`·`src/embedded/files.ts` 를 지우고): 종료 코드 0, `CI=true pnpm check` 도 0. 테스트 파일 50개, 테스트 1,053개(a0dd2f9 1,029개), 분기 95.98%(95.96%). 같은 기계에서 번갈아 두 번씩 잰 시간은 a0dd2f9 10.62·10.50초, 이 반영 10.59·10.61초다(차이 0.1초 안).
- nit 2(8차 기록의 재현하지 않은 수): a0dd2f9 와 그 생성기로 다시 쟀다. 무작위 본문 20만 건(시드 1~)에서 X4 는 표시 더함 214줄(종류 바뀜 2줄), X6 은 125줄, X5 는 표시 빠짐 34줄(더함 2,367줄, 종류 바뀜 219줄)이고 표시가 모두 빠진 본문은 셋 다 0건이다. 120만 건 실행(시드 1,166,502,423~)도 표시 없는 본문 192,768건, 토큰 비교 96,753건, 두 렌더러 불일치 0건으로 8차 기록과 같다.

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| R9-H1. 주소 안 `\` 뒤 줄바꿈·탭 | 반영(오너 결정 1) | `rules.md` `comment`(링크 꼬리). 재현 테스트 `marks_a_\_before_a_tab_or_a_line_end_in_a_link_destination_(review_R9-H1)`. selftest 사례 `… a \ and a line break in a link destination (review R9-H1)`, `… a \ and a tab in a link destination (review R9-H1)`. 고정 사례 8개 |
| R9-M1. 생성기 공백 | 반영(오너 결정 2) | 위 생성기 조각. 새 생성기가 a0dd2f9 에서 27건을 찾는다 |
| R9-M2. 변이 W5·W7·W11 | 반영(오너 결정 3) | 테스트 `marks_a_](_in_a_link_destination_or_after_a_whole_link_in_a_title_(review_R9-M2)`. selftest 사례 2개, 고정 사례 5개, 생성기 조각 2개. 아래 변이 |
| R9-L1. 8차 기록의 W3 동치 주장, `rules.md` 의 깊이 >0 서술 | 후속(기록만). 실제 수정과 W3 은 괄호가 안 닫힌 링크(두 렌더러가 버림)에서만 양방향으로 다르다(리뷰 4,600만 건 전수). 8차 기록의 "표시가 빠진 줄 0줄" 정정, `rules.md` 에 "`(` 가 안 닫히면 렌더러는 링크를 버리고 검사는 이어 읽는다" 추가, `[a](u(` ⏎ ``x) `c` `` 고정 사례는 다음에 한다 | - |
| R9-L2. R8-L1·L2 그대로 | 후속(기록만). 8차 표 그대로 | - |
| Nit. `rules.md` 의 "`](` 표시가 잡는다" | 반영. 위 `rules.md` | - |
| Nit. 8차 기록의 X4·X6·X5 줄 수, 120만 건 | 반영. 위 nit 2 에서 다시 재 같은 수를 얻었다 | - |
| R4-M2, R4-L1 | 미처리(S2 전 후속, 4차 표 그대로) | - |

변이 시험(리뷰어 스크립트 `muts9.mjs` 의 변이 65개를 새 코드에 그대로 옮긴 것 + 이번 수정의 변이 V1~V6, 코드 모양 때문에 컴파일되지 않는 X5·M05 를 다시 옮긴 X5b·M05b. 오라클은 5만 건씩 세 시드(1, 424,242, 3,141,592)이고, 칸의 수는 세 파일마다 먼저 실패한 렌더러(`c` commonmark.js, `m` markdown-it)의 불일치 본문 수다. 고정 사례 칸은 실패한 고정 사례 수, 단위 칸은 `markdown.test.ts` 와 selftest 다):

| 변이 | 바꾼 것 | 오라클 시드 1 | 오라클 시드 424,242 | 오라클 시드 3,141,592 | 고정 사례 | 단위·selftest |
| --- | --- | --- | --- | --- | --- | --- |
| W1 | R8-H2 끔(줄 머리 `dest` → `between`) | 잡음(c10, c11, c12) | 잡음(c16, c14, c10) | 잡음(c3, c14, c14) | 6 | 잡음 |
| W2 | R8-H1 끔(열린 꼬리 안 `](` 표시) | 잡음(c46, c53, c29) | 잡음(c39, c49, c41) | 잡음(c50, c47, c54) | 18 | 잡음 |
| W3 | R8-H2 를 괄호 깊이 0 에서만 | 통과 | 통과 | 통과 | 0 | 통과 |
| W4 | `](` 표시하고 두 번째 링크를 다시 추적 | 통과 | 통과 | 통과 | 0 | 통과 |
| **W5** | **표시 대신 두 번째 링크를 다시 추적** | 잡음(c12, c8, c7) | 잡음(c10, c8, c7) | 잡음(c5, c7, c7) | 2 | 잡음 |
| W6 | `dest0` 도 줄 머리에서 `between` 으로 | 잡음(c16, c18, c20) | 잡음(c21, c12, c16) | 잡음(c17, c9, c15) | 0 | 잡음 |
| **W7** | **`](` 를 제목 단계에서만 표시** | 잡음(c4, c4, c1) | 잡음(c3, c1) | 잡음(c2, c4, c1) | 2 | 잡음 |
| W8 | 줄 머리 표시 자리의 `](` 는 표시 안 함 | 통과 | 통과 | 통과 | 0 | 통과 |
| W9 | 목록·인용 표시 줄에서는 `dest` 유지 | 잡음(c3, c1, c3) | 잡음(c5, c2, c4) | 잡음(c3, c5) | 1 | 잡음 |
| W10 | `after` 단계의 `](` 는 표시 안 함 | 통과 | 통과 | 통과 | 0 | 통과 |
| **W11** | **`](` 를 주소 단계에서는 표시 안 함** | 잡음(c4, c4, c1) | 잡음(c3, c1) | 잡음(c2, c4, c1) | 2 | 잡음 |
| W12 | `between` 단계의 `](` 는 표시 안 함 | 통과 | 통과 | 통과 | 0 | 통과 |
| V1 | R9-H1 끔 | 잡음(m9, m10, m8) | 잡음(m9, m9, m11) | 잡음(m2, m9, m4) | 8 | 잡음 |
| V2 | 줄 끝에서만 표시(탭 빼기) | 잡음(m4, m2) | 잡음(m2, m1, m2) | 잡음(m3, m1) | 2 | 잡음 |
| V3 | 탭에서만 표시(줄 끝 빼기) | 잡음(m9, m6, m6) | 잡음(m7, m8, m9) | 잡음(m2, m6, m3) | 6 | 잡음 |
| V4 | `after` 말고 모든 단계에서 표시(제목 안 포함) | 통과 | 통과 | 통과 | 2 | 잡음 |
| V5 | 이스케이프한 `\` 토큰도 표시 | 통과 | 통과 | 통과 | 1 | 잡음 |
| V6 | `\` 뒤 스페이스도 표시 | 통과 | 통과 | 통과 | 1 | 잡음 |
| X5b | 꼬리 초기화(빈 줄) 지움 | 통과 | 통과 | 통과 | 1 | 잡음 |
| M05b | 같은 줄에서 닫히지 않는 백틱 표시 끔 | 잡음(c141, c144, c149) | 잡음(c128, c125, c139) | 잡음(c143, c131, c151) | 0 | 잡음 |

- 위 표에 없는 M·N·X·Y·Z 변이는 8차 표와 같은 결과다: 오라클이 세 시드 모두에서 잡거나, 오라클이 잡을 수 없는 표시 늘리기 변이(X2, X4, X6, Y3, Y4, Z04~Z06, Z09, Z11, Z12)는 고정 사례나 단위 테스트·selftest 가 잡는다. 그대로 옮긴 X5·M05 는 `else` 가 홀로 남아 컴파일되지 않으므로(잡힌 것으로 나오지만 뜻이 없다) X5b·M05b 로 다시 옮겼다.
- W5·W7·W11 은 세 시드 모두에서 오라클이 잡고, 고정 사례 2개, 단위 테스트, selftest 도 잡는다(a0dd2f9 에서는 모두 통과했다).
- 잡지 못한 것: M04·M17·N6(7차와 같은 동치 변이), Z13·Z15(리뷰가 동치를 확인), W3(R9-L1, 후속), W4·W8·W10·W12. W4 는 `](` 줄을 그대로 표시하므로 표시 없는 본문이 바뀌지 않는다. W8 은 줄 머리의 앞 공백·목록·인용 표시 자리에 `](` 가 올 수 없어 동치다. W10·W12 는 `after`·`between` 단계에서 `]` 를 만나면 꼬리가 먼저 끝나 그 단계로 `](` 검사에 오지 않으므로 동치다.
- 오라클 밖에서 찾은 것은 없다. 위 결정 밖의 설계 선택은 없었다(H1 의 자리와 조건은 리뷰 모의 수정 그대로).
- 후속(기록만): R9-L1(위 표), R9-L2(R8-L1·L2), 링크의 구조적 금지(리뷰가 세 회차 연속 링크 꼬리 우회를 들어 다시 볼 시점이라 함. 오너 결정으로 이번에는 하지 않음. 말뭉치 영향 미측정), 백틱 연속 찾기의 제곱 시간(R6-N3), GitHub 실제 렌더링 확인은 하지 않았다.

### S1 10차 리뷰 반영 (2026-12-09)

S1 10차 리뷰(`harness-s1` c00e5ee, 차단 1건: R10-H1, Low 2건: R10-L1·R10-L2, Nit 2건)를 처리한 기록이다. 오너 결정(item 50, 2026-12-09): 차단 1건(R10-H1)과 문서·생성기 보완(R10-L1·R10-L2·Nit 2건)을 함께 반영한다. `rulesHash` 는 동결 그대로(`fenceOpenerOf` 미변경)이고 표시만 더했다. 코드·테스트·명세 수정은 커밋 `ba54c58` 이고, 이 기록과 R10-L1 표 정정은 이어지는 문서 커밋이다.

- R10-H1: `fenceOpenerOf` 는 바꾸지 않고, `markStructure` 에서 줄 머리(앞 공백 뒤)와 목록·인용 표시(`containerPrefix`) 뒤 모두에 대해 백틱 3개 이상 다음에 백틱 없이 U+2028 또는 U+2029 가 오고 그 뒤에 백틱이 나오는 줄(`u2028BacktickFence = /^[ \t]*`{3,}[^`\u2028\u2029]*[\u2028\u2029][^`]*`/`)을 `fence` 로 표시한다. 중첩 수량자 없이 작성해 ```` ``` ```` + U+2028 20만 자에서도 선형 시간으로 동작한다.
  - 표시 종류(`fence` vs `comment`) 선택 근거: (1) 이 갈림의 원인은 `commonmark.js` 의 `reCodeFence` 에 `/s` 플래그가 없어 해당 줄을 **펜스 여는 줄**로 읽는 데 있으며, 기존 `fence` 종류가 펜스 열림·닫힘·끊김 갈림 전체를 담는다(`rules.md:87`). (2) `AMBIGUITY_ORDER` 에서 `fence` 가 `comment` 보다 앞서므로, 닫힌 백틱 모양(```` ```\u2028``` ````)과 닫히지 않은 백틱 모양(```` ```\u2029` ````), 목록·인용 뒤 모양(`- ```\u2028``` `) 모두 일관되게 `fence` 로 표시된다. 이에 맞춰 `test/checks/markdown.test.ts:552` 의 R5-L5 단언 기대값을 `comment` 에서 `fence` 로 갱신하고, 위 5차 표의 R5-L5 행을 정정했다.
- R10-L1: 위 9차 변이 표(`W1`·`W2`)의 뒤바뀐 `바꾼 것` 설명을 측정 수치와 `muts9.mjs` 번호에 맞게 맞교환했다(`W1 = R8-H2 끔`, `W2 = R8-H1 끔`). 아래 변이 재실행에서도 `W1` 고정 사례 6건·`W2` 고정 사례 18건으로 일치한다.
- R10-L2: `test/helpers/policy-body-gen.ts:149` 의 W5 대응 3번째 선택지 ``'"[y](v)`"'`` 에 빠진 닫는 `)` 를 더해 ``'"[y](v)`")'`` 로 고쳤다. 해당 선택지 단독으로 W5 변이에서 `marked: false` 이고 두 렌더러 모두 `non-comment-html` 불일치를 내며, 5만 건 오라클의 W5 탐지 건수가 시드 1 기준 `c27 → c38` 로 늘었다.
- Nit 2건: (1) `src/checks/lifecycle/policy-rules.ts:129` 와 `docs/spec/rules.md:149` 의 `policy-body-ambiguous` `comment` 메시지 괄호 목록에 `링크 주소 안 \ 뒤 줄바꿈·탭` 을 더했다. (2) `src/checks/markdown.ts:42-55` 의 `MarkdownLine.ambiguous` JSDoc(`fence`·`comment`)과 `test/checks/markdown-oracle.test.ts:21,465` 의 주석·suite 이름(`reviews 5 to 10`)을 10차까지 반영해 정리했다.
- 해시: `readMarkdown` 이 줄을 읽는 방법(글, 코드, 주석)과 `rulesHash` 는 그대로다. 표본 해시 2개(GREET-001 `sha256:d5d6b2da…`, GREET-002 `sha256:4ce585ad…`)와 `dh rules` 출력(70줄, 6,153바이트, `sha256:3a2b390f…`)이 바이트까지 같다. c00e5ee 와 이 반영을 새 생성기의 무작위 본문 20만 건(시드 1~)에 돌려 줄 읽기와 해시 차이 0건, 표시가 빠진 줄 0줄이다(더해진 줄 2,225줄, 종류가 `comment → fence` 로 바뀐 줄 2,213줄).
- 말뭉치: c00e5ee 와 이 반영(이 기록 포함)을 이 저장소(35개)와 dongalpi(216개)의 git 이 추적하는 Markdown 251개에 돌려 문장 줄·링크·절·`rulesHash`·표시 줄을 비교한 차이는 0건이다. 표시된 줄은 두 빌드 모두 10줄(SKILL.md 머리말 `---` 9줄, 7차 기록의 R7-H2 줄 `html` 1줄)이고 바뀐 줄이 없다. 정책 폴더의 파일 124개(dongalpi 115개, 이 저장소 9개)에서 표시된 줄은 0개다(오탐 0).
- 오라클 생성기·고정 사례·재현 확인: `test/helpers/policy-body-gen.ts:480` 에 U+2028·U+2029 × 열림·닫힘 백틱 × 3·4백틱 × 언어 지정(`js`) × 0~3칸 들여쓰기·목록(`- `, `1. `)·인용(`> `) 변형을 넣었다.
  - c00e5ee 기준 재현 실패 확인: 수정 전 `src/checks/markdown.ts` 에서 새 단위 테스트 1건, 고정 사례 10건(`finds_…` 9건 + 인용 안 `marks_…` 1건), selftest 2건, 오라클 3파일(5만 건에서 `commonmark.js` 175건 불일치, `markdown-it` 0건)이 모두 실패했고, 수정 후 모두 통과한다.
  - 기본 실행(시드 1부터 5만 건): 두 렌더러 각각 표시 없는 본문 7,699건(토큰 비교 3,840건), 불일치 0건.
  - 큰 무작위 실행(시드 3,458,788,563 부터 120만 건): 두 렌더러 각각 표시 없는 본문 189,609건(토큰 비교 95,078건), 불일치 0건.
  - 고정 사례: R10-H1 `finds_…` 9건(승인 규칙 절 바꿔치기+`<style>`·`<script>` 주입, 1·3칸 들여쓰기, 4백틱, 언어 지정 `js`, 삭제된 주석 노출, `- `·`1. ` 목록 안 — 모두 `commonmark.js`), `UNVERIFIED` 1건(인용 안), `SUBSET` 대조군 3건(U+2028 앞 백틱, 백틱 2개, 줄 중간 코드 스팬).
  - selftest 사례 2건: 규칙 절 바꿔치기+원시 HTML 주입(`hideRulesIn`), 목록 안 삭제된 주석 노출. 내장 selftest 291 → 293개 통과(이 저장소에서는 설정이 없는 `project:setup` 1줄만 실패).
- `pnpm check`(`dist`·`coverage`·`src/embedded/files.ts` 제거 후) 및 `CI=true pnpm check`: 모두 종료 코드 0. 테스트 파일 50개, 테스트 1,070개(c00e5ee 1,053개), 분기 95.99%(Stmts 99.69%, Funcs 100%, Lines 99.85%).

| 지적 | 처리 | 계약·테스트 |
| --- | --- | --- |
| R10-H1. U+2028/U+2029 닫힌 백틱 펜스 우회 | 반영(오너 결정). `fenceOpenerOf` 는 유지하고 `markStructure` 에서 줄 머리·목록·인용 표시 뒤의 해당 모양을 `fence` 로 표시 | `rules.md` `fence`(87행), `plan.md` R5-L5 행. 단위 테스트 `marks_a_backtick_fence_shape_with_a_backtick_after_U+2028_or_U+2029_(review_R10-H1)`, `reads_long_U+2028_runs_after_backticks_in_linear_time_(review_R10-H1)`. 고정 사례 10건+대조군 3건, 생성기 480행, selftest 2건 |
| R10-L1. 9차 변이 표 W1·W2 뒤바뀜 | 반영. 위 9차 표 `W1`·`W2` 설명 정정 | `plan.md:1069-1070` |
| R10-L2. W5 생성기 3번째 선택지 `)` 누락 | 반영. ``'"[y](v)`")'`` 로 수정 | `test/helpers/policy-body-gen.ts:149` |
| Nit 1. `comment` 안내 괄호 목록 R9-H1 누락 | 반영. `링크 주소 안 \ 뒤 줄바꿈·탭` 추가 | `src/checks/lifecycle/policy-rules.ts:129`, `docs/spec/rules.md:149` |
| Nit 2. 테스트 주석·suite 이름 및 `ambiguous` JSDoc | 반영. 8·9·10차 반영해 최신화 | `test/checks/markdown-oracle.test.ts:21,465`, `src/checks/markdown.ts:42-55` |

변이 시험(R10-H1 변이 `U1~U7` 과 R10-L1·R10-L2 확인용 `W1`·`W2`·`W5`·`M05b`. 오라클은 5만 건씩 세 시드 `1`, `424,242`, `3,141,592` 의 렌더러별 전체 불일치 본문 수, 고정 사례·단위·selftest 는 실패한 테스트 수):

| 변이 | 바꾼 것 | 오라클 시드 1 | 오라클 시드 424,242 | 오라클 시드 3,141,592 | 고정 사례 | 단위 | selftest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| U1 | R10-H1 끔(줄 머리·컨테이너 둘 다) | 잡음(c175, m0) | 잡음(c144, m0) | 잡음(c180, m0) | 10 | 2 | 2 |
| U2 | R10-H1 줄 머리만(목록·인용 뒤 제외) | 잡음(c21, m0) | 잡음(c23, m0) | 잡음(c29, m0) | 3 | 1 | 1 |
| U3 | R10-H1 U+2028 만(U+2029 제외) | 잡음(c88, m0) | 잡음(c72, m0) | 잡음(c92, m0) | 3 | 2 | 1 |
| U4 | R10-H1 U+2029 만(U+2028 제외) | 잡음(c87, m0) | 잡음(c72, m0) | 잡음(c88, m0) | 7 | 1 | 1 |
| U5 | R10-H1 0열만(들여쓰기 제외) | 잡음(c95, m0) | 잡음(c69, m0) | 잡음(c89, m0) | 2 | 1 | 0 |
| U6 | R10-H1 언어 지정 제외(백틱 직후만) | 잡음(c87, m0) | 잡음(c78, m0) | 잡음(c84, m0) | 1 | 1 | 0 |
| U7 | R10-H1 U+2028 앞 백틱도 표시(오탐 확대) | 통과 | 통과 | 통과 | 1 | 1 | 0 |
| W1 | R8-H2 끔(줄 머리 `dest` → `between`) | 잡음(c33, m33) | 잡음(c40, m40) | 잡음(c31, m31) | 6 | 1 | 2 |
| W2 | R8-H1 끔(열린 꼬리 안 `](` 표시) | 잡음(c128, m260) | 잡음(c129, m263) | 잡음(c151, m267) | 18 | 2 | 3 |
| W5 | 표시 대신 두 번째 링크 다시 추적 | 잡음(c38, m38) | 잡음(c31, m31) | 잡음(c33, m33) | 2 | 1 | 1 |
| M05b | 같은 줄 닫히지 않은 백틱 표시 끔 | 잡음(c3, m3) | 잡음(c1, m1) | 잡음(c2, m2) | 0 | 1 | 1 |

- 결정 밖 설계 선택은 없었다(R10-H1 의 표시 종류 선택은 리뷰 제안·`AMBIGUITY_ORDER`·`rules.md:87` 정합 기준으로 `fence` 채택).
- 비차단 후속(기존 그대로 유지): R9-L1(깊이 >0 괄호 미닫힘, W3), R9-L2(R8-L1·R8-L2), 백틱 연속 찾기의 제곱 시간(R6-N3), GitHub 실제 렌더링(`cmark-gfm`) 확인. (`R4-M2`·`R4-L1` 은 S2 에서 반영 완료)

### S2 구현 편차 (2026-12-09)

S2 구현에서 계획과 달라지거나 S2 에 맡겨졌던 세부를 확정한 기록이다. 계약은 `docs/spec/lifecycle.md` 에 반영했다.

| 항목 | 계획 | 바뀐 점 | 근거, 맡는 단계 |
| --- | --- | --- | --- |
| 날짜("오늘") 시간대 | `YYYY-MM-DD`, 시간대는 S2 에 맡김 | 실행 환경의 로컬 시간대(Node.js 로컬 달력 날짜 `YYYY-MM-DD`)로 확정 | `lifecycle.md` 명령 절. S2 |
| `change status [<id>]` 출력 형식 | 출력 형식은 S2 에 맡김 | stdout 출력. 인자 없으면 열린 변경이 없을 때 `열린 변경이 없다`, 있으면 id 코드 단위 오름차순 `<id>\t<title>`. 인자 있으면 `id`, `title`, `createdAt`, `policies`(`<KEY> (<상태>) <제목>` 키 순, 없으면 `없음`), `retires`(`<KEY> -> <supersededBy 또는 없음>`, 없으면 `없음`), `dropped`(`<KEY>`, 없으면 `없음`) 순으로 출력 | `lifecycle.md` 명령 절. S2 |
| `policy decide` 의 상태 | 제한 없음(S0 은 세 상태 모두 허용) | `초안`·`승인` 만 허용하고 `시행` 정책은 거부(시행 정책의 뜻이 같은 손질은 `policy amend`, 규칙 변경은 새 키로 대체) | 오너 결정(2026-12-07). `lifecycle.md` 명령 절·S0 편차 표 갱신. S2 |
| `policy drop --reason` 기록 위치 | 기록 위치는 S2 에 맡김 | 해당 변경의 `docs/changes/<change>/decisions.md` 표에 `\| <오늘> \| <KEY> 포기 \| 사용자 \| <reason> \|` 행으로 기록(`없음` 이면 표로 바꿈). `--reason` 은 `layout.md` 표 칸 검증 적용 | `lifecycle.md` 명령 절. S2 |
| `policy amend` 결정 칸 문구와 거부 조건 | 결정 칸 문구는 S2 에 맡김. 본문 규칙 거부 조건 없음 | 결정 칸 문구는 `규칙 절 손질`(`\| <오늘> \| 규칙 절 손질 \| <decider> \| <reason> \|`)로 확정. 거부 조건에 손질 직후 승인·시행 본문 규칙(`policy-body-ambiguous`, `section-order`, `missing-section`, `empty-section`, `placeholder-left`, `separated-section`) 위반 추가 | R4-M2. `lifecycle.md` 명령 절. S2 |
| `policy approve` 거부 조건 | `placeholder-left`·`missing-section`·`empty-section`·`section-order` | `policy-body-ambiguous`, `separated-section` 추가(어긴 것을 모두 출력) | R4-M2, S2 1차 리뷰 Minor 15. `lifecycle.md` 명령 절. S2 |
| 필수 5개 외 `## ` 절 메시지 (`R4-L1`) | S1 4차 리뷰 후속 | 필수 5개 외 `## ` 절 위반(`section-order`)에 전용 메시지(`절 "## <이스케이프된 이름>" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)`)와 제어·특수 공백 이스케이프·`selftest` 사례를 반영 | R4-L1(커밋 `18ed026`, S2 1차 리뷰 Nit). `rules.md`, `src/checks/policies/docs.ts`. S2 |
| 승격 경로 충돌 시 파일 이름 변경 절차 | 이름 변경 명령은 S2 에 맡김 | v1 은 별도 이름 변경 명령을 두지 않고, 초안 정책 3파일 이름·`registry.json` 의 `path`·3파일 안의 상호 링크 및 이를 가리키는 문서 상대 링크를 새 이름으로 고친 뒤 `dh check --fast` 와 `dh change close` 를 다시 실행 | `lifecycle.md` `change close` 의 순서. S2 |
| 오버레이 `changes()` API 와 대소문자 안전 디스크 반영·롤백 | S0 에서 보류(바뀐 파일 API, 대소문자 무시 파일 시스템 충돌) | 오버레이에 `changes()` API 를 두고, 디스크 반영 시 원본 백업 뒤 대소문자 안전 순서로 반영하며 `registry.json` 을 마지막에 쓰고 오류 시 원본으로 롤백 | S0 편차 표(리뷰 N7·L11, 재리뷰 R-N13). S2 |

### S2 리뷰 반영 (2026-12-10)

1차 리뷰(`doc-harness-harness-s2-2026-12-10.md`) 지적 21건(Critical 1, Major 9, Minor 6, Nit 5; `scripts/smoke.ts` 는 S6 범위 제외)을 반영하고 계약(`docs/spec/lifecycle.md`, `docs/spec/layout.md`)과 테스트를 보강했다. `rulesHash` 알고리즘(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)은 동결 상태를 유지했다.

| 지적 | 반영 내용 | 위치 |
| --- | --- | --- |
| Critical 1. 심볼릭 링크·저장소 경계 검증 | `commitOverlay` 시작 시 모든 대상 경로와 상위 조각을 `lstatSync`·`realpathSync` 로 검사해 심볼릭 링크와 저장소 밖 경로를 거부. `domain add`·`policy new`·`change new`·`change close` 충돌 검사를 `hasTargetPathConflict`(`lstatSync`·`readdirSync`·`realpathSync`)로 통일해 깨진 심볼릭 링크까지 종료 코드 1로 거부 | `src/fs/commit.ts`, `src/commands/{domain,policy,change,change-close}.ts` |
| Major 1. `policy rekey` `rulesHash` 덮어쓰기 우회 | `rulesHash(before) !== rulesHash(after)` 이고 기존 `item.rulesHash === rulesHash(before)` 일 때만 `rulesHash` 재계산·갱신 | `src/commands/policy-rekey.ts`, `docs/spec/lifecycle.md` |
| Major 2. `change close` `rulesHash` 덮어쓰기 우회 | `updateRulesHashIfChanged` 에 변경 전 본문(`before`)을 전달해 `rulesHash(before) !== rulesHash(after)` 이고 `policy.rulesHash === rulesHash(before)` 일 때만 갱신·`rehashedKeys` 추가 | `src/commands/change-close.ts`, `docs/spec/lifecycle.md` |
| Major 3. `commitOverlay` 대소문자 공존 충돌·롤백 파일명 보존 | 반영 전 `ov.paths()` 및 디스크 실제 엔트리(`readdirSync`) 기준 대소문자 공존 충돌 거부, 백업·롤백 시 실제 디스크 파일명 대소문자 보존 | `src/fs/commit.ts`, `docs/spec/lifecycle.md` |
| Major 4. `change close` R-L12 및 `policy new` `readme` 차단 | R-L12·`archiveDir` 검사에 상위 경로·디스크 `lstatSync`(심볼릭 링크·빈 디렉터리·`.gitignore` 파일)·대소문자 무시 경로 비교 추가, `policy new` 의 `name === 'readme'` 예약 차단 | `src/commands/change-close.ts`, `src/commands/policy.ts`, `docs/spec/lifecycle.md` |
| Major 5. `domain add` 예약명·대소문자·디스크 충돌 차단 | `folder === 'readme'` 차단 및 `hasTargetPathConflict` 적용으로 대소문자(`README.md`)·`.gitignore` 파일·디렉터리·심볼릭 링크 충돌을 종료 코드 1로 거부 | `src/commands/domain.ts`, `docs/spec/lifecycle.md` |
| Major 6. `rewriteTarget` 퍼센트 인코딩 | `newPath` 를 `/` 세그먼트별로 재인코딩(일반 링크 `%`, `#`, `?`, `(`, `)`, 공백·탭; 꺾쇠 링크 `%`, `#`, `?`, `>`) | `src/commands/markdown-edit.ts`, `docs/spec/lifecycle.md` |
| Major 7. 얕은 클론·`merge-base` 부재 시 `policy rekey` 거부 | `baseResult.kind === 'missing'` 또는 `reason === 'shallow'`, 기준 ref 가 있는데 `findBranchChangedFiles` 가 `null` 인 경우 종료 코드 1로 거부(`no-commits` 예외) | `src/commands/policy-rekey.ts`, `docs/spec/lifecycle.md` |
| Major 8. `validateTitleOrName` 의 `<`·백틱 차단 | `--title`·`--name` 에서 원시 `<` 와 `` ` `` 차단으로 `policy-body-ambiguous` 영구 교착 방지 | `src/commands/input.ts`, `docs/spec/layout.md` |
| Major 9. `hasControlChar` 확장 및 `glossary/parse.ts` `/s` | C1 제어문자(`U+0080~U+009F`)와 `U+2028`·`U+2029` 차단, `domainMeta` 정규식에 `/s` 플래그 부여 | `src/commands/input.ts`, `src/checks/glossary/parse.ts`, `docs/spec/layout.md` |
| Minor 11. `change close` 1단계 `decisions.md` 검사 | 열린 변경의 4파일 존재 및 `checkChangeDecisionsFile`(`change-invalid`) 검사를 1단계에 추가 | `src/checks/lifecycle/change-folder.ts`, `src/commands/change-close.ts`, `docs/spec/lifecycle.md` |
| Minor 12. 바이너리·비-UTF-8 파일 치환 건너뜀 | `isBinaryOrNonUtf8File`(NUL 바이트 및 `TextDecoder` `fatal: true`)로 바이너리 파일 손상 없이 건너뜀 | `src/fs/commit.ts`, `src/commands/{policy-rekey,change-close}.ts` |
| Minor 13. `replaceReferencesInMarkdownLine` 경계 일치 | 코드 스팬·HTML 주석 제거 뒤 연결된 문장 기준으로 `\bpolicy:KEY` 를 판정해 `findReferences` 와 일치 | `src/commands/markdown-edit.ts` |
| Minor 14. `change retire` 순환·중복 대체 사전 거부 | 같은 변경 내 이미 `retires` 에 오른 키로의 `supersededBy` 지정 및 이미 `supersededBy` 로 지정된 키의 은퇴 사전 거부 | `src/commands/change.ts`, `docs/spec/lifecycle.md` |
| Minor 15. `policy approve` `separated-section` 추가 | `APPROVE_BLOCKING_RULES` 와 `docs/spec/lifecycle.md` 에 `separated-section` 추가 | `src/commands/policy.ts`, `docs/spec/lifecycle.md` |
| Minor 16. 5단계 쓰기 오류 주입 테스트 보강 | `dh-backup-*` 임시 디렉터리 정리 및 기존 비-registry 파일 수정 원복 단언 추가 | `test/commands/{s2-scenarios,change-close}.test.ts` |
| Nit 5건 | `policy decide` 오너 결정 날짜 `2026-12-07` 정정, `R4-L1` 반영 기록 정리, `escapeSectionName` `\p{Zs}` 이스케이프, `assertRepoPath` `\0` 차단, 시나리오 (4) 병합 충돌 명시 단언 | `docs/plan.md`, `src/checks/policies/docs.ts`, `src/fs/overlay.ts`, `test/commands/{s2-scenarios,policy-rekey}.test.ts` |

2차 재리뷰(`doc-harness-harness-s2-r2-2026-12-10.md`) 지적 9건(Major 1, Minor 3, Nit 5)을 반영하고 계약(`docs/spec/lifecycle.md`, `docs/spec/rules.md`, `docs/spec/layout.md`)과 테스트를 보강했다. `rulesHash` 알고리즘(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)은 동결 상태를 유지했다.

| 지적 | 반영 내용 | 위치 |
| --- | --- | --- |
| Major 1 & Minor 2. 단일 브랜치 얕은 클론 `policy rekey` 우회 및 계약 정합 | `policyRekey` 에서 `baseResult.kind === 'skip'` 일 때 `reason !== 'no-commits'` (`shallow`, `ref-not-found` 등)를 모두 종료 코드 1로 거부해 "`no-commits` 만 예외" 계약과 일치시키고, 로컬 `ref-not-found`·단일 브랜치 얕은 클론(`--depth=1 --branch`) 거부 테스트와 `no-commits` 폴백 테스트를 갱신·추가 | `src/commands/policy-rekey.ts`, `docs/spec/lifecycle.md`, `test/commands/policy-rekey.test.ts` |
| Minor 1. 중간 디렉터리 세그먼트 대소문자 불일치 검출 | `hasTargetPathConflict`·`hasDiskEntryConflict`·`assertNoOverlayCaseCollisions`·`assertNoDiskCaseCollisionForWrite` 에서 모든 상위 디렉터리 접두사의 대소문자 불일치(빈 디렉터리·`.gitignore` 포함, 전체 삭제로 비워지는 경우만 예외)를 거부 | `src/fs/commit.ts`, `test/fs/commit.test.ts`, `test/commands/change-close.test.ts` |
| Minor 3 & Nit 1. `encodePathSegment` 비-ASCII `\s` 공백 및 꺾쇠 `<` 인코딩 | 일반 링크에서 모든 `\s`(`\u00A0`·`\u3000` 포함)를 UTF-8 바이트별 `%XX` 로 퍼센트 인코딩하고, 꺾쇠 링크에서 `/[%#?<>]/g` 로 `<`(`%3C`)도 인코딩 | `src/commands/markdown-edit.ts`, `docs/spec/lifecycle.md`, `test/commands/markdown-edit.test.ts` |
| Nit 2~5. 계약 문구 동기화·잘못된 `policy:` 입력 차단·`commit.ts` 테스트 보강 | `docs/spec/rules.md` 의 `escapeSectionName` `\p{Zs}` 명시, `docs/spec/layout.md`·`src/fs/overlay.ts` 의 `assertRepoPath` `\0` 금지 명시, `validateCommonText` 의 잘못된 `policy:` 참조 차단 및 계약 반영, 대소문자 변형 심볼릭 링크·`.gitignore` 상위 일반 파일 단위 테스트 추가 | `docs/spec/{rules,layout}.md`, `src/fs/overlay.ts`, `src/commands/input.ts`, `test/commands/input.test.ts`, `test/fs/commit.test.ts` |

### S3 구현 편차 (2026-12-10)

S3 구현에서 계획과 달라지거나 S3 에 맡겨졌던 세부를 확정한 기록이다. 계약은 `docs/spec/{layout,config,lifecycle,adapters}.md` 에 반영했다.

| 항목 | 계획 | 바뀐 점 | 근거, 맡는 단계 |
| --- | --- | --- | --- |
| `docs/policies/_template/**` 파일 이름 | 영역 폴더와 같은 3파일 구조, 파일 이름은 S3 에 맡김 | `policy.md`, `questions/policy.md`, `decisions/policy.md` 로 확정하고 `templates/policy/**` 내장본을 치환 없이 그대로 설치 | `layout.md` 프로젝트 레이아웃 표. S3 |
| `referenceExtensions` 기본값 | 참고 구현 목록을 출발점으로 S3 가 정함 | 언어 무관 29개(`ts`, `tsx`, `mts`, `cts`, `js`, `cjs`, `mjs`, `py`, `go`, `rs`, `java`, `kt`, `rb`, `swift`, `c`, `h`, `cpp`, `hpp`, `cs`, `php`, `json`, `jsonc`, `md`, `css`, `sql`, `sh`, `yml`, `yaml`, `html`)로 확정(첫 non-md 는 `ts` 유지, 모두 `^[a-z0-9]+$`). `init` 이 `defaultConfig` 와 같은 값을 `config.json` 에 씀 | `src/checks/config.ts`, `config.md` 키 표. S3 |
| `AGENTS.md`·`lefthook.yml`·`check.yml`·`config.json` 필수 항목 | `AGENTS.md` 필수 절은 S3 가 정함. `lefthook.yml`(필수 job), `check.yml`(`check`·`gate` job), `config.json`(형식) | `AGENTS.md` 필수 내용을 `## 늘 지킬 것`, `## 문서 지도` 와 고정 지도 링크 5개(`docs/policies/README.md`, `docs/glossary/README.md`, `docs/engineering/workflow.md`, `docs/engineering/harness.md`, `docs/README.md`)로 확정. `lefthook.yml`·`.github/workflows/check.yml`·`config.json` 필수 항목과 함께 S3 `doctor` 가 검사 | `layout.md`, `adapters.md`, `rules.md` `doctor-adapter-missing`. S3 |
| `--stack ts-pnpm` S3 거부 동작 | `init --stack none\|ts-pnpm`, `ts-pnpm` 구현은 S7 | `--stack none` 이 기본값이며, S7 구현 전(S3)에는 `--stack ts-pnpm` 을 거부 조건(종료 코드 1, 디스크 무변경)으로 거부. 그 밖의 `--stack` 값은 사용법 오류(종료 코드 2) | `lifecycle.md` `init` 의 거부 조건. S3(구현은 S7) |
| `--owner` 검증 및 경로 충돌 검사 | `--owner @핸들` 이 있으면 `.github/CODEOWNERS` 작성(검증 세부 미정) | GitHub 사용자/팀 핸들 형식(`^@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:/[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?)?$`)을 검증하고 어기면 거부(종료 코드 1, 디스크 무변경). 기존 경로 충돌 검사에는 대소문자 무시·심볼릭 링크·깨진 링크·상위/하위 경로 충돌을 포함 | `lifecycle.md` `init` 의 거부 조건. S3 |
| `.gitignore` 마커 블록 | 없으면 만들고 있으면 끝에 표시된 블록을 덧붙임(마커·충돌 조건 미정) | 마커 블록을 `# >>> doc-harness >>>` ~ `# <<< doc-harness <<<` 로 확정. 일반 파일로 이미 있고 마커가 없을 때만 원본 바이트를 `Buffer.concat` 으로 보존하며 끝에 덧붙이고(비-UTF-8 바이트 손상 방지), 심볼릭 링크·디렉터리·대소문자 변형이거나 마커가 이미 있으면 충돌로 거부(종료 코드 1, 디스크 무변경) | `layout.md`, `lifecycle.md` `init` 의 거부 조건. S3 |
| `manifest.json` `stack` 허용값 및 엄격 키 검증 | `stack` 은 번들과 대조하지 않음(허용값·중복/추가 키 검증 미정) | `stack` 은 번들 값과 대조하지 않되 허용값(`none`·`ts-pnpm`)을 검증해 전용 메시지(`manifest.json 의 stack 이 올바르지 않다(none 또는 ts-pnpm). dh doctor --fix 로 다시 쓴다`)로 보고하고, 허용 4키 외 추가·중복 키는 `doctor-harness-file-changed` 로 거부 | `config.md` `manifest.json`, `rules.md` `doctor-harness-file-changed`. S3 |
| `config.checks` 출력 형식·버퍼·타임아웃과 실패 시 계속 실행 | 정의한 순서대로 실행하고 종료 코드 ≠ 0 이면 실패(출력 형식·버퍼·타임아웃·계속 실행 여부 미정) | 하나가 실패해도 멈추지 않고 남은 항목을 모두 순서대로 실행. 저장소 루트에서 `GIT_` 환경 변수를 모두 제거한 뒤 셸로 실행하며 `maxBuffer` 256 MiB(`1 << 28`)·항목당 실행 상한 `timeout` 5분(300,000 ms)을 적용. 통과(종료 코드 0) 시 출력 없음, 실패(종료 코드 ≠ 0, 신호 종료, 시간 초과·버퍼 초과 등 실행 오류) 시 stderr 에 `dh: check "<name>" failed (<exit N\|signal SIG\|error: ...>)` 한 줄과 이어서 그 명령의 출력(stdout·stderr, 비어 있지 않으면 끝 줄바꿈 보장)을 stderr 로 출력하고 stdout 은 비움 | `config.md` `check` 의 구성. S3 |
| 전체 `check` 4단계 연속 실행 및 `selftest` 출력 | `check` 는 핵심 검사 → `doctor` → `selftest` → `config.checks` 전부(단계 실패 시 중단 여부와 `selftest` 출력 미정) | 전체 `check`(비 `--fast`)는 네 단계를 모두 순서대로 실행하며 앞 단계가 실패해도 뒤 단계를 계속 실행. `selftest` 는 모두 통과하면 출력 없이 지나가고 실패가 있으면 실패 줄과 요약 줄을 stderr 에 출력 | `config.md` `check` 의 구성. S3 |
| S4 에이전트 어댑터 분리 | 프로젝트 레이아웃에 세 에이전트 어댑터 파일 포함(S3 할 일 2: 어댑터 파일은 S4 에서 붙임) | S3 `init` 은 에이전트 어댑터 파일(`CLAUDE.md`, `.claude/**`, `.codex/**`, `.gemini/**`)을 설치하지 않고 S4 에서 붙이며, S3 `doctor` 도 어댑터가 아닌 필수 항목만 검사 | `lifecycle.md` `init` 의 거부 조건, S3 할 일 2·3. S3(어댑터는 S4) |

### S3 리뷰 반영 (2026-12-10)

1차 리뷰(`doc-harness-harness-s3-2026-12-10.md`) 지적 18건(Major 8, Minor 7, Nit 3)을 모두 반영하고 계약(`docs/spec/{layout,config,rules,lifecycle}.md`)과 단위·통합 테스트를 보강했다. 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)은 `0-diff` 를 유지했다.

| 지적 | 반영 내용 | 위치 |
| --- | --- | --- |
| Major 1. `dh init` `plannedPaths` `.git` 누락 | `!gitBoundary.alreadyGitRoot` 일 때 `plannedPaths` 에 `'.git'` 을 포함해 `hasTargetPathConflict` 가 기존 `.git`/`.GIT`, 외부 심볼릭 링크, 깨진 링크 충돌을 종료 코드 1 로 사전 차단 | `src/commands/init.ts`, `docs/spec/lifecycle.md`, `test/commands/init.test.ts` |
| Major 2. `inspectGitBoundary` macOS 대소문자 오탐 거부 | `git rev-parse --show-toplevel --show-prefix` 를 사용해 `targetExists && prefix === ''` 로 루트 여부를 판정, macOS 대소문자 변형 경로의 기존 git 루트를 정상 허용 | `src/commands/init.ts`, `docs/spec/lifecycle.md`, `test/commands/init.test.ts` |
| Major 3. `dh doctor`·`--fix` macOS 대소문자 불일치 | `inspectRepoFile`·`validateWriteTarget` 에서 경로 전 세그먼트를 `readdirSync` 로 대조해 대소문자 불일치를 누락·오류로 보고하고, `--fix` 시 대소문자 변형 리프 파일을 제거 후 정규 파일명으로 원자 재생성 | `src/commands/doctor.ts`, `docs/spec/{layout,rules}.md`, `test/commands/doctor.test.ts` |
| Major 4. `dh doctor --fix` 사전 전수 검증·원자 교체 부재 | `applyFixes` 를 1단계 전수 검증(모든 대상의 상위·리프 심볼릭 링크·비일반파일·경계·상위 대소문자) → 2단계 임시 파일 작성·`renameSync` 원자 교체·`manifest.json` 마지막 기록으로 개편해 오류 시 디스크 무변경 보장 | `src/commands/doctor.ts`, `docs/spec/layout.md`, `test/commands/doctor.test.ts` |
| Major 5. `config.checks` `maxBuffer`·타임아웃 | `runProjectChecks` 에 `maxBuffer: 1 << 28`(256 MiB, `src/fs/git.ts` 수준)과 항목당 실행 상한 `timeout: 300_000` ms(5분)를 도입하고 계약 문서 동기화 및 2 MiB 초과 출력·타임아웃 테스트 추가 | `src/commands/check.ts`, `docs/spec/config.md`, `test/commands/check.test.ts` |
| Major 6. `lefthook.yml`·`check.yml` 명령 파싱 | YAML `run:` 값(단일·따옴표·`|`/`>` 블록 스칼라 포함, `env:`/`with:` 등 비실행 절 및 평문 스칼라 아포스트로피 뒤 `#` 주석 제외)만 추출해 셸 토크나이저로 실제 명령 호출을 검증, `echo`/`|| true`/파이프 우회를 차단하고 `( ... )` 서브셸 및 명령별 허용 플래그(`pre-commit`: `--fast`, `pre-push`/`jobs.check`: 없음, `jobs.gate`: `--fast`·`--gate merge`)를 정확히 판정 | `src/commands/doctor.ts`, `docs/spec/rules.md`, `test/commands/doctor.test.ts` |
| Major 7. `doctor-git-hooks` 실행 권한 및 훅 호출 검사 | 비-Windows 환경에서 `(stat.mode & 0o111) !== 0` 실행 권한 비트를 검사하고, 셸 파서로 인라인 주석·출력 문구·미호출 함수 선언을 제외한 실제 명령 위치의 `lefthook` 호출만 인정 | `src/commands/doctor.ts`, `docs/spec/rules.md`, `test/commands/doctor.test.ts` |
| Major 8. 전체 `dh check` 다회 실행 통합 테스트 5000ms 타임아웃 | `check.test.ts`·`s3-integration.test.ts` 의 다회 전체 `check` 케이스를 역할별로 분리하고 전체 `check` 실행 테스트에 명시적 타임아웃(`20_000` ms)을 부여해 `vitest --coverage` 병렬 부하에서 안정화 | `test/commands/check.test.ts`, `test/commands/s3-integration.test.ts` |
| Minor 1. `inspectGitBoundary` `.git/`·bare 내부 exit 2 | `GitError` 128 중 `/must be run in a work tree/i` 를 `kind: 'reject'`(종료 코드 1)로 처리 | `src/commands/init.ts`, `docs/spec/lifecycle.md`, `test/commands/init.test.ts` |
| Minor 2. `inspectTarget` `ELOOP` exit 2 | 대상·상위 경로 검사에서 `code === 'ELOOP'` 을 순환 심볼릭 링크 거부(종료 코드 1)로 처리 | `src/commands/init.ts`, `docs/spec/lifecycle.md`, `test/commands/init.test.ts` |
| Minor 3. `planGitignore` 비-UTF-8 손실 덮어쓰기 | 원본 `.gitignore` 를 `Buffer` 로 읽어 마커 유무를 바이트로 판정하고 `Buffer.concat` 으로 마커 블록만 덧붙여 기존 비-UTF-8 바이트(CP949/Latin-1 주석 등)를 손상 없이 보존(기존 레거시 저장소 호환성 유지 사유) | `src/commands/init.ts`, `docs/spec/lifecycle.md`, `test/commands/init.test.ts` |
| Minor 4. `checkAgentsMd` 루트 기준 `/` 링크 불일치 | `src/checks/doc-links/index.ts` 의 `resolveLink` 와 퍼센트 디코딩·스킴 제외 규칙을 재사용해 `/docs/...`·중첩 `./`·퍼센트 인코딩 링크를 `checkDocLinks` 와 통일 | `src/commands/doctor.ts`, `test/commands/doctor.test.ts` |
| Minor 5. `manifest.json` `stack` 검사 계약·오류 메시지 불일치 | `stack` 허용값 위반 메시지를 `manifest.json 의 stack 이 올바르지 않다(none 또는 ts-pnpm). dh doctor --fix 로 다시 쓴다` 로 수정하고 `config.md`·`rules.md`·`plan.md` 를 동기화 | `src/commands/doctor.ts`, `docs/spec/{config,rules}.md`, `docs/plan.md`, `test/commands/doctor.test.ts` |
| Minor 6. `manifest.json` 중복 키·미등록 추가 키 허용 | 허용 4키(`version`, `sourceCommit`, `stack`, `dhSha256`) 외 추가 키와 중복 키를 `doctor-harness-file-changed` 로 거부 | `src/commands/doctor.ts`, `docs/spec/{config,rules}.md`, `test/commands/doctor.test.ts` |
| Minor 7. `projectChecks` 공백만 `name`/`run` 및 `checks[]` 중복·미등록 키 | `name.trim() === ''`, `run.trim() === ''` 과 `checks[]` 항목의 중복·미등록 키를 `config-invalid`(`형식 오류`)로 거부하고 `config.md` 동기화 | `src/checks/config.ts`, `docs/spec/config.md`, `test/checks/config.test.ts` |
| Nit 1. `inspectGitBoundary` 외부 `.git` 심볼릭 링크 허용 | 기존 git 루트 판정 시 대상 디렉터리의 `.git` 항목이 심볼릭 링크이면 거부(종료 코드 1) | `src/commands/init.ts`, `docs/spec/lifecycle.md`, `test/commands/init.test.ts` |
| Nit 2. `dh doctor --` exit 0 통과 | 위치 인자가 없는 `check`·`selftest`·`rules` 와 통일해 `dh doctor --` 에서 사용법 오류(종료 코드 2) 반환 | `src/commands/doctor.ts`, `docs/spec/layout.md`, `test/commands/doctor.test.ts` |
| Nit 3. `docs/spec/rules.md` `AGENTS.md` 필수 내용 미동기화 | `doctor-adapter-missing` 행에 `AGENTS.md` 필수 절 2개와 고정 지도 링크 5개 명시 | `docs/spec/rules.md` |

### S4 구현 편차 (2026-12-11)

S4 구현에서 계획과 달라지거나 S4 에 맡겨졌던 세부, 그리고 로컬 CLI 환경에서 확인한 항목과 문서 기반 검증으로 확정한 항목을 기록한다. 계약은 `docs/spec/{adapters,layout,rules}.md` 에 반영했다.

| 항목 | 계획 | 바뀐 점 | 근거, 맡는 단계 |
| --- | --- | --- | --- |
| 훅 `timeout` 값 | Claude·Codex(초), Gemini(밀리초) 단위만 정하고 값은 S4 에 맡김 | `guard` 10초(10000 ms), `after-edit` 30초(30000 ms), `stop` 120초(120000 ms)로 확정 | `src/adapters/{common,claude,codex,gemini}.ts`, `adapters.md`. S4 |
| `dh hook` 내부 오류·사용법 오류 종료 코드 | 계획에 없음(S4 가 정함) | 세 CLI 모두 종료 코드 `2` 를 차단으로, `1` 을 비차단 오류·경고로 읽으므로 내부 오류·사용법 오류는 종료 코드 `1` + `stderr` + 빈 `stdout` 으로 확정해 오발 차단을 방지 | `src/commands/hook.ts`, `adapters.md` 출력 계약, `layout.md` CLI 명령. S4 |
| `DH_HOOK_LOG` 로그 형식 | 하위 명령 이름과 `--agent` 포함, 나머지 형식은 S4 에 맡김 | 호출마다 JSON Lines 한 줄 `{"ts":"<ISO-8601>","hook":"guard\|after-edit\|stop","agent":"claude\|codex\|gemini","result":"allow\|ask\|block\|error"}` 를 덧붙임 | `src/commands/hook.ts`, `adapters.md` 출력 계약. S4 |
| `stop` 및 `exit 0` `allow` 출력 방식 | 종료 코드 `2` + `stderr` 또는 `decision: "block"` JSON 중 S4 가 확정 | 세 에이전트 모두 실패 시 종료 코드 `2` + `stderr`(문제 목록 + `doctor-git-hooks` 경고) + 빈 `stdout`. 통과(`exit 0`, `allow`) 시 Claude·Codex 는 빈 `stdout`(Codex `0.172.0` Stop 실측 허용 반영), Gemini 는 순수 JSON `{}\n` 출력(`doctor-git-hooks` 경고는 `stderr` 에만 출력, 막지 않음)으로 통일 | `src/commands/hook.ts`, `adapters.md` 출력 계약·`stop`. S4 |
| `CLAUDE.md` 필수 줄 확대 및 앞머리 평문 배치 | `CLAUDE.md` 의 `@AGENTS.md` 줄 + Claude 전용 한 줄(정확한 문구·검사 세부 미정) | `@AGENTS.md` 줄과 `사람에게 물을 때는 AskUserQuestion 을 쓴다.` 두 줄을 모두 `doctor-adapter-missing` 필수 항목으로 확정했다. 2026-12-12 오너 결정(item 53 `e2105`)으로 수동 CommonMark 파서를 제거하고 앞머리 평문 배치 규칙(빈 줄·0열 평문 ATX 제목·필수 2줄만 앞머리 허용, UTF-8 BOM 미제거, 직후 GFM 표 구분선 및 같은 문단 Setext 밑줄 거부, 두 필수 줄 아래 자유 작성)으로 단순화했다 | `src/adapters/claude.ts`, `docs/spec/{adapters,rules,layout}.md`. S4 |
| Codex `apply_patch` 입력 필드와 실측 결과 | Codex `apply_patch` 패치 문법·부모 환경 전달·신뢰 해시 범위·미신뢰 프로젝트 스킬·헤드리스 스킬 확인을 S4 가 실측 | `codex-cli 0.172.0` 실측으로 `test/fixtures/hooks/codex/` 3종 수집(`apply_patch` 는 `tool_input.command` 에 `*** Begin Patch` 본문 전달, `Stop` 은 `stop_hook_active`·`last_assistant_message`). `DH_ALLOW_PROTECTED=1` 전달, 훅 신뢰 해시가 `.codex/hooks.json` 정의만 대상으로 함(D2 이점 3 성립), 미신뢰 프로젝트에서도 `.agents/skills/dh-*` 7개 로드, `codex debug prompt-input "check"` 헤드리스 스킬 확인, 대화형 훅 신뢰 승인 및 `AGENTS.md` 편집 거부(`e2e/agent-runs/codex-s4-guard-2026-12-11/`)를 모두 확인 | `test/fixtures/hooks/codex/`, `e2e/agent-runs/codex-s4-guard-2026-12-11/`, `adapters.md`. S4 |
| Claude Code (`2.1.337`) 검증 범위 | Claude 에서 훅 stdin 덤프(`test/fixtures/hooks/claude/`), 대화형 가드 거부 기록, 부모 환경 전달·헤드리스 스킬 확인 수행 | 2026-12-11 오너 결정(item 53, S4~S6 공통)에 따라 실제 실행·인증 없이 공식 문서(`https://code.claude.com/docs/en/hooks`, 읽은 날짜 `2026-12-11`) 기반 픽스처(`test/fixtures/hooks/claude/`, 9종, `"문서 기반, 실제 실행 미검증"`), 단위 테스트(`test/adapters/hook-fixtures.test.ts`), `sh -c` 명령 실행 검증(`test/adapters/hook-commands-sh.test.ts`)만 완료하고 실제 실행은 미검증 상태로 남김 | `test/fixtures/hooks/claude/`, `test/adapters/hook-fixtures.test.ts`, `test/adapters/hook-commands-sh.test.ts`, `adapters.md`. S4~S6 공통 |
| Gemini 어댑터 검증 범위 | 실제 실행 없이 스키마·문서 기반 픽스처·`sh -c` 검증(오너 결정 3) | `google-gemini/gemini-cli` 커밋 `35ffa2f5c33482848418bda71b8e3585b93d2d6b`(`2026-12-11` 수집)의 `test/fixtures/schemas/gemini-settings.schema.json` 검증, 문서 기반 픽스처(`test/fixtures/hooks/gemini/`), `sh -c` 명령 실행 검증 완료(실제 실행 미검증) | `test/fixtures/schemas/`, `test/fixtures/hooks/gemini/`, `adapters.md`. S4 |

### S4 리뷰 반영 (2026-12-12)

1차 리뷰(`doc-harness-harness-s4-2026-12-11.md`) 지적 19건(Critical 1, Major 6, Minor 8, Nit 4)을 모두 반영하고 계약(`docs/spec/adapters.md`, `docs/plan.md`)과 단위·`sh -c` 테스트를 보강했다. 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)은 `0-diff` 를 유지했다.

| 지적 | 반영 내용 | 위치 |
| --- | --- | --- |
| Critical 1. `symlink/..` 어휘 축약 우회 및 `after-edit` 누락 | `path.resolve()` 이전에 원시 경로를 좌→우 세그먼트 단위로 순회해 `lstatSync`/`readlinkSync` 로 심볼릭 링크를 먼저 해석한 뒤 `..` 를 처리하는 POSIX 경로 해석(`followFinalSymlink` true/false 둘 다 후보 포함)을 추가해 `<symlink>/../<protected>` 우회 및 `after-edit` 누락을 차단 | `src/commands/hook.ts`, `test/commands/hook.test.ts` |
| Major 2. `MAX_SYMLINK_HOPS=16` 초과 체인 및 중간 댕글링 디렉터리 심볼릭 링크 미해석 | `MAX_SYMLINK_HOPS` 를 `64` 로 상향하고 세그먼트 단위 해석기에서 미존재 대상의 중간 디렉터리 심볼릭 링크까지 재귀 확장 | `src/commands/hook.ts`, `test/commands/hook.test.ts` |
| Major 3. 어댑터 훅 비활성화·`timeout`·`Stop`/`AfterAgent` 제한 `matcher` 미검증 | `timeout` 양의 정수 검증, `async: true` 차단, `Stop`/`AfterAgent` 의 `matcher` 를 미지정 또는 전체 매치(`""`/`"*"`/`".*"`/Gemini `"/.*/"`)로 제한, Claude `disableAllHooks: true` 와 Gemini `hooksConfig.enabled: false`·`hooksConfig.disabled` 차단 | `src/adapters/{common,claude,codex,gemini}.ts`, `test/adapters/{claude,codex,gemini}.test.ts` |
| Major 4. `parseJsonObject` 중복 JSON 키 미탐지 | `parsed.node` 트리를 재귀 순회해 모든 깊이의 중복 JSON 키를 `doctor-adapter-missing` 으로 거부 | `src/adapters/common.ts`, `test/adapters/{claude,codex,gemini}.test.ts` |
| Major 5. `checkClaudeMdContent` 주석·코드 블록·들여쓰기 코드 통과 | `readMarkdown` + `outsideFences` + `indentOf < 4` 검사를 적용해 HTML 주석·펜스 코드 블록·4칸 이상 들여쓰기 코드 안의 문구 통과 차단 | `src/adapters/claude.ts`, `test/adapters/claude.test.ts` |
| Major 6. Claude `MultiEdit` 픽스처 및 `adapters.md` 스키마 불일치 | `pre`/`post-tool-use-multi-edit.json` 과 `adapters.md` 를 실제 계약(`tool_input.file_path` + `edits[{ old_string, new_string }]`, 파서는 보조 `edits[].file_path` 호환 유지)으로 수정 | `test/fixtures/hooks/claude/{pre,post}-tool-use-multi-edit.json`, `docs/spec/adapters.md` |
| Major 7. `exit 0` `allow` `stdout` 계약 모순 및 Gemini `{}` 불일치 | `--agent gemini` `exit 0` `allow` 시 `{}\n` 순수 JSON 출력으로 통일하고, Claude·Codex(Codex `0.172.0` Stop 빈 `stdout` 허용 실측) 및 Gemini `stdout` 계약을 `adapters.md`·`plan.md`·단위/`sh -c` 테스트 전체에서 일치시킴 | `src/commands/hook.ts`, `docs/spec/adapters.md`, `docs/plan.md`, `test/commands/hook.test.ts`, `test/adapters/{hook-fixtures,hook-commands-sh}.test.ts` |
| Minor 8. `matcherCoversTools`·`hasRequiredHook` 와일드카드·`/pattern/`·분할 그룹 및 Codex Rust lookaround | 에이전트별 와일드카드(`"*"`, 생략/`""`), Gemini `/pattern/`, 복수 그룹 합집합 커버리지 지원, Codex Rust `regex` 비호환 lookaround·역참조 차단 | `src/adapters/common.ts`, `test/adapters/{claude,codex,gemini}.test.ts` |
| Minor 9. `isValidSkillSymlink` POSIX 백슬래시 오탐 통과 | `platform === 'win32'` 일 때만 `\` → `/` 정규화를 수행하도록 제한 | `src/commands/doctor.ts`, `test/commands/doctor.test.ts` |
| Minor 10. 대소문자 변형 공존 시 정상 심볼릭 링크 교체 및 미탐지 | `existingKind === 'symlink'` 이면 심볼릭 링크 유지를 우선하고 `checkClaudeSkillLinks` 에서도 대소문자 변형 공존을 검사 | `src/commands/doctor.ts`, `test/commands/doctor.test.ts` |
| Minor 11. `compileProtectedPatterns` 선행 `./`·`/` 및 후행 `/` 미정규화 | `normalizeProtectedPattern` 으로 선행 `./`·`/`·중간 `/./`·중복 `/` 및 후행 `/` (`dir/` → `dir/**`) 정규화 | `src/commands/hook.ts`, `test/commands/hook.test.ts` |
| Minor 12. macOS 비-ASCII NFD 입력 보호 경로 우회 | 패턴과 경로 후보 양쪽에 `.normalize('NFC')` 적용 | `src/commands/hook.ts`, `test/commands/hook.test.ts` |
| Minor 13. `~/` 홈 디렉터리 접두사 미확장 | `~` / `~/` 시작 시 `io.env.HOME` 기준 확장 후보도 함께 검사 | `src/commands/hook.ts`, `test/commands/hook.test.ts` |
| Minor 14. `extractApplyPatchPaths` 선행 공백·따옴표·단독 `\r` 미추출 | `/\r\n\|\n\|\r/` 분할, hunk 밖 패치 헤더의 선행 수평 공백 허용, 따옴표 제거 보조 추출 적용(hunk 본문 오탐 방지 유지) | `src/adapters/codex.ts`, `test/adapters/codex.test.ts` |
| Minor 15. `adapters.md` `stdin` I/O 예외·`stop` 비-JSON 서술 불일치 | 빈 입력·JSON 파싱 실패(`guard`·`after-edit`·`stop` 공통 `exit 0`)와 `stdin` I/O 예외(`exit 1`) 계약을 구현과 동기화 | `docs/spec/adapters.md` |
| Nit 1. `gemini-settings.schema.json` SHA-256 불일치 | 업스트림 커밋 원본 바이트 복원, `.prettierignore` 등록, `gemini-schema.test.ts` 실해시 대조 추가 | `test/fixtures/schemas/gemini-settings.schema.json`, `.prettierignore`, `test/adapters/gemini-schema.test.ts` |
| Nit 2. `e2e/agent-runs/.../README.md` 구 설명 잔존 | `2026-12-11` 오너 결정(`item 53`) 및 `test/fixtures/hooks/claude/` 참조로 동기화 | `e2e/agent-runs/codex-s4-guard-2026-12-11/README.md` |
| Nit 3. `doctor.ts` `applySkillCopyDir`·`applySkillFix` 실패 롤백 미커버 | `rename` 주입을 통해 백업 복구·임시 파일 정리 롤백 분기 테스트 추가 | `src/commands/doctor.ts`, `test/commands/doctor.test.ts` |
| Nit 4. `docs/plan.md` `CLAUDE.md` 편차 및 리뷰 반영 표 누락 | `S4 구현 편차` 에 `CLAUDE.md` 필수 줄 확대 행 추가 및 `S4 리뷰 반영` 표 추가 | `docs/plan.md` |

### S4 2차 리뷰 반영 (2026-12-12)

2차 재리뷰(`doc-harness-harness-s4-r2-2026-12-12.md`) 지적 8건(Major 3, Minor 3, Nit 2)을 모두 반영하고 계약(`docs/spec/adapters.md`, `docs/plan.md`)과 단위 테스트를 보강했다. 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)은 `744b01b` 대비 `0-diff` 를 유지했다.

| 지적 | 반영 내용 | 위치 |
| --- | --- | --- |
| Major 1. POSIX `\` 심볼릭 링크 우회 및 `after-edit` 누락 | POSIX 에서 `\` 를 `/` 로 치환하지 않은 원시 경로·원시 `readlinkSync` 타깃으로 `resolvePosixPath` 를 수행해 후보에 포함하고, `toSlash(rawPath)` 는 Windows 호환 보조 후보로만 병행 검사(`P07l`·`P07m`·`P07o` 차단·검출) | `src/commands/hook.ts`, `docs/spec/adapters.md`, `test/commands/hook.test.ts` |
| Major 2. `compileToolMatcher` 불균형 `)` 통과 | `new RegExp(\`^(?:${source})$\`)` 래핑 전에 `new RegExp(source)` 단독 컴파일을 먼저 수행해 3개 어댑터 모두 불균형 `)` 구문 오류 정규식을 `doctor-adapter-missing` 으로 거부 | `src/adapters/common.ts`, `test/adapters/{claude,codex,gemini}.test.ts` |
| Major 3. `checkClaudeMdContent` 주석·참조 링크 우회 | 동결 파일 `src/checks/markdown.ts` 무변경으로 `checkClaudeMdContent` 내부에서 HTML 주석(미닫힘·줄 중간·1~3칸 들여쓰기·인라인 분할) 및 참조 링크 정의(`[x]:\n@AGENTS.md`, 여러 줄 레이블·제목 포함) 제외를 적용 *(3차 리뷰에서 CommonMark 2단계 파서로 전면 재작성)* | `src/adapters/claude.ts`, `test/adapters/claude.test.ts` |
| Minor 4. `isRustRegexCompatible` `[]`/`[^]` 상태 불일치 및 `inCharClass` 미검사 | `charClassStart` 위치의 비이스케이프 `]`(`[]`·`[^]`)를 즉시 거부하고 루프 끝에서 `return !inCharClass` 를 반환하도록 수정, `test/adapters/claude.test.ts` 단언 정리 | `src/adapters/common.ts`, `test/adapters/{claude,codex}.test.ts` |
| Minor 5. `resolvePosixPath` `baseDir` 홉 예산 합산 및 한도 초과·순환 링크 비차단 | 이미 해석된 물리 `realCwd` 를 기준 디렉터리로 사용해 `baseDir` 심볼릭 링크가 64홉 한도에서 차감되지 않게 하고 한도 초과·순환 링크 감지를 도입 *(3차 리뷰 Major 1에서 비차단 `exit 1` 모순을 해소해 실제 fail-closed 차단: Codex·Gemini `exit 2`, Claude `ask` 로 정정)* | `src/commands/hook.ts`, `docs/spec/adapters.md`, `test/commands/hook.test.ts` |
| Minor 6. `resolveRepoContext` `payload.cwd` 어휘 축약 | `payload.cwd` 를 `resolve(io.cwd, rawCwd)` 대신 `resolvePosixPath` 물리 경로로 해석해 `<symlink>/..` 경유 상대 경로(`P07n_fixed`) 우회를 차단 | `src/commands/hook.ts`, `docs/spec/adapters.md`, `test/commands/hook.test.ts` |
| Nit 1. `hooksConfig.enabled`·`disableAllHooks` 비불리언 스키마 위반 통과 | `disableAllHooks !== undefined && disableAllHooks !== false` 및 `hooksConfig.enabled !== undefined && hooksConfig.enabled !== true` 로 비불리언 값(`null`, `"false"`, `"true"` 등)을 `doctor-adapter-missing` 으로 거부 | `src/adapters/{claude,gemini}.ts`, `test/adapters/{claude,gemini}.test.ts` |
| Nit 2. `doctor.ts` 방어 분기 테스트 보강 및 `docs/plan.md` 갱신 | `planClaudeSkillFixes` 의 루트 외 파일·디렉터리(`realpath` 주입) 및 특수 파일(`mkfifo`) 방어 분기 테스트를 보강하고 `docs/plan.md` 에 2차 리뷰 반영 표 추가 | `src/commands/doctor.ts`, `test/commands/doctor.test.ts`, `docs/plan.md` |

### S4 3차 리뷰 반영 (2026-12-12)

3차 재리뷰(`doc-harness-harness-s4-r3-2026-12-12.md`) 지적 9건(Major 3, Minor 5, Nit 1)을 모두 반영하고 `commonmark@0.31.2`·`markdown-it@14.1.0` 오라클 단방향 soundness 테스트(5,000건 중 `problems.length === 0` 분기 대조, 불일치 0건)와 `mustAccept` 24건 별도 확인으로 검증했다 *(이후 4차 리뷰 및 2026-12-12 오너 결정 `e2105` 로 수동 파서를 제거하고 앞머리 평문 배치 규칙으로 교체)*. 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)은 `744b01b` 대비 `0-diff` 를 유지했다.

| 지적 | 반영 내용 | 위치 |
| --- | --- | --- |
| Major 1. `hook.ts` 순환/초과 심볼릭 링크 비차단 `exit 1` 조기 종료 및 명세 모순 | `SymlinkResolutionError` 를 도입해 `guard` 가 모든 `targetPaths` 의 논리·비추적·추적 후보를 끝까지 평가하고, 보호 경로 매칭 또는 대상·`cwd` 의 64홉 초과·순환 링크 발생 시(`DH_ALLOW_PROTECTED=1` 제외) 실제 fail-closed 차단(Codex·Gemini `exit 2` + `stderr` + 빈 `stdout`, Claude `permissionDecision: "ask"` JSON)을 반환. `after-edit` 는 경로별 예외 격리로 다른 유효 경로 검사를 계속 수행하며 `adapters.md`·`plan.md` 종료 코드 계약을 일치시킴 | `src/commands/hook.ts`, `docs/spec/adapters.md`, `docs/plan.md`, `test/commands/hook.test.ts` |
| Major 2. `checkClaudeMdContent` 1~3칸 들여쓰기 코드 펜스 우회·오탐 | 동결 파일 `src/checks/markdown.ts` 무변경으로 `src/adapters/claude.ts` 내부에 CommonMark §4.5 코드 펜스·컨테이너 블록(목록·인용구)·HTML 블록(타입 1~7)·GFM 표·Setext 제목을 포함하는 2단계 블록 파서를 구현해 0~3칸 펜스 우회 및 내부 미닫힘 `<!--` EOF 누수를 해소 | `src/adapters/claude.ts`, `test/adapters/claude.test.ts` |
| Major 3. `checkClaudeMdContent` 인라인 주석 포함 참조 링크 정의 우회 | CommonMark 블록 파싱 순서대로 코드 펜스·줄 머리 HTML 블록 밖 문단 버퍼에서 참조 링크 정의(라벨·멀티라인 타이틀 내 인라인 `<!-- c -->` 포함)를 인라인 주석 스캔 전에 먼저 판정·제외 | `src/adapters/claude.ts`, `test/adapters/claude.test.ts` |
| Minor 4. `scanHtmlCommentLines` 정상 작성 3종 오탐 | ATX 제목·구분선·펜스 등 비문단 직후 4칸 들여쓰기 코드 블록, 문단 내 멀티라인 코드 스팬, 인라인 링크 URL/제목·태그 속성 내 `<!--` 를 스킵하고 `commonmark@0.31.2`·`markdown-it@14.1.0` 오라클 단방향 soundness 테스트(5,000건 `problems.length === 0` 분기, 불일치 0건) + `mustAccept` 24건 별도 확인으로 검증 *(4차 리뷰에서 앞머리 평문 규칙으로 대체)* | `src/adapters/claude.ts`, `test/adapters/claude.test.ts` |
| Minor 5. `isRustRegexCompatible` 중첩 `[` 및 JS 전용 이스케이프 통과 | `inCharClass` 내 비이스케이프 `[` (`[[a]`)와 `\0`·`\c`·`\Q`·`\E` 이스케이프를 거부하고 단위·Codex 어댑터 테스트 추가 | `src/adapters/common.ts`, `test/adapters/{claude,codex}.test.ts` |
| Minor 6. `adapters.md`·`rules.md` 강화된 `doctor`·`after-edit` 계약 미기록 | `CLAUDE.md` CommonMark 가시 문단 검사, JSON 중복 키·비활성화 플래그·비객체 `hooksConfig`·`async`·`timeout`·`matcher` 정규식, `after-edit` 경로 해석·경로별 예외 격리 계약을 `adapters.md`·`rules.md` 에 동기화 | `docs/spec/adapters.md`, `docs/spec/rules.md` |
| Minor 7. `docs/plan.md:1252,1285` 구 구현·미추가 테스트 문구 잔존 | `L1252` 의 삭제된 `outsideFences` 를 최신 2단계 파서 설명으로 갱신하고 `L1285` 부정확한 `dist/dh.mjs` 문구를 정정하며 3차 리뷰 반영 표 추가 | `docs/plan.md` |
| Minor 8. `checkGeminiExtra` 비객체 `hooksConfig` 통과 | `root.hooksConfig !== undefined && !isRecord(root.hooksConfig)` 일 때 `adapterMissingProblem(GEMINI_SETTINGS_PATH, 'hooksConfig (객체 또는 미지정)')` 을 반환하도록 수정하고 테스트 추가 | `src/adapters/gemini.ts`, `test/adapters/gemini.test.ts` |
| Nit 1. `doctor.ts:1398,1414` 미커버 방어 분기 | `readdirSkills` 를 `planClaudeSkillFixes` 까지 전달해 읽기 실패(`null`), 경합 소멸 엔트리(`lstatSafe === null`), `.claude/skills` 미존재 방어 분기 테스트 보강 | `src/commands/doctor.ts`, `test/commands/doctor.test.ts` |

### S4 4차 리뷰 반영 (2026-12-12)

4차 재리뷰(`doc-harness-harness-s4-r4-2026-12-12.md`) 및 오너 확정 결정(`2026-12-12 item 53 e2105`)에 따라 `src/adapters/claude.ts` 의 수동 CommonMark 파서(~1,000줄)를 전면 제거해 앞머리 평문 배치 규칙으로 단순화하고(`claude.ts` 1,212줄 → 272줄, `dist/dh.mjs` `448,953 B` → `426,873 B`, `-22,080 B`), 잔여 비차단 항목(`isRustRegexCompatible`, `gemini.ts`, 계약·계획 문서)을 정리했다. 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)은 `744b01b` 대비 `0-diff` 를 유지했다.

| 지적 | 반영 내용 | 위치 |
| --- | --- | --- |
| Major 1·2·3 & Minor 5·6. `CLAUDE.md` 수동 CommonMark 파서 우회·오탐·오라클 편향 | 오너 결정(`2026-12-12 item 53 e2105`)에 따라 수동 CommonMark 파서를 전면 제거하고 앞머리 평문 배치 규칙(빈 줄·0열 평문 ATX 제목·필수 2줄만 앞머리 허용, UTF-8 BOM 미제거, 직후 GFM 표 구분선 및 같은 문단 Setext 밑줄 거부, 두 필수 줄 아래 자유 작성)으로 교체해 구조적으로 종결. `commonmark@0.31.2`·`markdown-it@14.1.0` 오라클 테스트를 4차 적대적 구문 전수 포함 **12,000건 단방향 soundness**(`problems.length === 0` 분기, 불일치 0건) + 정상 `mustAccept` 24건·`mustReject` 55건으로 분리 검증 | `src/adapters/claude.ts`, `test/adapters/claude.test.ts`, `test/commands/doctor.test.ts` |
| Minor 4. `isRustRegexCompatible` 문자 클래스 내 이스케이프·비표준 이스케이프·비정규 수량자 통과 | 문자 클래스 내외 공통 `\1`~`\9`·`\k` 거부, 클래스 내부 `\b`·`\B`·`\A`·`\z`·`\Z` 및 단축 범위(`[\d-z]`·`[a-\d]`) 거부, Rust 비호환 이스케이프(`\q`·`\Z`·비정상 `\u`/`\x`/`\p`·JS Annex B 임의 문자 이스케이프) 및 비정규 `{n,m}` 수량자(`a{,2}`·`{3,1}` 등) 거부. `rg --no-pcre2 -U` 교차 검증 단위 테스트 추가 | `src/adapters/common.ts`, `test/adapters/{claude,codex}.test.ts` |
| Nit 1. `gemini.ts` 비배열·비문자열 원소 `hooksConfig.disabled` 무시 | `hooksConfig.disabled` 지정 시 배열이 아니거나 비문자열 원소가 포함되면 `adapterMissingProblem(GEMINI_SETTINGS_PATH, 'hooksConfig.disabled (문자열 배열 또는 미지정)')` 을 반환하도록 수정하고 단위 테스트 추가 | `src/adapters/gemini.ts`, `test/adapters/gemini.test.ts` |
| Nit 3·4 & 계약·계획 동기화 | `docs/spec/adapters.md` (`:28` `CLAUDE.md` 앞머리 평문 규칙·`:30` Codex Rust regex·`:31` Gemini `hooksConfig.disabled`·`:110` 미해석 심볼릭 링크 `ask` 보완), `docs/spec/rules.md` (`:248`), `docs/spec/layout.md` (`:45`), `docs/plan.md` (오너 결정 `2026-12-12 item 53 e2105`·S4 구현 편차·3차 오라클 단방향 soundness 정정·4차 리뷰 반영 표) 동기화 | `docs/spec/{adapters,rules,layout}.md`, `docs/plan.md` |

### S5 구현 편차 (2026-12-12)

S5 구현에서 확정·보강한 7개 스킬 본문(`skills/dh-{run,change,decide,implement,sync-docs,check,close}/SKILL.md`), 자동 품질·통합·내장 테스트(`test/checks/skills/skill-quality.test.ts`, `test/embedded/templates.test.ts`), Codex `0.172.0` 헤드리스 스킬 실측 로그(`e2e/agent-runs/codex-s5-skills-2026-12-12/`)의 세부를 기록한다. 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)을 포함해 `src/`·`docs/spec/`·`templates/` 는 `82f99db` 대비 `0-diff` 를 유지했다.

| 항목 | 계획 | 바뀐 점 | 근거, 맡는 단계 |
| --- | --- | --- | --- |
| 스킬 내 경로 링크·`policy:KEY` 표기 | 스킬에서 다른 문서·스킬과 `policy:KEY` 참조를 안내하되 표기 세부는 S5 에 맡김 | 원본(`skills/dh-*/SKILL.md`)과 설치 프로젝트(`.agents/skills/dh-*/SKILL.md`)의 디렉터리 깊이가 다르고 `.agents/skills/**/*.md` 도 링크·참조 검사 대상이므로, 형제 스킬만 상대 Markdown 링크(`../dh-<name>/SKILL.md`)로 쓰고 프로젝트 경로(`AGENTS.md`, `docs/**`)는 인라인 코드 스팬, `policy:KEY` 예시는 코드 스팬·코드 블록으로 표기해 양쪽 모두 `broken-link`·`broken-anchor`·`malformed-reference`·`unknown-reference` 0건을 유지 | `skills/dh-*/SKILL.md`, `test/checks/skills/skill-quality.test.ts`. S5 |
| 금지 도구명 배제 및 자동 품질 검증 | 에이전트 전용 도구 이름 미사용, 전체 문자열 `node tooling/doc-harness/dh.mjs …` 기재, `check --fast`·`init`·`doctor` 통과 | `dh-check` 의 `doctor-adapter-missing` 안내를 포함해 7개 스킬 어디에도 에이전트 전용 도구명(`AskUserQuestion`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `apply_patch`, `write_file`, `replace`)과 축약 `dh <명령>` 을 쓰지 않고 중립 표현으로 통일했다. `test/checks/skills/skill-quality.test.ts` 를 추가해 4요소 구조, 전수 명령 일치, 금지 도구명 부재, 70개 ID 포함, `init` → `check` → `doctor` 변조·`--fix` 복구를 자동 검증한다 | `skills/dh-*/SKILL.md`, `test/checks/skills/skill-quality.test.ts`. S5 |
| S0 한 줄 스킬 스텁 단언 갱신 (`0fd5e92`) | S0 내장 테스트(`test/embedded/templates.test.ts`)는 1줄 자리표시자 스킬 본문을 전제로 작성됨 | S5 에서 7개 스킬 본문이 여러 줄 Markdown 으로 채워짐에 따라 커밋 `0fd5e92` 에서 `test/embedded/templates.test.ts` 의 1줄 본문 정규식을 비어 있지 않은 다중 줄 본문 검증으로 갱신했다(1차 리뷰에서 LF·단일 후행 개행·`Array.from` 코드포인트 길이 검증까지 보강) | `test/embedded/templates.test.ts`. S5 |
| `dh-change` R6-L4 부분집합 6항목 및 `dh-check` 70개 ID·승격 경로 충돌 절차 | S1 6차 리뷰 후속 `R6-L4` 의 스킬 안내와 `dh-check` 의 규칙 ID 별 고치는 법 수록(구체 항목 수·절차 세부는 S5 에 맡김) | `dh-change` 에 정책 본문 Markdown 부분집합 6항목 안내(`R6-L4` 후속)를 반영하고, `dh-check` 에 핵심 검사 63개 + `doctor` 항목 7개(총 70개 ID) 전체 고치는 법과 S2 편차의 승격 경로 충돌 파일 이름 변경 절차를 수록했다 | `skills/dh-change/SKILL.md`, `skills/dh-check/SKILL.md`, `docs/spec/rules.md`. S5 |
| Codex `0.172.0` 헤드리스 스킬 실측 격리 실행 및 미실행 에이전트 명시 | Codex 에서 7개 스킬이 보이는 것을 `adapters.md` 방식으로 로그에 남기고, Claude Code·Gemini CLI 는 실제 실행하지 않음 | `codex debug prompt-input "check"` 를 빈 임시 `HOME`·`CODEX_HOME` 으로 격리 실행해 개인 스킬·승인 프리픽스 혼입 없이 7개 스킬 전부 표시됨을 확인하고 `e2e/agent-runs/codex-s5-skills-2026-12-12/` 에 저장했다. Claude Code(오너 결정 `e1991`, 2026-12-11 `item 53`)·Gemini CLI(오너 결정 `e760`, 2026-12-06 결정 3, `item 45`)는 실제 실행·인증 없이 문서 기반 검증을 유지함을 로그와 계획에 명시했다 | `e2e/agent-runs/codex-s5-skills-2026-12-12/`, `docs/spec/adapters.md`. S5(S4~S6 공통) |

### S5 1차 리뷰 반영 (2026-12-12)

1차 리뷰(`doc-harness-harness-s5-2026-12-12.md`) 지적 20건(Major 3, Minor 13, Nit 4)을 전수 반영했다. 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)을 포함해 `src/`·`docs/spec/`·`templates/` 는 `82f99db` 대비 `0-diff` 를 유지했다.

| 지적 | 반영 내용 | 위치 |
| --- | --- | --- |
| Major 1. `dh-close` 무조건적 PR 리뷰 멈춤 및 삭제·은퇴 없는 경우 확인 요구 | PR 리뷰 멈춤 조건을 "PR 리뷰를 먼저 받기로 한 워크플로이거나 열려 있는 PR의 리뷰 승인 전인 경우"로 한정하고(`dh-run` 과 정합), 실행 순서 3항을 "삭제될 초안·승인 정책이나 은퇴할 시행 정책이 있으면 사람 확인을 받은 뒤(없으면 바로) 닫는다"로 일치시켜 로컬 무-PR 및 S6 2턴 실행 교착을 해소 | `skills/dh-close/SKILL.md` |
| Major 2. `dh-check` `retired-key-reused` 기준 registry 기은퇴 키 `policy rekey` 거부 분기 누락 | 현재 브랜치 신규 은퇴 키(`node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>`)와 기준 registry(`merge-base`) 기은퇴 키(`retired` 보존 + `node tooling/doc-harness/dh.mjs policy new` 로 새 키 초안 생성·이관 + 중복 `policies` 항목 및 구 3파일 정리, 보호 경로 시 사람 요청)로 분기 | `skills/dh-check/SKILL.md` |
| Major 3. `skill-quality.test.ts` CLI 명령 검증 1~2토큰 정규식 한계 | 스킬 내 모든 `dh.mjs` 호출(공백 변형·`./` 접두사 포함)의 전체 플래그·인자·옵션값을 플레이스홀더 치환 및 `[선택]` 분기 전개 후 실제 `run()` CLI 파서로 검증해 `exit 2` 사용법 오류를 차단하고 음성 대조 10건 추가 | `test/checks/skills/skill-quality.test.ts` |
| Minor 4. `dh-close` `--dry-run` 보고 항목 불일치 | `--dry-run` 보고 항목을 실제 `change-close.ts` 출력 4절(`enforced`, `retired`(사전 `dropped` 포함), `replaced`, `rehashed`)로 맞추고 상대 링크 갱신 및 보관 이동 확인을 닫기 뒤 최종 diff(5항)로 구분 | `skills/dh-close/SKILL.md` |
| Minor 5. `dh-check` `placeholder-left` 상태별 분기 누락 | `승인` 은 내용 채우기 또는 `node tooling/doc-harness/dh.mjs policy reopen <KEY>` 후 미결 질문 이동, `시행` 은 사람 확인 뒤 `node tooling/doc-harness/dh.mjs policy amend` 또는 새 키 대체 초안으로 분기 | `skills/dh-check/SKILL.md` |
| Minor 6. `dh-check` `open-questions-in-active` `시행` 거부·보호 경로 차단 누락 | `시행` 정책의 `node tooling/doc-harness/dh.mjs policy decide` 거부 및 `docs/policies/**` 편집 가드 차단을 명시하고, 뜻 변경이면 새 키 대체 초안, 기존 파일 복구면 사람 직접 수정 또는 `DH_ALLOW_PROTECTED=1` 요청으로 안내 | `skills/dh-check/SKILL.md` |
| Minor 7. `dh-check` `unregistered-file` 기존 파일 충돌 선후 순서 누락 | 미등록 파일 내용을 별도로 옮겨 둔 뒤 기존 파일을 삭제하고 `node tooling/doc-harness/dh.mjs policy new` 로 정식 생성해 반영하는 선후 순서를 명시 | `skills/dh-check/SKILL.md` |
| Minor 8. `dh-check` `draft-without-change` `change` 연결과 `policy drop` 선후 관계 | 먼저 `docs/policies/registry.json` 의 `change` 를 열린 변경 폴더로 맞춘 뒤(보호 경로 시 사람 요청) `node tooling/doc-harness/dh.mjs policy drop` 을 실행하도록 선후 관계를 명시 | `skills/dh-check/SKILL.md` |
| Minor 9. `dh-check` 병렬 키 충돌 `rekey` 커밋·재병합 인접 줄 충돌 안내 누락 | `policy rekey` 결과 자기 브랜치 커밋 단계(3항)와 재병합 시 같은 영역 인접 줄 충돌 시 두 키를 키 순으로 모두 유지(보호 경로 차단 시 사람 요청, 4항)를 보강 | `skills/dh-check/SKILL.md` |
| Minor 10. `dh-check` 승격 경로 충돌 복구 `--dry-run` 누락 및 `dh-close` 1단계 반영 | `dh-check` 복구 3항이 `dh-close` 절차(`--dry-run` 확인 후 닫기)를 따르도록 하고, `dh-close` 1단계(`--dry-run`)에도 승격 경로 충돌 거부 가능성과 대응 절차를 반영 | `skills/dh-check/SKILL.md`, `skills/dh-close/SKILL.md` |
| Minor 11. `dh-change` R6-L4 부분집합 `endsFence`·표 구분 행 위 `|` 펜스/주석 금지 누락 | 펜스 항목에 들여 연 펜스 내부 덜 들여쓴 비공백 줄 조기 종료 금지와 GFM 표 구분 행 바로 위 `|` 포함 펜스 금지를, 주석 항목에 GFM 표 구분 행 바로 위 `|` 포함 줄 머리 주석 금지를 추가 | `skills/dh-change/SKILL.md` |
| Minor 12. `dh-check` 규칙 표 5개 행 축약 CLI 표기 혼용 | `duplicate-key`, `status-location`, `retired-key-reused`, `registry-key-dropped`, `doctor-git-hooks` 의 모든 명령 표기를 `node tooling/doc-harness/dh.mjs <명령>` 전체 문자열로 통일 | `skills/dh-check/SKILL.md` |
| Minor 13. `skill-quality.test.ts` 축약 패턴·70 ID·vacuous 단언·통합 테스트 보강 | 일반 `dh <토큰>` 패턴 금지 및 음성 대조, `dh-check` 표 70개 ID 집합 정확 일치·비공백 조치·축약 명령 부재 검증, `dh-change` 6항목·`dh-close` 독립 명령 단언, 7스킬·`.claude/skills` 7링크·변조/삭제 복구·전체 `check`/`selftest` 통합 검증으로 보강 | `test/checks/skills/skill-quality.test.ts` |
| Nit 1~4. 선택 옵션·`policy:` 제약·`plan.md` 편차·중립 문구/CRLF/코드포인트 검증 | `dh-run:60` `[--question <번호>]` 선택 표기, `dh-change:17,28` 잘못된 `policy:` 참조 금지 추가, `docs/plan.md` `0fd5e92` `templates.test.ts` 편차 및 1차 리뷰 반영 표 추가, `skill-quality.test.ts` 표준 중립 질문 문구 전체 일치 단언 및 `templates.test.ts` `SKILL.md` CRLF·다중 후행 개행 차단·`Array.from` 코드포인트 길이 검증 보강 | `skills/dh-run/SKILL.md`, `skills/dh-change/SKILL.md`, `docs/plan.md`, `test/checks/skills/skill-quality.test.ts`, `test/embedded/templates.test.ts` |

### S7 구현 편차 (2026-12-12)

S7 구현에서 확정하거나 계획 대비 세부를 정리한 기록이다. 계약은 `docs/spec/{layout,lifecycle,config,rules}.md` 에 반영했고, 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)은 무변경을 유지했다.

| 항목 | 계획 | 바뀐 점 | 근거, 맡는 단계 |
| --- | --- | --- | --- |
| `stackRules` 분리 | 스택 어댑터 규칙을 `ids.ts` 별도 묶음으로 두고 핵심 63개·`dh rules` 70줄에 세지 않음(S0 에는 미포함) | `src/rules/ids.ts` 에 `stackRules`(`ts-missing-term`)와 `StackRuleId` 를 별도 묶음으로 추가하고 `checkRules`(63개) + `doctorItems`(7개) = 70줄(`dh rules`)에서 분리 유지. `docs/spec/rules.md` `## 스택 규칙` 과 `test/spec/rules-ids.test.ts` 단언을 동기화 | `src/rules/ids.ts`, `docs/spec/rules.md`, `test/spec/rules-ids.test.ts`. S7 |
| `stacks/ts-pnpm/**` 11개 템플릿 및 `init --stack ts-pnpm`·`doctor --fix` | S3 에서 `--stack ts-pnpm` 거부, S7 에서 스택 파일·`.gitignore`·`manifest.json` 설치 | `stacks/ts-pnpm/` 내장 템플릿 11개(`.github/workflows/check.yml`(두 job 에 `pnpm/action-setup@v4`·`pnpm install --frozen-lockfile` 포함), `package.json`, `tsconfig.json`, `eslint.config.ts`, `.prettierrc.json`, `.prettierignore`, `knip.json`, `vitest.config.ts`, `.dependency-cruiser.cjs`, `src/example.ts`, `src/example.test.ts`)를 추가하고 `scripts/embedded-source.ts` 의 `optionalRoots` 를 `[]` 로 정리. `init --stack ts-pnpm` 이 11개 파일 전체를 충돌 검사 대상에 포함해 설치(기본 `check.yml` 대체)하고, `--owner` 지정 시 스택 보호 경로 8개를 `.github/CODEOWNERS` 에 추가, `.gitignore` 마커 블록에 `.claude/settings.local.json`, `node_modules`, `coverage`, `dist` 를 기록, `manifest.json` 에 `"stack": "ts-pnpm"` 저장. `doctor --fix` 는 기존 `manifest.json` 의 `stack` 값을 보존 | `stacks/ts-pnpm/**`, `scripts/embedded-source.ts`, `src/commands/{init,harness-files,doctor}.ts`, `docs/spec/{layout,lifecycle,config}.md`. S7 |
| Prettier 와 `rulesHash` 정규화 호환성 | Prettier 재정렬이 `rulesHash` 를 유지하는지 테스트하고, 흡수 못 하는 변화가 있으면 `docs/policies/**`·`docs/draft-policies/**` 를 제외 | `test/stacks/prettier-rules-hash.test.ts` 로 번호 목록·줄 끝 공백·연속 빈 줄·줄 전체 주석은 해시가 유지되나 `## 규칙` 절 GFM 표 열 패딩 정렬은 `rulesHash` 가 달라짐을 실증. `stacks/ts-pnpm/.prettierignore` 에 `/docs/policies`, `/docs/draft-policies`, `/docs/changes`, `*.md` 와 어댑터·하네스 경로(`/tooling/doc-harness`, `/.agents/skills`, `/.claude`, `/.codex`, `/.gemini`)를 제외로 고정하고 `docs/spec/config.md` 에 루트 실행 전제(`pnpm format`/`format:check`)를 명세. `init --stack ts-pnpm` 이 생성하는 비제외 파일 전부의 `prettier.check` 통과를 잠금 | `stacks/ts-pnpm/.prettierignore`, `docs/spec/config.md`, `test/stacks/prettier-rules-hash.test.ts`. S7 |
| `config.json` `checks` (`fast` 분리) 및 `protectedPaths` | `init --stack ts-pnpm` 이 도구 스크립트와 `ts-missing-term` 을 `config.checks` 와 `protectedPaths` 에 등록(`fast` 구분 세부 미정) | `protectedPaths` 8개(`package.json`, `tsconfig.json`, `eslint.config.ts`, `.prettierrc.json`, `.prettierignore`, `knip.json`, `vitest.config.ts`, `.dependency-cruiser.cjs`)와 `checks` 8개를 `fast: true` 4개(`typecheck`, `lint`, `deps`, `glossary`)와 `fast: false` 4개(`format`, `knip`, `type-coverage`, `test`)로 분리 확정 | `src/commands/harness-files.ts`, `docs/spec/config.md`. S7 |
| `dh stack ts-pnpm glossary` 및 `dh stack ts-pnpm selftest` | `ts-missing-term` 검사 및 임시 복사본에서 금지 패턴 5종 자가 검증(세부 범위·격리 방식은 S7 에 맡김) | `glossary` (`src/stacks/ts-pnpm/glossary.ts`)는 문자열·중첩 템플릿·정규식 리터럴·주석을 구분하는 상태 머신 토크나이저와 토큰 기반 파서로 최상위 `export [declare] type`, `export [default] [declare] interface`, 로컬 선언 후 `from` 없는 `export [type] { [type] <로컬> [as <공개>] }` 를 추출(`node_modules/` 모든 깊이·`dist/`·`coverage/` 명시적 제외, `config-invalid` 차단). `selftest` (`src/stacks/ts-pnpm/selftest.ts`)는 `TMPDIR` 저장소 내부 재귀 복사 차단·모든 깊이 `node_modules` 제외·`SIGINT`/`SIGTERM` 정리 후 임시 복사본에서 기준선 3종 통과와 금지 패턴 5종의 기대 규칙 ID/시그니처 실패(기준선 실패 시 변이 즉시 `FAIL`)를 검증 | `src/commands/stack.ts`, `src/stacks/ts-pnpm/{glossary,selftest}.ts`, `docs/spec/{layout,config,rules}.md`, `test/stacks/ts-pnpm-{glossary,selftest,lifecycle}.test.ts`. S7 |
| 오프라인 단위 테스트 경계 및 S6 실도구 e2e 편입 | S7 완료 기준에 `pnpm install` 뒤 `dh check` 0 및 금지 패턴 5종 실도구 실패 검증 포함 | 단위 테스트(`pnpm test`)는 네트워크 없는 오프라인 실행 경계를 유지하므로 `test/stacks/ts-pnpm-lifecycle.test.ts` 는 `glossary` 단독 `checks` 로 전체 수명 주기를 검증하고, `test/stacks/ts-pnpm-selftest.test.ts` 는 `devDependencies` 의 실제 `eslint`·`typescript` API 로 5종 표본 실효성을 검증한다. `pnpm install` 기반 전체 `dh check` 및 `dh stack ts-pnpm selftest` 5종 실도구 실행은 S7 수동 실측과 함께 S6 `pnpm e2e` 12단계에 정식 편입 | `docs/plan.md` 테스트 계획 3-12, `test/stacks/ts-pnpm-{lifecycle,selftest}.test.ts`. S7, S6 |

### S7 1차 리뷰 반영 (2026-12-12)

1차 리뷰(`doc-harness-harness-s7-2026-12-12.md`) 지적 15건(Major 6, Minor 6, Nit 3)을 모두 반영했다. 동결 파일 2종 `0-diff`, `dh.mjs` 런타임 무의존성, `dh rules` 70줄은 그대로 유지했다.

| 리뷰 항목 | 반영 내용 | 수정 파일 |
| --- | --- | --- |
| Major 1 · Minor 7. `glossary` 주석/리터럴 렉서 오염 및 멀티라인·복수·`export default interface`·로컬 `export type { ... }` 미탐 | 문자열·중첩 `${...}` 템플릿·정규식(문자 클래스·나눗셈 문맥 구분)·주석을 구분하는 경량 상태 머신 토크나이저와 토큰 시퀀스 파서로 교체해 멀티라인 `export\ntype`, 동일 줄 복수 선언, `export [declare] type`, `export [default] [declare] interface`, 로컬 선언 후 `export type { Local as Public }` / `export { type Local }` 추출 및 `from '...'` 재수출 제외를 `docs/spec/rules.md` 와 일치시키고 `ts.createSourceFile` 오라클 대조 테스트 추가 | `src/stacks/ts-pnpm/glossary.ts`, `docs/spec/rules.md`, `test/stacks/ts-pnpm-glossary.test.ts` |
| Major 2 · Major 6. `selftest` `explicit-any` 다중 위반·시그니처 미검증·기준선 실패 마스킹 및 프로브 실효성 테스트 공백 | `explicit-any` 표본을 `@typescript-eslint/no-explicit-any` 단독 위반(`export type SelftestExplicitAny = any;\n`)으로 교체, `baseline:<check>` 실패 시 종속 변이 즉시 `FAIL`(`baseline-failed:<check>`) 및 출력 내 기대 규칙 ID/시그니처 검증(`unexpected-failure(missing:...)`) 추가, `test/stacks/ts-pnpm-selftest.test.ts` 에 실제 `ESLint`·`typescript` API 기반 5종 표본 실효성 및 단일 규칙 `'off'` 통과 테스트 추가 | `src/stacks/ts-pnpm/selftest.ts`, `test/stacks/ts-pnpm-selftest.test.ts` |
| Major 3. `init --stack ts-pnpm` `.github/workflows/check.yml` `pnpm` 활성화 및 의존성 설치 누락 | `stacks/ts-pnpm/.github/workflows/check.yml` 을 추가해 `check`·`gate` 두 job 모두에 `pnpm/action-setup@v4`, `actions/setup-node@v4` (`cache: pnpm`), `pnpm install --frozen-lockfile` 을 구성하고 `doctor`(`checkCiWorkflow`)·Prettier 통과 및 `docs/spec/{config,layout,lifecycle}.md` 계약 반영 | `stacks/ts-pnpm/.github/workflows/check.yml`, `docs/spec/{config,layout,lifecycle}.md`, `test/commands/init.test.ts`, `test/stacks/ts-pnpm-lifecycle.test.ts` |
| Major 4 · Nit 3. `selftest` `TMPDIR` 저장소 내부 재귀 복사·하위 `node_modules` 미제외·시그널 잔류 | `copyProjectToTemp` 에 `realpathSync.native` 및 상위 디렉터리 `dev`/`ino` 경계 검사를 추가해 저장소 내부 `TMPDIR`(대소문자 변형·심볼릭 링크 포함) 거부 및 빈 임시 디렉터리 즉시 정리, `copyTree` 에서 모든 깊이의 `node_modules` 제외, `SIGINT`/`SIGTERM` 수신 시 임시 디렉터리 정리 핸들러 등록 | `src/stacks/ts-pnpm/selftest.ts`, `test/stacks/ts-pnpm-selftest.test.ts` |
| Major 5. `dh stack ts-pnpm glossary` 약화 설정(`config-invalid`, non-null `config`) 미차단 | `src/commands/stack.ts` 조건을 `loaded.config === null \|\| loaded.problems.length > 0` 으로 통일해 `testGlobs: ["**"]` 등 약화 설정을 stderr 출력·`exit 1` 로 거부하고 회귀 테스트 추가 | `src/commands/stack.ts`, `test/stacks/ts-pnpm-glossary.test.ts` |
| Minor 8. `checkTsGlossary` `node_modules/`·`dist/`·`coverage/` 명시적 제외 보강 | `isTsExcludedPath` 에서 `.gitignore` 의존 없이 `node_modules/`(모든 깊이)·`dist/`·`coverage/` 를 직접 제외하고 git 추적 시뮬레이션 테스트 추가 | `src/stacks/ts-pnpm/glossary.ts`, `docs/spec/rules.md`, `test/stacks/ts-pnpm-glossary.test.ts` |
| Minor 9. `docs/spec/` `.prettierignore` 보호·루트 실행 계약 및 `stack ts-pnpm selftest` 입출력 계약 명세 | `docs/spec/config.md` 에 `.prettierignore` 필수 제외 경로·근거·루트 실행 전제와 `dh stack ts-pnpm selftest` 출력 스트림·줄 형식·사전 조건·기준선 3종·표본 5종·충돌(`target-exists:...`) 계약을 추가하고 `docs/spec/layout.md` 에서 링크 | `docs/spec/config.md`, `docs/spec/layout.md` |
| Minor 10. `scripts/embedded-source.ts` `optionalRoots` 정리 및 `docs/spec/layout.md:22` 갱신 | `optionalRoots` 를 `[]` 로 변경해 `stacks/` 누락 시 즉시 `ENOENT` 실패하게 하고 `docs/spec/layout.md:22` 및 `test/embedded.test.ts` 동기화 | `scripts/embedded-source.ts`, `docs/spec/layout.md`, `test/embedded.test.ts` |
| Minor 11. `test/embedded/templates.test.ts` 스택 템플릿 핵심 안전장치 계약 단언 잠금 | `tsconfig.json` `strict` 계열, `eslint.config.ts` 금지 규칙, `package.json` `type-coverage --at-least 100`·스크립트, `vitest.config.ts` 90% 임계값, `knip.json`, `check.yml` `pnpm`/install/job 명령, `.prettierignore` 필수 제외 경로를 단언으로 고정 | `test/embedded/templates.test.ts` |
| Minor 12. `docs/plan.md` 오프라인 단위 테스트 경계 및 S6 실도구 5종 검증 편입 기록 | `docs/plan.md` 테스트 계획 3-12 및 `S7 구현 편차` 에 오프라인 단위 테스트 경계와 S6 `pnpm e2e` 실도구 검증 편입을 명시하고 `S7 1차 리뷰 반영` 표 추가 | `docs/plan.md` |
| Nit 1 · Nit 2. `rules.md:5` 절 목록·`skill-quality.test.ts:476` 라벨·`knip.json` 정리 | `docs/spec/rules.md:5` 에 별도 묶음 `"스택 규칙"` 병기, `skill-quality.test.ts:476` 라벨을 `'missing stack subcommand'` 로 갱신, `stacks/ts-pnpm/knip.json` 의 중복 `ignore` 제거 및 `project` 에 `.tsx`/`.mts`/`.cts` 포함 | `docs/spec/rules.md`, `test/checks/skills/skill-quality.test.ts`, `stacks/ts-pnpm/knip.json` |

### S6 구현 편차 (2026-12-12)

S6 구현에서 확정한 세부 구현과 실행 기록이다. 동결 파일(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)과 `src/rules/ids.ts`(`dh rules` 70줄, `stackRules` 분리)는 `fa61055` 대비 `0-diff` 를 유지했다.

| 항목 | 계획 | 바뀐 점 | 근거, 맡는 단계 |
| --- | --- | --- | --- |
| `dh selftest --on-disk` 실행 구조와 `onDiskExpected` | 번들 층 사례를 임시 git 저장소에 쓰고 실제 번들 프로세스로 `check --fast` 를 실행(병렬성·기준 git 구성·비정상 설정 기대값 세부 미정) | 병렬 워커 풀(`min(max(availableParallelism(), 1), 6)`)을 두고 `baseRegistry` 없는 사례는 0-커밋 공유 임시 저장소를, `baseRegistry` 사례는 전용 git 저장소(`found` 1/2/3개 항목 배치, `missing` `ref-not-found`/`--depth 1` `shallow`)를 생성한다. `base-ref-missing: config.json is unreadable too` 사례는 `docs/spec/config.md` (`config.config === null` 시 `findBaseRegistry` 미실행) 계약에 맞춰 `onDiskExpected` 를 `config-invalid` 단독으로 분리했다. `TMPDIR` 저장소 루트 경계 검사와 `SIGINT`/`SIGTERM` 임시 디렉터리 정리를 적용 | `src/selftest/{on-disk,cases}.ts`, `src/commands/selftest.ts`, `docs/spec/{config,layout}.md`, `test/selftest/on-disk.test.ts`, `test/commands/selftest.test.ts`. S6 |
| 원본 저장소 `e2e` 스크립트·`tsconfig.json`·루트 `lefthook.yml` | S0 편차로 S6 에 넘긴 루트 `e2e` 스크립트 및 `lefthook.yml` 추가 | 루트 `package.json` 에 `"e2e": "pnpm build && node e2e/run.ts"` 추가(`pnpm check` 에는 미포함), `tsconfig.json` `include` 에 `"e2e"` 를 추가해 타입·린트 검증에 편입했다. 루트 `lefthook.yml`(`pre-commit` typecheck/lint/format-check, `pre-push` `pnpm check`)을 추가하되 worktree 공유 `.git/hooks` 오염 방지를 위해 원본 저장소에서는 `lefthook install` 을 실행하지 않는다 | `package.json`, `tsconfig.json`, `lefthook.yml`. S6 |
| 전 과정 `pnpm e2e` (3-1 ~ 3-12) | 테스트 계획 3의 12개 시나리오를 번들 기반으로 자동 실행 | 단독 격리 복사한 `dist/dh.mjs` 로 `init` 후 설치본 `tooling/doc-harness/dh.mjs` 만 호출해 3-1 ~ 3-12 를 모두 실행한다. 3-4 에 S2 오너 결정(`e918`)의 `시행` 정책 `policy decide` 거부를 포함했고, 3-11 에서 제한 `PATH` 미설치 시뮬레이션(`DH_E2E_REQUIRE_LEFTHOOK=0/1`)과 실 `lefthook 2.3.1` 격리 클론·linked worktree 검증을 모두 확인했으며, 3-12 에서 `ts-pnpm` 실도구 `pnpm install`·`dh check`·`gate`·`dh stack ts-pnpm selftest` 8/8 통과를 검증 | `e2e/{run,helpers,steps-lifecycle,steps-env,step-ts-pnpm}.ts`. S6 |
| Codex `0.172.0` 실제 실행 및 `dh-change` 빈 `domains` 예외(안 1) | 테스트 계획 4의 2턴 Codex 헤드리스 실행 및 최대 3회 시도·로그 보관; Claude Code·Gemini CLI 미실행 | 스킬 수정 전 3/3 시도 실패 원인(빈 `domains` 에서 `dh-change` 4단계가 `domain add`·`policy new` 전 정지를 강제해 미결 질문 파일 0개, 1차 `gpt-6.2-sol` 의 셸 편집으로 `after-edit` 미발화)을 `e2e/agent-runs/codex-2026-12-12/pre-fix-attempts/` 에 기록했다. `skills/dh-change/SKILL.md` 와 프로젝트 템플릿 3곳(`templates/project/docs/{policies/README,glossary/README,engineering/workflow}.md`)에 예외 범위를 `docs/policies/registry.json` 의 `domains` 가 비어 있는(`{}`) 초기 상태의 새 정책 요청으로 엄격히 한정하고(기등록 영역 1개 이상이면 기존 계약대로 확인 후 `domain add`), 4~9단계(본문 5절·`questions/<name>.md`·`check --fast`) 완료 후 정지하며, 다른 영역 선택 시 실제 복구 절차(`policy drop` 후 `retired`·`dropped` 기록 잔존 + 보호 경로 `registry.json`·`docs/glossary/<folder>.md` 정리에 사람 개입/`DH_ALLOW_PROTECTED=1` 요청)를 명시했다. 최신 번들로 `gpt-5.6-terra` 1차 재실측에서 `(a)~(f)` 전 항목 합격(`GREET-001` `rulesHash` `sha256:89c74e09...`, `DH_HOOK_LOG` 14줄: `guard` 6, `after-edit` 6, `stop` 2 모두 `allow`) 및 개인 홈 절대 경로·민감 토큰 0건 위생 처리를 완료했다. Claude Code(`2026-12-11` 오너 결정 `item 53` `e1991`)·Gemini CLI(`2026-12-06` 오너 결정 3 `item 45` `e760`)는 미실행 결정과 문서 기반 검증 범위를 유지 | `e2e/agent-run.md`, `e2e/agent-runs/codex-2026-12-12/`, `skills/dh-change/SKILL.md`, `templates/project/docs/{policies/README,glossary/README,engineering/workflow}.md`. S6 |
| `README.md` 9개 필수 절 및 문서 링크·위생 자동 검증 | 테스트 계획 6의 필수 9개 절 작성 및 저장소 문서 링크 무결성 확인 | `README.md` 에 필수 9개 절(무엇인가, 요구 사항, 빌드와 `init`, 설치 뒤 할 일, 에이전트별 신뢰 절차, 명령 목록, 작업 흐름과 PR 리뷰 시점, 하네스 버전 올리기, 한계와 미검증 항목)을 작성하고, `test/docs/readme-and-links.test.ts` 를 추가해 9개 절 필수 내용, `checkDocLinks` 기반 저장소 전체 Markdown 문서의 `broken-link`·`broken-anchor` 0건, `README.md`·`docs/**`·`e2e/agent-run.md`·`e2e/agent-runs/**` 전체의 개인 홈 절대 경로 노출 0건을 자동 검증한다 | `README.md`, `test/docs/readme-and-links.test.ts`. S6 |

### S6 1차 리뷰 반영 (2026-12-12)

1차 리뷰(`doc-harness-harness-s6-2026-12-12.md`) 지적 16건(Major 4, Minor 9, Nit 3)을 전수 반영했다. 동결 파일 2종(`src/checks/lifecycle/rules-hash.ts`, `src/checks/markdown.ts`)과 `src/rules/ids.ts`(`dh rules` 70줄, `stackRules` 분리)는 `fa61055` 대비 `0-diff` 를 유지했다.

| 리뷰 항목 | 반영 내용 | 수정 파일 |
| --- | --- | --- |
| Major 1 · Minor 5. `dh-change` 빈 `domains` 예외 범위·중단 순서·불가능한 자가 정리 문구 및 템플릿/계획 불일치 (안 1) | 예외 조건을 `docs/policies/registry.json` 의 `domains` 가 비어 있는(`{}`) 초기 상태의 새 정책 요청으로 엄격히 한정하고(기등록 영역 1개 이상이면 사람 확인 후 `domain add`), 4단계 즉시 정지 대신 5~9단계(본문 5절·`questions/<name>.md`·`check --fast`) 완료 후 정지하도록 순서를 정리. 불가능한 자가 정리 문구를 제거하고 `policy drop`(`retired`·`dropped` 잔존) + 보호 경로(`registry.json`·`docs/glossary/<folder>.md`) 정리에 사람 직접 수정 또는 `DH_ALLOW_PROTECTED=1` 요청 절차를 명시해 `SKILL.md` (`:3`, 4·9단계, CLI 목록, 멈춤 조건), 프로젝트 템플릿 3곳, `docs/plan.md` 를 일관 동기화하고 최신 번들로 Codex `0.172.0` 2턴 재실측 `(a)~(f)` 통과 확인 및 로그 갱신 | `skills/dh-change/SKILL.md`, `templates/project/docs/{policies/README,glossary/README,engineering/workflow}.md`, `e2e/agent-runs/codex-2026-12-12/`, `docs/plan.md` |
| Major 2. `on-disk.ts` 병렬 워커 예외 시 생존 워커의 `tempDir` 재생성·누수 | 공유 `aborted` 플래그로 예외 발생 시 즉시 루프를 중단하고 `finally` 에서 `cleanup()` 전 `await Promise.allSettled(workers)` 로 모든 워커 종료를 대기. 동시성 ≥ 2 예외 주입 시 `dh-selftest-on-disk-*` 잔여 0개 단위 테스트 추가 | `src/selftest/on-disk.ts`, `test/selftest/on-disk.test.ts` |
| Major 3. `on-disk.ts` `ChildProcess` 미추적·타임아웃/버퍼 상한 부재·`onSignal` 무보호 `rmSync` | `createDefaultOnDiskRunner` 에 활성 `ChildProcess` 추적(`activeChildren`), 사례당 타임아웃(기본 60초) 및 출력 크기 상한(기본 2 MiB)을 추가해 `aborted`·`SIGINT`/`SIGTERM`·한도 초과 시 즉시 `SIGKILL` 종료하고 `cleanup()` 의 `rmSync` 를 `try/catch` 로 보호. 타임아웃·출력 상한·동시 예외 시 활성 자식 종료 단위 테스트 추가 | `src/selftest/on-disk.ts`, `test/selftest/on-disk.test.ts` |
| Major 4. `e2e` 3-11 linked worktree 위반 `git push`(`pre-push`) 차단 미검증 | `worktreeDir` 에서 위반 `git commit` 실패 직후 `git commit --no-verify` → `git push origin wt-test` 의 비0 종료 및 `broken-link` 차단을 단언하고 `git reset --hard HEAD~1`·`git clean -fd` 후 정상 커밋·푸시 검증으로 보강 | `e2e/steps-env.ts` |
| Minor 6. `README.md:51` 미구현 `병렬 키 충돌` 항목 기재 | `pnpm e2e` 3-1~3-12 설명에서 `병렬 키 충돌·` 문구를 제거해 실제 검증 범위와 일치 | `README.md` |
| Minor 7. `docs/plan.md:1344`·`codex-s5-skills-2026-12-12/README.md:42-43` 오너 결정 ID 뒤바뀜 | 두 파일 모두 `Claude Code: e1991`(`2026-12-11` `item 53`), `Gemini CLI: e760`(`2026-12-06` 결정 3 `item 45`)로 정정 | `docs/plan.md`, `e2e/agent-runs/codex-s5-skills-2026-12-12/README.md` |
| Minor 8. `docs/plan.md:4,9,68` 개인 절대 경로 잔존 및 위생 테스트 범위 협소 | `docs/plan.md:4,9,68` 경로 3건을 비식별 표기(`<HOME>`, `<PROJECTS_DIR>`, `<WORKTREE>`)로 치환하고 `test/docs/readme-and-links.test.ts` 검사 대상을 `README.md`, `docs/**`, `e2e/agent-run.md`, `e2e/agent-runs/**` 전체와 `/\/(?:Users\|home)\//` 로 확장 | `docs/plan.md`, `test/docs/readme-and-links.test.ts` |
| Minor 9. `on-disk.ts` `SKIP_STDERR_LINE` 조건 과도 허용 | `baseRegistry` 미지정 또는 `kind === 'none'` 일 때만 `no-commits` 건너뜀 줄을 허용하고 `found`/`missing` 및 그 외 건너뜀 경고는 `unexpected-stderr` 로 실패 처리. 단위 테스트 보강 | `src/selftest/on-disk.ts`, `test/selftest/on-disk.test.ts` |
| Minor 10. `e2e` 3-5 대체 미참조 닫기 거부 및 타 시행 정책 재해시 미검증 | `change retire --superseded-by` 직후 `GREET-003` 참조 부착 전 `change close` 의 `exit 1` 및 거부 사유(`시행 상태가 되지 못했다`)를 단언하고, `policy:GREET-001` 을 `## 규칙` 에 참조하는 다른 시행 정책(`UI-001`)의 참조 치환·`rulesHash` 재계산·`check --fast` 통과를 검증 | `e2e/steps-lifecycle.ts` |
| Minor 11. `e2e` 3-3·3-4 거부 호출 `stderr` 사유 미검증 | 미결 질문 잔존 `policy approve`(`미결 질문이 남아 있다`), AI 결정자 `policy decide`(`AI 에이전트`), 시행 정책 `policy decide`(`시행 정책 "GREET-001" 에는 policy decide 를 쓸 수 없다`) 세 거부 모두 `assertContains` 로 `stderr` 사유 단언 추가 | `e2e/steps-lifecycle.ts` |
| Minor 12. `e2e` 3-6 10종 위반 `expectedFile` 누락 및 6번 `승인` 정책 미검증 | 10종 위반 `assertRule` 전부에 기대 파일 경로를 명시하고, 6번 `policy-body-changed` 에서 `승인` 상태 정책(`docs/draft-policies/greeting/approved-check.md`)과 `시행` 상태 정책(`docs/policies/greeting/format-v2.md`)을 모두 검증 | `e2e/steps-lifecycle.ts` |
| Minor 13. `e2e/helpers.ts` `createE2eContext()` 초기화 실패 시 임시 디렉터리 누수 | `mkdtempSync` 직후 초기화를 `try ... catch` 로 감싸 예외 시 `cleanupTempRoot(rawTempRoot)` 호출 후 재전파 | `e2e/helpers.ts` |
| Nit 1~3. `coverage:<id>` 관측 병행, `isFile()` 확인, `path.delimiter` | `on-disk.ts` `coverage:<id>` 에 선언+실행 관측 병행 검증 및 주석 명시, `e2e/steps-env.ts` `findExecutableOnPath` 에 `statSync(candidate).isFile()` 추가, `e2e/helpers.ts` `PATH` 조립에 `node:path` `delimiter` 사용 | `src/selftest/on-disk.ts`, `test/selftest/on-disk.test.ts`, `e2e/steps-env.ts`, `e2e/helpers.ts` |
