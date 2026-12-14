'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');
const engine = require('../tools/atlas-engine.cjs');

const root = path.resolve(__dirname, '..');
const cli = path.join(root, 'tools', 'atlas.cjs');
const mcp = path.join(root, 'tools', 'atlas-mcp.cjs');
const runCli = (args, input) => spawnSync(process.execPath, [cli, ...args], {cwd: root, input, encoding: 'utf8'});

test('Every source palette creates a fully passing preset the playground accepts', () => {
  for (const id of engine.core.PALETTE_IDS) {
    const {theme, unresolved} = engine.createTheme({palette: id});
    assert.equal(unresolved.length, 0, id);
    assert.deepEqual(engine.core.parseImport(JSON.stringify(theme)), [theme]);
  }
});

test('A low-contrast brand override is repaired without touching other roles', () => {
  const before = engine.createTheme({palette: 'lagoon', overrides: {light: {primary: '#8FD3E0'}}});
  assert.ok(before.unresolved.length > 0);
  const {theme, changes, unresolved} = engine.createTheme({palette: 'lagoon', overrides: {light: {primary: '#8FD3E0'}}, fix: true});
  assert.equal(unresolved.length, 0);
  assert.deepEqual(changes.map(c => c.mode + '.' + c.token), ['light.primary']);
  const original = engine.createTheme({palette: 'lagoon'}).theme;
  for (const token of engine.core.TOKENS) if (token !== 'primary') assert.equal(theme.light[token], original.light[token], token);
  assert.deepEqual(theme.dark, original.dark);
});

test('Invalid inputs fail with clear messages', () => {
  assert.throws(() => engine.createTheme({palette: 'nope'}), /Unknown palette/);
  assert.throws(() => engine.createTheme({palette: 'olive', overrides: {light: {brand: '#000'}}}), /Unknown role/);
  assert.throws(() => engine.createTheme({palette: 'olive', overrides: {light: {primary: 'red'}}}), /opaque/);
  assert.throws(() => engine.createTheme({palette: 'olive', overrides: {dim: {}}}), /Unknown mode/);
  assert.throws(() => engine.readTheme('{"version":1,"presets":[]}'), /Expected one preset/);
});

test('CSS and token exports cover every role in both modes', () => {
  const {theme} = engine.createTheme({palette: 'plum', font: 'plex'});
  const css = engine.exportTheme(theme, 'css');
  assert.match(css, /:root, \[data-theme="light"\] \{/);
  assert.match(css, /\[data-theme="dark"\] \{/);
  assert.equal((css.match(/--on-primary:/g) || []).length, 2);
  assert.match(css, /--font-mono: "IBM Plex Mono"/);
  assert.doesNotMatch(css, /"Atlas /);
  const tokens = JSON.parse(engine.exportTheme(theme, 'tokens'));
  assert.equal(tokens.contrast.checked, 66);
  assert.equal(tokens.contrast.failed, 0);
  assert.throws(() => engine.exportTheme(theme, 'scss'), /Unknown format/);
});

test('CLI creates, audits, fixes and exports through files and stdin', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-cli-'));
  const preset = path.join(dir, 'p.json');
  let result = runCli(['create', '--palette', 'lagoon', '--set', 'light.primary=#8FD3E0', '--out', preset]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(runCli(['audit', preset]).status, 1);
  result = runCli(['fix', '-'], fs.readFileSync(preset, 'utf8'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Fixed light\.primary/);
  const fixed = result.stdout;
  result = runCli(['audit', '-', '--json'], fixed);
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).passed, 66);
  assert.match(runCli(['export', '-'], fixed).stdout, /--primary: #/);
  assert.equal(runCli(['create', '--palette', 'nope']).status, 2);
  assert.equal(runCli(['create', '--palette', 'olive', '--set', 'primary=#000']).status, 2);
  fs.rmSync(dir, {recursive: true});
});

function mcpSession(messages) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [mcp], {cwd: os.tmpdir()});
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) return reject(new Error(`exit ${code}: ${err}`));
      resolve(new Map(out.trim().split('\n').map(line => JSON.parse(line)).map(m => [m.id, m])));
    });
    child.stdin.end(messages.map(m => typeof m === 'string' ? m : JSON.stringify({jsonrpc: '2.0', ...m})).join('\n') + '\n');
  });
}

test('MCP server speaks JSON-RPC over stdio from any working directory', async () => {
  const theme = engine.createTheme({palette: 'forest'}).theme;
  const replies = await mcpSession([
    {id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '0'}}},
    {method: 'notifications/initialized'},
    {id: 2, method: 'tools/list'},
    {id: 3, method: 'tools/call', params: {name: 'create_theme', arguments: {palette: 'rose', overrides: {dark: {primary: '#330011'}}, fix: true}}},
    {id: 4, method: 'tools/call', params: {name: 'export_theme', arguments: {theme, format: 'css'}}},
    {id: 5, method: 'tools/call', params: {name: 'audit_theme', arguments: {theme: {...theme, light: {}}}}},
    {id: 6, method: 'tools/call', params: {name: 'missing', arguments: {}}},
    {id: 7, method: 'resources/list'},
    'not json'
  ]);
  assert.equal(replies.size, 8);
  assert.equal(replies.get(1).result.protocolVersion, '2025-06-18');
  assert.deepEqual(replies.get(2).result.tools.map(t => t.name), ['list_options', 'create_theme', 'audit_theme', 'fix_theme', 'export_theme']);
  const created = replies.get(3).result;
  assert.equal(created.isError, undefined);
  assert.equal(created.structuredContent.unresolved.length, 0);
  assert.ok(created.structuredContent.changes.length > 0);
  assert.match(replies.get(4).result.content[0].text, /\[data-theme="dark"\]/);
  assert.equal(replies.get(5).result.isError, true);
  assert.equal(replies.get(6).error.code, -32602);
  assert.equal(replies.get(7).error.code, -32601);
  assert.equal(replies.get(null).error.code, -32700);
});
