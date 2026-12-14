#!/usr/bin/env node
'use strict';
// Chromatic Atlas command line: create, audit, fix and export themes without the browser UI.
const fs = require('node:fs');
const engine = require('./atlas-engine.cjs');

const USAGE = `Chromatic Atlas CLI

Usage:
  node tools/atlas.cjs options [--json]
  node tools/atlas.cjs create --palette <id> [--name <text>] [--font <id>] [--template <id>]
                              [--set light.primary=#123456 ...] [--fix] [--out <file>]
  node tools/atlas.cjs audit <preset.json|-> [--json]
  node tools/atlas.cjs fix <preset.json|-> [--out <file>]
  node tools/atlas.cjs export <preset.json|-> [--format css|tokens|preset] [--out <file>]

A preset file is the JSON the playground exports. Use "-" to read it from stdin.
"audit" exits with status 1 when any contrast pair fails; "create --fix" and "fix" exit 1
when a failure has no safe automatic fix.`;

function parseArgs(argv) {
  const args = {_: [], set: []};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--') || arg === '-') { args._.push(arg); continue; }
    const key = arg.slice(2);
    if (key === 'json' || key === 'fix' || key === 'help') { args[key] = true; continue; }
    const value = argv[++i];
    if (value === undefined) throw new Error(`--${key} needs a value.`);
    if (key === 'set') args.set.push(value); else args[key] = value;
  }
  return args;
}

function overridesFrom(list) {
  const overrides = {};
  for (const item of list) {
    const match = /^(light|dark)\.([A-Za-z]+)=(.+)$/.exec(item);
    if (!match) throw new Error(`--set expects mode.role=#hex, for example light.primary=#2F5D50 (got "${item}").`);
    (overrides[match[1]] ||= {})[match[2]] = match[3];
  }
  return overrides;
}

function readInput(file) {
  if (!file) throw new Error('Give a preset JSON file, or "-" for stdin.');
  return fs.readFileSync(file === '-' ? 0 : file, 'utf8');
}

function write(text, out) {
  if (out) { fs.writeFileSync(out, text); process.stderr.write(`Wrote ${out}\n`); }
  else process.stdout.write(text);
}

function reportFix(result) {
  for (const c of result.changes) process.stderr.write(`Fixed ${c.mode}.${c.token}: ${c.from} → ${c.to} (${c.fixed}, ${c.ratio}:1)\n`);
  for (const f of result.unresolved) process.stderr.write(`Unresolved ${f.mode}: ${f.label} ${f.ratio}:1 < ${f.threshold}:1\n`);
  return result.unresolved.length ? 1 : 0;
}

function main(argv) {
  const args = parseArgs(argv);
  const command = args._[0];
  if (!command || args.help || command === 'help') { process.stdout.write(USAGE + '\n'); return 0; }

  if (command === 'options') {
    const options = engine.listOptions();
    if (args.json) { process.stdout.write(JSON.stringify(options, null, 2) + '\n'); return 0; }
    const lines = ['Palettes:'];
    for (const p of options.palettes) lines.push(`  ${p.id.padEnd(9)} ${p.name} — ${p.mood}; ${p.use}`);
    lines.push('Fonts:');
    for (const f of options.fonts) lines.push(`  ${f.id.padEnd(9)} ${f.name} — ${f.role}`);
    lines.push('Roles:');
    for (const r of options.roles) lines.push(`  ${r.token.padEnd(13)} ${r.use}`);
    lines.push('Templates: ' + options.templates.join(', '), options.rules);
    process.stdout.write(lines.join('\n') + '\n');
    return 0;
  }

  if (command === 'create') {
    const result = engine.createTheme({palette: args.palette, name: args.name, font: args.font, template: args.template, overrides: overridesFrom(args.set), fix: !!args.fix});
    write(engine.exportTheme(result.theme, 'preset'), args.out);
    if (args.fix) return reportFix(result);
    if (result.unresolved.length) process.stderr.write(`${result.unresolved.length} contrast pair(s) fail; run "audit" for details or add --fix.\n`);
    return 0;
  }

  if (command === 'audit') {
    const report = engine.auditTheme(readInput(args._[1]));
    if (args.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    else {
      process.stdout.write(`${report.passed}/${report.checked} contrast pairs pass.\n`);
      for (const f of report.failures) process.stdout.write(`  FAIL ${f.mode}: ${f.label} — ${f.foreground} on ${f.background} ${f.ratio}:1 (needs ${f.threshold}:1)\n`);
    }
    return report.failed ? 1 : 0;
  }

  if (command === 'fix') {
    const result = engine.fixTheme(readInput(args._[1]));
    write(engine.exportTheme(result.theme, 'preset'), args.out);
    return reportFix(result);
  }

  if (command === 'export') {
    write(engine.exportTheme(readInput(args._[1]), args.format || 'css'), args.out);
    return 0;
  }

  throw new Error(`Unknown command "${command}". Run with --help.`);
}

try { process.exitCode = main(process.argv.slice(2)); }
catch (error) { process.stderr.write(`Error: ${error.message}\n`); process.exitCode = 2; }
