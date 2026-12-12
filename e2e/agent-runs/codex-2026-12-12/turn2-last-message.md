완료했습니다.

- `greet(name: string)`이 입력을 그대로 보존해 `Hello, {name}!`을 반환합니다. [구현](<<SAMPLE_DIR>/src/example.ts:5>) / [테스트](<<SAMPLE_DIR>/src/example.test.ts:9>)
- `GREET-001` 정책이 시행 상태로 승격되었습니다. [정책](<<SAMPLE_DIR>/docs/policies/greetings/greeting.md:1>)
- 변경 `2026-12-12-add-greeting-function`을 닫아 보관했고, 열린 변경은 없습니다.
- 전체 검사 및 병합 게이트를 통과했습니다. 단, git 훅 미설치 경고는 남아 있습니다 (`lefthook install` 필요).
