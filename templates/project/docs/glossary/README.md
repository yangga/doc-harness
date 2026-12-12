# 용어집

용어집은 코드, 정책, 문서가 같은 개념을 같은 말로 부르도록 맞추는 기준이다. 영역은 [registry.json](../policies/registry.json) 의 `domains` 와 일대일로 대응하며, 영역마다 파일 하나(`docs/glossary/<영역 폴더>.md`)를 둔다.

## 영역 추가

새 영역은 원칙적으로 사람에게 확인을 받은 뒤 아래 명령으로 추가한다(단, [registry.json](../policies/registry.json) 의 `domains` 가 비어 있는 `{}` 초기 상태이고 새 정책 작성을 포함한 요청에 한해 추천 영역으로 먼저 추가해 초안 본문·미결 질문·`node tooling/doc-harness/dh.mjs check --fast` 를 마친 뒤 확인을 받을 수 있으며, 사람이 다른 영역을 택하면 미사용 초안은 `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason "<이유>"` 로 포기하고 보호 경로인 `registry.json` 미사용 영역 항목과 `docs/glossary/<folder>.md` 정리는 사람에게 직접 수정 또는 `DH_ALLOW_PROTECTED=1` 세션을 요청한다). 이 명령은 [registry.json](../policies/registry.json) 에 영역을 등록하고 빈 용어집 파일을 만든다.

```sh
node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name "<영역 이름>"
```

- `<CODE>`: 대문자 2~8자(`TODO`, `TBD` 제외).
- `<folder>`: 소문자 kebab-case 이름. 용어집 파일 이름(`<folder>.md`)과 정책 영역 폴더 이름이 같다.

## 파일 형식

```markdown
# 용어집: <영역 이름>

- 영역: <CODE> (<영역 이름>)

| 용어 | 코드 | 정의 | 쓰지 않는 말 |
| --- | --- | --- | --- |
| 인사말 | `Greeting`, `formatGreeting` | 사용자에게 출력하는 환영 문구 | 환영 메시지 |
```

- 제목은 `# 용어집: <영역 이름>`, 메타 줄은 `- 영역: <CODE> (<영역 이름>)` 으로 [registry.json](../policies/registry.json) 과 일치해야 한다.
- 표는 `| 용어 | 코드 | 정의 | 쓰지 않는 말 |` 4열 표 하나만 둔다.
- **용어**: 문서와 정책에서 쓰는 대표 이름. 저장소 전체에서 한 번만 정의한다.
- **코드**: 그 용어를 구현하는 식별자를 백틱으로 감싸 쉼표로 나열한다. 대응 코드가 없으면 `없음` 으로 쓴다. 한 식별자는 한 용어에만 속한다.
- **정의**: 한두 문장으로 뜻을 적는다.
- **쓰지 않는 말**: 같은 뜻으로 쓰지 않을 말을 쉼표로 나열한다. 없으면 `없음` 으로 쓴다. 다른 용어 이름을 넣을 수 없다.

## 검사 규칙과 유지

`node tooling/doc-harness/dh.mjs check` 가 용어집 형식과 일관성을 언어에 무관하게 검사한다.

- `stale-code`: 코드 칸에 적은 식별자가 테스트가 아닌 코드 파일 어디에도 단어로 나오지 않으면 실패한다. 코드 이름을 바꾸거나 지우면 같은 변경에서 용어집의 코드 칸도 함께 고친다.
- `avoided-word`: 문서(`docs/` 와 `AGENTS.md`, `CLAUDE.md`. 용어집·보관된 변경·정책 템플릿 제외) 본문에 쓰지 않는 말이 나오면 실패한다. 코드 블록, 코드 스팬, 링크 대상은 제외한다.
- 기존 용어의 이름이나 정의를 바꾸거나 용어를 삭제할 때는 진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다.
- 정책 작성 시 용어 사용 규칙은 [정책 문서](../policies/README.md), 전체 검사 구성은 [하네스](../engineering/harness.md) 를 본다.
