// Install the packed release outside the workspace, where links cannot hide missing or invalid exports.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runNpm, spawnNpm } from './npmCommand.mjs';

const PACKAGES = ['design', 'core', 'react', 'elements'];
const directory = await mkdtemp(path.join(tmpdir(), 'aiconnect-install-'));

try {
  const packed = JSON.parse(runNpm([
    'pack', '--json', '--ignore-scripts', '--pack-destination', directory,
    ...PACKAGES.flatMap((folder) => ['--workspace', `packages/${folder}`]),
  ], { encoding: 'utf8' }));
  const react = JSON.parse(await readFile('node_modules/react/package.json', 'utf8')).version;
  const reactDom = JSON.parse(await readFile('node_modules/react-dom/package.json', 'utf8')).version;
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  runNpm([
    'install', '--ignore-scripts', '--no-audit', '--no-fund',
    ...packed.map(({ filename }) => path.join(directory, filename)),
    `react@${react}`, `react-dom@${reactDom}`,
  ], { cwd: directory, stdio: 'inherit' });
  execFileSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { createElement } from 'react';
    import { renderToString } from 'react-dom/server';
    import { AiConnect } from '@tensorpass/aiconnect';
    import { AiConnectProvider, ConnectButton } from '@tensorpass/aiconnect-react';
    import { Composer, PartsProvider } from '@tensorpass/aiconnect-react/parts';
    await import('@tensorpass/aiconnect/guards');
    await import('@tensorpass/aiconnect/callback');
    const { issueApprovalToken, verifyApprovalToken, MemoryApprovalTokenStore } =
      await import('@tensorpass/aiconnect/approval-token');
    const approvalKey = 'smoke-test-key';
    const approvalCall = { toolName: 'smoke', arguments: { a: 1 }, visitorId: 'visitor' };
    const approvalToken = issueApprovalToken({ ...approvalCall, expiresAt: Date.now() + 60_000 }, approvalKey);
    const approved = await verifyApprovalToken(approvalToken, approvalCall, {
      key: approvalKey, store: new MemoryApprovalTokenStore(),
    });
    assert.equal(approved.toolName, 'smoke');
    const { LOCAL_CONNECT_SOURCES, LOCAL_PORTS } = await import('@tensorpass/aiconnect/local-connection');
    assert.deepEqual(LOCAL_CONNECT_SOURCES, LOCAL_PORTS.map((port) => 'ws://127.0.0.1:' + port));
    await import('@tensorpass/aiconnect-design/brand-mark');
    await import('@tensorpass/aiconnect-react/launcher');
    const html = renderToString(createElement(AiConnectProvider, { client: new AiConnect() },
      createElement(ConnectButton)));
    assert(html.length > 0, 'React components must render on the server');
    const questionBox = createElement(Composer, {
      busy: false, placeholder: 'Ask', onSend() {}, onStop() {}, fieldRef: { current: null },
    });
    const parts = renderToString(createElement(PartsProvider, null, questionBox));
    assert(parts.includes('aria-label="Send"'), 'The conversation parts must render without a client');
  `], { cwd: directory, stdio: 'inherit' });
  // npm exec finds the installed bin on every system, where node_modules/.bin/aiconnect is aiconnect.cmd on Windows.
  const cli = spawnNpm(['exec', '--no', '--', 'aiconnect'], { cwd: directory, encoding: 'utf8' });
  assert.equal(cli.status, 2, cli.stderr || cli.error?.message);
  assert.match(cli.stderr, /Usage: npx @tensorpass\/aiconnect/);
  const sources = spawnNpm(['exec', '--no', '--', 'aiconnect', 'local-sources'], { cwd: directory, encoding: 'utf8' });
  assert.equal(sources.status, 0, sources.stderr || sources.error?.message);
  assert.match(sources.stdout, /^ws:\/\/127\.0\.0\.1:47760( ws:\/\/127\.0\.0\.1:\d+){9}\n$/);
  console.log('Fresh tarball install: Node imports, React server rendering and both CLI commands passed');
} finally {
  await rm(directory, { recursive: true, force: true });
}
