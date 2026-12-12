# 계약: 에이전트 어댑터와 훅

`init` 이 세 에이전트(Claude Code, Codex CLI, Gemini CLI)용으로 쓰는 파일과 그 필수 내용, `dh hook` 의 입출력. 어댑터 코드는 `src/adapters/{claude,codex,gemini}.ts` 한 곳에 모은다. 관련 문서: [layout.md](layout.md), [config.md](config.md), [rules.md](rules.md). 근거는 [계획의 현재 상태](../plan.md#현재-상태)의 에이전트 CLI 표와 [D2, D10, D11](../plan.md#주요-결정)이다.

확인 수준(2026-12-11 갱신):

- Codex CLI `0.172.0`: 2026-12-11 실제 실행으로 훅 stdin 덤프(`test/fixtures/hooks/codex/`), 환경 변수 전달(`DH_ALLOW_PROTECTED=1`), 훅 신뢰 해시 범위, 미신뢰 프로젝트 `.agents/skills` 동작, 헤드리스 스킬 목록 확인(`codex debug prompt-input`), 대화형 훅 신뢰 승인 및 `AGENTS.md` 편집 거부(`e2e/agent-runs/codex-s4-guard-2026-12-11/`)를 확인했다.
- Claude Code `2.1.337`: 2026-12-11 오너 결정(item 53, S4~S6 공통)에 따라 실제 실행·인증(덤프·대화형·헤드리스)은 하지 않는다. 공식 문서(`https://code.claude.com/docs/en/hooks`, 읽은 날짜 `2026-12-11`) 기반 픽스처(`test/fixtures/hooks/claude/`), 단위 테스트, `sh -c` 명령 실행 검증만 수행했고 **문서 기반, 실제 실행 미검증**이다.
- Gemini CLI: 이 컴퓨터에 없다(오너 결정 3). 공식 문서·`schemas/settings.schema.json`(커밋 `35ffa2f5c33482848418bda71b8e3585b93d2d6b`, 2026-12-11 수집) 검증, 문서 기반 픽스처(`test/fixtures/hooks/gemini/`), `sh -c` 검증만 수행했고 **문서 기반, 실제 실행 미검증**이다.

## 에이전트별 파일

세 어댑터를 항상 모두 설치한다. 규칙의 원본은 `AGENTS.md` 와 `.agents/skills/` 이고 어댑터는 그것을 에이전트에게 읽히는 얇은 층이다. 최종 강제는 lefthook 과 CI 의 `dh check` 가 한다.

| 에이전트 | 상시 지시 | 스킬 | 훅 설정 |
| --- | --- | --- | --- |
| Claude Code | `CLAUDE.md` | `.claude/skills/dh-*` → `../../.agents/skills/dh-*` | `.claude/settings.json` |
| Codex CLI | `AGENTS.md` 를 직접 읽음(합계 32 KiB 한도) | `.agents/skills/` 를 직접 읽음 | `.codex/hooks.json` |
| Gemini CLI | `AGENTS.md`(`.gemini/settings.json` 의 `context.fileName` 으로 지정) | `.agents/skills/` 를 직접 읽음 | `.gemini/settings.json` 의 `hooks` |

### 필수 내용 (`doctor-adapter-missing`)

프로젝트가 다른 설정을 더해도 된다. `doctor` 는 아래 항목이 있는지만 본다.

| 파일 | 필수 내용 |
| --- | --- |
| `AGENTS.md` | 필수 절 `## 늘 지킬 것`, `## 문서 지도` 와 고정 지도 링크 5개(`docs/policies/README.md`, `docs/glossary/README.md`, `docs/engineering/workflow.md`, `docs/engineering/harness.md`, `docs/README.md`). 32 KiB 이하(`doctor-agents-size`) |
| `CLAUDE.md` | 앞머리 평문 배치 규칙(2026-12-12 오너 결정 item 53 `e2105`): 파일 첫 줄부터 `@AGENTS.md` 줄과 Claude 전용 한 줄 `사람에게 물을 때는 AskUserQuestion 을 쓴다.` 두 필수 줄이 모두 나올 때까지 빈 줄(`/^[ \t]*$/`), 두 필수 줄(앞 공백 0칸·뒤 ASCII 공백/탭만 허용, UTF-8 BOM 미제거), 선택적 평문 0열 ATX 제목(`/^#{1,6}[ \t]+[^\x00-\x1f\x7f<>`~[\]|\\]+$/`)만 허용하며, 필수 줄 직후 GFM 표 구분선(`|`·`:` 포함)이나 같은 문단이 닫히기 전 Setext 밑줄(`=`/`-`)이 이어지면 불인정한다. 두 필수 줄이 앞머리에서 모두 확인된 뒤의 나머지 본문(코드 블록·HTML 주석·표·참조 링크·프로젝트 추가 지시 등)은 자유 작성 허용 |
| `.claude/settings.json` | 유효한 단일 키 JSON 객체(중복 키 금지), `disableAllHooks` 는 `false` 또는 미지정(비불리언 거부), 훅 3개(아래 표). 사람마다 다른 설정은 `.claude/settings.local.json` 에 두고 `.gitignore` 블록이 무시한다 |
| `.codex/hooks.json` | 유효한 단일 키 JSON 객체(중복 키 금지), 훅 3개. `matcher` 는 Rust `regex` 호환 정규식이어야 한다(`*`·lookaround·역참조 `\1`~`\9`/`\k`(문자 클래스 내외 공통)·빈 문자 클래스 `[]`/`[^]`·문자 클래스 내 비이스케이프 `[`/단축 범위(`[\d-z]`·`[a-\d]`)/`\b`/`\B`/`\A`/`\z`/`\Z`·Rust 비호환 이스케이프(`\0`/`\c`/`\Q`/`\E`/`\q`/`\Z`/비정상 `\u`/`\x`/`\p`/JS Annex B 임의 문자 이스케이프)·비정규 `{n,m}` 수량자(`a{,2}`·`{3,1}` 등)·구문 오류 거부) |
| `.gemini/settings.json` | 유효한 단일 키 JSON 객체(중복 키 금지), `context.fileName` 이 `"AGENTS.md"` 또는 `"AGENTS.md"` 를 포함한 문자열 배열, `hooksConfig` 는 객체 또는 미지정(비객체 거부), `hooksConfig.enabled` 는 `true` 또는 미지정(비불리언 거부), `hooksConfig.disabled` 는 문자열 배열 또는 미지정(비배열·비문자열 원소 거부, 필수 훅 이름·명령 미포함), 훅 3개 |

- JSON 훅 설정 공통 검증: 모든 깊이의 중복 키를 거부한다. 각 필수 훅 항목은 `type: "command"`, 정확한 `command`, `async !== true`, `timeout` 미지정 또는 양의 정수여야 한다. 편집 훅(`guard`·`after-edit`)의 `matcher` 는 구문 오류가 없는 정규식(복수 그룹 합집합·Claude/Gemini `*`·Gemini `/pattern/` 허용)으로 필수 도구 전부를 덮어야 하며, `Stop`/`AfterAgent` 는 `matcher` 미지정 또는 전체 매치(`""`·`".*"`, Claude/Gemini `"*"`, Gemini `"/.*/"`)만 허용한다.

### 스킬 링크 (D11)

- `.claude/skills/dh-*` 는 `../../.agents/skills/dh-*` 를 가리키는 상대 심볼릭 링크로 커밋한다. `init` 때 링크를 못 만드는 환경이면 처음부터 복사본을 만들어 커밋한다.
- `doctor` 는 실제 파일 상태로 판정한다. 통과: 대상이 `../../.agents/skills/<이름>` 인 심볼릭 링크, 또는 내용이 내장본과 같은 디렉터리. 그 밖(없음, 대상이 다른 링크, 내용이 다른 디렉터리, 링크가 풀린 일반 파일)은 `doctor-claude-skill-link` 다.
- `doctor --fix` 는 `init` 과 같은 순서를 따른다. 지금 상태에 따라:

| 상태 | `--fix` |
| --- | --- |
| 없음, 대상이 다른 링크 | 지우고 링크를 만든다. 링크를 만들지 못하면 복사본 |
| 링크가 풀린 일반 파일(`core.symlinks=false` 체크아웃) | 지우고 복사본을 만든다. 이 체크아웃은 링크를 쓸 수 없으므로 링크를 시도하지 않는다 |
| 내용이 다른 디렉터리(복사 형태) | 내장본으로 다시 복사한다. 복사 형태를 유지한다 |

- 그래서 링크가 되는 환경에서 커밋된 링크를 `--fix` 가 디렉터리로 바꾸는 일은 없다.
- `core.symlinks=false` 로 받으면 커밋된 링크가 대상 경로가 적힌 일반 파일이 된다. 복사 환경에서는 git 이 그 경로를 변경으로 보여 주므로 `git update-index --skip-worktree` 를 안내한다(README).
- manifest 에 "링크/복사" 를 적지 않는다(복제본마다 다른 상태).

## 훅

### 명령 문자열

세 훅은 모두 CLI 하위 명령 `dh hook <guard|after-edit|stop> --agent <claude|codex|gemini>` 를 부른다([D2](../plan.md#주요-결정)). 설정 파일의 명령 문자열은 하네스 버전이 바뀌어도 같다.

| 에이전트 | 명령 문자열 |
| --- | --- |
| Claude | `node "$CLAUDE_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook <guard\|after-edit\|stop> --agent claude` |
| Codex | `node "$(git rev-parse --show-toplevel)/tooling/doc-harness/dh.mjs" hook <guard\|after-edit\|stop> --agent codex` |
| Gemini | `node "$GEMINI_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook <guard\|after-edit\|stop> --agent gemini` |

- 환경 변수는 `dh.mjs` 위치를 찾는 데만 쓴다. 저장소 루트는 아래 "저장소 루트" 로 정한다.
- Windows 에서의 훅 명령은 지원하지 않는다(구현도 검증도 하지 않고 문서에 미지원으로 적는다).

### 이벤트와 설정 항목

| 훅 | Claude | Codex | Gemini | 하는 일 |
| --- | --- | --- | --- | --- |
| `guard` | `PreToolUse`, matcher `Edit\|Write\|MultiEdit\|NotebookEdit` | `PreToolUse`, matcher `apply_patch\|Edit\|Write` | `BeforeTool`, matcher `write_file\|replace` | 보호 경로 편집을 막음 |
| `after-edit` | `PostToolUse`, 같은 matcher | `PostToolUse`, 같은 matcher | `AfterTool`, 같은 matcher | 고친 파일을 검사 |
| `stop` | `Stop` | `Stop` | `AfterAgent` | 끝내기 전 `check --fast` |

| 항목 | Claude | Codex | Gemini |
| --- | --- | --- | --- |
| timeout 단위 | 초 | 초 | 밀리초 |
| `guard` timeout | `10` | `10` | `10000` |
| `after-edit` timeout | `30` | `30` | `30000` |
| `stop` timeout | `120` | `120` | `120000` |

- 설정 JSON 의 중첩 모양:
  - Claude (`.claude/settings.json`): `hooks.<PreToolUse|PostToolUse|Stop>[].{ matcher?, hooks: [{ type: "command", command, timeout }] }` (`Stop` 은 `matcher` 생략).
  - Codex (`.codex/hooks.json`): `hooks.<PreToolUse|PostToolUse|Stop>[].{ matcher?, hooks: [{ type: "command", command, timeout }] }` (`Stop` 은 `matcher` 생략).
  - Gemini (`.gemini/settings.json`): `context.fileName: ["AGENTS.md", "GEMINI.md"]`, `hooks.<BeforeTool|AfterTool|AfterAgent>[].{ matcher?, hooks: [{ name: "dh-<guard|after-edit|stop>", type: "command", command, timeout }] }` (`AfterAgent` 는 `matcher` 생략). `test/fixtures/schemas/gemini-settings.schema.json`(커밋 `35ffa2f5c33482848418bda71b8e3585b93d2d6b`, 2026-12-11 수집)으로 검증한다.
- 편집 도구 이름은 에이전트마다 다르다: Claude `Edit`, `Write`, `MultiEdit`, `NotebookEdit`. Codex `apply_patch`, `Edit`, `Write`. Gemini `write_file`, `replace`.

### stdin 입력

stdin 은 JSON 하나다. 사용하는 필드:

| 필드 | 용도 |
| --- | --- |
| `cwd` | 저장소 루트를 정하는 기준. 에이전트가 실제로 있는 위치다 |
| `stop_hook_active` | `stop` 에서 이 값이 참이면 다시 막지 않고 통과시킨다(Stop 반복 방지. Gemini 는 `AfterAgent` 입력의 같은 필드) |
| 도구 이름 | 어떤 편집 도구인지 구분 |
| 편집 대상 경로 | `guard`, `after-edit` 이 대상 파일을 알아내는 데 씀 |

- 에이전트별 입력 필드:
  - Claude (문서 기반, 실제 실행 미검증, `test/fixtures/hooks/claude/`, 공식 문서 `https://code.claude.com/docs/en/hooks`, 읽은 날짜 `2026-12-11`): `tool_name`, `tool_input.file_path`, `NotebookEdit` 의 `tool_input.notebook_path`, `MultiEdit` 의 `tool_input.file_path`(보조 `tool_input.edits[].file_path`).
  - Codex (`codex-cli 0.172.0` 실제 덤프 `test/fixtures/hooks/codex/` 로 2026-12-11 확인): `tool_name`, `apply_patch` 의 `tool_input.command`(`*** Begin Patch` ~ `*** End Patch` 안의 `*** Add File:`, `*** Update File:`, `*** Delete File:`, `*** Move to:` 줄에서 경로를 뽑음; 패치 헤더에서 선행 수평 공백·따옴표 보조 추출 및 `\r\n`/`\n`/`\r` 분할 지원), `Edit`·`Write` 의 `tool_input.file_path`·`tool_input.path`. `Stop` 은 `stop_hook_active`·`last_assistant_message` 를 포함한다.
  - Gemini (문서 기반, 실제 실행 미검증, `test/fixtures/hooks/gemini/`, 읽은 날짜 `2026-12-11`): `tool_name`, `write_file`·`replace` 의 `tool_input.file_path`(보조 `tool_input.path`).
- 빈 입력 또는 JSON 파싱 실패(비객체 포함)는 `guard`·`after-edit`·`stop` 공통으로 통과(`exit 0`, Claude·Codex 빈 `stdout` / Gemini `{}`)시키고 `stderr` 에 알린다. `guard`·`after-edit` 에서 편집 대상 경로 필드가 없으면 통과시키고 `stderr` 에 알린다. `stdin` I/O 읽기 예외는 미처리 내부 오류로 종료 코드 `1` + `stderr` + 빈 `stdout` 으로 끝난다.

### 출력 계약

세 에이전트 모두 같은 규칙을 따르되 `exit 0`(`allow`) 시 `stdout` 만 Gemini 에 맞게 순수 JSON(`{}`)을 낸다.

- `stdout` 은 비었거나 JSON 하나다. 사람이 읽을 글은 `stderr` 로만 낸다.
  - 통과(종료 코드 `0`, `allow`): Claude·Codex 는 빈 `stdout`(Codex `0.172.0` 실측에서 `Stop` 종료 코드 `0` + 빈 `stdout` 허용 확인), Gemini 는 순수 JSON `{}\n` 을 출력한다.
  - 확인 요청(종료 코드 `0`, `ask`, Claude `guard` 보호 경로 또는 미해석 심볼릭 링크): `stdout` 에 단일 줄 JSON(`hookSpecificOutput.permissionDecision: "ask"`)을 출력한다.
  - 차단(종료 코드 `2`) 및 사용법·내부 오류(종료 코드 `1`): 세 에이전트 모두 빈 `stdout` + `stderr` 메시지를 출력한다.
- 종료 코드 0 은 통과, 2 는 차단이다. 차단하는 방법은 종료 코드 2 + stderr 이유, 또는 JSON 이다. 이것은 [layout.md](layout.md#cli-명령)의 공통 종료 코드(1 위반, 2 내부 오류)의 예외다. 에이전트 CLI 가 2 를 차단으로 읽기 때문이다.
- Codex 와 Gemini 의 출력에는 `ask` 가 없다. Codex 는 `ask` 를 훅 실패로 처리하고 도구 호출을 그대로 진행하기 때문이다. Gemini 는 `allow`·`deny` 뿐이다.
- 내부 오류·사용법 오류 처리: 세 에이전트 모두 종료 코드 `2` 를 의도적 차단으로, 그 외 비정상 종료(`1`)를 비차단 오류·경고로 처리한다. 따라서 `dh hook` 내부의 사용법 오류·미처리 예외는 **종료 코드 `1`** + `stderr` 오류 메시지 + 빈 `stdout` 으로 끝난다(내부 오류가 차단을 오발하지 않게 한다). 단, `guard` 에서 심볼릭 링크 64홉 초과 또는 순환 링크로 보호 경로 여부를 안전하게 판별할 수 없는 경우는 내부 오류가 아니라 아래 `guard` 표대로 **의도적 fail-closed 차단**(Codex·Gemini `exit 2`, Claude `ask` JSON)으로 처리한다.
- `DH_HOOK_LOG` 가 있으면 호출마다 그 파일에 JSON Lines 한 줄을 덧붙인다: `{"ts":"<ISO-8601>","hook":"guard|after-edit|stop","agent":"claude|codex|gemini","result":"allow|ask|block|error"}`. e2e 합격 조건이 이 로그에서 `after-edit` 과 `stop` 호출을 센다.

### 저장소 루트

`dh hook` 은 stdin 의 `cwd` 를 어휘 축약 전에 세그먼트 단위 POSIX 심볼릭 링크 해석으로 물리 경로로 푼 뒤, 그 위치에서 `git rev-parse --show-toplevel` 을 실행해 저장소 루트를 정한다(`GIT_` 환경 변수는 지운다). `cwd` 가 없으면 프로세스의 작업 디렉터리를 물리 경로로 해석해 쓴다. 에이전트가 worktree 로 들어가도 따라가게 하려는 것이다. Claude 의 `CLAUDE_PROJECT_DIR` 은 worktree 에 들어가도 처음 체크아웃을 가리키므로 `dh.mjs` 를 찾는 데만 쓴다.

### guard ([D10](../plan.md#주요-결정))

보호 경로의 편집 도구 호출을 다룬다. 보호 경로는 [layout.md](layout.md#보호-경로-d10)와 `config.protectedPaths` 다.

| 상황 | 결과 |
| --- | --- |
| 편집 대상이 보호 경로가 아님 | 통과(종료 코드 0, Claude·Codex 빈 `stdout` / Gemini `{}`) |
| 보호 경로이고 환경 변수 `DH_ALLOW_PROTECTED=1` | 통과(종료 코드 0, Claude·Codex 빈 `stdout` / Gemini `{}`) |
| 보호 경로, Claude | 사람 확인을 요청한다(종료 코드 0, `stdout` 에 `hookSpecificOutput.permissionDecision: "ask"` 를 담은 JSON). 헤드리스(`-p`)에서는 거부로 처리된다 |
| 보호 경로, Codex·Gemini | 거부한다(종료 코드 2 + `stderr` + 빈 `stdout`). 이유에 "사람이 직접 고치거나, `DH_ALLOW_PROTECTED=1` 로 세션을 시작해 달라고 요청하라" 를 담는다 |
| 심볼릭 링크 64홉 초과 또는 순환 링크(대상 경로 또는 `cwd`, `DH_ALLOW_PROTECTED=1` 아님) | 보호 경로 여부를 안전하게 판별할 수 없으므로 fail-closed 차단한다(Codex·Gemini 종료 코드 2 + `stderr` + 빈 `stdout`, Claude `permissionDecision: "ask"` JSON). 다중 경로 입력에서도 조기 중단하지 않고 모든 대상 경로를 끝까지 평가한다 |
| 빈 입력·JSON 파싱 실패·경로 필드 없음 | 통과(종료 코드 0, Claude·Codex 빈 `stdout` / Gemini `{}`), `stderr` 에 알림 (`stdin` I/O 예외는 종료 코드 1) |

- 경로 해석: 상대 경로·`~/`(`HOME`) 확장 경로를 물리 경로로 해석된 `cwd`(`realCwd`) 기준으로 절대화하고, 어휘 축약 전에 세그먼트 단위로 POSIX 심볼릭 링크를 따라간 뒤 `..` 를 풀며, NFC 정규화와 대소문자 무시 비교를 적용한다. POSIX 에서는 `\` 를 구분자로 치환하지 않은 원시 경로 및 원시 `readlink` 타깃으로 심볼릭 링크를 해석하고, Windows 스타일 `\` 경로는 보조 후보로 병행 검사한다. 기준 디렉터리(`realCwd`)의 심볼릭 링크는 상대 경로 64홉 한도에서 차감하지 않는다. 모든 `targetPaths` 에 대해 논리 경로·비추적(`followFinalSymlink=false`) 경로·추적(`followFinalSymlink=true`) 경로 후보를 끝까지 평가하며, 대상 경로 또는 `cwd` 에서 심볼릭 링크 해석이 64홉을 초과하거나 순환 링크에 도달해 실제 대상을 안전하게 판별할 수 없으면(`DH_ALLOW_PROTECTED=1` 이 아닌 한) 비차단 `exit 1` 대신 실제 차단(Codex·Gemini 종료 코드 `2` + `stderr` + 빈 `stdout`, Claude `permissionDecision: "ask"` JSON)으로 fail-closed 처리한다. `config.protectedPaths` 의 선행 `./`·`/` 와 후행 `/` 도 정규화한다.
- 사람 승인 통로는 사람이 에이전트를 시작할 때 `DH_ALLOW_PROTECTED=1` 을 주는 것뿐이다. 훅은 에이전트 CLI 가 띄우는 프로세스라 부모 환경 변수를 그대로 받는다(Codex `0.172.0` 확인, Claude·Gemini 는 오너 결정에 따라 실제 실행 미검증 — 아래 "S4 에서 확인할 것").
- 한계: 가드는 편집 도구만 본다. 셸로 고치는 것은 막지 못한다. 하네스 소유 파일은 `doctor`, registry 와 정책은 `policy-body-changed` 등이, 나머지는 CODEOWNERS 가 본다.

### after-edit

- 경로 해석: `guard` 와 동일한 경로 해석 규칙(물리 `cwd` 기준 절대화, POSIX 원시 `\` 심볼릭 링크 해석 + Windows `\` 보조 후보, `~/` 확장, 64홉 한도, NFC·대소문자 무시 비교)으로 대상 파일을 찾는다.
- 경로별 예외 격리: 다중 대상 경로 중 한 경로에서 심볼릭 링크 64홉 초과 또는 순환 링크가 발생해도 루프를 조기 중단하지 않고 해당 경로의 심볼릭 링크 추적만 건너뛰며 `stderr` 에 알린 뒤 논리 후보와 나머지 유효 경로 검사를 계속 수행한다(`cwd` 자체의 미해석·내부 오류만 종료 코드 `1`).
- 고친 파일이 Markdown 이면 그 파일의 링크 검사(`broken-link`, `broken-anchor`).
- 고친 파일이 registry, 정책 파일, 변경 파일이면 정책·변경 검사.
- 실패하면 종료 코드 2 + `stderr` 에 문제 줄(`파일:줄 규칙ID 메시지`) + 빈 `stdout`. 통과하면 종료 코드 0, Claude·Codex 는 빈 `stdout` / Gemini 는 `{}` 출력.

### stop

- 작업 트리에 변경이 있으면 `check --fast` 를 돌린다. 변경이 없으면 통과한다.
- 실패하면 한 번 막고 문제를 알린다. `stop_hook_active` 가 참이면 통과시킨다.
- `doctor-git-hooks` 경고가 있으면 함께 알린다(경고는 막지 않는다).
- 출력 방식: 실패 시 세 에이전트 모두 종료 코드 `2` + `stderr`(문제 목록 + `doctor-git-hooks` 경고) + 빈 `stdout`. 통과 시 종료 코드 `0` + Claude·Codex 빈 `stdout` / Gemini `{}`(`doctor-git-hooks` 경고가 있으면 `stderr` 에만 출력, 막지 않음).

## 신뢰 조건

| 에이전트 | 조건 |
| --- | --- |
| Claude Code | 없음 |
| Codex CLI | 프로젝트 신뢰 + 훅 정의 해시별 승인. 정의가 바뀌면 다시 승인해야 한다 |
| Gemini CLI | 폴더 신뢰 기능이 켜져 있으면 신뢰 전에는 프로젝트 설정과 스킬을 무시한다 |

훅은 보조다. 신뢰 승인 전에도 lefthook 과 CI 가 같은 `dh check` 로 막는다. README 에 에이전트별 신뢰 절차를 적는다.

## S4 에서 확인할 것

계획이 문서에서 확인하지 못해 남긴 항목의 S4 확인 결과(확인일 `2026-12-11`, Codex CLI `0.172.0`; Claude Code `2.1.337` 은 2026-12-11 오너 결정 item 53, Gemini CLI 는 2026-12-06 오너 결정 3에 따라 실제 실행 미검증).

| 항목 | 결과 | 확인 내용 |
| --- | --- | --- |
| 훅이 부모 환경 변수를 받는지(`DH_ALLOW_PROTECTED`) | Codex `0.172.0`: **확인됨(2026-12-11)** / Claude `2.1.337`: 미검증(2026-12-11 오너 결정, item 53) / Gemini: 미검증(오너 결정 3) | Codex 에서 `DH_ALLOW_PROTECTED=1` 이 `PreToolUse`·`PostToolUse`·`Stop` 훅 프로세스에 그대로 전달됨을 확인. Claude·Gemini 는 오너 결정에 따라 실제 실행을 하지 않음 |
| Codex 훅 신뢰 해시의 범위 | Codex `0.172.0`: **확인됨(2026-12-11)** | 대화형에서 `2. Trust all and continue` 로 승인(`config.toml` `[hooks.state.".../.codex/hooks.json:..."] trusted_hash = "sha256:..."`) 뒤, `.codex/hooks.json` 은 그대로 두고 `tooling/doc-harness/dh.mjs` 내용만 변경해 `codex exec` 를 실행했을 때 재승인 없이 `PreToolUse` 차단과 `Stop` 이 그대로 동작함. 신뢰 해시는 `.codex/hooks.json` 의 훅 정의만 대상으로 하며 가리키는 파일 내용은 보지 않는다(D2 이점 3 성립) |
| 에이전트별 발견된 스킬 목록을 헤드리스에서 확인하는 방법 | Codex `0.172.0`: **확인됨(2026-12-11)** / Claude `2.1.337`: 미검증(2026-12-11 오너 결정, item 53) / Gemini: 미검증(오너 결정 3) | Codex: 프로젝트 루트에서 `codex debug prompt-input "check"` 를 실행(API 호출 없음)하면 출력 JSON 의 `<skills_instructions>` 블록(`### Skill roots`, `### Available skills`)에 `.agents/skills/dh-*` 7개가 모두 표시됨. Claude·Gemini 는 오너 결정에 따라 실제 실행을 하지 않음 |
| 훅 입력 필드의 정확한 이름 | Codex `0.172.0`: **확인됨(2026-12-11)** / Claude `2.1.337`: 문서 기반(2026-12-11 오너 결정, item 53) / Gemini: 문서 기반(오너 결정 3) | Codex 실제 덤프 3종을 `test/fixtures/hooks/codex/` 에 저장(`apply_patch` 는 `tool_input.command` 에 패치 본문 전달, `Stop` 은 `stop_hook_active`·`last_assistant_message`). Claude 는 문서 기반 픽스처 `test/fixtures/hooks/claude/`(공식 문서 `https://code.claude.com/docs/en/hooks`, 읽은 날짜 `2026-12-11`, `tool_input.file_path`·`notebook_path`·`MultiEdit` 의 `tool_input.file_path`, 보조 `edits[].file_path`). Gemini 는 문서 기반 픽스처 `test/fixtures/hooks/gemini/`(문서 URL·읽은 날짜 `2026-12-11` 표기) |
| Codex 가 신뢰되지 않은 프로젝트의 `.agents/skills` 를 어떻게 다루는지 | Codex `0.172.0`: **확인됨(2026-12-11)** | `config.toml` 에 프로젝트 신뢰 항목이 없는 경우와 명시적으로 `trust_level = "untrusted"` 인 경우 모두 `codex debug prompt-input` 에서 `.agents/skills/dh-*` 7개가 발견되어 모델 입력에 포함됨(반면 `.codex/hooks.json` 훅은 신뢰된 프로젝트에서만 로드) |
| 훅의 내부 오류 처리(위 출력 계약) | **확정(2026-12-11)** | 세 CLI 모두 종료 코드 `2` 를 차단으로, `1` 을 비차단 오류·경고로 해석하므로 `dh hook` 내부의 사용법 오류·미처리 예외는 종료 코드 `1` + `stderr` + 빈 `stdout` 으로 처리 |

## Claude Code 와 Gemini CLI: 문서 기반, 실제 실행 미검증

### Claude Code (2026-12-11 오너 결정, item 53, S4~S6 공통)

Claude Code 를 실제 실행·인증(덤프·대화형·헤드리스)하는 것은 하지 않는다. 어댑터는 공식 문서(`https://code.claude.com/docs/en/hooks`, 읽은 날짜 `2026-12-11`)에 맞게 만들었고 다음만 자동으로 확인한다.

- 문서 기반 픽스처(`test/fixtures/hooks/claude/`)로 `guard`·`after-edit`·`stop` 및 stdout 규칙 단위 테스트.
- `.claude/settings.json` 에서 뽑은 명령 문자열을 샘플 프로젝트에서 `sh -c` 로 실행해 종료 코드와 `DH_HOOK_LOG` 를 확인.

실행으로 확인하지 못한 항목: 실제 훅 stdin 덤프, 스킬 발견(`.claude/skills/dh-*`), 대화형 `permissionDecision: "ask"` 확인 요청 및 헤드리스(`-p`) 거부 동작, 환경 변수 전달(`CLAUDE_PROJECT_DIR`, `DH_ALLOW_PROTECTED`).

### Gemini CLI (2026-12-06 오너 결정 3)

Gemini CLI 를 설치·로그인해 실행하는 것은 하지 않는다. 어댑터는 문서와 스키마에 맞게 만들었고 다음만 자동으로 확인한다.

- `.gemini/settings.json` 이 `test/fixtures/schemas/gemini-settings.schema.json`(메타: `test/fixtures/schemas/gemini-settings.schema.meta.json`, `google-gemini/gemini-cli` 커밋 `35ffa2f5c33482848418bda71b8e3585b93d2d6b`, `2026-12-11` 수집)을 통과한다.
- 훅 입출력 단위 테스트(문서 기반 픽스처 `test/fixtures/hooks/gemini/`).
- 설정에서 뽑은 명령 문자열을 샘플 프로젝트에서 `sh -c` 로 실행해 종료 코드를 확인.

실행으로 확인하지 못한 항목: 스킬 발견(`.agents/skills`), 훅 실행과 차단, 폴더 신뢰 기본값(`docs/cli/trusted-folders.md` 는 "기본 꺼짐", 스키마는 `security.folderTrust.enabled` 기본 `true`), 환경 변수 전달(`GEMINI_PROJECT_DIR`, `DH_ALLOW_PROTECTED`).

README 에도 두 CLI 의 검증 범위와 미검증 항목을 같은 내용으로 적는다.
