# 계약: 설정과 manifest

`tooling/doc-harness/config.json`(프로젝트 설정)과 `tooling/doc-harness/manifest.json`(설치 버전), 빌드 때 주입하는 값, 기준 registry 찾기, `check` 의 구성. 관련 문서: [layout.md](layout.md), [lifecycle.md](lifecycle.md), [rules.md](rules.md), [adapters.md](adapters.md). 근거 결정은 [계획의 주요 결정](../plan.md#주요-결정)(D3, D7, D8, D9)이다.

## config.json

```json
{
  "schema": 1,
  "baseRef": "main",
  "testGlobs": ["**/*.test.*", "**/*.spec.*", "**/*_test.*", "**/test_*.*", "**/{test,tests,__tests__}/**"],
  "referenceExtensions": ["ts", "js", "md"],
  "protectedPaths": [],
  "checks": [{ "name": "typecheck", "run": "pnpm typecheck", "fast": false }]
}
```

예시의 `referenceExtensions` 와 `checks` 값은 모양을 보이기 위한 것이다.

| 키 | 형식 | 기본값 | 뜻 |
| --- | --- | --- | --- |
| `schema` | 정수 | `1` | 설정 형식 버전. `1` 만 유효 |
| `baseRef` | 문자열 | `main` | 기준 브랜치 이름. [기준 registry 찾기](#기준-registry-찾기)와 CI 트리거가 쓴다. `init` 이 git 저장소를 새로 만들 때의 초기 브랜치 이름이기도 하다 |
| `testGlobs` | 문자열 배열 | 위 예시의 5개 | 테스트 파일을 가려내는 glob |
| `referenceExtensions` | 문자열 배열(점 없는 소문자 확장자, `^[a-z0-9]+$`) | 언어 무관 29개: `ts`, `tsx`, `mts`, `cts`, `js`, `cjs`, `mjs`, `py`, `go`, `rs`, `java`, `kt`, `rb`, `swift`, `c`, `h`, `cpp`, `hpp`, `cs`, `php`, `json`, `jsonc`, `md`, `css`, `sql`, `sh`, `yml`, `yaml`, `html` (`defaultConfig` 와 같은 값) | `policy:KEY` 참조를 찾는 파일의 확장자 |
| `protectedPaths` | 문자열 배열(glob) | `[]` | 가드가 추가로 보호할 경로. 기본 보호 경로([layout.md](layout.md#보호-경로-d10))에 더할 뿐 빼지 못한다. 스택 어댑터도 여기에 더한다 |
| `checks` | `[{ name, run, fast }]` | `[]` | `check` 가 핵심 검사 뒤에 실행하는 프로젝트 명령 |

- `testGlobs` 와 `referenceExtensions` 의 기본값은 `init` 이 `defaultConfig` 와 같은 값으로 `config.json` 에 써 넣는다.
- 경로는 저장소 루트 기준이고 구분자는 `/` 다. glob 은 최소한 `*`(`/` 를 넘지 않음), `**`(`**/` 는 0개 이상의 디렉터리), `{a,b}` 를 지원해야 하고 위 기본값이 이것으로 표현된다.
- `checks[].name` 은 출력에 쓰는 이름, `run` 은 저장소 루트에서 셸로 실행하는 명령 문자열, `fast` 가 참이면 `check --fast` 에서도 실행한다.
- 모르는 키는 허용하지 않는다(오타가 조용히 무시되지 않게). 최상위 모르는 키와 `checks[]` 항목의 모르는·중복 키는 `config-invalid` 의 형식 오류이고 줄은 그 키의 줄이다. 빠진 키는 위 표의 기본값을 쓴다. `config.json` 을 쓸 수 없으면(읽을 수 없음, 형식 오류) 설정이 필요한 규칙(참조 규칙)은 실행하지 않는다. 문제는 틀린 키마다 하나씩 내고 메시지의 `<이유>` 는 위 표의 `읽을 수 없음`, `형식 오류` 그대로다.
- 파일은 2칸 들여쓰기 JSON, 파일 끝에 줄바꿈 하나다.

### `ts-pnpm` 스택 기본 설정

`init --stack ts-pnpm` 은 위 기본값에 다음 `protectedPaths` 와 `checks` 를 채운 `config.json` 을 쓴다.

- `protectedPaths` (8개): `package.json`, `tsconfig.json`, `eslint.config.ts`, `.prettierrc.json`, `.prettierignore`, `knip.json`, `vitest.config.ts`, `.dependency-cruiser.cjs`.
- `checks` (8개: `fast: true` 4개, `fast: false` 4개):

| `name` | `run` | `fast` |
| --- | --- | --- |
| `typecheck` | `pnpm typecheck` | `true` |
| `lint` | `pnpm lint` | `true` |
| `deps` | `pnpm deps` | `true` |
| `glossary` | `node tooling/doc-harness/dh.mjs stack ts-pnpm glossary` | `true` |
| `format` | `pnpm format:check` | `false` |
| `knip` | `pnpm knip` | `false` |
| `type-coverage` | `pnpm type-coverage` | `false` |
| `test` | `pnpm test` | `false` |

#### `ts-pnpm` `.prettierignore` 보호 계약 및 루트 실행 전제

`stacks/ts-pnpm/.prettierignore` 는 다음 경로를 반드시 제외한다.

- 정책·변경·Markdown 보호: `/docs/policies`, `/docs/draft-policies`, `/docs/changes`, `*.md`. Prettier 가 정책 본문 `## 규칙` 절의 GFM 표 열 패딩을 바꾸면 `rulesHash` 가 달라져 `policy-body-changed` 가 나고, `docs/policies/registry.json` 의 한 줄 직렬화([lifecycle.md](lifecycle.md#직렬화))와 변경 문서 형식이 깨진다.
- 하네스·에이전트 어댑터 보호: `/tooling/doc-harness`, `/.agents/skills`, `/.claude`, `/.codex`, `/.gemini`.
- 빌드·의존성·잠금 파일: `node_modules`, `/dist`, `/coverage`, `/pnpm-lock.yaml`.

Prettier CLI 는 기본적으로 현재 작업 디렉터리(`cwd`)의 `.prettierignore` 를 찾는다. 하위 디렉터리(예: `docs/draft-policies/`)에서 `prettier` 를 직접 실행하면 루트 `.prettierignore` 가 적용되지 않아 정책 파일이 포맷 대상에 노출될 수 있으므로, 반드시 저장소 루트에서 `pnpm format` / `pnpm format:check` 를 실행하거나 `--ignore-path <저장소 루트>/.prettierignore` 를 명시해야 한다.

### config-invalid

[D8](../plan.md#주요-결정). `config-invalid` 는 다음 중 하나일 때 난다. 메시지의 `<이유>` 는 이 목록의 항목이다.

| 이유 | 조건 |
| --- | --- |
| 읽을 수 없음 | `config.json` 이 없거나 JSON 이 아님 |
| 형식 오류 | `schema` 가 `1` 이 아님, 키의 형이 위 표와 다름(`referenceExtensions` 의 값이 `^[a-z0-9]+$` 가 아님 포함: `.ts`, `TS`, 빈 문자열은 어떤 파일과도 맞지 않는다), `checks` 항목이 객체가 아니거나 `name`·`run`·`fast` 외 키나 중복 키가 있음, `name`·`run` 이 없거나 공백뿐임, `fast` 가 불리언이 아님 |
| `referenceExtensions` 가 비었음 | 배열 길이 0 |
| `referenceExtensions` 에 코드 확장자가 없음 | 값이 모두 `md` 다(코드 파일이 있을 수 없어 시행 정책을 만들 수 없다) |
| `baseRef` 가 브랜치 이름이 아님 | `git check-ref-format --branch <값>` 이 거부함, 또는 값이 `HEAD` 이거나 `@` 를 포함하거나 `origin/`·`refs/` 로 시작함. 기준 registry 찾기가 값 앞에 `origin/`, `refs/heads/` 를 붙여 전체 ref 이름으로 풀기 때문에, 이런 값은 로컬에서 영구히 건너뛰거나 CI 에서 `base-ref-missing` 이 되거나(`origin/main`, `refs/heads/main`) 브랜치가 아닌 커밋으로 풀린다(`main~1`, `HEAD`) |
| `testGlobs` 가 코드를 테스트로 분류함 | `testGlobs` 가 탐침 경로 `src/a.<확장자>` 를 테스트로 분류함. `<확장자>` 는 `referenceExtensions` 에서 `md` 가 아닌 첫 값 |

형식 오류·읽을 수 없음은 설정을 쓸 수 없게 하지만(참조 규칙 건너뜀) 아래 네 이유는 설정을 쓸 수 있는 채로 둔다: `config-invalid` 만 더 내고 규칙은 그 설정으로 계속 돈다. 줄은 그 이유의 키(`referenceExtensions`, `baseRef`, `testGlobs`)가 있는 줄이다. `testGlobs` 이유는 키가 없을 수 없고(기본값은 코드를 테스트로 분류하지 않는다) `referenceExtensions` 가 비었거나 `md` 뿐이면 탐침이 없어 판정하지 않는다. `baseRef` 의 git 규칙은 검사기가 git 을 실행하지 않으므로([D7](../plan.md#주요-결정)) `src/checks/branch-name.ts` 가 `git check-ref-format --branch` 의 규칙(빈 이름·`HEAD`·`-` 로 시작·제어 문자·공백·`~^:?*[\`·`..`·`@{`·끝의 `.`·빈 구성 요소·`.` 로 시작하거나 `.lock` 으로 끝나는 구성 요소)을 순수 함수로 옮긴 것이고, 단위 테스트가 실제 `git check-ref-format --branch` 와 이름 목록으로 대조한다.

탐침은 흔한 경우만 잡는다. `selftest` 의 프로젝트 층도 같은 확장자(`md` 가 아닌 첫 값)로 탐침 파일 `__dh_selftest__/probe.<확장자>` 를 만든다([D7](../plan.md#주요-결정)).

## 코드 테스트 참조 분류

[D8](../plan.md#주요-결정). 대상 파일은 [layout.md](layout.md#파일-뷰)의 파일 뷰다.

| 분류 | 조건 |
| --- | --- |
| 참조 대상 | 확장자가 `referenceExtensions` 에 들고, [검사 제외 경로](layout.md#검사-대상에서-빼는-경로)에 들지 않는 파일. 이 파일에서 `policy:KEY` 를 찾는다 |
| 테스트 | 참조 대상 중 경로가 `testGlobs` 중 하나에 맞는 것 |
| 코드 | 참조 대상 중 확장자가 `md` 가 아니고, 테스트가 아니고, `docs/` 아래가 아닌 것 |

- 시행 정책의 코드 참조는 코드 파일에, 테스트 참조는 테스트 파일에 `policy:KEY` 가 1곳 이상 있어야 한다(`enforced-without-code-ref`, `enforced-without-test-ref`).
- Markdown 파일에서는 코드 블록과 코드 스팬 안의 `policy:KEY` 를 참조로 세지 않는다.
- `stale-code`([D6](../plan.md#주요-결정))는 "테스트가 아닌 코드 파일"의 내용에서 식별자를 단어로 찾는다.

## manifest.json

`init` 이 쓰고 `upgrade` 와 `doctor --fix` 가 다시 쓴다. 2칸 들여쓰기 JSON, 파일 끝에 줄바꿈 하나. 아래 값은 모양을 보이는 예시다.

```json
{
  "version": "0.1.0",
  "sourceCommit": "3449dce…",
  "stack": "none",
  "dhSha256": "…"
}
```

| 키 | 형식 | 값 |
| --- | --- | --- |
| `version` | 문자열 | 설치한 번들의 버전. 빌드 때 주입한 `package.json` 의 `version` |
| `sourceCommit` | 문자열 | 번들을 빌드한 원본 저장소의 `git rev-parse HEAD`. 빌드 때 주입 |
| `stack` | `none` 또는 `ts-pnpm` | `init --stack` 의 값 |
| `dhSha256` | 문자열 | `tooling/doc-harness/dh.mjs` 파일 내용의 SHA-256 을 소문자 16진수(64자)로 쓴 것 |

`doctor` 의 비교: `manifest.json` 은 허용된 4개 키(`version`, `sourceCommit`, `stack`, `dhSha256`)만 중복 없이 가져야 한다(중복·미등록 키나 JSON 형식 오류는 `doctor-harness-file-changed`). `version` 과 `sourceCommit` 은 실행 중인 번들의 주입값과, `dhSha256` 은 실행 중인 번들 파일의 SHA-256 과 대조한다. `stack` 은 실행 중인 번들 값과 대조하지 않지만 허용값(`none` 또는 `ts-pnpm`)인지 검증한다. 하나라도 어긋나면 `doctor-harness-file-changed` 를 내고 `doctor --fix` 가 manifest 를 다시 쓴다.

`upgrade` 의 계약: `upgrade` 는 실행 전 `manifest.json` 을 `parseJson` 으로 엄격 파싱해 허용 4키 외 미등록 키·중복 키, 빈 문자열, 허용되지 않은 `stack`(`none`·`ts-pnpm` 외), 유효하지 않은 `version`(`0.0.0-dev` 또는 SemVer 2.0.0 이 아님)이 있으면 폴백하지 않고 디스크 무변경·종료 코드 `1` 로 거부한다([lifecycle.md](lifecycle.md#upgrade-의-동작과-거부-조건)). 검증 통과 후에는 기존 `stack` 값을 그대로 보존한 채 하네스 소유 파일·번들·`.claude/skills/dh-*` 를 임시 파일+`renameSync` 로 원자 교체하고 `manifest.json` 을 항상 마지막에 기록한다. 이때 현재 번들의 `harnessOwnedFiles()` 에 대한 추가·덮어쓰기만 수행하며 폐지된 구 하네스 소유 파일은 자동 삭제하지 않는다.

한계: `dh.mjs` 를 고치면 검사 주체도 바뀌므로 의도적 변조는 잡지 못한다. `dhSha256` 도 같은 저장소 안의 파일이라 함께 고칠 수 있다. 가드와 CODEOWNERS, PR 리뷰에 맡긴다([D3](../plan.md#주요-결정)).

## 빌드 때 주입하는 값

`pnpm build` 가 esbuild 의 `define` 으로 번들에 넣는다.

| 상수 | 값 |
| --- | --- |
| `__DH_VERSION__` | `package.json` 의 `version` |
| `__DH_SOURCE_COMMIT__` | `git rev-parse HEAD`. 작업 트리에 변경(무시되지 않은 미추적 파일 포함, `git status --porcelain --untracked-files=normal`)이 있으면 끝에 `-dirty` 를 붙인다. 무시된 파일은 내장되지도 않으므로 `-dirty` 에 넣지 않는다 |

- 원본 저장소 루트가 커밋이 있는 git 저장소의 최상위가 아니면(`git archive` 사본, 커밋 0개, 다른 저장소 안에 푼 사본) `pnpm build` 는 이유를 적고 실패한다. 바깥 저장소의 `HEAD` 를 기록하지 않는다.
- `src/build-info.ts` 의 `version`, `sourceCommit` 이 이 값을 내보낸다. `dh --version` 이 `<version> <sourceCommit>` 한 줄로 출력한다. 상수가 정의되어 있지 않으면(번들하지 않은 소스를 직접 실행하거나 vitest 에서 돌릴 때) 둘 다 `0.0.0-dev` 다.
- 번들 파일은 `#!/usr/bin/env node` 로 시작하는 ESM 이고 UTF-8 로 쓴다(esbuild `charset: 'utf8'`, 한글을 `\uXXXX` 로 바꾸지 않는다). `scripts/gen-embedded.ts` 가 만드는 `src/embedded/files.ts` 에 스킬·템플릿·스택 파일(S1 부터 자가 검증 표본도)이 문자열로 들어 있어 `node_modules` 없이 동작한다.
- `pnpm check` 의 번들 스모크 `scripts/smoke.ts` 가 `dist/dh.mjs` 만 빈 임시 폴더에 복사해(`node_modules` 없음) shebang, 실행 권한, 심볼릭 링크 경유 실행, `rules` 70줄·종료 코드 0, `--version` 이 빌드가 주입한 값(`pnpm build` 가 `dist/build-info.json` 에 함께 적는다)과 같은지, 모르는 명령의 종료 코드 2, stdout 을 먼저 닫아도(EPIPE) `rules` 가 0 으로 끝나고 stderr 가 비는지, 빈 git 저장소에서 `check --fast` 가 위반으로 1 을 내는 것(stderr 에 문제 줄)과 stderr 를 먼저 닫아도 1 로 끝나고 stdout 이 비는지를 확인한다(`scripts/smoke.ts` 실행마다 timeout 은 10초다). 이어 마지막 단계 `scripts/pack-smoke.ts` 가 `npm pack` tarball 화이트리스트·`postinstall` 부재·격리 오프라인 `npm install -g` + `doc-harness` 실행을 확인한다(`scripts/pack-smoke.ts` 실행마다 기본 timeout 은 60초다).
- `init` 과 `upgrade` 가 복사할 번들 경로는 `Io.bundlePath`(진입점이 `realpathSync.native(fileURLToPath(import.meta.url))` 로 정규화한다)이고 테스트에서 주입할 수 있다.

## 기준 registry 찾기

[D9](../plan.md#주요-결정). `src/fs/base-registry.ts` 의 `findBaseRegistry({ root, baseRef, env })` 가 한다. 대상 파일은 `docs/policies/registry.json` 이다.

순서:

1. `HEAD` 가 가리키는 커밋이 없으면(커밋 0개) 비교하지 않는다.
2. 후보 ref 를 이 순서로 만든다: `GITHUB_BASE_REF` 가 비어 있지 않으면 `origin/<그 값>`, 그 다음 `origin/<baseRef>`, 그 다음 `<baseRef>`. 커밋으로 풀리는 첫 후보를 쓴다. 풀 때는 전체 이름(`refs/remotes/origin/<x>`, `refs/heads/<x>`)을 써서 같은 이름의 태그나 `origin/main` 이라는 로컬 브랜치에 가려지지 않게 한다. 출력에는 짧은 이름을 쓴다.
3. 후보가 모두 풀리지 않으면 `CI` 가 정확히 `true` 일 때 `base-ref-missing` 대상이고, 아니면 건너뛴다.
4. 찾은 ref 와 `HEAD` 의 merge-base 를 구한다.
   - merge-base 가 `HEAD` 자신이면(기준 브랜치 위) `HEAD` 와 `HEAD~1` 둘 다를 기준 커밋으로 쓴다.
   - 아니면 merge-base 하나를 쓴다.
   - 얕은 클론(`git rev-parse --is-shallow-repository` 가 `true`)에서 merge-base 가 없거나 기준 브랜치 위인데 `HEAD~1` 이 없으면, 이력이 잘려 판단할 수 없다. `CI=true` 면 `missing`(`base-ref-missing`, `fetch-depth: 0` 안내), 아니면 건너뛴다.
   - 얕은 클론이 아닌데 공통 조상이 없으면(관련 없는 이력) 기준 커밋이 없는 것으로 본다(`null`). D9 에 없는 경우라 이 계약이 정한다.
5. 기준 커밋마다 그 커밋의 registry 내용을 읽는다. 기준 커밋이 없거나(부모 커밋 없음 포함) 그 커밋의 `docs/policies/registry.json` 이 일반 파일 blob(mode `100644`·`100755`)이 아니면(없음, 심볼릭 링크, gitlink) 그 기준은 `null` 이고 빈 registry 로 취급한다.

git 이 저장소가 아님·safe.directory 거부 등으로 실패하면(종료 코드 128) 건너뛰지 않고 내부 오류(종료 코드 2)다. 커밋 0개(unborn `HEAD`)만 `no-commits` 로 건너뛴다.

결과(`BaseRegistryResult`):

| 종류 | 필드 | 뜻 | 검사 입력의 `baseRegistry` |
| --- | --- | --- | --- |
| `skip` | `reason`: `no-commits`, `ref-not-found`, `shallow` | 비교하지 않는다. 로컬에서 ref 를 못 찾거나 얕은 클론이면 건너뛰었다고 출력한다 | 비교 안 함 |
| `missing` | `reason`: `ref-not-found` 또는 `shallow`, `refs`: 찾아 본 후보(`shallow` 는 찾은 ref 하나) | `CI=true` 인데 ref 를 못 찾았거나 얕은 클론이라 기준 커밋을 정할 수 없음 | 찾지 못함(`base-ref-missing`) |
| `found` | `ref`, `registries`: 문자열 또는 `null` 의 배열(길이 1 또는 2) | 기준 registry 들. `registry-key-dropped` 는 각각에 대해 판정한다 | 찾음 |

- git 은 모든 호출에서 `GIT_` 로 시작하는 환경 변수를 지우고 실행한다.
- 한계: 기준 브랜치에 여러 커밋을 직접 push 하면 마지막 커밋만 비교된다. 최종 판정은 PR 의 CI 다.
- 한계: 커밋이 하나뿐인 저장소도 `--depth 1` 로 클론하면 git 이 얕은 저장소로 표시하므로, 기준 브랜치 위의 `HEAD~1` 이 원래 없는 것인지 잘린 것인지 구분하지 못해 CI 에서 `missing`/`shallow` 가 된다. CI 는 `fetch-depth: 0` 을 요구하므로 받아들인다.

## check 의 구성

검사기는 입력 `{ files, baseRegistry, gate, config }` 만 받는다([D7](../plan.md#주요-결정)). `files` 는 [파일 뷰](layout.md#파일-뷰), `gate` 는 병합 게이트 여부다. git 과 환경 변수는 이 입력을 만드는 `src/fs/` 만 읽는다.

| 명령 | 구성 |
| --- | --- |
| `check --fast` | 핵심 검사 63개 + `config.checks` 중 `fast: true` 인 명령 |
| `check` | 핵심 검사 → `doctor` → `selftest` → `config.checks` 전부 |
| `check [--fast] --gate merge` | 위와 같고, `gate` 를 켜서 `open-change-on-merge` 도 판정한다 |

- 핵심 검사의 결과는 첫 실패에서 멈추지 않고 모두 출력한다.
- 인자는 `--fast` 와 `--gate merge` 를 순서 없이, 각각 한 번만 받는다. 모르는 옵션, 값 없는 `--gate`, `merge` 가 아닌 값, 되풀이, 위치 인자는 사용법을 stderr 로 내고 2 다.
- 저장소 루트는 `cwd` 가 속한 git 작업 트리의 최상위라 하위 폴더에서 돌려도 같다. git 저장소가 아니면 내부 오류(2)다.
- 기준 registry 를 건너뛰면(`skip`) `dh: base registry comparison skipped (<이유>)` 한 줄을 stderr 에 낸다. 설정을 쓸 수 없으면 기준 registry 를 찾지 않고 알림도 없다.
- 종료 코드: 문제나 실패한 명령이 하나라도 있으면 1, 없으면 0, 내부 오류는 2([layout.md](layout.md#cli-명령)).
- 전체 `check`(비 `--fast`)는 핵심 검사 → `doctor` → `selftest` → `config.checks` 네 단계를 모두 순서대로 실행하며, 앞 단계가 실패해도 뒤 단계를 계속 실행한다. `selftest` 는 모두 통과하면 출력 없이 지나가고 실패가 있으면 실패 줄과 요약 줄을 stderr 에 낸다.
- `config.checks` 는 정의한 순서대로 모두 실행하며, 하나가 실패해도 멈추지 않고 남은 항목을 계속 실행한다. 저장소 루트에서 `GIT_` 환경 변수를 모두 제거한 뒤 셸로 실행하며, 출력 버퍼 상한은 256 MiB(`1 << 28`), 항목당 실행 시간 상한은 5분(300,000 ms)이다. 통과(종료 코드 0) 시 출력이 없고, 실패(종료 코드 ≠ 0, 신호 종료, 시간 초과·버퍼 초과 등 실행 오류) 시 stderr 에 `dh: check "<name>" failed (<exit N|signal SIG|error: ...>)` 한 줄과 이어서 그 명령의 출력(stdout·stderr, 비어 있지 않으면 끝 줄바꿈 보장)을 stderr 로 출력한다. stdout 은 비운다.
- `doctor-git-hooks` 경고는 종료 코드에 영향이 없다. `doctor --strict` 에서만 실패다.

## selftest

[D7](../plan.md#주요-결정)과 계획의 "테스트 계획" 2. `dh selftest [--on-disk]`. S1 이 러너, 번들 층 사례, 프로젝트 층 탐침과 `dh selftest` 를 만들고, S6 이 `--on-disk` 를 구현한다.

| 층 | 입력 | 판정 |
| --- | --- | --- |
| (가) 번들 층 | 내장 최소 프로젝트(표본) + 기본 설정 위에 사례별 변형을 [메모리 오버레이](layout.md#파일-뷰)로 덮는다. `registry-key-dropped`, `open-change-on-merge` 사례는 검사 입력의 `baseRegistry`, `gate` 로 만든다 | 변형 없는 기준선은 문제 0건. 실패 사례는 기대한 규칙 ID 와 파일이 정확히 나와야 한다. 검사 규칙 63개 모두 실패 사례가 1개 이상이 아니면 실패 |
| (나) 프로젝트 층 | 실제 프로젝트 파일 뷰와 실제 `config.json` 위에 탐침 파일 `__dh_selftest__/probe.<확장자>`(확장자는 [config-invalid](#config-invalid)와 같은 `md` 가 아닌 첫 값)를 메모리로 덮는다 | 모르는 키 참조 → `unknown-reference`, 합성 초안 참조 → `draft-reference`, 합성 은퇴 키 재등록 → `retired-key-reused` 가 각각 나와야 한다 |

- 통과 사례도 둔다: Markdown 코드 스팬 안의 `policy:KEY` 는 참조가 아님, `승인` 정책 참조 허용, `docs/` 안의 초안 언급 허용, 보관된 변경 안의 은퇴 키 언급 허용, `retires` 에 오른 시행 정책의 참조 0곳 허용.
- 프로젝트 층의 세부: 탐침마다 프로젝트 뷰 위에 오버레이를 덮고 탐침 파일에 `policy:<키>` 한 줄을 쓴다. 합성 키는 `SELFTEST-<번호>` 로 `policies`·`retired` 의 어떤 키와도 겹치지 않는 번호를 앞에서부터 고른다(영역이 하나도 없는 새 프로젝트도 통과한다). 합성 항목은 오버레이의 registry 에만 있다: 합성 초안 정책(경로 `docs/draft-policies/selftest/<키>.md`)과, `policies` 와 `retired` 양쪽에 올린 합성 키. 합성 항목은 `unknown-domain` 처럼 관계없는 문제를 더 낼 수 있으므로 판정은 "탐침을 덮기 전의 프로젝트 검사 결과에 없던 문제(규칙, 파일 다중집합의 차)에 기대한 (규칙, 파일)이 있다" 이다: `unknown-reference`, `draft-reference` 는 탐침 파일, `retired-key-reused` 는 `docs/policies/registry.json`. 설정을 쓸 수 없거나(`config-invalid` 가 하나라도 있음, `md` 가 아닌 확장자가 없는 경우 포함) `registry.json` 을 읽을 수 없으면 탐침을 돌리지 않고 `FAIL project:setup expected=- actual=<그 문제들의 규칙@파일>` 한 줄만 낸다(충돌하지 않는다).
- 출력: 한 줄에 `PASS <이름> expected=<기대> actual=<실제>` 또는 `FAIL …`, 끝에 `selftest: <통과> passed, <실패> failed`. 하나라도 어긋나면 종료 코드 1. `<기대>`·`<실제>` 는 `규칙@파일` 을 정렬해 `,` 로 이은 것이고 비면 `-` 이다. 번들 층 사례의 이름은 사례 이름 그대로이고 기대는 사례의 `expected`(정확한 다중집합 일치)다. 규칙 덮개는 검사 규칙마다 `coverage:<규칙 ID>` 한 줄이다: 기대는 그 규칙 ID, 실제는 어떤 사례가 그 규칙을 기대하면 그 규칙 ID, 아니면 `-`(FAIL). 프로젝트 층 줄 이름은 `project:unknown-reference`, `project:draft-reference`, `project:retired-key-reused`, `project:setup`. 규칙 덮개 줄은 사례 줄 뒤, 프로젝트 층 줄은 그 뒤에 나온다. 통과 사례(`expected` 가 빈 것)가 번들 층 기준선이다.
- `--on-disk`: 번들 층 사례 전체를 임시 디렉터리의 격리된 git 저장소에 실제 파일로 쓰고, `node <번들> check --fast`(`gate: true` 사례는 `--gate merge` 포함)를 자식 프로세스로 실행해 검증한다(e2e 용). 작업 트리는 건드리지 않는다.
  - `baseRegistry` 조건은 실제 git 커밋·브랜치(`found`: 기준 1개는 `main` 에서 분기한 `feature`, 2개 이상은 `main` 의 `HEAD`·`HEAD~1` 로 배치하고 3개 이상이면 뒤쪽의 마지막 non-null 항목을 `HEAD~1` 에 둔다)와 환경 변수(`missing`: `CI=true` + 미존재 기준 브랜치 또는 `--depth 1` 얕은 클론, 그 외에는 `CI`·`GITHUB_BASE_REF` 를 제거하고 `NODE_PATH=""` 와 격리된 `HOME` 을 쓴다)로 재현한다.
  - `base-ref-missing: config.json is unreadable too` 사례는 `check` CLI 계약("설정을 쓸 수 없으면 기준 registry 를 찾지 않고 알림도 없다")에 따라 `--on-disk` 기대값(`onDiskExpected`)을 `config-invalid` 만으로 판정한다.
  - 각 사례는 종료 코드(기대 문제 0건이면 0, 1건 이상이면 1), 빈 stdout, 허용된 건너뜀 안내(`dh: base registry comparison skipped (...)`) 외의 예기치 않은 stderr 없음, `규칙@파일` 다중집합의 정확한 일치를 모두 만족해야 `PASS` 다. 이어서 63개 검사 규칙 덮개(`coverage:<규칙 ID>`)를 확인한다.
  - 임시 디렉터리(`TMPDIR`, Windows 는 `TEMP`/`TMP`)가 `cwd` 또는 현재 git 저장소 루트 내부를 가리키면 빈 임시 디렉터리를 즉시 지우고 내부 오류(2)로 실패하며, 완료 시와 `SIGINT`/`SIGTERM` 수신 시 임시 디렉터리를 정리한다. `io.bundlePath` 가 없거나 인자가 `[]`·`['--on-disk']` 외의 값(중복 `--on-disk`, `--`, 모르는 옵션 등)이면 종료 코드 2 다.
- 표본은 원본 저장소의 `selftest/project/` 에 두고(내장 루트 `selftest`) `src/selftest/sample.ts` 가 `selftest/project/` 를 뗀 경로 → 내용 표로 내보낸다. 표본은 기준선에서 검사 규칙 63개 모두 문제 0건이어야 한다. eslint 와 prettier 는 `selftest/` 를 보지 않는다([layout.md](layout.md#원본-저장소-레이아웃)).

### `dh stack ts-pnpm selftest`

`ts-pnpm` 스택의 도구 설정이 금지 패턴 5종을 실제로 잡는지 격리 복사본에서 검증한다.

- 출력 스트림과 형식: 모든 결과 줄과 요약 줄을 `stdout` 으로 출력한다(`stderr` 는 사용법·내부 오류 시에만 사용). 항목마다 `PASS <이름> expected=<기대> actual=<실제>` 또는 `FAIL <이름> expected=<기대> actual=<실제>` 한 줄을 내고, 끝에 `stack-selftest: <통과> passed, <실패> failed` 를 붙인다. 하나라도 `FAIL` 이면 종료 코드 1, 모두 `PASS` 면 종료 코드 0 이다.
- 사전 조건:
  - `tooling/doc-harness/config.json` 이 유효하고 `config-invalid` 문제가 0건이어야 한다(위반 시 `FAIL setup expected=pass actual=<규칙 목록>` 1줄로 종료).
  - `config.checks` 에 `lint`, `knip`, `type-coverage` 항목이 모두 있어야 한다(누락 시 `FAIL setup expected=pass actual=missing-checks:<이름,...>`).
  - 저장소 루트에 `node_modules` 디렉터리가 있어야 한다(없으면 `FAIL setup expected=pass actual=node_modules 가 없다. 먼저 pnpm install 을 실행한다`).
  - 임시 디렉터리(`TMPDIR`, Windows 는 `TEMP`/`TMP`)가 저장소 루트 내부(심볼릭 링크 및 대소문자 변형 경로 포함)를 가리키지 않아야 한다. 내부를 가리키면 생성한 빈 임시 디렉터리를 즉시 삭제하고 `FAIL setup expected=pass actual=<이유>` 를 반환한다.
- 격리 복사 및 정리: `.git`, 루트 `dist`·`coverage`, 모든 깊이의 `node_modules`, 심볼릭 링크·특수 파일을 건너뛰고 임시 디렉터리에 프로젝트를 복사한 뒤 루트 `node_modules` 만 심볼릭 링크로 연결한다. 실행 완료 시와 `SIGINT`/`SIGTERM` 수신 시 임시 디렉터리를 정리해 원본 작업 트리를 변경하지 않는다.
- 기준선 3종(`expected=pass`): `baseline:lint`, `baseline:knip`, `baseline:type-coverage`.
- 금지 패턴 표본 5종(`expected=fail`, 각 표본 파일을 임시 복사본에 단독 기록 후 실행·삭제):

| 이름 | 대상 `check` | 임시 표본 파일 | 기대 실패 시그니처 |
| --- | --- | --- | --- |
| `explicit-any` | `lint` | `src/__dh_selftest_explicit_any.ts` | `@typescript-eslint/no-explicit-any` (단독 위반) |
| `type-assertion` | `lint` | `src/__dh_selftest_type_assertion.ts` | `@typescript-eslint/consistent-type-assertions` |
| `ts-ignore` | `lint` | `src/__dh_selftest_ts_ignore.ts` | `@typescript-eslint/ban-ts-comment` |
| `unused-file` | `knip` | `src/__dh_selftest_unused_file.ts` | `src/__dh_selftest_unused_file.ts` |
| `type-coverage-drop` | `type-coverage` | `src/__dh_selftest_type_coverage.ts` | 타입 커버리지 목표 미달 출력(`type coverage rate...lower than the target`) |

- 판정 및 충돌 처리:
  - 해당 도구의 `baseline:<check>` 가 실패하면 그 도구에 속한 표본은 실행하지 않고 즉시 `FAIL <이름> expected=fail actual=baseline-failed:<check>` 처리한다.
  - 표본 실행이 비정상 종료(`exitCode !== 0`)하더라도 출력(`stdout`/`stderr`)에 기대 실패 시그니처가 포함되지 않으면 `FAIL <이름> expected=fail actual=unexpected-failure(missing:<시그니처>)` 로 판정한다.
  - 임시 복사본에 표본 경로가 이미 존재하면 덮어쓰지 않고 해당 케이스만 `FAIL <이름> expected=fail actual=target-exists:<경로>` 를 기록한다.

### git 훅과 CI

| 곳 | 내용 |
| --- | --- |
| `lefthook.yml` | pre-commit 은 `dh check --fast`, pre-push 는 `dh check`. 실행 전에 `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_PREFIX` 를 지운다 |
| `.github/workflows/check.yml` | 트리거: `pull_request` 와 `baseRef` 브랜치의 `push`. 기능 브랜치 push 만으로는 돌지 않는다. `--stack none` 은 두 job 모두 checkout(`fetch-depth: 0`) → setup-node 22 뒤에 실행하고, `--stack ts-pnpm` 은 두 job 모두 checkout(`fetch-depth: 0`) → `pnpm/action-setup@v4` → setup-node 22(`cache: pnpm`) → `pnpm install --frozen-lockfile` 뒤에 실행한다 |
| job `check` | `node tooling/doc-harness/dh.mjs check` |
| job `gate` | `node tooling/doc-harness/dh.mjs check --fast --gate merge`. 리뷰 기간에는 이 job 만 실패해 다른 위반과 구분된다 |

- `--stack ts-pnpm` 으로 초기화한 프로젝트는 `init` 다음 할 일 안내대로 초기 커밋 전에 `pnpm install` 을 실행해 `pnpm-lock.yaml` 을 함께 커밋해야 CI 의 `pnpm install --frozen-lockfile` 이 통과한다.

- lefthook 은 프로젝트가 설치한다. 복제 뒤 `lefthook install` 을 사람이 한 번 실행해야 한다. 훅 위치는 `git rev-parse --git-path hooks` 로 찾는다(worktree 에서는 `.git` 이 파일이다).
- 알려진 한계: pre-commit 은 스테이징된 내용이 아니라 작업 트리를 검사한다.

## 환경 변수

| 변수 | 쓰는 곳 | 뜻 |
| --- | --- | --- |
| `CI` | 기준 registry 찾기 | `true` 이면 ref 를 못 찾을 때, 그리고 얕은 클론이라 merge-base 나 `HEAD~1` 이 잘렸을 때 `base-ref-missing`(끄면 건너뜀) |
| `GITHUB_BASE_REF` | 기준 registry 찾기 | PR 의 기준 브랜치. 후보 ref 의 첫 번째 |
| `GIT_*` | `src/fs/git.ts` | 모두 지우고 git 을 실행 |
| `DH_DEBUG` | 진입점(`src/main.ts`) | `1` 이면 처리기 밖 예외(종료 코드 2)의 메시지 대신 스택을 stderr 에 출력 |
| `DH_ALLOW_PROTECTED` | `hook guard` | `1` 이면 가드가 보호 경로 편집을 통과시킨다. [adapters.md](adapters.md) |
| `DH_HOOK_LOG` | `hook` | 있으면 훅 호출을 그 파일에 한 줄씩 기록한다. [adapters.md](adapters.md) |
| `DH_E2E_REQUIRE_LEFTHOOK` | e2e | `1` 이면 lefthook 단계를 건너뛰지 않고 실패한다 |
