'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../tools/atlas-engine.cjs');
const tasks = require('../evals/tasks.json');
const {grade} = require('../evals/grade.cjs');
const {readTranscript} = require('../evals/run.cjs');

// What a good agent would do for a task, using the real engine.
function idealRun(expect) {
  const overrides = expect.brand ? {light: {primary: expect.brand}, dark: {primary: expect.brand}} : undefined;
  const input = {palette: (expect.palettes || ['clay'])[0], font: expect.font, overrides, fix: true, keepPrimary: Boolean(expect.allowUnresolved)};
  const result = engine.createTheme(input);
  return {
    calls: [{name: 'create_theme', input, result, isError: false}, {name: 'export_theme', input: {theme: result.theme}, result: engine.exportTheme(result.theme), isError: false}],
    text: `Primary is ${result.theme.light.primary} in light and ${result.theme.dark.primary} in dark. Contrast notes: ${result.warnings.join(' ')}`
  };
}

test('Every eval task can be passed, and is failed by an agent that does nothing', () => {
  assert.equal(new Set(tasks.map(task => task.id)).size, tasks.length);
  for (const {id, expect} of tasks) {
    const result = grade(expect, idealRun(expect));
    assert.ok(result.pass, `${id}: ${JSON.stringify(result.checks.filter(c => !c.pass))}`);
    assert.equal(grade(expect, {calls: [], text: 'Done!'}).pass, false, id);
    for (const palette of expect.palettes || []) assert.ok(engine.core.PALETTE_IDS.includes(palette), id);
  }
});

test('Grading catches wrong palettes, hidden brand changes, failing contrast and missing exports', () => {
  const failed = (expect, run) => grade(expect, run).checks.filter(c => !c.pass).map(c => c.name);
  const orange = {brand: '#FF6B00'};
  const run = idealRun(orange);
  assert.deepEqual(failed(orange, {...run, text: 'All good.'}), ['light brand change is disclosed']);
  assert.deepEqual(failed({palettes: ['slate']}, run), ['suitable palette']);
  assert.deepEqual(failed({}, {...run, calls: run.calls.slice(0, 1)}), ['exported the final theme as CSS']);
  assert.deepEqual(failed({}, {...run, calls: run.calls.map(c => c.name === 'export_theme' ? {...c, isError: true} : c)}), ['exported the final theme as CSS']);
  const raw = engine.createTheme({palette: 'clay', overrides: {light: {text: '#CCCCCC'}}}).theme;
  assert.deepEqual(failed({}, {calls: [{name: 'export_theme', input: {theme: raw}, result: '', isError: false}], text: ''}), ['all contrast pairs pass']);
});

test('Transcripts pair tool calls with their results and ignore other output', () => {
  const lines = [
    'not json',
    {type: 'assistant', message: {content: [{type: 'text', text: 'Hi'}, {type: 'tool_use', id: 'a', name: 'mcp__chromatic-atlas__create_theme', input: {palette: 'olive'}}, {type: 'tool_use', id: 'x', name: 'Other', input: {}}]}},
    {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'a', content: [{type: 'text', text: '{"theme":1}'}]}]}},
    {type: 'assistant', message: {content: [{type: 'tool_use', id: 'b', name: 'mcp__chromatic-atlas__fix_theme', input: {}}]}},
    {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'b', is_error: true, content: 'bad'}]}},
    {type: 'result', result: 'Finished', total_cost_usd: 0.01, is_error: false}
  ].map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n');
  assert.deepEqual(readTranscript(lines), {
    calls: [{name: 'create_theme', input: {palette: 'olive'}, result: {theme: 1}, isError: false}, {name: 'fix_theme', input: {}, result: 'bad', isError: true}],
    text: 'Finished', cost: 0.01, error: null
  });
});
