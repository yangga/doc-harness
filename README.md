# doc-harness

문서 기반 바이브코딩 하네스 CLI(`dh`) 및 스킬 묶음. 프로젝트의 정책·용어집·변경 수명 주기를 런타임 의존성 없는 단일 ESM 번들(`tooling/doc-harness/dh.mjs`)과 7개 에이전트 스킬로 강제한다.

관련 문서: [구현 계획](docs/plan.md), [레이아웃·CLI 계약](docs/spec/layout.md), [수명 주기 계약](docs/spec/lifecycle.md), [규칙별 메시지 계약](docs/spec/rules.md), [설정·manifest 계약](docs/spec/config.md), [에이전트 어댑터 계약](docs/spec/adapters.md), [Codex 실제 실행 절차](e2e/agent-run.md), [Codex 실제 실행 기록](e2e/agent-runs/codex-2026-12-12/README.md).

## 무엇인가

`doc-harness` 는 언어에 묶이지 않는 문서 기반 바이브코딩 하네스다. 어떤 프로젝트든 저장소 안에 `tooling/doc-harness/dh.mjs` 단일 번들(런타임 `node_modules` 무의존)과 문서·스킬·어댑터를 커밋해 두고, 정책 결정부터 구현·문서 동기화·병합 게이트까지 일관된 규칙으로 검증한다.

- **7개 스킬 (`.agents/skills/dh-*/SKILL.md`)**: `dh-run`, `dh-change`, `dh-decide`, `dh-implement`, `dh-sync-docs`, `dh-check`, `dh-close`.
- **정책·용어집·변경 수명 주기**: 변경(`docs/changes/<id>/`) 안에서 정책 초안(`초안`) → 사람 결정 및 승인(`승인`, `rulesHash` 고정) → TDD 구현(`policy:KEY` 코드·테스트 참조) → 변경 닫기 시 시행 승격(`시행`, `docs/policies/**` 이동) 및 은퇴(`retired`)를 관리한다([docs/spec/lifecycle.md](docs/spec/lifecycle.md)).
- **검사 규칙 70개 + 선택적 스택 어댑터**: 핵심 검사 규칙 63개(정책 28, 수명 주기 15, 용어집 14, 그 밖 6) + `doctor` 항목 7개 = 총 70개(`dh rules` 출력). 선택적 `ts-pnpm` 스택 어댑터의 규칙(`ts-missing-term`)은 `stackRules` 로 별도 분리해 핵심 63개·`dh rules` 70줄과 섞지 않는다([docs/spec/rules.md](docs/spec/rules.md)).
- **3개 에이전트 어댑터 동시 설치**: Claude Code, Codex CLI, Gemini CLI 어댑터를 항상 함께 설치한다. 규칙과 스킬의 단일 원본은 `AGENTS.md` 와 `.agents/skills/` 이며, 에이전트별 설정(`.claude/`, `.codex/`, `.gemini/`, `CLAUDE.md`)은 이를 연결하는 얇은 층이다([docs/spec/adapters.md](docs/spec/adapters.md)).
- **최종 강제**: 에이전트 훅은 작업 중 보조 장치이며, 최종 강제는 로컬 `lefthook`(pre-commit / pre-push)과 GitHub Actions CI(`check` / `gate` job)의 동일한 `dh check` 가 맡는다.

## 요구 사항

### 설치된 프로젝트 실행 환경

- **Node.js**: `22` 이상(`doctor-node-version` 으로 검사).
- **git**: 작업 트리 목록 조회·기준 브랜치(`baseRef`) 비교·worktree 지원.
- **lefthook**: 로컬 git 훅 활성화에 필요(로컬 `2.3.1` 실측 확인). 샌드박스 등 미설치 환경에서도 `dh check` 는 통과하며 `doctor-git-hooks` 경고만 출력한다(`doctor --strict` 에서만 실패).

### 원본 저장소 개발·빌드 환경

- **Node.js**: `^22.18.0 || >=23.6.0` (플래그 없이 `node scripts/*.ts`, `node e2e/run.ts` 타입 제거 실행 지원 버전).
- **pnpm**: `10.32.1` (`packageManager` 고정).
- **git**: 빌드 커밋 주입(`sourceCommit`) 및 테스트 실행에 필요.
- **lefthook**: `DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e` 전체 검증 시 필요.

### 지원 플랫폼

- **macOS, Linux**: 지원.
- **Windows**: 미지원·미검증. 특히 셸 기반 에이전트 훅 명령은 Windows 를 지원하지 않는다([한계와 미검증 항목](#한계와-미검증-항목)).

## 빌드와 init

### 원본 저장소 빌드 및 검증

```sh
pnpm install
pnpm build
pnpm check
DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e
```

- `pnpm install` 은 `prepare` 스크립트(`postinstall` 대체)로 `scripts/gen-embedded.ts` 를 실행해 내장 모듈을 생성한다. 소비자 npm 패키지 설치에서는 실행되지 않는다.
- `pnpm build` 는 런타임 의존성 없는 단일 ESM 번들 `dist/dh.mjs` 를 만든다.
- `pnpm check` 는 생성·타입 검사·린트·포맷 검사·단위 테스트(커버리지 포함)·빌드·독립 번들 스모크(`smoke`)·`npm pack` 오프라인 격리 설치 스모크(`pack-smoke`)까지 한 번에 실행한다.
- `DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e` 는 `dist/dh.mjs` 를 빌드한 뒤 격리 복사본으로 3-1 ~ 3-13 전 과정(수명 주기·병합 게이트·훅·bare 원격/분리 HEAD CI 조건·worktree·lefthook·`ts-pnpm` 실도구·설치형 CLI `npm pack`/`init`/`upgrade`)을 검증한다.

### 설치형 CLI 사용 (npm / npx)

원본 저장소를 직접 복제·빌드하지 않고 npm 패키지 `@yangga/doc-harness` (MIT 라이선스, [LICENSE](LICENSE), 현재 `package.json` 버전 `0.1.0`)로 새 프로젝트 초기화(`init`)와 기존 설치 프로젝트 갱신(`upgrade`)을 실행할 수 있다.

```sh
# 일회성 실행 (npx)
npx @yangga/doc-harness init <dir> [--stack none|ts-pnpm] [--owner @핸들]
npx @yangga/doc-harness@latest upgrade

# 전역 설치 후 바이너리(doc-harness) 실행
npm i -g @yangga/doc-harness
doc-harness --version
doc-harness init <dir> [--stack none|ts-pnpm] [--owner @핸들]
doc-harness upgrade
```

- **원본 저장소 자동 배포 (`.github/workflows/release.yml`):** `main` 브랜치 push(및 `main` 브랜치 대상 수동 `workflow_dispatch`, `refs/heads/main` 이외 ref 차단) 시 실행되며 `concurrency` (`release-main`, `cancel-in-progress: false`)로 경합을 직렬화한다. `build` 잡에서 `pnpm check`·`DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e`·`npm pack`·아티팩트 SHA-256 검증을 마친 뒤, 격리된 `publish` 잡이 교차 해시와 `dh.mjs.sha256` 정확 일치를 재검증한다. 이어 공개 npm 레지스트리를 무인증(`NODE_AUTH_TOKEN` 미전달, `--userconfig=/dev/null`)으로 조회해 현재 `package.json` 버전의 게시 여부를 먼저 판정한다. 미게시(`E404`)인 경우에만 GitHub 저장소 시크릿 `NPM_TOKEN` 으로 `npm publish --provenance --access public` (prerelease 는 `--tag next`)을 실행하고 `v<version>` GitHub Release(`dh.mjs`, `dh.mjs.sha256`, tarball 첨부)를 생성한다(이미 공개된 릴리스는 건너뛰고, 초안(draft) 상태 릴리스가 남아 있으면 자산을 갱신한 뒤 현재 커밋 `--target` 으로 공개 전환). 이미 게시된 버전이면 `NPM_TOKEN` 미설정·만료 상태에서도 npm publish 와 이미 공개된 `v<version>` GitHub Release 를 기존 자산 변경 없이 그대로 건너뛴다(clean skip). 단, npm 에 이미 게시된 버전인데 공개 `v<version>` GitHub Release 가 없거나 초안(draft) 상태인 비정상 불일치라면 현재 커밋 산출물로 과거 릴리스를 생성·덮어쓰지 않고 오류로 중단한다. 새 버전을 배포하려면 `package.json` 의 `version`(build metadata `+` 미포함 SemVer 2.0.0)을 올려 `main` 에 반영하면 된다.

### 새 프로젝트에 설치 (`init`)

```sh
# 설치형 CLI (권장)
npx @yangga/doc-harness init <dir> [--stack none|ts-pnpm] [--owner @핸들]
# 또는 전역 설치 후:
doc-harness init <dir> [--stack none|ts-pnpm] [--owner @핸들]

# 원본 저장소 로컬 빌드 직접 실행
node dist/dh.mjs init <dir> [--stack none|ts-pnpm] [--owner @핸들]
```

- `--stack` 기본값은 `none` 이다. TypeScript + pnpm 프로젝트를 구성하려면 `--stack ts-pnpm` 을 지정한다.
- `--owner @핸들` 을 주면 보호 경로에 대한 `.github/CODEOWNERS` 를 함께 생성한다(`--stack ts-pnpm` 이면 스택 보호 경로 8개도 포함).
- **거부 조건**(어기면 디스크를 바꾸지 않고 종료 코드 `1` 로 끝남; 알 수 없는 `--stack` 값은 종료 코드 `2`):
  - `init` 이 쓰려는 대상 경로 중 하나라도 이미 존재함(대소문자 무시·심볼릭 링크·깨진 링크·상위/하위 경로 충돌 포함). 단, `README.md` 와 `LICENSE` 는 `init` 이 쓰지 않으므로 이미 있어도 허용한다.
  - 대상 폴더가 다른 git 저장소의 하위 폴더이거나 `.git/` 내부·bare 저장소 내부임(`.git` 이 심볼릭 링크인 경우도 거부).
  - `.gitignore` 가 심볼릭 링크·디렉터리·대소문자 변형이거나 `# >>> doc-harness >>>` ~ `# <<< doc-harness <<<` 마커 블록이 이미 있음(일반 `.gitignore` 파일에 마커가 없으면 기존 바이트를 보존한 채 끝에 마커 블록을 덧붙인다).
  - `--owner` 핸들 형식이 올바르지 않음.
- `init` 은 git 저장소가 아니면 `git init -b main` 을 실행하되 **자동으로 커밋하지 않는다**.

### 설치 후 호출 문자열 규칙

설치형 CLI(`doc-harness`, `npx @yangga/doc-harness`)는 새 프로젝트 `init` 과 기존 프로젝트 `upgrade` 용도다. 설치된 프로젝트에서는 `dh` 를 전역 `PATH` 에 설치하지 않으며, 스킬·문서·`lefthook.yml`·CI·터미널의 일상 명령은 모두 저장소 루트에서 벤더링된 번들 전체 문자열로 실행한다([docs/spec/layout.md](docs/spec/layout.md#호출-문자열)).

```sh
node tooling/doc-harness/dh.mjs <명령>
```

## 설치 뒤 할 일

1. **`--stack ts-pnpm` 을 선택한 경우 `pnpm install` 먼저 실행**
   - 초기 커밋 전에 `pnpm install` 을 실행해 `pnpm-lock.yaml` 을 함께 커밋한다(CI 워크플로의 `pnpm install --frozen-lockfile` 통과에 필수).
   - **`.prettierignore` 루트 실행 전제**: Prettier CLI 는 현재 작업 디렉터리(`cwd`) 기준으로 `.prettierignore` 를 읽는다. 하위 디렉터리에서 `prettier` 를 직접 실행하면 루트 `.prettierignore` 가 적용되지 않아 정책 본문 `## 규칙` 절의 GFM 표 열 패딩이 바뀌어 `rulesHash` (`policy-body-changed`)나 `registry.json` 한 줄 직렬화가 깨질 수 있다. 반드시 저장소 루트에서 `pnpm format` / `pnpm format:check` 를 실행하거나 `--ignore-path <저장소 루트>/.prettierignore` 를 명시해 `/docs/policies`, `/docs/draft-policies`, `/docs/changes`, `*.md` 및 하네스·어댑터 경로(`/tooling/doc-harness`, `/.agents/skills`, `/.claude`, `/.codex`, `/.gemini`)를 보호한다([docs/spec/config.md](docs/spec/config.md#ts-pnpm-prettierignore-보호-계약-및-루트-실행-전제)).

2. **상태 점검과 초기 커밋**

   ```sh
   node tooling/doc-harness/dh.mjs doctor
   node tooling/doc-harness/dh.mjs check
   git add -A
   git commit -m "chore: initial doc-harness setup"
   ```

3. **클론마다 `lefthook install` 1회 실행**

   ```sh
   lefthook install
   ```

   - `core.symlinks=false` 환경에서 체크아웃해 `.claude/skills/dh-*` 심볼릭 링크가 일반 파일로 풀린 경우, `node tooling/doc-harness/dh.mjs doctor --fix` 로 디렉터리 복사본을 생성한 뒤 작업 트리 변경 표시를 숨기려면 다음을 실행한다.

   ```sh
   git update-index --skip-worktree .claude/skills/dh-run .claude/skills/dh-change .claude/skills/dh-decide .claude/skills/dh-implement .claude/skills/dh-sync-docs .claude/skills/dh-check .claude/skills/dh-close
   ```

4. **GitHub 브랜치 보호 및 `CODEOWNERS` 설정**
   - GitHub 저장소 설정에서 기준 브랜치(`main`, 또는 `config.baseRef`) 보호 규칙을 켜고, `.github/workflows/check.yml` 의 **`check` 와 `gate` 두 상태 검사 모두**를 필수(Required status checks)로 지정한다.
   - `init --owner @핸들` 로 생성된 `.github/CODEOWNERS` 를 검토하고(미지정 시 직접 추가), 보호 경로 변경에 대한 코드 오너 리뷰 필수를 활성화한다.

## 에이전트별 신뢰 절차

에이전트 훅은 보조 안전망이다. 신뢰 승인 전이라도 `lefthook` 과 CI 가 동일한 `dh check` 로 위반을 차단한다([docs/spec/adapters.md](docs/spec/adapters.md#신뢰-조건)).

### Codex CLI (`0.172.0` 실측 확인)

- `AGENTS.md`(32 KiB 한도, `doctor-agents-size` 검사)와 `.agents/skills/` 를 직접 읽는다.
- `.codex/hooks.json` 훅이 동작하려면 **프로젝트 신뢰(`trust_level = "trusted"`)** 와 **훅 정의 해시별 승인**이 필요하다.
  - 대화형 세션(`codex`)을 프로젝트에서 처음 열면 `Hooks need review` 프롬프트가 표시된다. 여기서 `2. Trust all and continue` 를 선택하면 `~/.codex/config.toml` 에 `[hooks.state."..."] trusted_hash = "sha256:..."` 가 기록된다.
  - 신뢰 해시는 `.codex/hooks.json` 정의 내용만 대상으로 하며 `tooling/doc-harness/dh.mjs` 파일 내용은 보지 않는다. 따라서 `.codex/hooks.json` 이 그대로이면 하네스 번들을 올려도 재승인이 필요 없다.
- 비대화형·헤드리스 자동 실행(`codex exec`)에서의 신뢰 플래그(`--trust --dangerously-bypass-hook-trust`)와 세션 이어가기 절차는 [e2e/agent-run.md](e2e/agent-run.md) 에 고정되어 있다.
- 보호 경로 편집 예외가 필요할 때는 사람이 직접 고치거나 `DH_ALLOW_PROTECTED=1` 환경 변수를 설정해 세션을 시작한다.

### Claude Code (문서 기반, 실제 실행 미검증)

- `CLAUDE.md` 의 `@AGENTS.md` 줄과 Claude 전용 한 줄(`사람에게 물을 때는 AskUserQuestion 을 쓴다.`)을 통해 상시 지시를 읽는다.
  - **`CLAUDE.md` 앞머리 평문 배치 규칙**(`2026-12-12` 오너 결정 `item 53` `e2105`): 파일 1행부터 두 필수 줄(`@AGENTS.md`, `사람에게 물을 때는 AskUserQuestion 을 쓴다.`)이 모두 나올 때까지는 빈 줄, 0열 평문 ATX 제목(`# ...`), 두 필수 줄만 허용한다. UTF-8 BOM 은 제거하지 않으며, 필수 줄 직후 GFM 표 구분선(`|`·`:` 포함)이나 같은 문단의 Setext 밑줄(`=`/`-`)이 이어지면 불인정한다. 두 필수 줄이 모두 나온 아래 본문은 자유롭게 작성할 수 있다([docs/spec/adapters.md](docs/spec/adapters.md#필수-내용-doctor-adapter-missing)).
- 스킬은 `.claude/skills/dh-*` → `../../.agents/skills/dh-*` 상대 심볼릭 링크로 연결된다(`core.symlinks=false` 환경에서는 `doctor --fix` 가 내장본 복사본으로 복구하며 위 `git update-index --skip-worktree` 안내를 따른다).
- 훅은 `.claude/settings.json` 에 정의되며 별도 신뢰 프롬프트가 없다. 보호 경로 편집 시 `guard` 가 `permissionDecision: "ask"` JSON 을 반환해 확인을 요청하며(헤드리스 `-p` 에서는 거부로 처리), 개인별 재정의는 `.gitignore` 에 포함된 `.claude/settings.local.json` 에 둔다.

### Gemini CLI (문서 기반, 실제 실행 미검증)

- `.gemini/settings.json` 이 `context.fileName: ["AGENTS.md", "GEMINI.md"]` 와 훅(`BeforeTool`/`AfterTool`/`AfterAgent`, timeout 단위 밀리초)을 지정하며, `.agents/skills/` 를 직접 읽는다.
- Gemini CLI 의 **폴더 신뢰(Folder Trust)** 기능이 켜져 있으면 프로젝트 디렉터리를 신뢰 승인하기 전까지 프로젝트 설정과 스킬이 무시되므로, 최초 진입 시 프로젝트 폴더를 신뢰 승인해야 한다(공식 문서 `docs/cli/trusted-folders.md` 는 기본 꺼짐으로 설명하나 공식 스키마 `security.folderTrust.enabled` 기본값은 `true` 로 어긋남 — [docs/spec/adapters.md](docs/spec/adapters.md#gemini-cli-2026-12-06-오너-결정-3)).
- 보호 경로 편집 예외가 필요할 때는 사람이 직접 고치거나 `DH_ALLOW_PROTECTED=1` 환경 변수를 설정해 세션을 시작한다.

## 명령 목록

### 종료 코드

- **공통(`hook` 제외)**: `0` 통과(`doctor` 경고만 있을 때도 `0`, `--strict` 는 `1`), `1` 규칙 위반 또는 거부 조건으로 무변경 종료, `2` 사용법 오류 또는 내부 오류.
- **`hook` 예외**: `0` 통과(또는 Claude `guard` `ask`), `2` 차단(보호 경로·위반), `1` 사용법·내부 오류(비차단).

### 전체 CLI 명령

프로젝트 설치(`init`)와 하네스 갱신(`upgrade`)은 설치형 CLI(`doc-harness` 또는 `npx @yangga/doc-harness`, 로컬 빌드 시 `node dist/dh.mjs`)로 실행하고, 설치된 프로젝트에서는 일상 명령을 `node tooling/doc-harness/dh.mjs <명령>` 으로 실행한다.

| 명령 | 하는 일 |
| --- | --- |
| `doc-harness init <dir> [--stack none\|ts-pnpm] [--owner @핸들]` (또는 `npx @yangga/doc-harness init ...`, `node dist/dh.mjs init ...`) | 새 프로젝트에 하네스 파일·번들·어댑터 설치(커밋하지 않음) |
| `doc-harness upgrade [<dir>] [--dry-run] [--allow-downgrade]` (또는 `npx @yangga/doc-harness@latest upgrade`) | 기존 설치 프로젝트의 하네스 소유 파일·번들·`.claude/skills/dh-*`·`manifest.json` 을 원자 교체로 갱신(스택 보존, 다운그레이드 기본 차단, 커밋하지 않음; [docs/spec/lifecycle.md](docs/spec/lifecycle.md#upgrade-의-동작과-거부-조건)) |
| `node tooling/doc-harness/dh.mjs check [--fast] [--gate merge]` | 핵심 검사 63개 실행(`--fast` 없으면 `doctor`·`selftest`·전체 `config.checks`, `--fast` 면 `fast: true` 만; `--gate merge` 는 열린 변경 차단) |
| `node tooling/doc-harness/dh.mjs doctor [--fix] [--strict]` | Node 버전·하네스 소유 파일·필수 어댑터·`AGENTS.md` 크기·git 훅 점검(`--fix` 로 하네스 파일 복구, `--strict` 는 경고도 실패) |
| `node tooling/doc-harness/dh.mjs selftest [--on-disk]` | 번들 층 63개 규칙 덮개 + 프로젝트 층 탐침 자가 검증(`--on-disk` 는 임시 git 저장소 실제 프로세스 실행) |
| `node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name <이름>` | `registry.json` 에 영역 추가 및 `docs/glossary/<folder>.md` 생성 |
| `node tooling/doc-harness/dh.mjs change new <slug> --title <제목>` | `docs/changes/YYYY-MM-DD-<slug>/` 변경 폴더 4파일 생성 |
| `node tooling/doc-harness/dh.mjs change status [<id>]` | 열린 변경 목록 또는 특정 변경의 정책·은퇴·포기 현황 출력 |
| `node tooling/doc-harness/dh.mjs change close <id> [--dry-run]` | 승인+구현 완료 정책 승격, 미구현 초안·승인 삭제, `retires` 은퇴·참조 치환, 변경을 `archive/` 로 보관(`--dry-run` 은 디스크 무변경 미리보기) |
| `node tooling/doc-harness/dh.mjs change retire <id> <KEY> [--superseded-by <KEY>]` | 열린 변경의 `retires` 에 은퇴할 `시행` 정책 등록(새 키 대체 시 `--superseded-by`) |
| `node tooling/doc-harness/dh.mjs policy new <DOMAIN> <name> --title <제목> --change <id>` | 다음 번호 키 발급, `docs/draft-policies/` 아래 3파일 생성, `초안` 등록 |
| `node tooling/doc-harness/dh.mjs policy decide <KEY> --decision <결정> --decider <결정자> --reason <근거> [--question <번호>]` | 결정 행 기록 및 지정 질문 번호 제거(`초안`·`승인` 만 허용, AI 결정자 거부) |
| `node tooling/doc-harness/dh.mjs policy approve <KEY>` | `초안` → `승인` 전환(승인일·`rulesHash` 기록, 미결 질문·자리표시자·절 검증) |
| `node tooling/doc-harness/dh.mjs policy reopen <KEY>` | `승인` → `초안` 되돌리기(승인일·`rulesHash` 제거) |
| `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason <근거>` | `초안`·`승인` 3파일 즉시 삭제, `retired`·`change.json` `dropped`·`decisions.md` 기록 |
| `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider <결정자> --reason <근거>` | `승인`·`시행` 규칙 절의 뜻이 같은 문구 손질 기록 및 `rulesHash` 재계산 |
| `node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>` | 병렬 브랜치 키 충돌 해소를 위해 열린 변경의 `초안`·`승인` 키 번호 변경 |
| `node tooling/doc-harness/dh.mjs stack ts-pnpm <glossary\|selftest>` | `ts-pnpm` 스택 명령(`glossary`: `ts-missing-term` 검사, `selftest`: 격리 복사본에서 기준선 3종 + 금지 패턴 5종 검증) |
| `node tooling/doc-harness/dh.mjs hook <guard\|after-edit\|stop> --agent <claude\|codex\|gemini>` | 에이전트 훅 진입점(stdin JSON) |
| `node tooling/doc-harness/dh.mjs rules` | 핵심 검사 규칙 63개 + `doctor` 항목 7개 = 총 70줄 출력 |
| `node tooling/doc-harness/dh.mjs --version` | 옵션: 빌드 시 주입된 `<version> <sourceCommit>` 한 줄 출력 |

### 정책 수정·결정 규칙 요약

- **`policy decide` 는 `초안`·`승인` 에만 허용**: `시행` 정책에 `policy decide` 를 실행하면 거부된다(종료 코드 `1`, `2026-12-07` 오너 결정 `e918`).
- **뜻이 같은 오타·문구 손질**: `승인` 또는 `시행` 정책의 규칙 절 문구를 다듬은 뒤 `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider <결정자> --reason <근거>` 로 기록하고 `rulesHash` 를 갱신한다.
- **`시행` 정책의 규칙 자체 변경**: 제자리에서 덮어쓰지 않고 **새 키의 정책으로 대체**한다(`2026-12-06` 오너 결정 4 `e760`). 새 변경을 열어 `policy new` → 결정·승인·TDD 구현 → `change retire <id> <OLD> --superseded-by <NEW>` → `change close <id>` 순서로 교체한다.

## 작업 흐름과 PR 리뷰 시점

### 표준 작업 흐름 (`dh-run`)

1. **변경과 초안 작성 (`dh-change`)**: `change new` → 필요 시 `domain add` → `policy new` 로 초안과 미결 질문을 만든다.
2. **정지와 사람 결정 (`dh-decide`)**: 미결 질문이 있으면 에이전트가 임의로 답하지 않고 멈춰 사람에게 묻는다.
3. **결정 기록과 승인**: 사람 답변과 사람 결정자 이름으로 `policy decide` 를 반복한 뒤 `policy approve` 로 `승인` 전환한다.
4. **TDD 구현 (`dh-implement`)**: 승인된 정책 키(`policy:KEY`)를 코드와 테스트 양쪽에 달아 구현한다.
5. **문서 동기화 (`dh-sync-docs`)**: 용어집(`docs/glossary/`), `docs/README.md`, 관련 문서를 맞춘다.
6. **전체 검사 (`dh-check`)**: `node tooling/doc-harness/dh.mjs check` 종료 코드 `0` 을 확인한다.
7. **PR 리뷰 → 변경 닫기 (`dh-close`) → 병합**: 리뷰 승인 뒤 `change close` 커밋을 올려 `gate` 를 통과시키고 병합한다.

### PR 리뷰 시점과 `gate` 차단

- PR 을 열어 리뷰를 받는 동안에는 변경 폴더가 열려 있으므로 CI 의 **`check` job 은 통과(초록)** 하고 **`gate` job (`check --fast --gate merge`)은 의도적으로 `open-change-on-merge` 로 실패(빨강)** 한다. 이는 미구현 초안이나 열린 변경이 리뷰 전에 기준 브랜치로 병합되는 것을 막기 위한 설계다.
- PR 리뷰가 승인된 뒤 변경을 닫는다.
  1. `node tooling/doc-harness/dh.mjs change close <id> --dry-run` 으로 승격(`enforced`), 삭제·은퇴(`retired`), 참조 치환(`replaced`), 해시 재계산(`rehashed`) 목록을 먼저 확인한다.
  2. `node tooling/doc-harness/dh.mjs change close <id>` 를 실행하고 `node tooling/doc-harness/dh.mjs check --fast --gate merge` 가 `0` 인지 확인한 뒤 close 커밋을 push 한다.
  3. **병합 전 close 커밋 diff 재확인**: `change close` 는 정책 3파일 이동·삭제, `policy:OLD` → `policy:NEW` 참조 치환, 상대 링크 수정, `rulesHash` 재계산, 변경 폴더 보관(`archive/`)을 한 번에 수행하므로 `gate` 가 통과한 뒤에도 close 커밋의 diff 를 한 번 더 확인하고 병합한다.

### 이미 닫은 뒤 수정이 필요할 때

- **뜻이 같은 표현·오타 손질**: 규칙 절을 수정하고 `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider <결정자> --reason <근거>` 를 실행한다.
- **규칙 내용 변경**: 닫힌 변경을 다시 열지 않는다(`change reopen` 은 없다). 새 변경을 열어 `policy new` 로 새 키 정책을 만들고 `change retire <id> <OLD> --superseded-by <NEW>` → `change close <id>` 로 대체한다.

### 병렬 브랜치 키 충돌 해소 절차 (`policy rekey`)

두 브랜치가 같은 영역에서 동일한 정책 번호(예: `GREET-002`)를 발급하면 나중에 병합하는 브랜치가 기준 브랜치를 가져올 때 `docs/policies/registry.json` 충돌(`registry-invalid`) 또는 중복 키(`duplicate-key`)가 발생한다. 다음 순서로 해소한다([docs/spec/lifecycle.md](docs/spec/lifecycle.md#키-번호와-키-충돌)).

1. 기준 브랜치를 병합하기 전에 **자기 기능 브랜치**에서 실행한다(이미 병합 충돌 상태라면 `git merge --abort` 로 되돌린 뒤 실행).

   ```sh
   node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>
   ```

   - `<NEW>` 를 생략하면 다음 빈 번호가 자동 배정된다.
   - `registry.json`, 정책 3파일의 제목·메타, `change.json` 의 `retires[].supersededBy`, 그리고 기준 ref 대비 이 브랜치가 바꾼 파일 안의 `policy:OLD` 참조가 함께 치환된다.
2. `policy rekey` 결과를 자기 브랜치에 커밋한다.
3. 기준 브랜치를 다시 병합한다. 같은 영역의 인접 줄 충돌이 나면 두 키 줄을 모두 살리고 키 오름차순으로 정렬한다.
4. `node tooling/doc-harness/dh.mjs check` 로 위반 0건을 확인한다.

## 하네스 버전 올리기

### 설치형 CLI 로 올리기 (`upgrade`, 권장)

설치형 CLI(`@yangga/doc-harness`)의 `upgrade` 명령으로 하네스 소유 파일(`.agents/skills/dh-*/**`, `docs/policies/_template/**`, `.claude/skills/dh-*`), 번들(`tooling/doc-harness/dh.mjs`), `tooling/doc-harness/manifest.json` 을 한 번에 원자 교체한다. 기존 `manifest.json` 의 `stack` 값과 프로젝트 소유 파일은 보존되며, SemVer 다운그레이드는 기본 차단된다(의도한 다운그레이드만 `--allow-downgrade` 지정).

1. 필요하면 `--dry-run` 으로 변경 예정 파일만 먼저 확인한다(디스크 무변경).

   ```sh
   npx @yangga/doc-harness@latest upgrade --dry-run
   # 또는 전역 설치 후:
   doc-harness upgrade --dry-run
   ```

2. 저장소 루트에서 업그레이드를 실행한다(사후 `doctor` 검증이 자동으로 함께 돈다).

   ```sh
   npx @yangga/doc-harness@latest upgrade
   # 또는 전역 설치 후:
   doc-harness upgrade
   ```

3. 전체 검사를 실행하고 변경 diff 를 확인한 뒤 커밋한다.

   ```sh
   node tooling/doc-harness/dh.mjs check
   ```

### 오프라인 / 로컬 빌드 수동 절차

오프라인 환경이거나 원본 저장소에서 직접 빌드한 번들을 적용할 때는 다음 수동 절차를 사용한다.

1. 새 버전의 원본 저장소에서 `pnpm build` 를 실행해 만든 `dist/dh.mjs` 를 대상 프로젝트의 `tooling/doc-harness/dh.mjs` 에 덮어쓴다.
2. 대상 프로젝트 루트에서 `doctor --fix` 를 실행해 하네스 소유 파일(`.agents/skills/dh-*/**`, `docs/policies/_template/**`, `.claude/skills/dh-*`, `tooling/doc-harness/manifest.json` — 기존 `stack` 값은 보존됨)을 새 번들 기준으로 맞춘다.

   ```sh
   node tooling/doc-harness/dh.mjs doctor --fix
   ```

3. 전체 검사를 실행하고 변경 diff 를 확인한 뒤 커밋한다.

   ```sh
   node tooling/doc-harness/dh.mjs check
   ```

## 한계와 미검증 항목

### 실제 실행 검증 현황

| 대상 | 상태 | 검증 범위 및 미검증 항목 |
| --- | --- | --- |
| **Codex CLI (`0.172.0`)** | **실제 실행 검증 완료** | S4 보호 경로 가드 실측([codex-s4-guard-2026-12-11](e2e/agent-runs/codex-s4-guard-2026-12-11/README.md)), S5 7개 스킬 헤드리스 발견([codex-s5-skills-2026-12-12](e2e/agent-runs/codex-s5-skills-2026-12-12/README.md)), S6 `dh-run` 전 과정 2턴 실행((a)~(f) 전 항목 합격, [agent-run.md](e2e/agent-run.md)·[codex-2026-12-12](e2e/agent-runs/codex-2026-12-12/README.md)). |
| **Claude Code (`2.1.337`)** | **문서 기반, 실제 실행 미검증** | `2026-12-11` 오너 결정(`item 53` `e1991`, S4~S6 공통). 공식 문서 기반 픽스처(`test/fixtures/hooks/claude/`), 단위 테스트, `.claude/settings.json` 명령 문자열 `sh -c` 실행만 자동 검증. **미검증**: 실제 훅 stdin 덤프, `.claude/skills/dh-*` 스킬 발견, 대화형 `permissionDecision: "ask"` 및 헤드리스 `-p` 거부 동작, 환경 변수 전달(`CLAUDE_PROJECT_DIR`, `DH_ALLOW_PROTECTED`). |
| **Gemini CLI** | **문서 기반, 실제 실행 미검증** | `2026-12-06` 오너 결정 3(`item 45` `e760`). 공식 스키마(`test/fixtures/schemas/gemini-settings.schema.json`), 문서 기반 픽스처(`test/fixtures/hooks/gemini/`), 단위 테스트, `.gemini/settings.json` 명령 문자열 `sh -c` 실행만 자동 검증. **미검증**: `.agents/skills` 스킬 발견, 실제 훅 실행과 차단, 폴더 신뢰 기본값, 환경 변수 전달(`GEMINI_PROJECT_DIR`, `DH_ALLOW_PROTECTED`). |
| **GitHub Actions 원격 실행** | **원격 러너 실제 실행 미검증** | 공개 원격 저장소는 존재하나 GitHub Actions 원격 러너 실제 실행 확인 전까지 미검증. 대신 `pnpm e2e` 3-8·3-9·3-10 단계에서 로컬 bare 원격 + 분리 HEAD + `CI=true`·`GITHUB_BASE_REF` 조합으로 동등한 git·명령 조건을 검증했다. |
| **Windows** | **미지원·미검증** | 경로 정규화와 `.claude/skills` 복사 대체는 단위 테스트 수준으로 구현했으나 Windows 실환경 검증은 하지 않았다. 셸 기반 에이전트 훅 명령(`sh`, `$VAR`, `$(...)`)은 Windows 를 지원하지 않는다. |

### 도구적 한계와 운영 권고

도구만으로 완전히 막을 수 없는 영역은 저장소 거버넌스 절차와 함께 운영해야 한다.

- **에이전트 편집 가드의 셸 우회**: `dh hook guard` 는 에이전트의 편집 도구 호출만 감시하며, 셸 명령(`cat`, `sed`, `python3` 등)으로 보호 경로 파일을 직접 쓰는 우회는 막지 못한다.
- **`dh.mjs`·`manifest.json`·설정의 의도적 동시 변조**: 번들과 매니페스트·설정이 같은 저장소 안에 커밋되므로 이들을 의도적으로 함께 수정해 검사를 약화시키는 행위는 도구 스스로 막지 못한다.
- **에이전트의 사람 결정자 이름 사칭**: `decider-is-agent` 규칙은 결정자 문자열의 패턴만 검사한다. 에이전트가 임의의 사람 이름을 적어 승인·수정하는 행위는 도구만으로 완전히 막지 못한다.
- **`pre-commit` 작업 트리 기준 검사 및 기준 브랜치 다중 커밋 push 한계**: `pre-commit` 훅은 스테이징 영역만이 아니라 현재 작업 트리 전체를 검사한다. 또한 기준 브랜치에 여러 커밋을 직접 push 하면 직전 커밋(`HEAD~1`)과만 비교되므로 중간 커밋의 키 삭제를 놓칠 수 있다.
- **운영 권고**: 위 한계를 보완하기 위해 **GitHub 브랜치 보호(`check`·`gate` 필수)**, **`.github/CODEOWNERS` 지정(`init --owner @핸들`)**, 그리고 **PR 리뷰(특히 `change close` 커밋과 보호 경로 diff 확인)** 를 최종 방어선으로 반드시 함께 운영한다.
