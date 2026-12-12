import { describe, expect, it } from 'vitest';

import { formatProblem } from '../../src/output.ts';
import { selftestCases } from '../../src/selftest/cases.ts';
import { checkSample } from '../helpers/checks.ts';

/** Exact `file:line rule message` lines of one selftest case per rule, as rules.md defines them. */
const rows: readonly (readonly [string, readonly string[]])[] = [
  [
    'registry-invalid: git conflict marker',
    [
      'docs/policies/registry.json:9 registry-invalid registry.json 을 읽을 수 없다: git 충돌 표식이 남아 있다',
    ],
  ],
  [
    'registry-invalid: unknown status',
    [
      'docs/policies/registry.json:7 registry-invalid registry.json 을 읽을 수 없다: policies[1].status 는 초안, 승인, 시행 중 하나여야 한다',
    ],
  ],
  [
    'domain-format: TODO is not a domain code',
    [
      'docs/policies/registry.json:4 domain-format 영역 "TODO" 는 대문자 2~8자 코드(TODO·TBD 제외), 비어 있지 않은 name, 소문자 kebab-case folder 를 가져야 한다',
    ],
  ],
  [
    'duplicate-key: the same entry twice (so duplicate-path too)',
    [
      'docs/policies/registry.json:8 duplicate-key 키 GREET-001 가 registry 에 두 번 이상 등록됐다',
      'docs/policies/registry.json:8 duplicate-path GREET-001 와 GREET-001 가 같은 경로 docs/policies/greeting/greeting-format.md 를 쓴다',
    ],
  ],
  [
    'key-format: retired supersededBy',
    [
      'docs/policies/registry.json:10 key-format 키 "greet-3" 는 영역 코드-숫자 3자리 형식이어야 한다(예: GREET-001)',
    ],
  ],
  [
    'unknown-domain: the key prefix is not a domain',
    [
      'docs/policies/registry.json:7 unknown-domain QUOTA-001 의 영역 QUOTA 가 registry 의 domains 에 없다. 영역은 dh domain add 로 더한다',
    ],
  ],
  [
    'path-format: file name is the key (the old files are then unregistered)',
    [
      'docs/draft-policies/greeting/decisions/greeting-ending.md:1 unregistered-file docs/draft-policies/greeting/decisions/greeting-ending.md 는 registry.json 에 등록된 정책의 본문, 미결 질문, 결정 기록이 아니다',
      'docs/draft-policies/greeting/greeting-ending.md:1 unregistered-file docs/draft-policies/greeting/greeting-ending.md 는 registry.json 에 등록된 정책의 본문, 미결 질문, 결정 기록이 아니다',
      'docs/draft-policies/greeting/questions/greeting-ending.md:1 unregistered-file docs/draft-policies/greeting/questions/greeting-ending.md 는 registry.json 에 등록된 정책의 본문, 미결 질문, 결정 기록이 아니다',
      'docs/policies/registry.json:7 path-format GREET-002 의 경로는 docs/policies/ 또는 docs/draft-policies/ 아래 영역 폴더/읽을 수 있는 kebab 이름.md 여야 하고 키를 이름으로 쓰면 안 된다',
    ],
  ],
  [
    'domain-folder: policy is in another folder than its domain folder',
    ['docs/policies/registry.json:7 domain-folder GREET-002 는 greeting/ 안에 있어야 한다'],
  ],
  [
    'domain-folder: two domains declare the same folder (the second has no glossary file)',
    [
      'docs/policies/registry.json:4 domain-folder greeting/ 는 이미 GREET 정책의 폴더다. 다른 영역은 자기 폴더를 쓴다',
      'docs/policies/registry.json:4 glossary-domain-missing 영역 HELLO (안부) 의 용어집 파일이 docs/glossary/ 에 없다',
    ],
  ],
  [
    'duplicate-path: a second policy points at the same file',
    [
      'docs/policies/registry.json:8 duplicate-path GREET-004 와 GREET-001 가 같은 경로 docs/policies/greeting/greeting-format.md 를 쓴다',
    ],
  ],
  [
    'missing-file: questions file is missing',
    [
      'docs/policies/registry.json:7 missing-file docs/draft-policies/greeting/questions/greeting-ending.md 가 없다',
      'docs/draft-policies/greeting/greeting-ending.md:6 broken-link 링크 대상 questions/greeting-ending.md 이 없다',
    ],
  ],
  [
    'unregistered-file: a stray questions file',
    [
      'docs/policies/greeting/questions/stray.md:1 unregistered-file docs/policies/greeting/questions/stray.md 는 registry.json 에 등록된 정책의 본문, 미결 질문, 결정 기록이 아니다',
    ],
  ],
  [
    'title-mismatch: body title',
    [
      'docs/draft-policies/greeting/greeting-ending.md:1 title-mismatch 첫 제목은 "# GREET-002. 인사말 끝맺음" 이어야 한다',
    ],
  ],
  [
    'missing-meta: questions file has no 정책 line',
    [
      'docs/draft-policies/greeting/questions/greeting-ending.md:1 missing-meta 제목 아래에 "- 정책: 값" 줄이 없다',
    ],
  ],
  [
    'missing-meta: 시행 policy 승인일 is not a date',
    [
      'docs/policies/greeting/greeting-format.md:8 missing-meta 제목 아래에 "- 승인일: 값" 줄이 없다',
    ],
  ],
  [
    'meta-mismatch: decisions link back to the policy',
    [
      'docs/draft-policies/greeting/decisions/greeting-ending.md:3 meta-mismatch "- 정책:" 값은 "[GREET-002. 인사말 끝맺음](../greeting-ending.md)" 이어야 한다(registry 와 일치)',
    ],
  ],
  [
    'effective-date: 시행일 is not a date',
    [
      'docs/policies/greeting/greeting-format.md:9 effective-date 시행 정책에는 "- 시행일: YYYY-MM-DD" 가 필요하다',
    ],
  ],
  [
    'missing-section: 근거 is gone',
    ['docs/draft-policies/greeting/greeting-ending.md:10 missing-section 절 "## 근거" 이 없다'],
  ],
  [
    'empty-section: only a comment under 근거',
    ['docs/draft-policies/greeting/greeting-ending.md:23 empty-section 절 "## 근거" 이 비었다'],
  ],
  [
    'section-order: 목적 and 적용 범위 swapped',
    [
      'docs/draft-policies/greeting/greeting-ending.md:10 section-order 절은 목적, 적용 범위, 규칙, 근거, 강제 수단 순서여야 한다',
    ],
  ],
  [
    'section-order: a second 규칙 section after 강제 수단',
    [
      'docs/draft-policies/greeting/greeting-ending.md:33 section-order 절은 목적, 적용 범위, 규칙, 근거, 강제 수단 순서여야 한다',
    ],
  ],
  [
    'section-order: a non-required section in the body',
    [
      'docs/draft-policies/greeting/greeting-ending.md:33 section-order 절 "## 참고" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)',
    ],
  ],
  [
    'section-order: a 규칙 section whose name ends in an NBSP',
    [
      'docs/draft-policies/greeting/greeting-ending.md:33 section-order 절 "## 규칙\\u00a0" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)',
    ],
  ],
  [
    'section-order: an invisible heading inside the 규칙 section hides the rules after it',
    [
      'docs/policies/greeting/greeting-format.md:24 section-order 절 "## \\u200b" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)',
    ],
  ],
  [
    'separated-section: a 미결 질문 section in the body',
    [
      'docs/draft-policies/greeting/greeting-ending.md:33 separated-section "미결 질문" 은 정책 본문이 아니라 docs/draft-policies/greeting/questions/greeting-ending.md 에 둔다',
    ],
  ],
  [
    'separated-section: a decision table in the body',
    [
      'docs/draft-policies/greeting/greeting-ending.md:33 separated-section "결정 기록" 은 정책 본문이 아니라 docs/draft-policies/greeting/decisions/greeting-ending.md 에 둔다',
    ],
  ],
  [
    'placeholder-left: TBD in a 승인 decisions row',
    [
      'docs/draft-policies/greeting/decisions/greeting-ending.md:7 placeholder-left 자리표시자({{, TODO, TBD)가 남았다. 채우거나 미결 질문으로 옮긴다',
    ],
  ],
  [
    'questions-table: free text instead of 없음 or a table (초안)',
    [
      'docs/draft-policies/greeting/questions/greeting-ending.md:5 questions-table 미결 질문은 "없음" 이거나 열이 번호, 질문, 선택지, 추천 인 표여야 한다',
    ],
  ],
  [
    'question-row-invalid: a question row with two cells (초안)',
    [
      'docs/draft-policies/greeting/questions/greeting-ending.md:7 question-row-invalid 질문 행에는 번호, 질문, 선택지, 추천이 모두 있어야 한다',
    ],
  ],
  [
    'open-questions-in-active: 시행 policy has an open question',
    [
      'docs/policies/greeting/questions/greeting-format.md:5 open-questions-in-active 시행 정책에는 미결 질문이 남을 수 없다. 사람에게 묻고 결정 기록에 옮긴 뒤 "없음" 으로 바꾼다',
    ],
  ],
  [
    'decision-table: free text instead of a table (초안)',
    [
      'docs/draft-policies/greeting/decisions/greeting-ending.md:5 decision-table 결정 기록은 열이 날짜, 결정, 결정자, 근거 인 표여야 한다',
    ],
  ],
  [
    'decision-row-invalid: a decision dated 어제',
    [
      'docs/draft-policies/greeting/decisions/greeting-ending.md:8 decision-row-invalid 결정 행에는 YYYY-MM-DD 날짜, 결정, 결정자, 근거가 모두 있어야 한다',
    ],
  ],
  [
    'decider-is-agent: an agent decider next to a human one',
    [
      'docs/draft-policies/greeting/decisions/greeting-ending.md:8 decider-is-agent 결정자 "Claude" 은 AI 에이전트다. 결정은 사람만 한다. 사람에게 묻고 그 사람을 적는다',
    ],
  ],
  [
    'no-decision-in-active: 시행 policy whose only decider is an agent (also decider-is-agent)',
    [
      'docs/policies/greeting/decisions/greeting-format.md:5 no-decision-in-active 시행 정책의 결정 기록에는 사람의 결정이 1행 이상 있어야 한다',
      'docs/policies/greeting/decisions/greeting-format.md:7 decider-is-agent 결정자 "Claude" 은 AI 에이전트다. 결정은 사람만 한다. 사람에게 묻고 그 사람을 적는다',
    ],
  ],
  [
    'malformed-reference: policy: followed by a non-key',
    [
      'src/other.ts:1 malformed-reference "policy:greet-1" 은 policy:GREET-001 같은 정책 키가 아니다',
    ],
  ],
  [
    'unknown-reference: key not in the registry (Markdown)',
    ['docs/notes.md:1 unknown-reference GREET-009 는 docs/policies/registry.json 에 없다'],
  ],
  [
    'config-invalid: config.json is missing',
    ['tooling/doc-harness/config.json:1 config-invalid config.json 이 올바르지 않다: 읽을 수 없음'],
  ],
  [
    'config-invalid: schema is not 1',
    ['tooling/doc-harness/config.json:2 config-invalid config.json 이 올바르지 않다: 형식 오류'],
  ],
  [
    'config-invalid: an extension written with a dot',
    ['tooling/doc-harness/config.json:5 config-invalid config.json 이 올바르지 않다: 형식 오류'],
  ],
  [
    'config-invalid: unknown key',
    ['tooling/doc-harness/config.json:8 config-invalid config.json 이 올바르지 않다: 형식 오류'],
  ],

  [
    'status-location: a 시행 policy under docs/draft-policies/',
    [
      'docs/policies/registry.json:6 status-location 시행 정책 GREET-001 는 docs/policies/ 아래에 있어야 한다',
    ],
  ],
  [
    'status-location: a 승인 policy under docs/policies/',
    [
      'docs/policies/registry.json:7 status-location 승인 정책 GREET-002 는 docs/draft-policies/ 아래에 있어야 한다',
    ],
  ],
  [
    'draft-without-change: a 승인 policy without change',
    [
      'docs/policies/registry.json:7 draft-without-change 승인 정책 GREET-002 의 change 는 열린 변경 폴더를 가리켜야 한다',
    ],
  ],
  [
    'draft-without-change: change names a folder that does not exist',
    [
      'docs/policies/registry.json:7 draft-without-change 승인 정책 GREET-002 의 change 는 열린 변경 폴더를 가리켜야 한다',
    ],
  ],
  [
    'draft-without-change: change names an archived change',
    [
      'docs/policies/registry.json:7 draft-without-change 승인 정책 GREET-002 의 change 는 열린 변경 폴더를 가리켜야 한다',
    ],
  ],
  [
    'draft-without-change: a 시행 policy with change',
    [
      'docs/policies/registry.json:6 draft-without-change 시행 정책 GREET-001 에는 change 가 없어야 한다',
    ],
  ],
  [
    'approved-incomplete: an open question is left',
    [
      'docs/draft-policies/greeting/questions/greeting-ending.md:5 approved-incomplete 승인 정책 GREET-002 가 완성되지 않았다: 미결 질문이 남았다',
    ],
  ],
  [
    'approved-incomplete: no human decision',
    [
      'docs/draft-policies/greeting/decisions/greeting-ending.md:5 approved-incomplete 승인 정책 GREET-002 가 완성되지 않았다: 사람 결정이 없다',
    ],
  ],
  [
    'approved-incomplete: the only decision row has no decider (also decision-row-invalid)',
    [
      'docs/draft-policies/greeting/decisions/greeting-ending.md:5 approved-incomplete 승인 정책 GREET-002 가 완성되지 않았다: 사람 결정이 없다',
      'docs/draft-policies/greeting/decisions/greeting-ending.md:7 decision-row-invalid 결정 행에는 YYYY-MM-DD 날짜, 결정, 결정자, 근거가 모두 있어야 한다',
    ],
  ],
  [
    'approved-incomplete: no 승인일',
    [
      'docs/draft-policies/greeting/greeting-ending.md:1 approved-incomplete 승인 정책 GREET-002 가 완성되지 않았다: 승인일이 없다',
    ],
  ],
  [
    'approved-incomplete: no rulesHash',
    [
      'docs/policies/registry.json:7 approved-incomplete 승인 정책 GREET-002 가 완성되지 않았다: rulesHash 가 없다',
    ],
  ],
  [
    'policy-body-changed: the 규칙 section of a 승인 policy was edited',
    [
      'docs/draft-policies/greeting/greeting-ending.md:19 policy-body-changed GREET-002 규칙 절의 해시가 registry 의 rulesHash 와 다르다. 뜻이 같은 손질이면 dh policy amend, 승인 취소는 dh policy reopen, 규칙 변경은 새 키로 대체한다',
    ],
  ],
  [
    'policy-body-changed: a 시행 policy without rulesHash',
    [
      'docs/policies/greeting/greeting-format.md:20 policy-body-changed 시행 정책 GREET-001 에 rulesHash 가 없다',
    ],
  ],
  [
    'enforced-without-code-ref: no code refers to the 시행 policy',
    [
      'docs/policies/registry.json:6 enforced-without-code-ref 시행 정책 GREET-001 를 참조하는 코드가 없다. 구현 코드에 policy:GREET-001 를 단다',
    ],
  ],
  [
    'enforced-without-test-ref: no test refers to the 시행 policy',
    [
      'docs/policies/registry.json:6 enforced-without-test-ref 시행 정책 GREET-001 를 참조하는 테스트가 없다. 테스트에 policy:GREET-001 를 단다',
    ],
  ],
  [
    'enforced-without-code-ref: a Markdown reference is neither code nor test',
    [
      'docs/policies/registry.json:6 enforced-without-code-ref 시행 정책 GREET-001 를 참조하는 코드가 없다. 구현 코드에 policy:GREET-001 를 단다',
      'docs/policies/registry.json:6 enforced-without-test-ref 시행 정책 GREET-001 를 참조하는 테스트가 없다. 테스트에 policy:GREET-001 를 단다',
    ],
  ],
  [
    'draft-reference: code refers to a 초안 policy',
    [
      'src/other.ts:1 draft-reference GREET-002 는 초안이다. docs/ 밖에서는 승인·시행 정책만 참조할 수 있다',
    ],
  ],
  [
    'retired-reference: code refers to a retired key',
    ['src/other.ts:1 retired-reference GREET-003 는 은퇴했다'],
  ],
  [
    'retired-reference: a retired key with a successor, in Markdown',
    ['docs/notes.md:1 retired-reference GREET-003 는 은퇴했다. policy:GREET-001 를 쓴다'],
  ],
  [
    'retired-key-reused: a retired key is registered again',
    [
      'docs/policies/registry.json:7 retired-key-reused 키 GREET-002 는 은퇴한 키라 다시 쓸 수 없다',
    ],
  ],
  [
    'registry-key-dropped: a key retired in both base registries is gone (reported once)',
    [
      'docs/policies/registry.json:1 registry-key-dropped 기준 registry(origin/main)의 은퇴 키 GREET-009 가 retired 에서 사라졌다',
    ],
  ],
  [
    'registry-key-dropped: a base policy is in neither policies nor retired',
    [
      'docs/policies/registry.json:1 registry-key-dropped 기준 registry(origin/main)의 키 GREET-008 가 policies 와 retired 어디에도 없다',
    ],
  ],
  [
    'retired-missing: an archived change records a key that is not retired',
    [
      'docs/changes/archive/2026-11-10-add-format/change.json:10 retired-missing 변경 2026-11-10-add-format 에 기록된 은퇴 키 GREET-004 가 registry 의 retired 에 없다',
    ],
  ],
  [
    'retired-missing: an open change dropped a key that is not retired',
    [
      'docs/changes/2026-12-05-add-ending/change.json:6 retired-missing 변경 2026-12-05-add-ending 에 기록된 은퇴 키 GREET-009 가 registry 의 retired 에 없다',
    ],
  ],
  [
    'retires-invalid: the retired key is a 승인 policy',
    [
      'docs/changes/2026-12-05-add-ending/change.json:5 retires-invalid 변경 2026-12-05-add-ending 의 retires 가 가리키는 GREET-002 는 시행 정책이 아니다',
    ],
  ],
  [
    'retires-invalid: the retired key is not registered',
    [
      'docs/changes/2026-12-05-add-ending/change.json:5 retires-invalid 변경 2026-12-05-add-ending 의 retires 가 가리키는 GREET-009 는 시행 정책이 아니다',
    ],
  ],
  [
    'retires-invalid: supersededBy is the key itself',
    [
      'docs/changes/2026-12-05-add-ending/change.json:5 retires-invalid 변경 2026-12-05-add-ending 의 supersededBy GREET-001 는 이 변경의 초안·승인 정책이나 기존 시행 정책이어야 한다',
    ],
  ],
  [
    'retires-invalid: supersededBy is not registered',
    [
      'docs/changes/2026-12-05-add-ending/change.json:5 retires-invalid 변경 2026-12-05-add-ending 의 supersededBy GREET-009 는 이 변경의 초안·승인 정책이나 기존 시행 정책이어야 한다',
    ],
  ],
  [
    'change-invalid: folder name is not YYYY-MM-DD-slug',
    [
      'docs/changes/Bad_Name/change.json:1 change-invalid 변경 폴더 이름은 YYYY-MM-DD-slug 여야 한다',
    ],
  ],
  [
    'change-invalid: proposal.md is missing',
    [
      'docs/changes/2026-12-05-add-ending/change.json:1 change-invalid docs/changes/2026-12-05-add-ending/proposal.md 가 없다',
    ],
  ],
  [
    'change-invalid: change.json is missing',
    [
      'docs/changes/2026-12-05-add-ending/change.json:1 change-invalid docs/changes/2026-12-05-add-ending/change.json 가 없다',
    ],
  ],
  [
    'change-invalid: change.json is not JSON',
    ['docs/changes/2026-12-05-add-ending/change.json:1 change-invalid change.json: JSON 이 아니다'],
  ],
  [
    'change-invalid: id differs from the folder name',
    [
      'docs/changes/2026-12-05-add-ending/change.json:2 change-invalid change.json: id 가 폴더 이름 "2026-12-05-add-ending" 와 다르다',
    ],
  ],
  [
    'change-invalid: an open change has a result',
    [
      'docs/changes/2026-12-05-add-ending/change.json:7 change-invalid change.json: result 는 null 이어야 한다(열린 변경)',
    ],
  ],
  [
    'change-invalid: decisions.md is free text',
    [
      'docs/changes/2026-12-05-add-ending/decisions.md:1 change-invalid decisions.md 는 "없음" 이거나 열이 날짜, 결정, 결정자, 근거 인 표여야 한다',
    ],
  ],
  [
    'change-invalid: decisions.md has an agent decider',
    [
      'docs/changes/2026-12-05-add-ending/decisions.md:3 change-invalid 결정자 "Claude" 은 AI 에이전트다',
    ],
  ],
  [
    'change-invalid: an archived change has no result',
    [
      'docs/changes/archive/2026-11-10-add-format/change.json:7 change-invalid 보관된 변경에는 result 가 있어야 한다',
    ],
  ],
  [
    'change-invalid: an archived change.json has a bad date',
    [
      'docs/changes/archive/2026-11-10-add-format/change.json:4 change-invalid change.json: createdAt 은 YYYY-MM-DD 형식이어야 한다',
    ],
  ],
  [
    'open-change-on-merge: an open change is left at the merge gate',
    [
      'docs/changes/2026-12-05-add-ending/change.json:1 open-change-on-merge 열린 변경 2026-12-05-add-ending 가 남아 있다. 병합 전에 dh change close 로 닫는다',
    ],
  ],
  [
    'glossary-file-name: the file name is not kebab-case (and is not the folder)',
    [
      'docs/glossary/Greeting.md:1 glossary-domain-folder GREET 영역의 폴더는 greeting 이므로 파일 이름을 docs/glossary/greeting.md 로 한다',
      'docs/glossary/Greeting.md:1 glossary-file-name docs/glossary/Greeting.md 의 이름은 소문자 kebab-case 여야 한다',
    ],
  ],
  [
    'glossary-domain: the name differs from the registry (so the domain has no file)',
    [
      'docs/glossary/greeting.md:3 glossary-domain "- 영역: <CODE> (<영역 이름>)" 줄이 필요하고 registry 의 영역과 같아야 한다',
      'docs/policies/registry.json:3 glossary-domain-missing 영역 GREET (인사말) 의 용어집 파일이 docs/glossary/ 에 없다',
    ],
  ],
  [
    'glossary-title: the first heading is not the glossary title',
    ['docs/glossary/greeting.md:1 glossary-title 첫 제목은 "# 용어집: 인사말" 이어야 한다'],
  ],
  [
    'glossary-table: no table with the four columns',
    [
      'docs/glossary/greeting.md:1 glossary-table 열이 용어, 코드, 정의, 쓰지 않는 말 인 표가 필요하다',
    ],
  ],
  [
    'glossary-table: terms continue in a second table',
    ['docs/glossary/greeting.md:12 glossary-table 용어는 표 하나에만 쓴다'],
  ],
  [
    'glossary-row-invalid: a term row has three cells',
    [
      'docs/glossary/greeting.md:9 glossary-row-invalid 용어 행에는 네 칸이 모두 있어야 한다. 코드나 쓰지 않는 말이 없으면 "없음" 을 쓴다',
    ],
  ],
  [
    'glossary-code-format: the code is not backticked',
    [
      'docs/glossary/greeting.md:7 glossary-code-format 코드는 "없음" 이거나 백틱으로 감싼 값을 쉼표로 이은 것이어야 한다',
    ],
  ],
  [
    'glossary-domain-folder: the file is not named after the folder',
    [
      'docs/glossary/hello.md:1 glossary-domain-folder GREET 영역의 폴더는 greeting 이므로 파일 이름을 docs/glossary/greeting.md 로 한다',
    ],
  ],
  [
    'glossary-domain-duplicate: a second file for the domain (also not the folder name)',
    [
      'docs/glossary/greeting2.md:1 glossary-domain-duplicate GREET 영역에는 이미 docs/glossary/greeting.md 가 있다. 영역마다 용어집 파일은 하나다',
      'docs/glossary/greeting2.md:1 glossary-domain-folder GREET 영역의 폴더는 greeting 이므로 파일 이름을 docs/glossary/greeting.md 로 한다',
    ],
  ],
  [
    'glossary-domain-missing: the domain has no glossary file',
    [
      'docs/policies/registry.json:3 glossary-domain-missing 영역 GREET (인사말) 의 용어집 파일이 docs/glossary/ 에 없다',
    ],
  ],
  [
    'duplicate-term: the same term in a second row',
    [
      'docs/glossary/greeting.md:9 duplicate-term "인사말" 는 이미 docs/glossary/greeting.md 에 정의되어 있다',
    ],
  ],
  [
    'duplicate-code: the same code on a second term',
    [
      'docs/glossary/greeting.md:9 duplicate-code 코드 greet 는 이미 "인사말" (docs/glossary/greeting.md) 의 코드다',
    ],
  ],
  [
    'stale-code: the identifier is only in a test file',
    [
      'docs/glossary/greeting.md:9 stale-code 코드 onlyInTests 가 어느 코드 파일에도 없다. 이름을 바꾸거나 코드 칸에서 지운다',
    ],
  ],
  [
    'avoid-is-term: an avoided word is itself a term',
    [
      'docs/glossary/greeting.md:7 avoid-is-term "인삿말" 는 "인사말" 의 쓰지 않는 말이지만 그 자체가 용어다',
    ],
  ],
  [
    'avoided-word: a document uses an avoided word',
    [
      'docs/notes.md:3 avoided-word "인삿말" 는 docs/glossary/greeting.md 에서 쓰지 않는 말이다. "인사말" 로 쓴다',
    ],
  ],
  [
    'broken-link: the target file does not exist',
    ['docs/notes.md:3 broken-link 링크 대상 missing.md 이 없다'],
  ],
  [
    'broken-anchor: the anchor is not a heading of another document',
    [
      'docs/notes.md:3 broken-anchor 링크 glossary/greeting.md#없는-제목 의 앵커가 대상 문서에 없다',
    ],
  ],
  [
    'skill-invalid: name differs from the directory name',
    [
      '.agents/skills/dh-check/SKILL.md:2 skill-invalid 스킬 dh-check: name 이 디렉터리 이름과 다르다',
    ],
  ],
  [
    'skill-invalid: description is empty',
    [
      '.agents/skills/dh-check/SKILL.md:3 skill-invalid 스킬 dh-check: description 은 1~1024자여야 한다',
    ],
  ],
  [
    'skill-invalid: name is missing',
    [
      '.agents/skills/dh-check/SKILL.md:1 skill-invalid 스킬 dh-check: name 은 1~64자의 소문자·숫자·하이픈이어야 하고 앞뒤와 연속 하이픈은 쓸 수 없다',
    ],
  ],
  [
    'skill-invalid: no frontmatter',
    ['.agents/skills/dh-check/SKILL.md:1 skill-invalid 스킬 dh-check: frontmatter 가 없다'],
  ],
  [
    'skill-unknown-command: a subcommand the CLI does not have',
    [
      '.agents/skills/dh-check/SKILL.md:13 skill-unknown-command 스킬이 CLI 에 없는 명령 "change bogus" 을 부른다',
    ],
  ],
  [
    'skill-unknown-command: a command the CLI does not have',
    [
      '.agents/skills/dh-check/SKILL.md:13 skill-unknown-command 스킬이 CLI 에 없는 명령 "bogus" 을 부른다',
    ],
  ],
  [
    'config-invalid: referenceExtensions has only md',
    [
      'tooling/doc-harness/config.json:5 config-invalid config.json 이 올바르지 않다: referenceExtensions 에 코드 확장자가 없음',
      'docs/glossary/greeting.md:7 stale-code 코드 greet 가 어느 코드 파일에도 없다. 이름을 바꾸거나 코드 칸에서 지운다',
      'docs/policies/registry.json:6 enforced-without-code-ref 시행 정책 GREET-001 를 참조하는 코드가 없다. 구현 코드에 policy:GREET-001 를 단다',
      'docs/policies/registry.json:6 enforced-without-test-ref 시행 정책 GREET-001 를 참조하는 테스트가 없다. 테스트에 policy:GREET-001 를 단다',
    ],
  ],
  [
    'config-invalid: baseRef is origin/main',
    [
      'tooling/doc-harness/config.json:3 config-invalid config.json 이 올바르지 않다: baseRef 가 브랜치 이름이 아님',
    ],
  ],
  [
    'base-ref-missing: no candidate ref was found',
    [
      'tooling/doc-harness/config.json:3 base-ref-missing 기준 ref 를 찾지 못했다(찾아 본 것: origin/main, main). CI 에서는 checkout 에 fetch-depth: 0 이 필요하다',
    ],
  ],
  [
    'base-ref-missing: the clone is shallow',
    [
      'tooling/doc-harness/config.json:3 base-ref-missing 얕은 클론이라 origin/main 와의 기준 커밋을 찾을 수 없다. CI 에서는 checkout 에 fetch-depth: 0 이 필요하다',
    ],
  ],
  [
    'base-ref-missing: config.json is unreadable too',
    [
      'tooling/doc-harness/config.json:1 config-invalid config.json 이 올바르지 않다: 읽을 수 없음',
      'tooling/doc-harness/config.json:1 base-ref-missing 기준 ref 를 찾지 못했다(찾아 본 것: main). CI 에서는 checkout 에 fetch-depth: 0 이 필요하다',
    ],
  ],
];

describe('problem lines of the selftest cases', () => {
  it.each(rows)('%s', (name, lines) => {
    const testCase = selftestCases.find((candidate) => candidate.name === name);
    expect(testCase).toBeDefined();
    const problems = checkSample({
      ...(testCase?.edit === undefined ? {} : { edit: testCase.edit }),
      ...(testCase?.baseRegistry === undefined ? {} : { baseRegistry: testCase.baseRegistry }),
      ...(testCase?.gate === undefined ? {} : { gate: testCase.gate }),
    });
    expect(problems.map(formatProblem).sort()).toEqual([...lines].sort());
  });
});
