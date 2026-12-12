# 프로젝트 문서

이 문서는 프로젝트 문서의 지도(색인)다. 에이전트가 새 문서를 더하거나 옮길 때는 이 파일을 함께 고친다.

## 디렉터리

| 디렉터리 | 내용 |
| --- | --- |
| [policies/](policies/) | `시행` 정책 문서, 키 등록부(`registry.json`), 정책 템플릿 |
| [draft-policies/](draft-policies/) | `초안`·`승인` 정책 문서(열린 변경에 소속) |
| [changes/](changes/) | 열린 변경과 닫혀 보관된 변경(`archive/`) |
| [glossary/](glossary/) | 영역별 용어집 |
| [engineering/](engineering/) | 작업 절차, 하네스 구조와 한계, 운영·절차 문서 |

## 주요 문서

- [정책 문서](policies/README.md): 정책 수명 주기, 의사결정 규칙, `policy:KEY` 참조 규칙
- [용어집](glossary/README.md): 영역별 용어, 코드 식별자, 쓰지 않는 말 규칙
- [작업 절차](engineering/workflow.md): 변경 열기부터 닫기까지의 TDD·문서 동기화 절차
- [하네스](engineering/harness.md): 검사 명령, git 훅, CI, 보호 경로, 알려진 한계
- [AGENTS.md](../AGENTS.md): AI 에이전트 상시 규칙과 고정 문서 지도
