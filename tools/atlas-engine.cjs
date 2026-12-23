'use strict';
// Headless Chromatic Atlas: the same rules the playground uses, for scripts and AI agents.
// The CLI (atlas.cjs) and MCP server (atlas-mcp.cjs) are thin wrappers around this module.
const fs = require('node:fs');
const path = require('node:path');
const core = require('../src/theme-core.js');

const ROOT = path.resolve(__dirname, '..');
const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'theme-tokens.json'), 'utf8'));
const PALETTES = new Map(DATA.palettes.map(p => [p.id, p]));

// Same stacks as the playground's CSS export (src/app.js exportFonts), without the embedded "Atlas" faces.
const DEFAULT_MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
const SYSTEM_STACK = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const FONT_STACKS = Object.freeze({
  inter: {name: 'Inter', body: 'Inter, system-ui, sans-serif', display: 'Inter, system-ui, sans-serif', mono: DEFAULT_MONO},
  jakarta: {name: 'Plus Jakarta Sans + Inter', body: 'Inter, system-ui, sans-serif', display: '"Plus Jakarta Sans", system-ui, sans-serif', mono: DEFAULT_MONO},
  manrope: {name: 'Manrope', body: 'Manrope, system-ui, sans-serif', display: 'Manrope, system-ui, sans-serif', mono: DEFAULT_MONO},
  editorial: {name: 'Source Serif 4 + Inter', body: 'Inter, system-ui, sans-serif', display: '"Source Serif 4", Georgia, serif', mono: DEFAULT_MONO},
  plex: {name: 'IBM Plex Sans + Mono', body: '"IBM Plex Sans", system-ui, sans-serif', display: '"IBM Plex Sans", system-ui, sans-serif', mono: '"IBM Plex Mono", ui-monospace, monospace'},
  system: {name: 'System UI', body: SYSTEM_STACK, display: SYSTEM_STACK, mono: DEFAULT_MONO}
});

const ROLE_USES = Object.freeze({
  canvas: 'Main app background', surface: 'Cards, forms, navigation', raised: 'Elevated surface (may equal surface)',
  text: 'Primary text on surfaces', secondary: 'Supporting text', primary: 'Primary action fill / emphasis',
  onPrimary: 'Text on primary, hover & pressed', hover: 'Primary button hover fill', pressed: 'Primary button active fill',
  borderStrong: 'Essential input/control boundary', borderSubtle: 'Decorative divider only', focus: 'Visible focus ring',
  selected: 'Selected control/tab fill', onSelected: 'Text on selected fill', subtle: 'Soft contextual fill',
  onSubtle: 'Text on subtle fill', link: 'Underlined links on surfaces'
});

const clone = value => JSON.parse(JSON.stringify(value));

function palette(id) {
  const found = PALETTES.get(id);
  if (!found) throw new Error(`Unknown palette "${id}". Choose one of: ${core.PALETTE_IDS.join(', ')}.`);
  return found;
}

function listOptions() {
  return {
    palettes: DATA.palettes.map(p => ({id: p.id, name: p.name, mood: p.mood, use: p.use, companion: p.companion, colors: p.colors})),
    fonts: DATA.fonts.map(f => ({id: f.id, name: f.name, heading: f.heading, body: f.body, mono: f.mono, role: f.role})),
    roles: core.TOKENS.map(token => ({token, use: ROLE_USES[token]})),
    templates: [...core.TEMPLATE_IDS],
    modes: ['light', 'dark'],
    rules: 'Colors are opaque #RGB or #RRGGBB. Text pairs need 4.5:1; borders, focus and button fills need 3:1 against surfaces.'
  };
}

// overrides: {light: {primary: '#123456'}, dark: {...}}; unknown roles or bad colors throw.
function applyOverrides(preset, overrides) {
  if (overrides === undefined || overrides === null) return preset;
  if (typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('overrides must be an object like {"light": {"primary": "#123456"}}.');
  for (const [mode, values] of Object.entries(overrides)) {
    if (mode !== 'light' && mode !== 'dark') throw new Error(`Unknown mode "${mode}" in overrides. Use light or dark.`);
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error(`overrides.${mode} must be an object of role: color.`);
    for (const [token, value] of Object.entries(values)) {
      if (!core.TOKENS.includes(token)) throw new Error(`Unknown role "${token}". Roles: ${core.TOKENS.join(', ')}.`);
      const hex = core.normalizeHex(value);
      if (!hex) throw new Error(`${mode}.${token} must be an opaque #RGB or #RRGGBB color.`);
      preset[mode][token] = hex;
    }
  }
  return preset;
}

const MODES = ['light', 'dark'];
const MAIN_SURFACES = ['canvas', 'surface', 'raised'];
const FILL_SURFACES = [...MAIN_SURFACES, 'subtle'];
const round = ratio => Math.round(ratio * 100) / 100;
const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (hex, end, amount) => '#' + channels(hex).map(c => Math.round(c + (end - c) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();
const reaches = (color, colors, tokens, threshold) => tokens.every(token => core.contrast(color, colors[token]) >= threshold);

// Closest color on the paths toward black and white that satisfies accept, or null.
function nearest(hex, accept) {
  const start = channels(hex);
  let best = null, bestDistance = Infinity;
  for (const end of [0, 255]) {
    for (let step = 0; step <= 255; step++) {
      const candidate = mix(hex, end, step / 255);
      const distance = channels(candidate).reduce((sum, c, i) => sum + (c - start[i]) ** 2, 0);
      if (distance < bestDistance && accept(candidate)) { best = candidate; bestDistance = distance; }
    }
  }
  return best;
}

// Black or white always reaches 4.5:1 on an opaque fill, so a label can always be found for one fill.
const labelCandidates = colors => [colors.onPrimary, colors.canvas, colors.text, colors.surface, '#FFFFFF', '#000000'];
const labelFor = (colors, fills) => labelCandidates(colors).find(label => fills.every(fill => core.contrast(label, fill) >= 4.5));

// Black or white, whichever is further from the label: hover and pressed move that way.
const awayFrom = label => core.contrast(label, '#000000') > core.contrast(label, '#FFFFFF') ? 0 : 255;

// A label for primary that also leaves room for a visible hover shade.
const roomyLabel = (colors, primary) => labelCandidates(colors).find(label =>
  core.contrast(label, primary) >= 4.5 && reaches(mix(primary, awayFrom(label), 0.12), colors, FILL_SURFACES, 3));

// A visibly different shade of primary for hover/pressed, preferably moving away from the label color.
function shade(colors, amount, avoid = []) {
  const {primary, onPrimary} = colors;
  const away = awayFrom(onPrimary);
  let best = null, bestCost = Infinity;
  for (const end of [0, 255]) {
    for (let step = 2; step <= 50; step++) {
      const candidate = mix(primary, end, step / 100);
      const cost = Math.abs(step / 100 - amount) + (end === away ? 0 : 0.15);
      if (cost >= bestCost || avoid.includes(candidate) || core.contrast(candidate, primary) < 1.08) continue;
      if (core.contrast(onPrimary, candidate) < 4.5 || !reaches(candidate, colors, FILL_SURFACES, 3)) continue;
      best = candidate; bestCost = cost;
    }
  }
  if (best) return best;
  // With room for only one shade, hover and pressed share it so both still differ from primary.
  const passes = color => core.contrast(onPrimary, color) >= 4.5 && reaches(color, colors, FILL_SURFACES, 3);
  return avoid.find(color => color !== primary && passes(color)) || (passes(primary) ? primary : mix(primary, away, amount));
}

const shadeFails = (colors, token) => core.contrast(colors.onPrimary, colors[token]) < 4.5 || !reaches(colors[token], colors, FILL_SURFACES, 3);

// Fills the roles that should follow a new primary. Roles the caller set explicitly are left alone.
function deriveFromPrimary(colors, explicit) {
  const before = {...colors};
  const open = token => !explicit.has(token);
  if (open('hover')) colors.hover = shade(colors, 0.12, [colors.pressed].filter(() => !open('pressed')));
  if (open('pressed')) colors.pressed = shade(colors, 0.24, [colors.hover]);
  if (open('focus')) colors.focus = nearest(colors.primary, c => reaches(c, colors, FILL_SURFACES, 3)) || colors.focus;
  if (open('link')) colors.link = nearest(colors.primary, c => reaches(c, colors, MAIN_SURFACES, 4.5)) || colors.link;
  if (open('selected') && open('onSelected')) {
    colors.selected = colors.primary;
    colors.onSelected = labelFor(colors, [colors.primary]);
  } else if (open('selected') && core.contrast(colors.onSelected, colors.primary) >= 4.5) colors.selected = colors.primary;
  return core.TOKENS.filter(token => colors[token] !== before[token]).map(token => ({token, from: before[token], to: colors[token]}));
}

// Makes primary usable while changing it last: soft fill first, then primary itself, then its label.
function settlePrimary(mode, colors, {keepPrimary, explicit, derived}) {
  const changes = [], warnings = [];
  const set = (token, to, fixed, ratio) => {
    changes.push({mode, token, from: colors[token], to, fixed, ratio: round(ratio)});
    colors[token] = to;
  };
  const failing = () => FILL_SURFACES.filter(token => core.contrast(colors.primary, colors[token]) < 3);

  if (failing().join() === 'subtle' && !explicit.has('subtle')) {
    // Roles about to be derived will adapt to the new fill; every other role must still pass on it.
    const others = ['focus', 'hover', 'pressed'].filter(token => !derived.has(token) && core.contrast(colors[token], colors.subtle) >= 3);
    const separation = Math.min(1.15, core.contrast(colors.subtle, colors.surface));
    const subtle = nearest(colors.subtle, c => core.contrast(colors.primary, c) >= 3 && core.contrast(colors.onSubtle, c) >= 4.5 &&
      core.contrast(c, colors.surface) >= separation && others.every(token => core.contrast(colors[token], c) >= 3));
    if (subtle) set('subtle', subtle, 'Button primary against contextual fill', core.contrast(colors.primary, subtle));
  }

  const blocked = failing();
  if (blocked.length) {
    const original = colors.primary;
    const detail = blocked.map(token => `${token} ${core.contrast(original, colors[token]).toFixed(2)}:1`).join(', ');
    const visible = c => reaches(c, colors, FILL_SURFACES, 3);
    const labelled = c => visible(c) && core.contrast(colors.onPrimary, c) >= 4.5;
    const replacement = keepPrimary ? null : (explicit.has('onPrimary') && nearest(original, labelled)) ||
      nearest(original, c => visible(c) && roomyLabel(colors, c)) || nearest(original, visible);
    if (replacement) {
      set('primary', replacement, 'Button primary against ' + blocked[0], core.contrast(replacement, colors[blocked[0]]));
      const label = roomyLabel(colors, replacement);
      if (!explicit.has('onPrimary') && label && label !== colors.onPrimary) set('onPrimary', label, 'Button label on primary', core.contrast(label, replacement));
      warnings.push(`${mode}.primary changed from ${original} to ${replacement}: the original is below 3:1 against ${detail}. To keep it exact, lock primary and change those surfaces.`);
    } else {
      warnings.push(`${mode}.primary stays ${original} but is below 3:1 against ${detail}. Change those surfaces or use a different primary in ${mode} mode.`);
    }
  }

  if (core.contrast(colors.onPrimary, colors.primary) < 4.5) {
    const label = labelFor(colors, [colors.primary, colors.hover, colors.pressed]) || labelFor(colors, [colors.primary]);
    set('onPrimary', label, 'Button label on primary', core.contrast(label, colors.primary));
  }
  // Without this, one label may be unable to suit an old hover shade and the new primary at once.
  for (const [token, amount] of [['hover', 0.12], ['pressed', 0.24]]) {
    if (explicit.has(token) || derived.has(token) || !shadeFails(colors, token)) continue;
    const next = shade(colors, amount, [token === 'hover' ? colors.pressed : colors.hover]);
    if (next !== colors[token]) set(token, next, 'Button label on ' + token, core.contrast(colors.onPrimary, next));
  }
  return {changes, warnings};
}

const DERIVED = ['hover', 'pressed', 'focus', 'link', 'selected', 'onSelected'];

// Overriding primary re-derives its related roles unless derive is false or a role is set explicitly.
function createTheme({palette: paletteId, name, font = 'inter', template = 'dashboard', overrides, derive = true, fix = false, keepPrimary = false} = {}) {
  if (keepPrimary && !fix) throw new Error('Keeping primary only applies when fixing contrast; turn fix on as well.');
  const source = palette(paletteId);
  const preset = {version: 1, name: name === undefined ? source.name : name, basePaletteId: source.id, font, template, light: clone(source.light), dark: clone(source.dark)};
  const theme = core.validatePreset(applyOverrides(preset, overrides));
  const derived = [], changes = [], warnings = [];
  for (const mode of MODES) {
    const explicit = new Set(Object.keys((overrides && overrides[mode]) || {}));
    if (!explicit.has('primary')) continue;
    if (fix) {
      const settled = settlePrimary(mode, theme[mode], {keepPrimary, explicit, derived: new Set(derive ? DERIVED.filter(token => !explicit.has(token)) : [])});
      changes.push(...settled.changes);
      warnings.push(...settled.warnings);
    }
    if (derive) derived.push(...deriveFromPrimary(theme[mode], explicit).map(item => ({mode, ...item})));
  }
  if (!fix) return {theme, derived, changes, warnings, unresolved: auditTheme(theme).failures};
  const result = fixTheme(theme, {keepPrimary});
  return {theme: result.theme, derived, changes: [...changes, ...result.changes], warnings: [...new Set([...warnings, ...result.warnings])], unresolved: result.unresolved};
}

// Accepts a preset object or its JSON text, as exported by the playground or this module.
function readTheme(input) {
  if (typeof input === 'string') {
    const presets = core.parseImport(input);
    if (presets.length !== 1) throw new Error(`Expected one preset but found ${presets.length}; export a single preset from the library.`);
    return presets[0];
  }
  return core.validatePreset(input);
}

function auditTheme(input) {
  const theme = readTheme(input);
  const pairs = core.audit(theme).map(row => ({...row, ratio: round(row.ratio)}));
  const failures = pairs.filter(row => !row.pass);
  return {checked: pairs.length, passed: pairs.length - failures.length, failed: failures.length, failures, pairs};
}

// Repairs primary with settlePrimary, then applies the playground's measured single-role
// suggestions until everything passes or none is safe. keepPrimary never changes primary.
function fixTheme(input, {keepPrimary = false} = {}) {
  const theme = clone(readTheme(input));
  const changes = [], warnings = [];
  for (const mode of MODES) {
    const colors = theme[mode];
    const primaryFails = core.contrast(colors.onPrimary, colors.primary) < 4.5 || !reaches(colors.primary, colors, FILL_SURFACES, 3);
    if (!primaryFails) continue;
    const settled = settlePrimary(mode, colors, {keepPrimary, explicit: new Set(), derived: new Set()});
    changes.push(...settled.changes);
    warnings.push(...settled.warnings);
  }
  for (let step = 0; step < core.TOKENS.length * 2; step++) {
    const failing = core.audit(theme).filter(row => !row.pass && !(keepPrimary && row.foreground === 'primary'));
    let applied = false;
    for (const issue of failing) {
      const fix = core.suggestion(theme, issue);
      if (!fix) continue;
      changes.push({mode: issue.mode, token: fix.token, from: theme[issue.mode][fix.token], to: fix.color, fixed: issue.label, ratio: round(fix.afterRatio)});
      theme[issue.mode][fix.token] = fix.color;
      applied = true;
      break;
    }
    if (!applied) break;
  }
  return {theme: core.validatePreset(theme), changes, warnings, unresolved: auditTheme(theme).failures};
}

const kebab = token => token.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

function cssExport(theme) {
  const source = palette(theme.basePaletteId);
  const font = FONT_STACKS[theme.font];
  const blocks = ['light', 'dark'].map(mode => {
    const lines = core.TOKENS.map(token => `  --${kebab(token)}: ${theme[mode][token]};`);
    for (const [name, pair] of Object.entries(DATA.semantic[mode])) lines.push(`  --${name}-fg: ${pair.fg};`, `  --${name}-bg: ${pair.bg};`);
    lines.push(`  --font-body: ${font.body};`, `  --font-heading: ${font.display};`, `  --font-mono: ${font.mono};`);
    return `${mode === 'light' ? ':root, ' : ''}[data-theme="${mode}"] {\n  color-scheme: ${mode};\n${lines.join('\n')}\n}\n`;
  });
  return `/* Chromatic Atlas · ${theme.name.replace(/\*\//g, '* /')}\n   Opaque sRGB theme tokens; validate rendered states.\n   Source palette: ${source.colors.join(', ')}\n   Supply the named fonts or use the fallback stack in your app. */\n\n${blocks.join('\n')}`;
}

function tokensExport(theme) {
  const source = palette(theme.basePaletteId);
  const rows = core.audit(theme);
  return {
    version: 1, name: theme.name,
    source: {id: source.id, name: source.name, colors: clone(source.colors)},
    light: clone(theme.light), dark: clone(theme.dark),
    typography: clone(FONT_STACKS[theme.font]),
    semantic: clone(DATA.semantic),
    contrast: {method: 'WCAG sRGB relative luminance; opaque colors', checked: rows.length, passed: rows.filter(r => r.pass).length, failed: rows.filter(r => !r.pass).length, pairs: rows},
    notes: ['Audit results describe these exported role pairs only; verify rendered components, transparency, gradients and interactive states in your app.']
  };
}

const FORMATS = ['css', 'tokens', 'preset'];

function exportTheme(input, format = 'css') {
  const theme = readTheme(input);
  if (format === 'css') return cssExport(theme);
  if (format === 'tokens') return JSON.stringify(tokensExport(theme), null, 2) + '\n';
  if (format === 'preset') return JSON.stringify(theme, null, 2) + '\n';
  throw new Error(`Unknown format "${format}". Use ${FORMATS.join(', ')}.`);
}

module.exports = {core, DATA, FONT_STACKS, ROLE_USES, FORMATS, listOptions, createTheme, readTheme, auditTheme, fixTheme, exportTheme};
