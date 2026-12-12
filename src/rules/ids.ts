export interface RuleEntry {
  readonly id: string;
  readonly description: string;
}

export const policyRules = [
  { id: 'registry-invalid', description: 'registry.json 을 읽을 수 없거나 형식이 틀렸다.' },
  {
    id: 'domain-format',
    description: '영역 코드가 대문자 2~8자가 아니거나 값이 {name, folder} 객체가 아니다.',
  },
  { id: 'duplicate-key', description: 'registry 에 같은 정책 키가 두 번 있다.' },
  { id: 'key-format', description: '정책 키가 <영역>-<숫자 3자리> 형식이 아니다.' },
  { id: 'unknown-domain', description: '정책 키의 영역이 registry 의 영역 목록에 없다.' },
  {
    id: 'path-format',
    description:
      '정책 경로가 docs/policies/ 또는 docs/draft-policies/ 아래 <영역 폴더>/<kebab 이름>.md 형식이 아니다.',
  },
  {
    id: 'domain-folder',
    description:
      '정책이 registry 에 적힌 영역 folder 밖에 있거나 한 폴더에 다른 영역 정책이 섞였다.',
  },
  { id: 'duplicate-path', description: '서로 다른 정책이 같은 파일 경로를 가리킨다.' },
  {
    id: 'missing-file',
    description: 'registry 정책의 3파일(본문, 미결 질문, 결정 기록) 중 없는 파일이 있다.',
  },
  {
    id: 'unregistered-file',
    description: '정책 루트의 파일이 registry 에 등록된 정책의 3파일 중 어느 것도 아니다.',
  },
  {
    id: 'title-mismatch',
    description: '정책 파일의 첫 제목이 registry 의 키·제목과 다르다.',
  },
  {
    id: 'missing-meta',
    description: '정책 본문의 필수 메타 줄이나 미결 질문·결정 기록 파일의 "- 정책:" 줄이 없다.',
  },
  { id: 'meta-mismatch', description: '정책 파일의 메타 줄 값이 registry 의 값과 다르다.' },
  { id: 'effective-date', description: '시행 정책에 시행일이 없거나 날짜 형식이 아니다.' },
  { id: 'missing-section', description: '승인·시행 정책에 필수 절이 없다.' },
  { id: 'empty-section', description: '승인·시행 정책의 필수 절이 비어 있다.' },
  { id: 'section-order', description: '승인·시행 정책의 절 순서가 정해진 순서와 다르다.' },
  {
    id: 'separated-section',
    description: '미결 질문이나 결정 기록이 별도 파일이 아니라 정책 본문에 있다.',
  },
  { id: 'placeholder-left', description: '승인·시행 정책에 템플릿 자리표시자가 남아 있다.' },
  { id: 'questions-table', description: '미결 질문 파일 본문이 "없음" 도 질문 표도 아니다.' },
  { id: 'question-row-invalid', description: '미결 질문 표의 행 형식이 틀렸다.' },
  { id: 'open-questions-in-active', description: '시행 정책에 미결 질문이 남아 있다.' },
  { id: 'decision-table', description: '결정 기록 파일 본문이 결정 표 형식이 아니다.' },
  { id: 'decision-row-invalid', description: '결정 표의 행 형식이 틀렸다.' },
  { id: 'decider-is-agent', description: '결정자가 사람이 아니라 에이전트로 적혀 있다.' },
  {
    id: 'no-decision-in-active',
    description: '시행 정책의 결정 기록에 사람 결정 행이 하나도 없다.',
  },
  { id: 'malformed-reference', description: 'policy:KEY 참조의 키 형식이 틀렸다.' },
  { id: 'unknown-reference', description: 'policy:KEY 참조가 registry 에 없는 키를 가리킨다.' },
] as const satisfies readonly RuleEntry[];

export const lifecycleRules = [
  {
    id: 'status-location',
    description:
      '시행 정책이 docs/policies/ 밖에 있거나 초안·승인 정책이 docs/draft-policies/ 밖에 있다.',
  },
  {
    id: 'draft-without-change',
    description:
      '초안·승인 정책의 change 가 열린 변경 폴더를 가리키지 않거나 시행 정책에 change 가 있다.',
  },
  {
    id: 'approved-incomplete',
    description: '승인 정책에 미결 질문이 남았거나 사람 결정 행, 승인일, rulesHash 가 없다.',
  },
  {
    id: 'policy-body-changed',
    description:
      '승인·시행 정책의 규칙 절 해시가 rulesHash 와 다르거나 시행 정책에 rulesHash 가 없다.',
  },
  {
    id: 'policy-body-ambiguous',
    description: '승인·시행 정책 본문에 렌더러와 검사가 다르게 읽을 수 있는 줄이 있다.',
  },
  {
    id: 'enforced-without-code-ref',
    description: '시행 정책의 policy:KEY 가 코드 파일 어디에도 없다.',
  },
  {
    id: 'enforced-without-test-ref',
    description: '시행 정책의 policy:KEY 가 테스트 파일 어디에도 없다.',
  },
  { id: 'draft-reference', description: 'docs/ 밖 파일이 초안 정책을 참조한다.' },
  { id: 'retired-reference', description: '은퇴한 정책 키를 참조한다.' },
  { id: 'retired-key-reused', description: 'policies 의 키가 retired 에도 있다.' },
  {
    id: 'registry-key-dropped',
    description: '기준 registry 에 있던 키가 지금 registry 에서 사라졌다.',
  },
  { id: 'retired-missing', description: '변경에 기록된 은퇴 키가 registry 의 retired 에 없다.' },
  {
    id: 'retires-invalid',
    description: '변경의 retires 가 시행이 아닌 키를 가리키거나 supersededBy 가 유효하지 않다.',
  },
  {
    id: 'change-invalid',
    description: '변경 폴더나 change.json, 필수 파일, decisions.md 형식이 틀렸다.',
  },
  { id: 'open-change-on-merge', description: '병합 게이트 모드에서 열린 변경 폴더가 남아 있다.' },
] as const satisfies readonly RuleEntry[];

export const glossaryRules = [
  { id: 'glossary-file-name', description: '용어집 파일 이름이 소문자 kebab-case 가 아니다.' },
  {
    id: 'glossary-domain',
    description: '용어집의 영역 줄이 없거나 registry 의 영역 코드·이름과 다르다.',
  },
  { id: 'glossary-title', description: '용어집의 첫 제목이 기대하는 제목과 다르다.' },
  {
    id: 'glossary-table',
    description: '용어 표가 없거나 용어가 표 밖에 있다.',
  },
  { id: 'glossary-row-invalid', description: '용어 표의 행 형식이 틀렸다.' },
  {
    id: 'glossary-code-format',
    description: '용어 표의 코드 칸이 없음 또는 백틱으로 감싼 식별자 목록이 아니다.',
  },
  { id: 'glossary-domain-folder', description: '용어집 파일 이름이 그 영역의 folder 와 다르다.' },
  { id: 'glossary-domain-duplicate', description: '한 영역에 용어집 파일이 둘 이상이다.' },
  { id: 'glossary-domain-missing', description: 'registry 의 영역에 해당하는 용어집 파일이 없다.' },
  { id: 'duplicate-term', description: '같은 용어가 둘 이상의 용어집에 정의되어 있다.' },
  { id: 'duplicate-code', description: '같은 코드 값이 둘 이상의 용어에 쓰였다.' },
  { id: 'stale-code', description: '코드 칸의 식별자가 테스트가 아닌 코드 파일 어디에도 없다.' },
  { id: 'avoid-is-term', description: '쓰지 않는 말 칸의 단어가 용어로도 정의되어 있다.' },
  { id: 'avoided-word', description: '문서에 용어집이 쓰지 않는다고 한 단어가 쓰였다.' },
] as const satisfies readonly RuleEntry[];

export const otherRules = [
  { id: 'broken-link', description: '문서 링크의 대상 파일이 없다.' },
  { id: 'broken-anchor', description: '문서 링크의 앵커가 대상 문서에 없다.' },
  { id: 'skill-invalid', description: '스킬의 name 또는 description 이 표준 규칙을 어긴다.' },
  { id: 'skill-unknown-command', description: '스킬 본문이 CLI 에 없는 dh 명령을 부른다.' },
  { id: 'config-invalid', description: 'config.json 형식이 틀렸거나 설정이 규칙을 무력화한다.' },
  {
    id: 'base-ref-missing',
    description: 'CI 에서 기준 registry 를 가져올 기준 ref 를 찾지 못했다.',
  },
] as const satisfies readonly RuleEntry[];

export const doctorItems = [
  { id: 'doctor-node-version', description: 'Node 버전이 22 미만이다.' },
  {
    id: 'doctor-harness-file-changed',
    description: '하네스 소유 파일이 내장본과 다르거나 manifest 가 실행 중인 번들과 다르다.',
  },
  { id: 'doctor-harness-file-missing', description: '하네스 소유 파일이 없다.' },
  {
    id: 'doctor-adapter-missing',
    description: '에이전트 어댑터 파일이 없거나 필수 내용이 빠졌다.',
  },
  {
    id: 'doctor-claude-skill-link',
    description:
      '.claude/skills 의 스킬이 없거나, 대상이 다른 링크거나, 내장본과 다른 복사본이거나, 풀린 링크다.',
  },
  { id: 'doctor-agents-size', description: 'AGENTS.md 가 허용 크기를 넘는다.' },
  { id: 'doctor-git-hooks', description: 'lefthook 이 없거나 git 훅이 걸려 있지 않다(경고).' },
] as const satisfies readonly RuleEntry[];

export const checkRules = [
  ...policyRules,
  ...lifecycleRules,
  ...glossaryRules,
  ...otherRules,
] as const;

export type CheckRuleId = (typeof checkRules)[number]['id'];
export type DoctorId = (typeof doctorItems)[number]['id'];

export const stackRules = [
  {
    id: 'ts-missing-term',
    description: 'export 된 TypeScript 타입이 용어집 코드 칸에 등록되어 있지 않다.',
  },
] as const satisfies readonly RuleEntry[];

export type StackRuleId = (typeof stackRules)[number]['id'];
