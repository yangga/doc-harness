# 계약: 프로젝트 레이아웃과 CLI

이 문서는 [계획](../plan.md)의 "설계"를 구현 계약으로 옮긴 것이다. 계획과 다르면 이 문서를 고친 뒤 계획의 "리뷰 기록" 아래에 바뀐 점을 적는다.

관련 문서: [lifecycle.md](lifecycle.md)(수명 주기와 데이터 형식), [rules.md](rules.md)(규칙별 메시지), [config.md](config.md)(설정과 manifest), [adapters.md](adapters.md)(에이전트 어댑터).

## 호출 문자열

- 문서에서 `dh <명령>` 은 줄임 표기다.
- **프로젝트 내부 벤더링 실행(일상 운영):** 스킬, 문서, 에이전트 훅, `lefthook.yml`, CI 가 실제로 부르는 문자열은 저장소 루트 기준 `node tooling/doc-harness/dh.mjs <명령>` 하나다. 프로젝트에 커밋된 번들을 직접 실행하므로 비-Node 프로젝트 호환성과 팀원·CI 간 동일 버전 고정을 유지한다.
- **설치형 CLI 실행(배포·초기화·업그레이드):** npm 패키지 `@yangga/doc-harness` 를 전역 설치(`npm i -g @yangga/doc-harness`)하면 실행 바이너리 `doc-harness` (`package.json` 의 `bin.doc-harness -> dist/dh.mjs`)가 제공되며, 설치 없이 실행할 때는 `npx @yangga/doc-harness <명령>` (업그레이드 시 `npx @yangga/doc-harness@latest upgrade`)을 사용한다. 설치형 CLI 의 주 역할은 새 프로젝트 초기화(`init`)와 기존 설치 프로젝트의 하네스 갱신(`upgrade`)이며, 일상적인 `check`·`policy`·`change`·`hook` 실행은 프로젝트 내부 벤더링 경계(`node tooling/doc-harness/dh.mjs <명령>`)를 그대로 따른다.
- 전역 `PATH` 에 `dh` 라는 바이너리는 설치하지 않는다.
- `skill-unknown-command` 는 스킬 본문에서 `node tooling/doc-harness/dh.mjs` 뒤의 명령을 [명령 표](#cli-명령)와 대조한다.

## 원본 저장소 레이아웃

| 경로 | 내용 |
| --- | --- |
| `src/command.ts`, `src/cli.ts`, `src/main.ts` | 종료 코드·`Io`·처리기 형식(`command.ts`, 명령 모듈은 이것만 import 한다), 명령 표와 분기(`cli.ts`), 진입점(`main.ts`) |
| `src/fs/` | 파일 뷰, git 호출, 메모리 오버레이, 기준 registry 찾기 |
| `src/rules/ids.ts` | 규칙 ID 의 단일 원본. `dh rules` 와 [rules.md](rules.md)가 이것과 같아야 한다 |
| `src/checks/`, `src/commands/`, `src/adapters/`, `src/selftest/` | 검사기, 명령, 어댑터, 자가 검증. S1 이후에 채운다 |
| `src/output.ts`, `src/build-info.ts` | 문제 출력 형식, 빌드 때 주입하는 버전 |
| `src/embedded/` | `scripts/gen-embedded.ts` 가 만드는 생성 모듈. 커밋하지 않는다(`.gitignore`). `skills/`, `templates/`, `stacks/`, `selftest/` 아래 파일을 경로 → 내용 문자열 표로 담는다. 파일 목록은 git 이 커밋할 파일(`git ls-files -z --cached --others --exclude-standard -- <루트>`, 작업 트리에서 지운 추적 파일 제외)이라 무시된 파일(`.DS_Store`, 편집기 백업)은 담지 않는다. git 최상위가 아닌 사본(압축을 푼 소스)에서는 루트 아래 모든 파일을 담는다. 일반 파일만 담고 심볼릭 링크·특수 파일이나 UTF-8 이 아닌 파일이 있으면 생성이 실패한다. 네 루트 중 하나라도 없으면 실패한다. 원본 저장소의 `pnpm install`(`prepare` — 소비자 tarball 설치 시 실행되지 않도록 `postinstall` 대체)과 `gen`·`build`·`typecheck`·`lint`·`test`·`check` 가 다시 만든다. |
| `skills/dh-*/SKILL.md` | 스킬 원본 7개: `dh-run`, `dh-change`, `dh-decide`, `dh-implement`, `dh-sync-docs`, `dh-check`, `dh-close` |
| `templates/policy/`, `templates/change/`, `templates/glossary/`, `templates/project/` | 정책 3파일, 변경 4파일, 용어집 1파일, 프로젝트 파일(S3) |
| `selftest/project/` | 자가 검증 표본 프로젝트(영역 1개, 시행·승인 정책, 열린·보관된 변경, 용어집, 코드와 테스트). 내장 루트이고 `src/selftest/sample.ts` 가 접두사를 떼어 내보낸다. eslint, prettier 는 보지 않는다 |
| `stacks/ts-pnpm/` | 스택 어댑터 `ts-pnpm` 내장 템플릿 11개(`.github/workflows/check.yml`, `package.json`, `tsconfig.json`, `eslint.config.ts`, `.prettierrc.json`, `.prettierignore`, `knip.json`, `vitest.config.ts`, `.dependency-cruiser.cjs`, `src/example.ts`, `src/example.test.ts`). `init --stack ts-pnpm` 이 설치 |
| `dist/dh.mjs` | `pnpm build` 가 만드는 의존성 없는 단일 ESM 번들(shebang 포함). 커밋하지 않는다 |
| `scripts/` | `gen-embedded.ts`(+ `embedded-source.ts`), `build.ts`(+ `package-version.ts`, `source-commit.ts`), `smoke.ts`(번들·심볼릭 링크 스모크, [config.md](config.md#빌드-때-주입하는-값)), `pack-smoke.ts`(`npm pack` tarball 화이트리스트·`postinstall` 부재·격리 오프라인 `npm install -g` + `doc-harness` 실행 스모크) |
| `LICENSE` | MIT 라이선스. `package.json` 의 `files` 에 포함되어 `@yangga/doc-harness` 배포 tarball 에 함께 담긴다 |
| `.github/workflows/` | 원본 저장소 CI(`ci.yml`)와 자동 배포(`release.yml`: `refs/heads/main` 대상 push 및 수동 `workflow_dispatch` 에서만 실행되며 `pnpm check`·`DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e`·아티팩트 SHA-256 교차 검증 후 공개 레지스트리 무인증 조회로 게시 여부를 판정. 미게시 버전에 대해서만 `NPM_TOKEN` 시크릿으로 `npm publish --provenance --access public` 및 `v<version>` GitHub Release 자동 생성(이미 공개된 릴리스는 건너뛰며, 미게시 npm 배포 중 초안 릴리스 복구 시 자산을 갱신해 현재 커밋 `--target` 으로 공개 전환). 이미 게시된 버전과 공개된 릴리스는 `NPM_TOKEN` 없이도 무변경 clean skip 하며, 이미 게시된 버전인데 공개 릴리스가 없거나 초안인 비정상 상태에서는 덮어쓰지 않고 오류로 중단) |
| `test/`, `e2e/` | 단위 테스트, 전 과정 테스트 |
| `docs/plan.md`, `docs/spec/` | 계획, 계약 |

번들은 `node_modules` 없이 돈다. 스킬·템플릿은 번들 안의 내장본이 원본이고 `init`, `upgrade`, `doctor` 가 이것을 쓴다.

## 프로젝트 레이아웃 (`init` 뒤)

"소유"는 [D3](../plan.md#주요-결정)의 구분이다.

- 하네스 소유: CLI 가 쓰고 관리하며 프로젝트가 고치지 않는다. 대조 방법은 행마다 다르다: `.agents/skills/dh-*/**` 와 `docs/policies/_template/**` 는 내장본과 한 글자라도 다르면 `doctor-harness-file-changed`(없으면 `-missing`), `dh.mjs` 는 `manifest.json` 의 `dhSha256`, `manifest.json` 은 실행 중인 번들의 주입값([config.md](config.md#manifestjson)), `.claude/skills/dh-*` 는 링크 판정(`doctor-claude-skill-link`). `doctor --fix` 가 되돌린다.
- 프로젝트 소유: 프로젝트가 고칠 수 있다. 필수 내용만 `doctor-adapter-missing` 이 본다.
- 데이터: CLI 가 쓰고 검사 규칙이 본다.

| 경로 | 소유 | 보호 | 내용 |
| --- | --- | --- | --- |
| `AGENTS.md` | 프로젝트 | 예 | 상시 규칙과 고정 지도. 필수 절 `## 늘 지킬 것`, `## 문서 지도` 와 고정 지도 링크 5개(`docs/policies/README.md`, `docs/glossary/README.md`, `docs/engineering/workflow.md`, `docs/engineering/harness.md`, `docs/README.md`). 32 KiB 이하 |
| `CLAUDE.md` | 프로젝트 | 예 | 앞머리 평문 영역(빈 줄·0열 평문 ATX 제목·필수 2줄만 허용)의 `@AGENTS.md` 줄 + Claude 전용 한 줄, 프로젝트 추가 지시는 그 아래 자유 작성([adapters.md](adapters.md#필수-내용-doctor-adapter-missing)) |
| `.agents/skills/dh-*/**` | 하네스 | 예 | 스킬 7개(원본, 커밋) |
| `.claude/skills/dh-*` | 하네스 | 예(`.claude/**`) | `../../.agents/skills/dh-*` 로 가는 상대 심볼릭 링크. 링크를 못 만드는 환경이면 복사본. 판정과 `--fix` 는 [adapters.md](adapters.md#스킬-링크-d11) |
| `.claude/settings.json` | 프로젝트 | 예 | Claude 훅. [adapters.md](adapters.md) |
| `.codex/hooks.json` | 프로젝트 | 예 | Codex 훅 |
| `.gemini/settings.json` | 프로젝트 | 예 | Gemini `context.fileName` 과 훅 |
| `tooling/doc-harness/dh.mjs` | 하네스 | 예 | CLI 번들(커밋). `manifest.json` 의 `dhSha256` 으로 대조 |
| `tooling/doc-harness/manifest.json` | 하네스 | 예 | 설치 버전. [config.md](config.md) |
| `tooling/doc-harness/config.json` | 프로젝트 | 예 | 프로젝트 설정. [config.md](config.md) |
| `lefthook.yml` | 프로젝트 | 예 | pre-commit `dh check --fast`, pre-push `dh check` |
| `.github/workflows/check.yml` | 프로젝트 | 예(`.github/**`) | CI job `check`, `gate` (`--stack ts-pnpm` 이면 두 job 모두 `pnpm` 활성화와 `pnpm install --frozen-lockfile` 포함) |
| `.github/CODEOWNERS` | 프로젝트 | 예(`.github/**`) | `--owner` 가 있을 때만 |
| `.gitattributes` | 프로젝트 | 예 | `tooling/doc-harness/dh.mjs -text`, `docs/**`·`.agents/**` `eol=lf` |
| `.gitignore` | 프로젝트 | 아니오 | 없으면 만들고, 있으면 끝에 마커 블록(`# >>> doc-harness >>>` ~ `# <<< doc-harness <<<`)을 덧붙인다(기본 `.claude/settings.local.json`; `--stack ts-pnpm` 이면 `node_modules`, `coverage`, `dist` 도 함께 포함) |
| `docs/README.md` | 프로젝트 | 아니오 | 문서 지도(색인). 에이전트가 문서를 더할 때 고치는 곳 |
| `docs/policies/README.md` | 프로젝트 | 예(`docs/policies/**`) | 정책·결정 규칙 |
| `docs/policies/registry.json` | 데이터 | 예 | 등록부. 초안·승인·시행·은퇴 전부. [lifecycle.md](lifecycle.md) |
| `docs/policies/_template/**` | 하네스 | 예 | 정책 3파일 템플릿. 영역 폴더와 같은 구조(`policy.md`, `questions/policy.md`, `decisions/policy.md`). `templates/policy/**` 내장본을 치환 없이 그대로 설치 |
| `docs/policies/<영역 폴더>/<이름>.md` | 데이터 | 예 | `시행` 정책 본문 |
| `docs/policies/<영역 폴더>/questions/<이름>.md` | 데이터 | 예 | 그 정책의 미결 질문 |
| `docs/policies/<영역 폴더>/decisions/<이름>.md` | 데이터 | 예 | 그 정책의 결정 기록 |
| `docs/draft-policies/<영역 폴더>/…` | 데이터 | 아니오 | `초안`·`승인` 정책 3파일(같은 구조) |
| `docs/changes/<id>/` | 데이터 | 아니오 | 열린 변경: `change.json`, `proposal.md`, `tasks.md`, `decisions.md` |
| `docs/changes/archive/<id>/` | 데이터 | 아니오 | 닫힌 변경. 기록이며 형식 검사만 받는다 |
| `docs/glossary/README.md`, `docs/glossary/<영역 폴더>.md` | 프로젝트·데이터 | 아니오 | 용어집(영역마다 파일 하나) |
| `docs/engineering/workflow.md`, `harness.md` | 프로젝트 | 아니오 | 작업 절차, 하네스 설명과 한계 |

- `docs/policies/` 에는 `시행` 정책만 둔다. `<이름>` 은 정책 본문 파일의 이름이고 세 파일이 같은 이름을 쓴다.
- `<id>` 는 `YYYY-MM-DD-<slug>` 다.
- `init` 은 `docs/draft-policies/.gitkeep`, `docs/changes/.gitkeep` 도 만든다.
- 영역 폴더는 registry 의 `domains.<코드>.folder` 가 정한다(정책이 0개여도 폴더를 알 수 있다).

### 보호 경로 (D10)

기본 보호 경로: `tooling/doc-harness/**`, `.agents/skills/dh-*/**`, `.claude/**`, `.codex/**`, `.gemini/**`, `AGENTS.md`, `CLAUDE.md`, `lefthook.yml`, `.github/**`, `.gitattributes`, `docs/policies/**`.

- `config.protectedPaths` 로 더할 수만 있고 뺄 수 없다.
- 보호하지 않는 곳: `docs/README.md`, `docs/draft-policies/**`, `docs/changes/**`, `docs/glossary/**`, `docs/engineering/**`.
- 가드가 보호 경로의 편집을 다루는 방법은 [adapters.md](adapters.md)에 있다.

## 파일 뷰

모든 검사기는 파일 뷰(`FileView`)만 읽는다. git 과 환경 변수는 파일 뷰를 만드는 `src/fs/` 만 읽는다.

```ts
interface FileView {
  paths(): readonly string[]; // 정렬된 저장소 기준 경로
  read(path: string): string; // UTF-8
  exists(path: string): boolean;
}
```

| 항목 | 규칙 |
| --- | --- |
| 루트 | `diskView(root, env)` 의 `root` 는 작업 트리의 최상위여야 한다. `git rev-parse --show-prefix` 가 빈 문자열이 아니면(하위 폴더를 준 경우) 오류. 경로 문자열을 비교하지 않으므로 대소문자를 무시하는 파일 시스템에서 철자 대소문자가 달라도 최상위로 인정한다 |
| 대상 파일 | `git ls-files --cached --others --exclude-standard -z` 의 합집합(추적 + 무시되지 않은 미추적) 중, 작업 트리에 실제로 있고 `lstat` 이 일반 파일인 것 |
| 건너뛰는 것 | 작업 트리에서 지웠지만 스테이징하지 않은 추적 파일, 심볼릭 링크(디렉터리 링크 포함), 디렉터리 |
| 환경 변수 | git 을 실행할 때 이름이 `GIT_` 로 시작하는 환경 변수를 모두 지운다(linked worktree 와 git 훅 안에서 `GIT_DIR` 등이 검사를 틀어지게 하기 때문) |
| 경로 | 저장소 루트 기준, 구분자 `/`. 정렬은 코드 단위 순서. `paths()` 는 고칠 수 없는(frozen) 배열을 돌려준다. POSIX 에서는 이름에 `\` 가 든 파일도 목록에 나오지만 오버레이는 그 경로를 바꾸지 못한다(아래) |
| 읽기 | UTF-8. 변환하지 않는다. 목록에 없는 경로(무시된 파일, 심볼릭 링크, `../` 로 저장소 밖)를 읽으면 `file not found` 오류다. 오버레이와 같다 |
| git 오류 | git 이 0 이 아닌 코드로 끝나면 git 의 stderr 의 마지막 `fatal:` 줄(없으면 첫 줄)을 담은 오류를 던진다(예: 저장소가 아니면 `fatal: not a git repository …`). 종료 코드가 아닌 오류, 곧 git 이 없거나(ENOENT) 출력이 버퍼 한도(256MiB)를 넘거나(ENOBUFS) 신호로 끝난 경우는 그대로 던진다. 종료 코드 1 을 "없음" 으로 읽는 것은 `rev-parse --verify --quiet`, `merge-base` 뿐이고 128(저장소 아님, safe.directory 거부, 손상)은 언제나 오류다 |
| 메모리 오버레이 | 파일 뷰 위에 추가·수정(`write`), 삭제(`remove`), 이동(`move`)을 메모리로 덮는다. 디스크를 건드리지 않는다. 없는 파일을 읽거나 지우면 오류. 이동할 곳에 이미 파일이 있으면 오류(`git mv` 와 같다. 덮어쓰려면 먼저 `remove`). 바꾸는 경로는 파일 뷰가 내는 정규 형태여야 한다: 빈 문자열, NUL(`\0`), 앞뒤 `/`, `\`, 빈·`.`·`..` 조각이 있으면 오류. 대소문자만 다른 경로는 다른 파일로 본다(git 과 같다). 그래서 대소문자를 무시하는 파일 시스템에서 디스크에 함께 둘 수 없는 두 경로가 오버레이에서는 함께 있을 수 있고, 이를 오버레이 결과를 디스크에 쓰는 쪽(S2 `change close` 5단계)이 다룬다. 예: `move('a.md', 'A.md')` 를 "`A.md` 쓰기 → `a.md` 삭제" 순서로 반영하면 새 파일이 지워지므로 삭제를 먼저 하거나 임시 이름을 거친다. 파일과 디렉터리가 겹치는 경로(`docs/x.md` 가 있는데 `docs` 를 쓰거나, `a.md` 가 있는데 `a.md/b.md` 를 쓰거나 그리로 이동)는 오류이고, 거부된 이동은 아무것도 바꾸지 않는다. 바탕 뷰가 다른 오버레이여서 바뀌어도 `paths()` 는 바뀐 바탕을 따른다. `change close` 와 `selftest` 가 쓴다 |

pre-commit 훅은 스테이징된 내용이 아니라 작업 트리를 본다(알려진 한계).

### 검사 대상에서 빼는 경로

| 검사 | 뺄 경로 |
| --- | --- |
| 참조(`policy:KEY`), 링크, 변경 내용, `stale-code` | `docs/changes/archive/**`, `docs/policies/_template/**`, `.claude/skills/**`, `tooling/doc-harness/**` |
| 모든 검사 | 심볼릭 링크(`lstat` 으로 건너뜀) |

규칙별 적용 범위는 [rules.md](rules.md)의 각 절에 있다.

## 템플릿 파일과 변수

`init`, `domain add`, `change new`, `policy new` 가 내장본의 CLI 변수를 치환해 쓴다. CLI 변수는 정규식 `\{\{[A-Z_]+\}\}` 에 맞는 것(예: `{{KEY}}`)뿐이다. 그 밖의 `{{…}}`(한국어 문장, `{{A, B}}` 등)는 사람(에이전트)이 채울 내용 자리표시자라서 CLI 가 치환하지 않는다.

치환과 이스케이프:

- JSON 템플릿(`templates/change/change.json`)은 먼저 `JSON.parse` 한 뒤 문자열 값 안의 변수만 치환하고 다시 직렬화한다(2칸 들여쓰기, 끝 줄바꿈 하나, [lifecycle.md](lifecycle.md#변경-폴더)의 키 순서). 이스케이프는 직렬화가 맡는다. registry 도 텍스트 치환 없이 [직렬화 규칙](lifecycle.md#직렬화)으로 쓴다.
- Markdown 템플릿은 텍스트 치환이다. 치환은 `String.prototype.replace` 에 함수를 넘겨 한다(문자열을 넘기면 값 안의 `$&`, `$1` 이 해석된다). Markdown 에 들어가는 사람 입력은 CLI 가 먼저 검증하고, 어기면 아무것도 쓰지 않고 이유를 stderr 로 내고 종료 코드 1 로 끝난다. 목표는 "CLI 가 쓴 값 때문에 검사(자리표시자, 주석 제거, 표 파싱, 원문 비교)에 걸리는 파일은 생기지 않는다" 이다.
  - 공통(아래 모든 입력값):
    - 비어 있지 않고 앞뒤 공백(`String.prototype.trim` 이 지우는 문자)이 없다. 공백만 있는 값도 여기서 거부된다(표에서 빈 칸으로 읽히기 때문).
    - 한 줄이다: 제어 문자(U+0000~U+001F, U+007F~U+009F. `\n`, `\r`, 탭 포함)와 줄 구분자(U+2028, U+2029)를 쓰지 않는다.
    - `{{`, `}}`, `<!--`, `-->` 를 쓰지 않는다. `{{` 는 `placeholder-left` 와 `change close` 거부에 걸리고, `<!--`·`-->` 는 [주석 제거](rules.md#공통-규칙)가 뒤 내용까지 지워 표·절 규칙을 깨뜨린다.
    - `placeholder-left` 와 같은 판정(`/\bTODO\b|\bTBD\b/`, 대소문자 구분)에 맞지 않는다. 정책 3파일에 들어간 값은 승인 때 `placeholder-left` 로 `approve` 를 막고 제목을 바꾸는 명령은 없기 때문이다. 정책 파일에 들어가지 않는 값(변경 제목)도 규칙을 하나로 두려고 같게 검증한다.
    - 코드 스팬 밖 본문에서 `malformed-reference` 에 걸리는 잘못된 `policy:<값>` 참조(키 형식 `^[A-Z]{2,8}-\d{3}$` 이 아닌 `\bpolicy:([A-Za-z0-9_-]+)`)를 쓰지 않는다.
  - `--title`(`change new`, `policy new`), `--name`(`domain add`): 공통 규칙에 더해 `[`, `]`, `|`, `\`, `<`, `` ` `` 를 쓰지 않는다. 제목은 `# <KEY>. <제목>`, `[<KEY>. <제목>](…)` 링크, registry `title` 에, 영역 이름은 `- 영역: <CODE> (<영역 이름>)` 메타와 `# 용어집: <영역 이름>` 에 그대로 들어가고 검사기는 원문 그대로 비교하기 때문이다. `\` 는 링크 텍스트 끝의 `]` 를 이스케이프하고, 원시 `<` 와 `` ` `` 는 정책 본문에서 `policy-body-ambiguous` 에 걸려 `policy approve` 를 영구 교착시킨다.
  - 표 칸에 들어가는 값(`policy decide`·`policy amend` 의 `--decision`, `--decider`, `--reason`): 공통 규칙에 더해 `|` 를 쓰지 않는다. `\` 는 쓸 수 있다(아래 행 형식에서 칸 값 뒤에 늘 공백이 와서 `\|` 가 되지 않는다).
  - CLI 가 쓰는 표 행은 `| ` + 칸 값들을 ` | ` 로 이은 것 + ` |` 이다(예: `| 2026-12-06 | 결정 | 홍길동 | 근거 |`). 칸 값은 검증한 그대로 쓰고 이스케이프하지 않는다.
  - `policy drop --reason` 은 해당 변경의 `docs/changes/<change>/decisions.md` 표에 남기며([lifecycle.md](lifecycle.md#명령)) 표 칸 규칙을 따른다.
  - 나머지 변수(`KEY`, `DOMAIN`, `FILE`, `ID`, `CREATED_AT`)는 CLI 가 만들거나 형식을 검증한 값이라 이스케이프가 필요 없다. 영역 코드 형식이 `TODO`·`TBD` 를 제외하므로 `KEY`·`DOMAIN` 도 `placeholder-left` 에 걸리지 않는다.

| 템플릿 | 만드는 파일 | 변수 |
| --- | --- | --- |
| `templates/policy/policy.md` | `docs/draft-policies/<영역 폴더>/<FILE>.md` | `{{KEY}}`, `{{TITLE}}`, `{{DOMAIN}}`, `{{DOMAIN_NAME}}`, `{{FILE}}` |
| `templates/policy/questions/policy.md` | `…/questions/<FILE>.md` | 같은 변수 |
| `templates/policy/decisions/policy.md` | `…/decisions/<FILE>.md` | 같은 변수 |
| `templates/change/change.json` | `docs/changes/<ID>/change.json` | `{{ID}}`, `{{TITLE}}`, `{{CREATED_AT}}` |
| `templates/change/{proposal,tasks,decisions}.md` | `docs/changes/<ID>/…` | `proposal.md`, `tasks.md` 는 `{{TITLE}}`. `decisions.md` 는 없음 |
| `templates/glossary/glossary.md` | `docs/glossary/<영역 폴더>.md` | `{{DOMAIN}}`, `{{DOMAIN_NAME}}` |

- 변수의 값: `KEY` 정책 키, `TITLE` 제목, `DOMAIN` 영역 코드, `DOMAIN_NAME` 영역 이름, `FILE` 정책 본문 파일의 이름에서 `.md` 를 뺀 것(예: `greeting-format`, 정책 3파일이 같은 값), `ID` 변경 id, `CREATED_AT` 변경을 연 날짜.
- 치환 뒤 남는 `{{` 는 한국어 내용 자리표시자뿐이어야 한다. 이 자리표시자는 `placeholder-left`(승인·시행 정책), `change close` 거부 조건(`proposal.md`, `tasks.md`)에서 걸린다.
- `docs/policies/_template/**` 는 치환하지 않고 내장본 그대로 둔다(`{{…}}` 가 차 있어도 예외).

템플릿이 정하는 정책 파일 형식은 [lifecycle.md](lifecycle.md)에 있다.

## CLI 명령

종료 코드(`hook` 을 뺀 모든 명령 공통. `hook` 은 [adapters.md](adapters.md#출력-계약)의 출력 계약을 따른다: 0 통과, 2 차단(위반), 내부 오류·사용법 오류는 비차단 오류 1 + stderr + 빈 stdout):

| 코드 | 뜻 |
| --- | --- |
| 0 | 통과. `doctor` 의 경고만 있을 때도 0(`--strict` 이면 1) |
| 1 | 위반: 규칙 위반을 보고했거나, 명령이 거부 조건으로 아무것도 하지 않고 끝남 |
| 2 | 내부 오류, 사용법 오류. 명령이 없거나(`usage` 를 stderr 로 출력) 모르는 명령(`dh: unknown command '<이름>'` 을 stderr 로 출력)이거나 처리기가 예외를 던졌을 때(`dh: <명령>: <메시지>` 를 stderr 로) |

- 명령은 정의하지 않은 인자를 받으면 사용법을 stderr 로 내고 2 로 끝난다(예: `rules --bogus`).
- 처리기 밖의 예외도 `dh: <메시지>` 를 stderr 로 내고 2 다. stdout 이나 stderr 를 읽는 쪽이 먼저 닫히면(EPIPE, `dh rules | head`, `dh check 2>&1 | head`) 남은 출력은 버리고 명령 자신의 종료 코드로 끝난다. `DH_DEBUG=1` 이면 처리기 밖 예외의 스택을 낸다([config.md](config.md#환경-변수)).

| 명령 | 하는 일 | 구현 |
| --- | --- | --- |
| `init <dir> [--stack none\|ts-pnpm] [--owner @핸들]` | 프로젝트 설치. 커밋하지 않는다. 거부 조건은 [lifecycle.md](lifecycle.md#init-의-거부-조건) | S3, S7 |
| `upgrade [<dir>] [--dry-run] [--allow-downgrade]` | 기존 설치 프로젝트의 하네스 소유 파일·번들·`.claude/skills/dh-*`·`manifest.json` 을 원자 교체로 갱신(스택 보존, 다운그레이드 기본 차단, 커밋하지 않는다). 동작과 거부 조건은 [lifecycle.md](lifecycle.md#upgrade-의-동작과-거부-조건) | CLI |
| `check [--fast] [--gate merge]` | 핵심 검사 63개와 그 밖의 검사. 조립은 [config.md](config.md#check-의-구성) | S1, S3 |
| `doctor [--fix] [--strict]` | 설치 상태 검사(경로 전 세그먼트 대소문자 일치 포함). `--fix` 는 모든 대상의 상위·리프 안전성을 먼저 전수 검증한 뒤 하네스 소유 파일, `.claude/skills`([adapters.md](adapters.md#스킬-링크-d11)의 순서), `manifest.json`(마지막 기록)을 임시 파일+`renameSync` 로 원자 교체해 되돌림(대소문자 변형 리프 정규화 포함). 인자 `--` 는 사용법 오류(2) | S3, S4 |
| `selftest [--on-disk]` | 자가 검증(D7). 규칙마다 실패 사례가 있는지도 확인. [config.md](config.md#selftest) | S1, S6 |
| `domain add <CODE> <folder> --name` | 영역과 빈 용어집 파일 추가 | S2 |
| `change new <slug> --title` | 변경 열기 | S2 |
| `change status [<id>]` | 변경 상태 보기 | S2 |
| `change close <id> [--dry-run]` | 변경 닫기 | S2 |
| `change retire <id> <KEY> [--superseded-by <KEY>]` | 변경의 `retires` 에 시행 정책을 올림 | S2 |
| `policy new <DOMAIN> <name> --title --change <id>` | 키 발급, 3파일 생성, `초안` 등록 | S2 |
| `policy decide <KEY> --decision --decider --reason [--question <번호>]` | 결정 행 추가. 결정자가 에이전트 이름이면 거부 | S2 |
| `policy approve <KEY>` | `초안` → `승인` | S2 |
| `policy reopen <KEY>` | `승인` → `초안` | S2 |
| `policy drop <KEY> --reason` | 초안·승인을 즉시 삭제하고 은퇴 | S2 |
| `policy amend <KEY> --decider --reason` | 승인·시행의 규칙 절 손질을 기록 | S2 |
| `policy rekey <OLD> [<NEW>] --change <id>` | 키 충돌 해소 | S2 |
| `stack ts-pnpm <glossary\|selftest>` | `ts-pnpm` 스택 어댑터 명령. `glossary` 는 내보낸 TypeScript 타입의 용어집 등록 여부(`ts-missing-term`, [rules.md](rules.md#스택-규칙))를 검사하고, `selftest` 는 임시 복사본에서 기준선 3종(`lint`·`knip`·`type-coverage`)과 금지 패턴 5종을 자가 검증([config.md](config.md#dh-stack-ts-pnpm-selftest)) | S7 |
| `hook <guard\|after-edit\|stop> --agent <claude\|codex\|gemini>` | 에이전트 훅 진입점(stdin JSON). [adapters.md](adapters.md) | S4 |
| `rules` | 검사 규칙 63개, doctor 항목 7개를 한 줄에 하나씩 `<id>` 탭 `<설명>` 으로 stdout 에 출력 | S0 |

`dh --version`(S0)은 명령이 아니라 옵션이라 위 표에 넣지 않는다(그래서 `skill-unknown-command` 의 대조 대상도 아니다). `<version> <sourceCommit>`(빌드 때 주입한 값, [config.md](config.md#빌드-때-주입하는-값)) 한 줄을 stdout 에 내고 0 으로 끝난다. 뒤에 인자가 더 있으면 사용법을 stderr 로 내고 2.

명령별 동작과 거부 조건은 [lifecycle.md 의 명령 절](lifecycle.md#명령)에 있다. `check`·`selftest` 는 [config.md](config.md), `init` 은 [lifecycle.md](lifecycle.md#init-의-거부-조건), `upgrade` 는 [lifecycle.md](lifecycle.md#upgrade-의-동작과-거부-조건), `hook` 은 [adapters.md](adapters.md)에 있다.

### `dh rules`

- 출력은 `src/rules/ids.ts` 의 `checkRules`(63줄, 정책 → 수명 주기 → 용어집 → 그 밖 순) 다음에 `doctorItems`(7줄)를 이어 70줄이다.
- 스택 어댑터 규칙(S7)은 `ids.ts` 에 별도 묶음으로 두고 이 출력에도, 63개에도 세지 않는다.
- ID 집합은 [rules.md](rules.md)와 같아야 하고 `test/spec/rules-ids.test.ts` 가 이를 단언한다.

### 문제 출력 형식

- 한 줄에 문제 하나: `파일:줄 규칙ID 메시지`. 파일은 저장소 기준 `/` 경로, 줄은 1부터.
- 출력 전에 파일(코드 단위 순서), 줄, 규칙 ID, 메시지 순으로 정렬한다. 입력 순서와 상관없이 출력이 같다.
- 핵심 검사는 첫 실패에서 멈추지 않고 모두 출력한다.
- 문제 줄은 stderr 에 쓴다(참고 구현과 같다). stdout 에는 아무것도 쓰지 않는다. 사용법·내부 오류 메시지도 stderr 다.
