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

const round = ratio => Math.round(ratio * 100) / 100;

// Overriding primary re-derives its related roles unless derive is false or a role is set explicitly.
function createTheme({palette: paletteId, name, font = 'inter', template = 'dashboard', overrides, derive = true, fix = false, keepPrimary = false} = {}) {
  if (keepPrimary && !fix) throw new Error('Keeping primary only applies when fixing contrast; turn fix on as well.');
  const source = palette(paletteId);
  const preset = {version: 1, name: name === undefined ? source.name : name, basePaletteId: source.id, font, template, light: clone(source.light), dark: clone(source.dark)};
  const theme = core.validatePreset(applyOverrides(preset, overrides));
  const explicit = Object.fromEntries(['light', 'dark'].map(mode => [mode, new Set(Object.keys((overrides && overrides[mode]) || {}))]));
  const result = core.applyPrimary(theme, {explicit, derive, fix, keepPrimary});
  return {...result, unresolved: auditTheme(result.theme).failures};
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

// OKLab lightness, chroma and hue, so distances roughly match how different colors look.
function perceived(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return {lightness: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, chroma: Math.hypot(a, bb), hue: Math.atan2(bb, a)};
}

// Hue counts most: source palettes are muted, so a vivid brand color rarely matches in chroma.
// Near-gray colors have no meaningful hue and are compared by chroma and lightness only.
function colorDistance(from, to) {
  const gray = 0.02;
  const hue = from.chroma < gray ? 0 : to.chroma < gray ? from.chroma : 2 * from.chroma * Math.abs(Math.sin((from.hue - to.hue) / 2));
  const chroma = (from.chroma - to.chroma) * (from.chroma < gray ? 1 : 0.35);
  return Math.hypot(hue, chroma, (from.lightness - to.lightness) * 0.15);
}

// Ranks palettes by their closest source color, and shows what fixing contrast would do to the brand color.
function closestPalettes(color, limit = 3) {
  const brand = core.normalizeHex(color);
  if (!brand) throw new Error('color must be an opaque #RGB or #RRGGBB color.');
  if (!Number.isInteger(limit) || limit < 1 || limit > DATA.palettes.length) throw new Error(`limit must be a whole number from 1 to ${DATA.palettes.length}.`);
  const target = perceived(brand);
  const ranked = DATA.palettes.map(source => {
    const [match] = source.colors.map(hex => ({hex, distance: colorDistance(target, perceived(hex))})).sort((x, y) => x.distance - y.distance);
    return {source, match};
  }).sort((x, y) => x.match.distance - y.match.distance).slice(0, limit);
  return {color: brand, palettes: ranked.map(({source, match}) => {
    const {theme} = createTheme({palette: source.id, overrides: {light: {primary: brand}, dark: {primary: brand}}, fix: true});
    const outcome = mode => ({primary: theme[mode].primary, exact: theme[mode].primary === brand});
    return {id: source.id, name: source.name, mood: source.mood, use: source.use, closestColor: match.hex, distance: Math.round(match.distance * 1000) / 1000, light: outcome('light'), dark: outcome('dark')};
  })};
}

// Same repair as the playground's "Fix all" button. keepPrimary never changes primary.
function fixTheme(input, {keepPrimary = false} = {}) {
  const result = core.repairTheme(readTheme(input), {keepPrimary});
  return {...result, unresolved: auditTheme(result.theme).failures};
}

function cssExport(theme) {
  const {light, dark, name, font} = theme;
  return core.themeCss({name, light, dark, sourceColors: palette(theme.basePaletteId).colors, semantic: DATA.semantic, fonts: FONT_STACKS[font]});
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

module.exports = {core, DATA, FONT_STACKS, ROLE_USES, FORMATS, listOptions, closestPalettes, createTheme, readTheme, auditTheme, fixTheme, exportTheme};
