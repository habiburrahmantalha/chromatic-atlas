#!/usr/bin/env node
'use strict';
// Gives real requests to Claude Code with only the Chromatic Atlas MCP tools, then grades the themes.
// Needs a signed-in `claude` command and uses your Claude usage, so it is not part of the tests or CI.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const engine = require('../tools/atlas-engine.cjs');
const {grade} = require('./grade.cjs');

const SERVER = 'chromatic-atlas';
const PREFIX = `mcp__${SERVER}__`;
const TOOLS = ['list_options', 'closest_palettes', 'create_theme', 'audit_theme', 'fix_theme', 'export_theme'];
const INSTRUCTIONS = 'You help people make app color themes with the chromatic-atlas tools. You cannot write files or ask questions here. Finish by exporting the final theme as CSS, then summarize what you chose and anything the person should know in under 120 words, without repeating the CSS.';
const CONCURRENCY = 4;
const TIMEOUT_MS = 180_000;

function parseArgs(argv) {
  const args = {model: 'haiku', only: null, out: null};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !Object.hasOwn(args, key) || argv[i + 1] === undefined) {
      throw new Error('Usage: node evals/run.cjs [--model haiku] [--only <task,task>] [--out <results.json>]');
    }
    args[key] = argv[i + 1];
  }
  return args;
}

const parse = text => { try { return JSON.parse(text); } catch (_) { return text; } };

// Turns Claude Code's stream-json output into ordered tool calls and the closing message.
function readTranscript(output) {
  const calls = new Map();
  let text = '', cost = 0, error = null;
  for (const line of output.split('\n')) {
    const event = parse(line);
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'result') { text = event.result || ''; cost = event.total_cost_usd || 0; if (event.is_error) error = text || event.subtype; }
    const content = event.message && Array.isArray(event.message.content) ? event.message.content : [];
    for (const part of content) {
      if (part.type === 'tool_use' && part.name.startsWith(PREFIX)) calls.set(part.id, {name: part.name.slice(PREFIX.length), input: part.input, result: null, isError: true});
      if (part.type === 'tool_result' && calls.has(part.tool_use_id)) {
        const body = Array.isArray(part.content) ? part.content.map(item => item.text || '').join('') : part.content;
        Object.assign(calls.get(part.tool_use_id), {result: parse(body), isError: Boolean(part.is_error)});
      }
    }
  }
  return {calls: [...calls.values()], text, cost, error};
}

function runTask(task, model, cwd) {
  const lowContrast = engine.createTheme({palette: 'lagoon', name: 'Harbor', overrides: {light: {text: '#8FA9B3', secondary: '#A9BDC4'}}}).theme;
  const prompt = task.prompt.replace('{{LOW_CONTRAST_PRESET}}', JSON.stringify(lowContrast));
  const config = {mcpServers: {[SERVER]: {command: process.execPath, args: [path.resolve(__dirname, '../tools/atlas-mcp.cjs')]}}};
  const args = ['-p', prompt, '--model', model, '--system-prompt', INSTRUCTIONS, '--mcp-config', JSON.stringify(config), '--strict-mcp-config',
    '--tools', '', '--allowedTools', TOOLS.map(name => PREFIX + name).join(','), '--setting-sources', '', '--no-session-persistence',
    '--max-budget-usd', '0.50', '--output-format', 'stream-json', '--verbose'];
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn('claude', args, {cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT_MS});
    let out = '', err = '';
    child.stdout.on('data', data => { out += data; });
    child.stderr.on('data', data => { err += data; });
    child.on('error', error => { err += error.message; });
    child.on('close', code => {
      const run = readTranscript(out);
      const seconds = Math.round((Date.now() - started) / 1000);
      const error = run.error || (code !== 0 ? err.trim().slice(0, 300) || `claude exited with ${code}` : null);
      const graded = error ? {pass: false, checks: [{name: 'agent finished', pass: false, detail: error}]} : grade(task.expect, run);
      resolve({id: task.id, ...graded, seconds, cost: run.cost, calls: run.calls.map(call => call.name), text: run.text});
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const all = JSON.parse(fs.readFileSync(path.join(__dirname, 'tasks.json'), 'utf8'));
  const wanted = args.only && args.only.split(',');
  const unknown = (wanted || []).filter(id => !all.some(task => task.id === id));
  if (unknown.length) throw new Error(`Unknown task: ${unknown.join(', ')}. Tasks: ${all.map(task => task.id).join(', ')}.`);
  const queue = all.filter(task => !wanted || wanted.includes(task.id));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-eval-'));
  const results = [];
  await Promise.all(Array.from({length: CONCURRENCY}, async () => {
    while (queue.length) {
      const result = await runTask(queue.shift(), args.model, cwd);
      results.push(result);
      console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.id} (${result.seconds}s) ${result.calls.join(' > ')}`);
      for (const item of result.checks.filter(item => !item.pass)) console.log(`     ${item.name}: ${item.detail}`);
    }
  }));
  fs.rmSync(cwd, {recursive: true, force: true});
  const passed = results.filter(result => result.pass).length;
  console.log(`${passed}/${results.length} passed with ${args.model}, reported cost $${results.reduce((sum, result) => sum + result.cost, 0).toFixed(2)}`);
  if (args.out) fs.writeFileSync(args.out, JSON.stringify({model: args.model, results}, null, 2) + '\n');
  return passed === results.length ? 0 : 1;
}

if (require.main === module) main().then(code => { process.exitCode = code; }, error => { console.error(`Error: ${error.message}`); process.exitCode = 2; });
module.exports = {readTranscript};
