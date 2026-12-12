import { describe, it } from 'vitest';

import { ORACLE_PARTS, expectOracleAgrees } from '../helpers/oracle-run.ts';

// Part 2 of the renderer oracle seeds (see markdown-oracle.test.ts), run beside the others.
describe('renderer oracles (reviews 5 and 6)', () => {
  it('reads_unmarked_bodies_as_both_renderers_do_(part_2_of_3)', () => {
    expectOracleAgrees(1, ORACLE_PARTS);
  }, 600_000);
});
