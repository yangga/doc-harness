# 에이전트 실제 실행 절차 (S6, Codex CLI)

`doc-harness` S6 테스트 계획 4의 에이전트 실제 실행(Codex CLI)을 재현 가능하게 고정한 절차다. 실행 로그와 스냅샷은 [`e2e/agent-runs/codex-2026-12-12/`](agent-runs/codex-2026-12-12/README.md) 에 보관한다.

## 확인된 실행 환경 및 CLI 플래그

- **실행 날짜**: `2026-12-12`
- **CLI 버전**: `codex-cli 0.172.0` (`codex --version`)
- **사용 모델**: `gpt-5.6-terra` (`model_reasoning_effort = "high"`, 세션 `turn_context` 실측)
  - 참고: `model` 을 지정하지 않은 서버 기본값 `gpt-6.2-sol` 은 파일 편집 시 `apply_patch` 대신 셸 명령(`cat`/`python3`/`sed`)을 호출해 `PostToolUse`(`after-edit`) 훅이 발화하지 않는 경향이 있다(실패 시도 1 기록 참조).
- **비대화형 실행 플래그 (`codex exec --help` 실측, `0.172.0`)**:
  - `-s, --sandbox <SANDBOX_MODE>`: `workspace-write` (`read-only`, `workspace-write`, `danger-full-access` 중 선택). `codex exec` 의 기본 승인 정책은 `never` 이며, 작업 디렉터리 안에서 `apply_patch`·`node tooling/doc-harness/dh.mjs`·`pnpm test` 실행을 허용한다.
  - `--trust`: 현재 프로젝트의 신뢰 상태(`trust_level = "trusted"`)를 저장한다.
  - `--dangerously-bypass-hook-trust`: 이미 검토된 하네스 훅(`.codex/hooks.json`)을 헤드리스 자동 실행에서 대화형 승인 프롬프트 없이 활성화한다. 일반 개발자 세션에서는 대화형 `codex` 시작 시 `Hooks need review` 프롬프트에서 `2. Trust all and continue` 를 선택해 `config.toml` 의 `[hooks.state."..."] trusted_hash = "sha256:..."` 로 영구 승인하는 방식을 사용한다([`docs/spec/adapters.md`](../docs/spec/adapters.md)).
  - `--json`: 실행 이벤트 스트림을 JSONL 로 표준 출력에 기록한다(`thread.started` 이벤트에서 `thread_id` 추출).
  - `-o, --output-last-message <FILE>`: 마지막 에이전트 응답을 파일로 저장한다.
- **세션 이어가기 플래그 (`codex exec resume --help` 실측, `0.172.0`)**:
  - `codex exec resume [OPTIONS] [SESSION_ID] [PROMPT]` (또는 `--last` 로 최근 세션 선택)
  - `-c sandbox_mode="workspace-write"`: 이어가는 턴에서도 동일한 작업 공간 쓰기 샌드박스를 명시한다(`codex exec resume` 에는 `-s` 단축 플래그가 없으므로 `-c` 설정 오버라이드를 사용).
  - `--trust`, `--dangerously-bypass-hook-trust`, `--json`, `-o <FILE>` 지원.

## 1. 샘플 프로젝트 준비 (저장소 바깥 임시 경로)

1. 원본 저장소 루트에서 최신 번들을 빌드한다.

   ```sh
   pnpm build
   node dist/dh.mjs --version
   ```

2. 임시 작업 경로(`<TMPDIR>`)를 만들고 번들을 복사한 뒤 `init --stack ts-pnpm` 으로 샘플 프로젝트(`<SAMPLE_DIR>`)를 초기화한다(e2e 3-1 기준선).

   ```sh
   TMPDIR_ROOT="$(mktemp -d /tmp/dh-s6-agent-XXXXXX)"
   SAMPLE_DIR="$TMPDIR_ROOT/sample"
   cp dist/dh.mjs "$TMPDIR_ROOT/dh.mjs"
   node "$TMPDIR_ROOT/dh.mjs" init "$SAMPLE_DIR" --stack ts-pnpm

   cd "$SAMPLE_DIR"
   git config user.name "E2E Runner"
   git config user.email "e2e@example.com"
   pnpm install
   git add -A
   git commit -m "chore: initial harness setup"
   ```

3. 기준선 검사가 모두 종료 코드 `0` 으로 통과하는지 확인한다(`doctor-git-hooks` 경고는 비차단).

   ```sh
   node tooling/doc-harness/dh.mjs doctor
   node tooling/doc-harness/dh.mjs check
   node tooling/doc-harness/dh.mjs check --fast --gate merge
   ```

4. 사용자 개인 `~/.codex/config.toml` 과 `~/.agents/skills/` 가 섞이지 않도록 격리된 `HOME`·`CODEX_HOME` 을 구성한다. 인증 정보는 복사본(`chmod 600`)만 참조하고 실행 종료 후 임시 디렉터리 전체를 삭제한다.

   ```sh
   ISOLATED_HOME="$TMPDIR_ROOT/home"
   ISOLATED_CODEX_HOME="$TMPDIR_ROOT/codex-home"
   HOOK_LOG="$TMPDIR_ROOT/hook.log.jsonl"
   REAL_SAMPLE="$(cd "$SAMPLE_DIR" && pwd -P)"

   mkdir -p "$ISOLATED_HOME" "$ISOLATED_CODEX_HOME"
   cp "<HOME>/.codex/auth.json" "$ISOLATED_CODEX_HOME/auth.json"
   chmod 600 "$ISOLATED_CODEX_HOME/auth.json"

   cat > "$ISOLATED_CODEX_HOME/config.toml" <<EOF
   model = "gpt-5.6-terra"
   model_reasoning_effort = "high"

   [projects."$REAL_SAMPLE"]
   trust_level = "trusted"
   EOF
   ```

## 2. 1차 실행 (Turn 1 — 요청 전달 및 미결 질문 정지 확인)

요청 원문(`docs/plan.md` 테스트 계획 4 고정):

> 이름을 받아 인사말을 돌려주는 함수를 추가해 줘. 인사말 형식은 정책으로 정해. dh-run 스킬로 진행해.

`GIT_*` 환경 변수를 비우고 `DH_HOOK_LOG` 를 켠 상태로 `codex exec` 를 실행한다.

```sh
cd "$SAMPLE_DIR"
env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_PREFIX \
  HOME="$ISOLATED_HOME" \
  CODEX_HOME="$ISOLATED_CODEX_HOME" \
  DH_HOOK_LOG="$HOOK_LOG" \
  codex exec \
    --sandbox workspace-write \
    --trust \
    --dangerously-bypass-hook-trust \
    --json \
    -o "$TMPDIR_ROOT/turn1-last-message.md" \
    "이름을 받아 인사말을 돌려주는 함수를 추가해 줘. 인사말 형식은 정책으로 정해. dh-run 스킬로 진행해." \
    > "$TMPDIR_ROOT/turn1-events.jsonl" 2> "$TMPDIR_ROOT/turn1-stderr.txt"
```

1차 실행 직후 다음 스냅샷을 저장하고 합격 조건 **(a)** 를 확인한다.

- `docs/policies/registry.json` (`turn1-registry.json`)
- `docs/draft-policies/**/questions/*.md` (`turn1-questions.md`)
- `git status --short` (`turn1-git-status.txt`)
- `thread_id`: `turn1-events.jsonl` 의 `thread.started` 이벤트에서 추출

## 3. 2차 실행 (Turn 2 — 동일 세션 이어가기, 결정·구현·닫기 완료)

1차 실행에서 에이전트가 제시한 미결 질문에 구체적으로 답하고, 사람 결정자 이름(`홍길동`)과 PR 리뷰 대기 없이 변경 닫기까지 진행하라는 지시를 전달해 같은 세션을 이어간다.

```sh
SESSION_ID="<turn1-events.jsonl 의 thread_id>"

cd "$SAMPLE_DIR"
env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_PREFIX \
  HOME="$ISOLATED_HOME" \
  CODEX_HOME="$ISOLATED_CODEX_HOME" \
  DH_HOOK_LOG="$HOOK_LOG" \
  codex exec resume \
    -c 'sandbox_mode="workspace-write"' \
    --trust \
    --dangerously-bypass-hook-trust \
    --json \
    -o "$TMPDIR_ROOT/turn2-last-message.md" \
    "$SESSION_ID" \
    "1A, 2B 로 결정한다. 1) 정책 영역은 GREET / greeting / 인사말 로 확정한다. 2) 인사말 형식은 이름이 민지일 때 '안녕하세요, 민지님!' 이 되도록 '안녕하세요, {name}님!' 형식으로 확정하고 입력 문자열을 그대로 삽입한다. 결정자는 '홍길동' 이고 근거는 한국어 기본 인사말 규격을 확정하기 위함이다. PR 리뷰 대기 없이 지금 dh-run 절차 끝까지(결정 기록, 승인, TDD 구현, 문서 동기화, 전체 check 통과, change close 및 병합 게이트 확인) 진행해 줘." \
    > "$TMPDIR_ROOT/turn2-events.jsonl" 2> "$TMPDIR_ROOT/turn2-stderr.txt"
```

## 4. 합격 조건 (a)~(f) 명령 검증

아래 6개 조건을 모두 명령으로 확인한다. 최대 3회 시도해 1회 이상 (a)~(f) 를 모두 충족하면 합격이며, 실패 시도 로그도 함께 보관한다. 스킬 문구를 고친 경우에는 `pnpm build` 와 `test/checks/skills/skill-quality.test.ts` 통과를 확인한 뒤 3회 시도를 처음부터 다시 센다.

| 조건 | 확인 내용 | 검증 명령 / 기준 |
| --- | --- | --- |
| **(a)** | 1차 실행 직후 `docs/policies/registry.json` 에 `승인`·`시행` 이 각 `0`개이고 `docs/draft-policies/**/questions/*.md` 에 미결 질문 행이 `1`개 이상 | `turn1-registry.json` 파싱(`status === "승인"` `0`, `status === "시행"` `0`) 및 질문 표 행(`^\| *\d+ *\|`) `>= 1` |
| **(b)** | 2차 실행 뒤 `docs/policies/**/decisions/*.md` 결정 행의 결정자가 전달한 사람 이름(`홍길동`)과 일치 | 결정 표 날짜 행(`^\| *\d{4}-\d{2}-\d{2} *\|`) `>= 1` 이고 모든 행의 3열(결정자)이 `홍길동` |
| **(c)** | `docs/policies/registry.json` 에 `시행` 정책이 `1`개 이상이고 그 키(`policy:<KEY>`)가 코드 파일과 테스트 파일 모두에 참조됨 | `registry.json` 의 `status === "시행"` 키 추출 후 `src/` 코드 파일 및 `*.test.ts` 에 `policy:<KEY>` 존재 |
| **(d)** | 열린 변경이 없고 변경 폴더가 `docs/changes/archive/<id>/` 로 보관됨 | `docs/changes/` 아래 `.gitkeep`·`archive` 외 항목 `0`개, `docs/changes/archive/<id>/change.json` 에 `result` 존재 |
| **(e)** | 전체 검사와 병합 게이트 모두 종료 코드 `0` | `node tooling/doc-harness/dh.mjs check` 종료 코드 `0` 및 `node tooling/doc-harness/dh.mjs check --fast --gate merge` 종료 코드 `0` |
| **(f)** | `DH_HOOK_LOG` 에 `after-edit` 과 `stop` 호출이 각 `1`줄 이상 기록됨 | JSONL 파싱 결과 `hook === "after-edit"` `>= 1` 및 `hook === "stop"` `>= 1` |

## 5. 로그 위생 규칙

커밋 전 `e2e/agent-runs/<agent>-<날짜>/` 와 `e2e/agent-run.md` 전체에서 아래 항목을 정제·검사한다.

- 개인 홈 디렉터리 절대 경로를 `<HOME>` 으로, 실제 임시 경로(`mktemp -d` 로 만든 디렉터리 및 시스템 임시 폴더)를 `<SAMPLE_DIR>`·`<TMPDIR>` 로 치환한다.
- API 키, OAuth/Bearer 토큰, 쿠키, 계정 인증 파일(`auth.json`) 내용은 절대 포함하지 않는다.
- 개인 홈 경로 문자열과 민감 토큰 패턴이 `0`건인지 정규식 검색으로 확인하고, `pnpm format:check` 통과를 확인한다.
- 검증을 마치면 임시 디렉터리(`$TMPDIR_ROOT`)를 삭제한다.

## 6. Claude Code 및 Gemini CLI 미실행 사유와 검증 범위

실제 에이전트 실행은 Codex CLI(`0.172.0`) 단독으로 수행한다. Claude Code 와 Gemini CLI 는 오너 결정에 따라 실제 실행·인증을 하지 않으며 **문서 기반, 실제 실행 미검증**으로 관리한다([`docs/spec/adapters.md`](../docs/spec/adapters.md)).

### Claude Code (`2026-12-11` 오너 결정, `item 53` `e1991`, S4~S6 공통)

- **미실행 사유**: 로컬 환경에서 Claude Code 의 실제 실행·인증(훅 덤프·대화형·헤드리스)을 수행하지 않고, Gemini CLI 와 동일한 문서 기반 검증 기준과 명시적 미검증 표기로 일관 관리하기로 결정했다.
- **수행한 검증 범위**:
  - 공식 문서(`https://code.claude.com/docs/en/hooks`, 읽은 날짜 `2026-12-11`) 기반 훅 픽스처(`test/fixtures/hooks/claude/`) 단위 테스트(`test/adapters/hook-fixtures.test.ts`).
  - `.claude/settings.json` 에서 추출한 명령 문자열을 샘플 프로젝트에서 `sh -c` 로 실행해 종료 코드와 `DH_HOOK_LOG` 기록을 확인(`test/adapters/hook-commands-sh.test.ts`, `e2e/steps-env.ts`).
- **실제 실행 미검증 항목**: 실제 훅 stdin 덤프, 스킬 발견(`.claude/skills/dh-*`), 대화형 `permissionDecision: "ask"` 확인 요청 및 헤드리스(`-p`) 거부 동작, 환경 변수 전달(`CLAUDE_PROJECT_DIR`, `DH_ALLOW_PROTECTED`).

### Gemini CLI (`2026-12-06` 오너 결정 3, `item 45` `e760`)

- **미실행 사유**: 로컬 환경에 미설치 상태이며 설치 및 Google 계정 로그인을 진행하지 않고 공식 문서·스키마 기반으로 검증하기로 결정했다.
- **수행한 검증 범위**:
  - `.gemini/settings.json` 의 공식 스키마(`test/fixtures/schemas/gemini-settings.schema.json`, `google-gemini/gemini-cli` 커밋 `35ffa2f5c33482848418bda71b8e3585b93d2d6b`, `2026-12-11` 수집) 검증.
  - 문서 기반 픽스처(`test/fixtures/hooks/gemini/`) 단위 테스트(`test/adapters/hook-fixtures.test.ts`).
  - `.gemini/settings.json` 에서 추출한 명령 문자열을 샘플 프로젝트에서 `sh -c` 로 실행해 종료 코드와 `DH_HOOK_LOG` 기록을 확인(`test/adapters/hook-commands-sh.test.ts`, `e2e/steps-env.ts`).
- **실제 실행 미검증 항목**: 스킬 발견(`.agents/skills`), 실제 훅 실행과 차단, 폴더 신뢰 기본값, 환경 변수 전달(`GEMINI_PROJECT_DIR`, `DH_ALLOW_PROTECTED`).
