/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  // 프로젝트 구조에 맞게 계층·경계 규칙을 forbidden 배열에 추가한다.
  // 예: { name: 'no-ui-to-db', severity: 'error', from: { path: '^src/ui' }, to: { path: '^src/db' } }
  forbidden: [],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.json',
    },
  },
};
