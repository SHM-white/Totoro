import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const launcherPath = new URL('../start-local.ps1', import.meta.url);
const devToolsLauncherPath = new URL('../ops/open-wmpf-devtools.ps1', import.meta.url);
const wmpf25560ConfigPath = new URL('../ops/wmpf/addresses.25560.json', import.meta.url);
const wmpf25819ConfigPath = new URL('../ops/wmpf/addresses.25819.json', import.meta.url);

test('launcher installs every reviewed WMPF configuration', async () => {
  const launcher = await readFile(launcherPath, 'utf8');

  // 25560 comes from PR #279, 25819 from PR #304; both are installed verbatim.
  assert.deepEqual(JSON.parse(await readFile(wmpf25560ConfigPath, 'utf8')), {
    Version: 25560,
    LoadStartHookOffset: '0x2ce7cf0',
    CDPFilterHookOffset: '0x39789d0',
    SceneOffsets: [64, 1536, 8, 1472, 16, 456],
  });
  assert.deepEqual(JSON.parse(await readFile(wmpf25819ConfigPath, 'utf8')), {
    Version: 25819,
    LoadStartHookOffset: '0x2D5A200',
    CDPFilterHookOffset: '0x385E190',
    CastToJsonHookOffset: '0x9F0AB70',
    MiniAppConfigStructOffsets: {
      LaunchConfigOffsets: [64, 1584, 8],
      RemoteDebugConfigOffsets: [1512, 16],
      SceneOffset: 456,
      WebSocketURLStringOffset: 624,
      RemoteDebugModeOffset: 724,
    },
  });
  assert.match(launcher, /Get-ChildItem -LiteralPath \$bundledWmpfConfigDir -Filter 'addresses\.\*\.json'/);
});

test('launcher falls back to auto-detection only when the installed WMPF has no config', async () => {
  const launcher = await readFile(launcherPath, 'utf8');

  // WMPFDebugger and the launcher must agree on where the version comes from.
  assert.match(launcher, /Get-WmpfRuntimeVersion/);
  assert.match(launcher, /--flue-runtime-dir/);
  assert.match(launcher, /addresses\.\$wmpfVersion\.json/);
  assert.match(launcher, /\$debuggerArguments \+= '--auto-detect'/);
});

test('launcher creates the privileged DevTools target through the browser debugging API', async () => {
  const launcher = await readFile(launcherPath, 'utf8');
  const devToolsLauncher = await readFile(devToolsLauncherPath, 'utf8');

  assert.match(launcher, /open-wmpf-devtools\.ps1/);
  assert.match(devToolsLauncher, /-Method Put/);
  assert.match(devToolsLauncher, /\/json\/new\?/);
  assert.match(devToolsLauncher, /\/json\/activate\//);
});

test('launcher repairs a missing frida native binding before starting WMPFDebugger', async () => {
  const launcher = await readFile(launcherPath, 'utf8');

  // A failed first install leaves node_modules behind without frida's native addon,
  // so a TypeScript runner alone must never be treated as "already installed".
  assert.match(launcher, /Resolve-DebuggerTsEntry/);
  assert.match(launcher, /-not \(Test-Path -LiteralPath \$fridaInstallerEntry\)/);
  assert.match(launcher, /Join-Path \$fridaRoot 'build\\frida_binding\.node'/);
  assert.match(launcher, /Join-Path \$fridaRoot 'scripts\\install\.js'/);
  assert.match(launcher, /Install-FridaNativeBinding/);
  // prebuild-install reads the package to install from the working directory.
  assert.match(launcher, /Push-Location -LiteralPath \$FridaRoot/);
  assert.match(launcher, /npm_config_loglevel/);
});

test('launcher validates the environment and provisions pnpm automatically', async () => {
  const launcher = await readFile(launcherPath, 'utf8');

  // pnpm 11 is the first release that reads 'allowBuilds' from pnpm-workspace.yaml.
  assert.match(launcher, /\$minimumPnpmVersion\s*=\s*\[version\]'11\.0\.0'/);
  assert.match(launcher, /\$pnpmInstallVersion\s*=\s*'12\.4\.2'/);
  assert.match(launcher, /'install', '--global'[^\r\n]*pnpm@\$pnpmInstallVersion/);
  assert.match(launcher, /registry\.npmmirror\.com/);
  // A stale pnpm earlier on PATH must not shadow the fresh install.
  assert.match(launcher, /\$env:PATH = "\$globalBin;\$env:PATH"/);
  assert.match(launcher, /Resolve-PnpmCommand/);
});

test('launcher requires git for the WMPFDebugger checkout', async () => {
  const launcher = await readFile(launcherPath, 'utf8');

  // Git is a documented prerequisite, so the launcher fails fast with install
  // instructions instead of carrying an archive-based fallback.
  assert.match(launcher, /Get-Command git -ErrorAction Stop/);
  assert.match(launcher, /git-scm\.com\/download\/win/);
  assert.doesNotMatch(launcher, /codeload\.github\.com/);
  assert.doesNotMatch(launcher, /--strip-components/);
});

test('README documents the prerequisites the launcher does not install', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');

  assert.match(readme, /## 环境要求/);
  assert.match(readme, /Node\.js\s*\|\s*22\+/);
  assert.match(readme, /Docker Desktop/);
  assert.match(readme, /Git\s*\|\s*任意近期版本/);
  assert.doesNotMatch(readme, /Git\s*\|\s*可选/);
});

test('launcher scripts carry a UTF-8 BOM for their Chinese prompts', async () => {
  for (const [name, path] of [['start-local.ps1', launcherPath], ['open-wmpf-devtools.ps1', devToolsLauncherPath]]) {
    const bytes = await readFile(path);

    // start-local.cmd launches Windows PowerShell 5.1, which decodes scripts with
    // the ANSI code page when no BOM is present, turning every Chinese prompt into
    // mojibake. The BOM keeps the prompts readable.
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${name} must start with a UTF-8 BOM`);
    assert.match(bytes.toString('utf8'), /[\u4e00-\u9fff]/, `${name} is expected to contain Chinese prompts`);
  }
});
