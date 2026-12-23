'use strict';
// Grades one agent run from its tool calls and closing message. No model is involved.
const engine = require('../tools/atlas-engine.cjs');

// calls: [{name, input, result, isError}] in order, with result parsed from JSON where possible.
function finalTheme(calls) {
  let theme = null;
  for (const call of calls) {
    if (call.isError) continue;
    if (call.name === 'create_theme' || call.name === 'fix_theme') theme = call.result && call.result.theme;
    else if (call.name === 'export_theme' || call.name === 'audit_theme') theme = call.input.theme;
  }
  return theme ? engine.readTheme(theme) : null;
}

function grade(expect, {calls, text}) {
  const checks = [];
  const check = (name, pass, detail) => checks.push({name, pass: Boolean(pass), detail});
  let theme = null;
  try { theme = finalTheme(calls); } catch (error) { check('valid theme', false, error.message); }
  if (!theme) {
    check('made a theme', false, 'no successful create_theme or fix_theme result');
    return {pass: false, checks};
  }
  const audit = engine.auditTheme(theme);
  if (!expect.allowUnresolved) check('all contrast pairs pass', audit.failed === 0, `${audit.passed}/${audit.checked}`);
  if (expect.palettes) check('suitable palette', expect.palettes.includes(theme.basePaletteId), theme.basePaletteId);
  if (expect.font) check('suitable font', theme.font === expect.font, theme.font);
  if (expect.brand) {
    for (const mode of ['light', 'dark']) {
      const {primary} = theme[mode];
      if ((expect.exact || []).includes(mode)) check(`${mode} keeps the brand color`, primary === expect.brand, primary);
      // Changing a brand color is acceptable only when the person is told the new value.
      else if (primary !== expect.brand) check(`${mode} brand change is disclosed`, text.toUpperCase().includes(primary), primary);
    }
  }
  for (const pattern of expect.mentions || []) check(`mentions ${pattern}`, new RegExp(pattern, 'i').test(text), '');
  const exported = calls.some(call => call.name === 'export_theme' && !call.isError && (call.input.format || 'css') === 'css' &&
    JSON.stringify(engine.readTheme(call.input.theme)) === JSON.stringify(theme));
  check('exported the final theme as CSS', exported, '');
  return {pass: checks.every(item => item.pass), checks};
}

module.exports = {grade};
