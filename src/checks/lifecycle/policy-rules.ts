import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import { maskFences, metaBefore, metaBlock, readMarkdown, type Ambiguity } from '../markdown.ts';
import { datePattern } from '../patterns.ts';
import { decisionTableOf, humanDecisionRows, isNone } from '../policies/docs.ts';
import { DRAFT_ROOT, POLICY_ROOT, companionPath } from '../policies/paths.ts';
import type { PolicyInfo } from '../policies/registry-rules.ts';
import { REGISTRY_PATH, type PolicyEntry } from '../registry.ts';
import { CHANGES_ROOT } from './change-folder.ts';
import { rulesHash, rulesHeadingLine } from './rules-hash.ts';

function registryProblem(entry: PolicyEntry, rule: string, message: string): Problem {
  return { file: REGISTRY_PATH, line: entry.line, rule, message };
}

function incomplete(entry: PolicyEntry, file: string, line: number, reason: string): Problem {
  return {
    file,
    line,
    rule: 'approved-incomplete',
    message: `승인 정책 ${entry.key} 가 완성되지 않았다: ${reason}`,
  };
}

/** `status-location` and `draft-without-change`: where a policy is and which change owns it. */
function checkPlacement({ entry, parts }: PolicyInfo, files: FileView): Problem[] {
  const problems: Problem[] = [];
  if (parts !== undefined) {
    if (entry.status === '시행' && parts.root !== POLICY_ROOT) {
      problems.push(
        registryProblem(
          entry,
          'status-location',
          `시행 정책 ${entry.key} 는 docs/policies/ 아래에 있어야 한다`,
        ),
      );
    } else if (entry.status !== '시행' && parts.root !== DRAFT_ROOT) {
      problems.push(
        registryProblem(
          entry,
          'status-location',
          `${entry.status} 정책 ${entry.key} 는 docs/draft-policies/ 아래에 있어야 한다`,
        ),
      );
    }
  }
  if (entry.status === '시행') {
    if (entry.change !== undefined) {
      problems.push(
        registryProblem(
          entry,
          'draft-without-change',
          `시행 정책 ${entry.key} 에는 change 가 없어야 한다`,
        ),
      );
    }
  } else {
    const prefix = `${CHANGES_ROOT}/${entry.change ?? ''}/`;
    if (entry.change === undefined || !files.paths().some((path) => path.startsWith(prefix))) {
      problems.push(
        registryProblem(
          entry,
          'draft-without-change',
          `${entry.status} 정책 ${entry.key} 의 change 는 열린 변경 폴더를 가리켜야 한다`,
        ),
      );
    }
  }
  return problems;
}

/** `approved-incomplete`: what a 승인 policy needs before it may wait for its change to close. */
function checkApproved(entry: PolicyEntry, files: FileView): Problem[] {
  const problems: Problem[] = [];
  const questions = companionPath(entry.path, 'questions');
  if (files.exists(questions)) {
    const body = metaBlock(readMarkdown(files.read(questions))).body;
    if (!isNone(body)) {
      problems.push(incomplete(entry, questions, body[0]?.number ?? 1, '미결 질문이 남았다'));
    }
  }
  const decisions = companionPath(entry.path, 'decisions');
  if (files.exists(decisions)) {
    const body = metaBlock(readMarkdown(files.read(decisions))).body;
    const table = decisionTableOf(body);
    if (table === undefined || humanDecisionRows(table).length === 0) {
      problems.push(incomplete(entry, decisions, body[0]?.number ?? 1, '사람 결정이 없다'));
    }
  }
  if (files.exists(entry.path)) {
    const approved = metaBefore(maskFences(readMarkdown(files.read(entry.path)))).get('승인일');
    if (!datePattern.test(approved?.value ?? '')) {
      problems.push(incomplete(entry, entry.path, approved?.number ?? 1, '승인일이 없다'));
    }
  }
  if (entry.rulesHash === undefined) {
    problems.push(
      registryProblem(
        entry,
        'approved-incomplete',
        `승인 정책 ${entry.key} 가 완성되지 않았다: rulesHash 가 없다`,
      ),
    );
  }
  return problems;
}

/** `policy-body-changed`: the `## 규칙` section of a 승인 or 시행 body against the registry's rulesHash. */
function checkRulesHash(entry: PolicyEntry, files: FileView): Problem[] {
  if (!files.exists(entry.path)) return [];
  const body = files.read(entry.path);
  const line = rulesHeadingLine(body) ?? 1;
  let message: string;
  if (entry.rulesHash === undefined) {
    if (entry.status !== '시행') return [];
    message = `시행 정책 ${entry.key} 에 rulesHash 가 없다`;
  } else if (entry.rulesHash === rulesHash(body)) {
    return [];
  } else {
    message = `${entry.key} 규칙 절의 해시가 registry 의 rulesHash 와 다르다. 뜻이 같은 손질이면 dh policy amend, 승인 취소는 dh policy reopen, 규칙 변경은 새 키로 대체한다`;
  }
  return [{ file: entry.path, line, rule: 'policy-body-changed', message }];
}

const AMBIGUITY_MESSAGES: Record<Ambiguity, string> = {
  fence:
    '펜스가 여는 줄과 다른 들여쓰기로 닫히거나 닫는 줄 없이 끝나거나 목록·인용 표시 뒤나 글 바로 아래에서 4칸 이상 들여 열린다. 렌더러는 코드 블록을 다르게 읽을 수 있다. 펜스는 줄 머리에서 열고 여는 줄과 같은 들여쓰기로 닫는다',
  comment:
    '렌더러가 다르게 읽거나 숨길 수 있는 주석·글이다(문장 중간 주석, 브라우저가 먼저 닫는 --!> 가 든 주석, 닫히지 않은 <!--, 들여쓰기 코드로 읽힐 수 있는 줄의 주석, 줄 머리 주석이 닫힌 뒤 같은 줄의 글, 같은 줄에서 닫히지 않은 백틱, 링크 주소·제목 안의 백틱이나 ](, 링크 주소 안 \\ 뒤 줄바꿈·탭, 표 행의 코드 스팬 안 |, 표 머리 행으로 읽히는 주석, 링크 참조·각주 정의). 주석은 줄 머리에서 여는 줄 전체 주석으로만 쓰고, 코드 스팬은 한 줄 안에서 닫고 표 칸의 코드 스팬 안에서는 | 앞에 백슬래시를 붙이며, 링크는 인라인 링크 [글](주소) 로 쓰고, 글자로 쓰려면 코드 스팬에 넣는다',
  html: '코드 밖에 원시 < 가 있다(HTML 태그·블록, 꺾쇠로 감싼 링크 주소, 비교 기호 포함). 렌더러는 그 뒤의 글을 숨기거나 다르게 읽을 수 있다. 정책 본문에서 < 는 코드 스팬에 넣거나 \\< 로 쓰고, 주소는 인라인 링크나 자동 링크로 쓴다',
  heading:
    '렌더러가 제목으로 읽을 수 있는 줄이다(들여 쓴 제목, 목록·인용 안의 제목, 이름 없는 제목, setext 밑줄). 제목은 0열의 # 로 쓰고 이름을 붙이며, 글 바로 아래의 --- 는 빈 줄을 두고 쓴다',
};

/**
 * `policy-body-ambiguous`: lines of a 승인 or 시행 body outside the Markdown subset whose reading
 * the checks, rulesHash and a renderer share (review N-H1 and review 4: a rule hidden from the
 * renderer but hashed, or shown but not hashed). One problem per line.
 */
export function checkAmbiguity(entry: PolicyEntry, files: FileView): Problem[] {
  if (!files.exists(entry.path)) return [];
  return readMarkdown(files.read(entry.path)).flatMap(({ number, ambiguous }) =>
    ambiguous === undefined
      ? []
      : [
          {
            file: entry.path,
            line: number,
            rule: 'policy-body-ambiguous',
            message: AMBIGUITY_MESSAGES[ambiguous],
          },
        ],
  );
}

/**
 * The per-policy lifecycle rules. A policy whose key fails `key-format` is skipped; one whose
 * path fails `path-format` gets only the rules that do not read its files; the second entry of a
 * shared path gets no file rule either (rules.md, 공통 규칙).
 */
export function checkPolicyLifecycle(infos: readonly PolicyInfo[], files: FileView): Problem[] {
  return infos
    .filter((info) => info.keyOk)
    .flatMap((info) => {
      const { entry } = info;
      const problems = checkPlacement(info, files);
      if (info.parts === undefined || info.duplicateOf !== undefined) return problems;
      if (entry.status === '승인') problems.push(...checkApproved(entry, files));
      if (entry.status !== '초안') {
        problems.push(...checkRulesHash(entry, files), ...checkAmbiguity(entry, files));
      }
      return problems;
    });
}
