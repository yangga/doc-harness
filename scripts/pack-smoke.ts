import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface BuildInfo {
  readonly version: string;
  readonly sourceCommit: string;
}

export interface PackAndInstallOptions {
  readonly repoRoot: string;
  readonly tempRoot: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

export interface PackedInstallResult {
  readonly tarballPath: string;
  readonly prefixDir: string;
  readonly binPath: string;
  readonly packageName: string;
  readonly packedFiles: readonly string[];
  readonly distSha256: string;
  readonly buildInfo: BuildInfo;
}

const EXPECTED_PACKED_FILES: readonly string[] = [
  'LICENSE',
  'README.md',
  'dist/dh.mjs',
  'package.json',
];
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const STRIPPED_ENV_PATTERNS: readonly RegExp[] = [
  /^npm_config_/i,
  /^npm_lifecycle_/i,
  /^npm_package_/i,
  /^GIT_/,
];
const STRIPPED_ENV_KEYS = new Set([
  'npm_command',
  'npm_execpath',
  'CI',
  'GITHUB_BASE_REF',
  'DH_ALLOW_PROTECTED',
  'DH_HOOK_LOG',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatSpawnFailure(
  label: string,
  result: {
    readonly status: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly stdout: string;
    readonly stderr: string;
  },
): string {
  const parts = [
    `${label}: status=${String(result.status)}`,
    ...(result.signal === null ? [] : [`signal=${result.signal}`]),
  ];
  if (result.stdout.trim() !== '') parts.push(`stdout:\n${result.stdout.trimEnd()}`);
  if (result.stderr.trim() !== '') parts.push(`stderr:\n${result.stderr.trimEnd()}`);
  return parts.join('\n');
}

export function assertNoAncestorNodeModules(dir: string): void {
  let current = realpathSync.native(dir);
  for (;;) {
    if (existsSync(join(current, 'node_modules'))) {
      throw new Error(`Isolated temp directory has node_modules in ancestor chain: ${current}`);
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

export function createIsolatedNpmEnv(
  tempRoot: string,
  sourceEnv: Readonly<NodeJS.ProcessEnv> = process.env,
): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    if (STRIPPED_ENV_KEYS.has(key)) continue;
    if (STRIPPED_ENV_PATTERNS.some((pattern) => pattern.test(key))) continue;
    cleaned[key] = value;
  }

  const envDir = join(tempRoot, 'npm-env');
  const homeDir = join(envDir, 'home');
  const xdgDir = join(envDir, 'xdg');
  const cacheDir = join(envDir, 'cache');
  const userConfig = join(envDir, 'user.npmrc');
  const globalConfig = join(envDir, 'global.npmrc');

  mkdirSync(homeDir, { recursive: true });
  mkdirSync(xdgDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  if (!existsSync(userConfig)) writeFileSync(userConfig, '', 'utf8');
  if (!existsSync(globalConfig)) writeFileSync(globalConfig, '', 'utf8');

  const nodeBinDir = dirname(process.execPath);
  const existingPath = cleaned.PATH ?? '';
  cleaned.PATH = existingPath === '' ? nodeBinDir : `${nodeBinDir}${delimiter}${existingPath}`;
  cleaned.HOME = homeDir;
  cleaned.XDG_CONFIG_HOME = xdgDir;
  cleaned.npm_config_cache = cacheDir;
  cleaned.npm_config_userconfig = userConfig;
  cleaned.npm_config_globalconfig = globalConfig;
  cleaned.npm_config_update_notifier = 'false';
  cleaned.NODE_PATH = '';
  return cleaned;
}

export function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function readBuildInfo(repoRoot: string): BuildInfo {
  const buildInfoPath = join(repoRoot, 'dist', 'build-info.json');
  const parsed: unknown = JSON.parse(readFileSync(buildInfoPath, 'utf8'));
  if (
    isRecord(parsed) &&
    typeof parsed.version === 'string' &&
    typeof parsed.sourceCommit === 'string'
  ) {
    return { version: parsed.version, sourceCommit: parsed.sourceCommit };
  }
  throw new Error(`Malformed ${buildInfoPath}; run pnpm build`);
}

export function assertVendoredBundle(dhPath: string, expectedSha256: string): void {
  const stat = lstatSync(dhPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Expected regular non-symlink file at ${dhPath}`);
  }
  if ((stat.mode & 0o111) === 0) {
    throw new Error(`Expected executable file at ${dhPath} (mode=${stat.mode.toString(8)})`);
  }
  const actualSha = sha256File(dhPath);
  if (actualSha !== expectedSha256) {
    throw new Error(
      `Bundle SHA-256 mismatch at ${dhPath}: expected ${expectedSha256}, got ${actualSha}`,
    );
  }
}

function readExpectedPackageName(repoRoot: string): string {
  const pkgPath = join(repoRoot, 'package.json');
  const parsed: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'));
  if (isRecord(parsed) && typeof parsed.name === 'string' && parsed.name !== '') {
    return parsed.name;
  }
  throw new Error(`Malformed ${pkgPath}: missing non-empty string "name"`);
}

export function packAndInstallTarball(options: PackAndInstallOptions): PackedInstallResult {
  const { repoRoot, tempRoot, env } = options;
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const expectedPackageName = readExpectedPackageName(repoRoot);

  const packRes = spawnSync(
    'npm',
    ['pack', '--pack-destination', tempRoot, '--json', '--foreground-scripts=false'],
    {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
      timeout,
      maxBuffer: MAX_BUFFER_BYTES,
    },
  );
  if (packRes.error !== undefined) {
    throw new Error(`Failed to spawn npm pack: ${packRes.error.message}`);
  }
  if (packRes.status !== 0 || packRes.signal !== null) {
    throw new Error(formatSpawnFailure('npm pack failed', packRes));
  }

  const parsedPack: unknown = JSON.parse(packRes.stdout);
  if (!Array.isArray(parsedPack) || parsedPack.length === 0) {
    throw new Error(`npm pack --json returned unexpected payload:\n${packRes.stdout}`);
  }
  const first: unknown = parsedPack[0];
  if (!isRecord(first)) {
    throw new Error(`npm pack --json first item is not an object:\n${packRes.stdout}`);
  }
  if (first.name !== expectedPackageName) {
    throw new Error(
      `Expected packed package name ${expectedPackageName}, got ${JSON.stringify(first.name)}`,
    );
  }
  if (
    typeof first.filename !== 'string' ||
    first.filename === '' ||
    first.filename === '.' ||
    first.filename === '..' ||
    !first.filename.endsWith('.tgz') ||
    basename(first.filename) !== first.filename
  ) {
    throw new Error(`npm pack --json returned invalid filename: ${JSON.stringify(first.filename)}`);
  }
  if (!Array.isArray(first.files)) {
    throw new Error('npm pack --json missing files array');
  }

  const packedFiles: string[] = [];
  for (const entry of first.files) {
    if (!isRecord(entry) || typeof entry.path !== 'string') {
      throw new Error(`npm pack --json files entry is malformed: ${JSON.stringify(entry)}`);
    }
    packedFiles.push(entry.path);
  }
  packedFiles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (JSON.stringify(packedFiles) !== JSON.stringify(EXPECTED_PACKED_FILES)) {
    throw new Error(
      `Unexpected packed files: expected ${JSON.stringify(EXPECTED_PACKED_FILES)}, got ${JSON.stringify(packedFiles)}`,
    );
  }

  const tarballPath = join(tempRoot, first.filename);
  if (!existsSync(tarballPath)) {
    throw new Error(`Packed tarball missing at ${tarballPath}`);
  }

  const distSha256 = sha256File(join(repoRoot, 'dist', 'dh.mjs'));
  const buildInfo = readBuildInfo(repoRoot);

  const prefixDir = join(tempRoot, 'prefix');
  mkdirSync(prefixDir, { recursive: true });
  const installRes = spawnSync(
    'npm',
    ['install', '-g', '--prefix', prefixDir, '--offline', '--no-audit', '--no-fund', tarballPath],
    {
      cwd: tempRoot,
      env,
      encoding: 'utf8',
      timeout,
      maxBuffer: MAX_BUFFER_BYTES,
    },
  );
  if (installRes.error !== undefined) {
    throw new Error(`Failed to spawn npm install: ${installRes.error.message}`);
  }
  if (installRes.status !== 0 || installRes.signal !== null) {
    throw new Error(formatSpawnFailure('npm install -g failed', installRes));
  }

  const binPath = join(prefixDir, 'bin', 'doc-harness');
  if (!lstatSync(binPath).isSymbolicLink()) {
    throw new Error(`Expected symlink at ${binPath}`);
  }

  const installedPkgPath = join(dirname(realpathSync.native(binPath)), '..', 'package.json');
  const installedPkg: unknown = JSON.parse(readFileSync(installedPkgPath, 'utf8'));
  if (!isRecord(installedPkg)) {
    throw new Error(`Installed package.json is malformed: ${installedPkgPath}`);
  }
  if (installedPkg.scripts !== undefined) {
    if (!isRecord(installedPkg.scripts)) {
      throw new Error(`Installed package.json scripts is malformed: ${installedPkgPath}`);
    }
    if (installedPkg.scripts.postinstall !== undefined) {
      throw new Error(
        `Installed package.json must not define scripts.postinstall (got ${JSON.stringify(installedPkg.scripts.postinstall)})`,
      );
    }
  }

  return {
    tarballPath,
    prefixDir,
    binPath,
    packageName: first.name,
    packedFiles,
    distSha256,
    buildInfo,
  };
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (entry === undefined || entry === '') return false;
  try {
    return realpathSync.native(entry) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

function runPackSmokeCli(): void {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const rawTempRoot = mkdtempSync(join(tmpdir(), 'dh-pack-smoke-'));
  let cleaned = false;

  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    rmSync(rawTempRoot, { recursive: true, force: true });
  };

  const onSignal = (signal: NodeJS.Signals): void => {
    cleanup();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.kill(process.pid, signal);
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    const tempRoot = realpathSync.native(rawTempRoot);
    assertNoAncestorNodeModules(tempRoot);

    const env = createIsolatedNpmEnv(tempRoot, process.env);
    const installed = packAndInstallTarball({ repoRoot, tempRoot, env });

    const versionRes = spawnSync(installed.binPath, ['--version'], {
      cwd: tempRoot,
      env,
      encoding: 'utf8',
      timeout: DEFAULT_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
    });
    if (versionRes.error !== undefined) {
      throw new Error(`Failed to execute ${installed.binPath}: ${versionRes.error.message}`);
    }
    if (versionRes.status !== 0 || versionRes.signal !== null) {
      throw new Error(formatSpawnFailure('doc-harness --version failed', versionRes));
    }
    if (versionRes.stderr !== '') {
      throw new Error(`doc-harness --version wrote to stderr:\n${versionRes.stderr}`);
    }
    const expectedVersion = `${installed.buildInfo.version} ${installed.buildInfo.sourceCommit}\n`;
    if (versionRes.stdout !== expectedVersion) {
      throw new Error(
        `doc-harness --version mismatch: expected ${JSON.stringify(expectedVersion)}, got ${JSON.stringify(versionRes.stdout)}`,
      );
    }

    const projectDir = join(tempRoot, 'proj');
    const initRes = spawnSync(installed.binPath, ['init', projectDir], {
      cwd: tempRoot,
      env,
      encoding: 'utf8',
      timeout: DEFAULT_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
    });
    if (initRes.error !== undefined) {
      throw new Error(`Failed to execute doc-harness init: ${initRes.error.message}`);
    }
    if (initRes.status !== 0 || initRes.signal !== null) {
      throw new Error(formatSpawnFailure('doc-harness init failed', initRes));
    }

    assertVendoredBundle(
      join(projectDir, 'tooling', 'doc-harness', 'dh.mjs'),
      installed.distSha256,
    );

    process.stdout.write(
      `pack-smoke: ${installed.packageName} ok (4 files, no postinstall, --version, init)\n`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`pack-smoke: failed (${message})\n`);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    cleanup();
  }
}

if (isDirectExecution()) {
  runPackSmokeCli();
}
