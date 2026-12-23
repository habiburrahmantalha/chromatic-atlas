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

const BRANDS = ['#FF6B00', '#E53935', '#FFC107', '#22C55E', '#2563EB', '#7C3AED', '#EC4899', '#14B8A6', '#111111', '#38BDF8'];
const FOLLOWERS = ['hover', 'pressed', 'focus', 'selected', 'onSelected', 'link'];

test('Overriding primary derives its related roles and leaves explicit roles and the other mode alone', () => {
  const original = engine.createTheme({palette: 'lagoon'}).theme;
  const {theme, derived} = engine.createTheme({palette: 'lagoon', overrides: {dark: {primary: '#FF6B00', link: '#FFFFFF'}}});
  assert.equal(theme.dark.primary, '#FF6B00');
  assert.equal(theme.dark.link, '#FFFFFF');
  assert.equal(theme.dark.selected, '#FF6B00');
  assert.deepEqual(theme.light, original.light);
  assert.ok(derived.every(d => d.mode === 'dark' && FOLLOWERS.includes(d.token) && d.token !== 'link'));
  for (const token of ['hover', 'pressed']) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(theme.dark[token].slice(i, i + 2), 16));
    assert.ok(r > g && g > b, `${token} ${theme.dark[token]} should still be orange`);
  }
  const plain = engine.createTheme({palette: 'lagoon', overrides: {dark: {primary: '#FF6B00'}}, derive: false});
  assert.deepEqual(plain.theme.dark, {...original.dark, primary: '#FF6B00'});
  assert.deepEqual(plain.derived, []);
});

test('Fixing brand colors passes everywhere, keeps the color when only the soft fill conflicts, and warns otherwise', () => {
  for (const primary of BRANDS) for (const palette of engine.core.PALETTE_IDS) for (const mode of ['light', 'dark']) {
    const label = `${primary} ${palette} ${mode}`;
    const source = engine.DATA.palettes.find(p => p.id === palette)[mode];
    const request = {palette, overrides: {[mode]: {primary}}, fix: true};
    const {theme, warnings, unresolved} = engine.createTheme(request);
    assert.equal(unresolved.length, 0, label);
    // Hover and pressed may share a shade when only one fits, but both must differ from primary.
    assert.ok(![theme[mode].hover, theme[mode].pressed].includes(theme[mode].primary), label);
    const visible = ['canvas', 'surface', 'raised'].every(s => engine.core.contrast(primary, source[s]) >= 3);
    assert.equal(theme[mode].primary === primary, visible, label);
    assert.equal(warnings.length, visible ? 0 : 1, label);
    const kept = engine.createTheme({...request, keepPrimary: true});
    assert.equal(kept.theme[mode].primary, primary, label);
    assert.equal(kept.unresolved.length > 0, !visible, label);
    assert.equal(kept.warnings.length, visible ? 0 : 1, label);
  }
});

test('Fixing an existing preset can also keep primary', () => {
  const {theme} = engine.createTheme({palette: 'lagoon', overrides: {light: {primary: '#8FD3E0'}}});
  assert.notEqual(engine.fixTheme(theme).theme.light.primary, '#8FD3E0');
  const kept = engine.fixTheme(theme, {keepPrimary: true});
  assert.equal(kept.theme.light.primary, '#8FD3E0');
  assert.match(kept.warnings[0], /light\.primary stays #8FD3E0/);
  const passing = engine.createTheme({palette: 'olive'}).theme;
  assert.deepEqual(engine.fixTheme(passing), {theme: passing, changes: [], warnings: [], unresolved: []});
});

test('Invalid inputs fail with clear messages', () => {
  assert.throws(() => engine.createTheme({palette: 'nope'}), /Unknown palette/);
  assert.throws(() => engine.createTheme({palette: 'olive', overrides: {light: {brand: '#000'}}}), /Unknown role/);
  assert.throws(() => engine.createTheme({palette: 'olive', overrides: {light: {primary: 'red'}}}), /opaque/);
  assert.throws(() => engine.createTheme({palette: 'olive', overrides: {dim: {}}}), /Unknown mode/);
  assert.throws(() => engine.createTheme({palette: 'olive', name: ''}), /name/);
  assert.throws(() => engine.createTheme({palette: 'olive', keepPrimary: true}), /turn fix on/);
  assert.throws(() => engine.readTheme('{"version":1,"presets":[]}'), /Expected one preset/);
});

test('CSS and token exports cover every role in both modes', () => {
  const {theme} = engine.createTheme({palette: 'plum', font: 'plex'});
  const css = engine.exportTheme(theme, 'css');
  assert.match(css, /:root, \[data-theme="light"\] \{/);
  assert.match(css, /\[data-theme="dark"\] \{/);
  assert.equal((css.match(/--on-primary:/g) || []).length, 3);
  // The device-preference block must carry exactly the dark theme, and only without an explicit data-theme.
  const declarations = pattern => pattern.exec(css)[1].split('\n').map(line => line.trim()).filter(Boolean);
  const dark = declarations(/\n\[data-theme="dark"\] \{\n([^}]*)\}/);
  assert.deepEqual(declarations(/@media \(prefers-color-scheme: dark\) \{\n  :root:not\(\[data-theme\]\) \{\n([^}]*)\}/), dark);
  assert.ok(dark.includes('color-scheme: dark;') && dark.includes(`--canvas: ${theme.dark.canvas};`));
  assert.match(css, /--font-mono: "IBM Plex Mono"/);
  assert.doesNotMatch(css, /"Atlas /);
  const tokens = JSON.parse(engine.exportTheme(theme, 'tokens'));
  assert.equal(tokens.contrast.checked, 66);
  assert.equal(tokens.contrast.failed, 0);
  assert.throws(() => engine.exportTheme(theme, 'scss'), /Unknown format/);
});

test('Closest palettes match hue, report the outcome for each mode, and reject bad input', () => {
  for (const palette of engine.DATA.palettes) for (const color of palette.colors) {
    assert.ok(engine.closestPalettes(color, 12).palettes.filter(p => p.distance === 0).some(p => p.id === palette.id), color);
  }
  const first = color => engine.closestPalettes(color).palettes[0].id;
  assert.deepEqual(['#1E3A8A', '#22C55E', '#7B1E3A', '#6F4E37', '#38BDF8'].map(first), ['slate', 'forest', 'berry', 'caramel', 'lagoon']);
  const result = engine.closestPalettes('#ff6b00', 12);
  assert.equal(result.color, '#FF6B00');
  assert.equal(result.palettes.length, 12);
  for (const p of result.palettes) {
    const {theme} = engine.createTheme({palette: p.id, overrides: {light: {primary: '#FF6B00'}, dark: {primary: '#FF6B00'}}, fix: true});
    for (const mode of ['light', 'dark']) assert.deepEqual(p[mode], {primary: theme[mode].primary, exact: theme[mode].primary === '#FF6B00'});
  }
  assert.throws(() => engine.closestPalettes('orange'), /opaque/);
  for (const limit of [0, 13, 1.5, NaN]) assert.throws(() => engine.closestPalettes('#FF6B00', limit), /whole number/);
});

test('CLI JSON output carries the full result without mixing in other text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-json-'));
  const file = path.join(dir, 'p.json');
  const request = ['create', '--palette', 'lagoon', '--set', 'light.primary=#FF6B00', '--fix', '--json'];
  let result = runCli([...request, '--out', file]);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const created = JSON.parse(result.stdout);
  assert.deepEqual(created, JSON.parse(JSON.stringify(engine.createTheme({palette: 'lagoon', overrides: {light: {primary: '#FF6B00'}}, fix: true}))));
  assert.equal(created.warnings.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), created.theme);
  result = runCli([...request, '--keep-primary']);
  assert.equal(result.status, 1);
  assert.ok(JSON.parse(result.stdout).unresolved.length > 0);
  result = runCli(['fix', file, '--json']);
  assert.deepEqual(Object.keys(JSON.parse(result.stdout)), ['theme', 'changes', 'warnings', 'unresolved']);
  result = runCli(['closest', '#2F5D50', '--limit', '2', '--json']);
  assert.deepEqual(JSON.parse(result.stdout), engine.closestPalettes('#2F5D50', 2));
  assert.match(runCli(['closest', '#2F5D50']).stdout, /forest .*\n.*light keeps #2F5D50/);
  assert.equal(runCli(['closest']).status, 2);
  assert.equal(runCli(['closest', '#2F5D50', '--limit', 'x']).status, 2);
  fs.rmSync(dir, {recursive: true});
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

test('CLI rejects unknown options, missing values, repeats and extra arguments', () => {
  const create = ['create', '--palette', 'olive'];
  for (const [args, message] of [
    [[...create, '--colour', 'red'], /Unknown option "--colour"/],
    [[...create, '--fixx'], /Unknown option "--fixx"/],
    [[...create, '-x'], /Unknown option "-x"/],
    [[...create, '--name', '--fix'], /--name needs a value/],
    [[...create, '--palette', 'rose'], /more than once/],
    [[...create, 'extra'], /Unexpected argument "extra"/],
    [[...create, '--keep-primary'], /turn fix on/],
    [['create'], /needs --palette/],
    [['audit', 'a.json', '--fix'], /Unknown option "--fix" for audit/],
    [['toString'], /Unknown command/]
  ]) {
    const result = runCli(args);
    assert.equal(result.status, 2, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
  const kept = runCli([...create, '--set', 'light.primary=#FFC107', '--fix', '--keep-primary']);
  assert.equal(kept.status, 1);
  assert.equal(JSON.parse(kept.stdout).light.primary, '#FFC107');
  assert.match(kept.stderr, /Warning: light\.primary stays #FFC107/);
  assert.equal(runCli(['--help']).status, 0);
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
  assert.deepEqual(replies.get(2).result.tools.map(t => t.name), ['list_options', 'closest_palettes', 'create_theme', 'audit_theme', 'fix_theme', 'export_theme']);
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

test('MCP server rejects arguments that do not match the tool schema', async () => {
  const theme = engine.createTheme({palette: 'olive'}).theme;
  const cases = [
    ['create_theme', {palette: 'olive', fix: 'no'}, /arguments\.fix must be boolean/],
    ['create_theme', {palette: 'olive', colour: 'red'}, /unknown field "colour"/],
    ['create_theme', {palette: 'olive', overrides: {light: {brand: '#000'}}}, /unknown field "brand"/],
    ['create_theme', {palette: 'olive', overrides: null}, /must be object, not null/],
    ['create_theme', {}, /missing "palette"/],
    ['create_theme', [], /must be object, not array/],
    ['create_theme', null, /must be object, not null/],
    ['export_theme', {theme, format: 'scss'}, /must be one of: css/],
    ['audit_theme', {theme: JSON.stringify(theme)}, /arguments\.theme must be object/],
    ['list_options', {verbose: true}, /unknown field "verbose"/],
    ['closest_palettes', {}, /missing "color"/],
    ['closest_palettes', {color: '#FF6B00', limit: 1.5}, /limit must be integer/],
    ['closest_palettes', {color: 'orange'}, /opaque/]
  ];
  const replies = await mcpSession([...cases.map(([name, args], id) => ({id, method: 'tools/call', params: {name, arguments: args}})),
    {id: 'ok', method: 'tools/call', params: {name: 'create_theme', arguments: {palette: 'olive', overrides: {light: {primary: '#FFC107'}}, fix: true, keep_primary: true}}},
    {id: 'fix', method: 'tools/call', params: {name: 'fix_theme', arguments: {theme, keep_primary: true}}},
    {id: 'near', method: 'tools/call', params: {name: 'closest_palettes', arguments: {color: '#2F5D50'}}},
    {id: 'none', method: 'tools/call', params: {name: 'list_options'}}]);
  cases.forEach(([name, , message], id) => {
    assert.equal(replies.get(id).result.isError, true, `${name} ${id}`);
    assert.match(replies.get(id).result.content[0].text, message);
  });
  assert.equal(replies.get('ok').result.structuredContent.theme.light.primary, '#FFC107');
  assert.equal(replies.get('ok').result.structuredContent.warnings.length, 1);
  assert.equal(replies.get('fix').result.isError, undefined);
  assert.equal(replies.get('near').result.structuredContent.palettes[0].id, 'forest');
  assert.equal(replies.get('none').result.isError, undefined);
});
