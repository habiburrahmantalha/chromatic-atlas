#!/usr/bin/env node
'use strict';
// Chromatic Atlas command line: create, audit, fix and export themes without the browser UI.
const fs = require('node:fs');
const engine = require('./atlas-engine.cjs');

const USAGE = `Chromatic Atlas CLI

Usage:
  node tools/atlas.cjs options [--json]
  node tools/atlas.cjs closest <#hex> [--limit <1-12>] [--json]
  node tools/atlas.cjs create --palette <id> [--name <text>] [--font <id>] [--template <id>]
                              [--set light.primary=#123456 ...] [--no-derive]
                              [--fix [--keep-primary]] [--out <file>] [--json]
  node tools/atlas.cjs audit <preset.json|-> [--json]
  node tools/atlas.cjs fix <preset.json|-> [--keep-primary] [--out <file>] [--json]
  node tools/atlas.cjs export <preset.json|-> [--format css|tokens|preset] [--out <file>]

A preset file is the JSON the playground exports. Use "-" to read it from stdin.
Setting primary also derives hover, pressed, focus, selected, onSelected and link in that mode,
unless you set them yourself or pass --no-derive. --keep-primary never changes primary while fixing.
"closest" ranks palettes for a brand color and shows whether each mode can keep it exact.
With --json, "create" and "fix" print {theme, derived, changes, warnings, unresolved} instead of the
bare preset; --out still writes the preset file. Errors go to stderr with exit status 2.
"audit" exits with status 1 when any contrast pair fails; "create --fix" and "fix" exit 1
when a failure has no safe automatic fix.`;

const FLAGS = ['json', 'fix', 'no-derive', 'keep-primary', 'help'];
// Options each command accepts, and how many arguments may follow the command name.
const COMMANDS = {
  options: {options: ['json'], files: 0},
  closest: {options: ['limit', 'json'], files: 1},
  create: {options: ['palette', 'name', 'font', 'template', 'set', 'no-derive', 'fix', 'keep-primary', 'out', 'json'], files: 0},
  audit: {options: ['json'], files: 1},
  fix: {options: ['keep-primary', 'out', 'json'], files: 1},
  export: {options: ['format', 'out'], files: 1}
};

function parseArgs(argv) {
  const command = argv[0];
  if (!command || command === 'help' || argv.includes('--help')) return {help: true};
  const spec = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!spec) throw new Error(`Unknown command "${command}". Run with --help.`);
  const args = {command, files: [], set: []};
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('-') || arg === '-') { args.files.push(arg); continue; }
    const key = arg.replace(/^--/, '');
    if (!spec.options.includes(key)) throw new Error(`Unknown option "${arg}" for ${command}. Options: ${spec.options.map(o => '--' + o).join(', ')}.`);
    if (key !== 'set' && Object.hasOwn(args, key)) throw new Error(`--${key} was given more than once.`);
    if (FLAGS.includes(key)) { args[key] = true; continue; }
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} needs a value.`);
    if (key === 'set') args.set.push(value); else args[key] = value;
  }
  if (args.files.length > spec.files) throw new Error(`Unexpected argument "${args.files[spec.files]}" for ${command}.`);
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

// The full result for programs. The preset still goes to --out when given.
function writeResult(result, args) {
  if (args.out) fs.writeFileSync(args.out, engine.exportTheme(result.theme, 'preset'));
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

function reportFix(result) {
  for (const w of result.warnings) process.stderr.write(`Warning: ${w}\n`);
  for (const c of result.changes) process.stderr.write(`Fixed ${c.mode}.${c.token}: ${c.from} → ${c.to} (${c.fixed}, ${c.ratio}:1)\n`);
  for (const f of result.unresolved) process.stderr.write(`Unresolved ${f.mode}: ${f.label} ${f.ratio}:1 < ${f.threshold}:1\n`);
  return result.unresolved.length ? 1 : 0;
}

function main(argv) {
  const args = parseArgs(argv);
  const {command} = args;
  if (args.help) { process.stdout.write(USAGE + '\n'); return 0; }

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

  if (command === 'closest') {
    if (!args.files[0]) throw new Error('closest needs a color, for example closest "#2F5D50".');
    const result = engine.closestPalettes(args.files[0], args.limit === undefined ? undefined : Number(args.limit));
    if (args.json) { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); return 0; }
    const outcome = (mode, {primary, exact}) => exact ? `${mode} keeps ${primary}` : `${mode} needs ${primary}`;
    for (const p of result.palettes) process.stdout.write(`${p.id.padEnd(9)} ${p.name} — ${p.mood}; ${p.use}\n          closest color ${p.closestColor}; ${outcome('light', p.light)}; ${outcome('dark', p.dark)}\n`);
    return 0;
  }

  if (command === 'create') {
    if (!args.palette) throw new Error('create needs --palette <id>. Run "options" to list them.');
    const result = engine.createTheme({palette: args.palette, name: args.name, font: args.font, template: args.template, overrides: overridesFrom(args.set), derive: !args['no-derive'], fix: !!args.fix, keepPrimary: !!args['keep-primary']});
    if (args.json) { writeResult(result, args); return args.fix && result.unresolved.length ? 1 : 0; }
    write(engine.exportTheme(result.theme, 'preset'), args.out);
    for (const d of result.derived) process.stderr.write(`Derived ${d.mode}.${d.token}: ${d.from} → ${d.to}\n`);
    if (args.fix) return reportFix(result);
    if (result.unresolved.length) process.stderr.write(`${result.unresolved.length} contrast pair(s) fail; run "audit" for details or add --fix.\n`);
    return 0;
  }

  if (command === 'audit') {
    const report = engine.auditTheme(readInput(args.files[0]));
    if (args.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    else {
      process.stdout.write(`${report.passed}/${report.checked} contrast pairs pass.\n`);
      for (const f of report.failures) process.stdout.write(`  FAIL ${f.mode}: ${f.label} — ${f.foreground} on ${f.background} ${f.ratio}:1 (needs ${f.threshold}:1)\n`);
    }
    return report.failed ? 1 : 0;
  }

  if (command === 'fix') {
    const result = engine.fixTheme(readInput(args.files[0]), {keepPrimary: !!args['keep-primary']});
    if (args.json) { writeResult(result, args); return result.unresolved.length ? 1 : 0; }
    write(engine.exportTheme(result.theme, 'preset'), args.out);
    return reportFix(result);
  }

  if (command === 'export') {
    write(engine.exportTheme(readInput(args.files[0]), args.format || 'css'), args.out);
    return 0;
  }
}

try { process.exitCode = main(process.argv.slice(2)); }
catch (error) { process.stderr.write(`Error: ${error.message}\n`); process.exitCode = 2; }
