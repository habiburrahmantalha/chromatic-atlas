(function (root) {
  'use strict';

  const TOKENS = Object.freeze(['canvas', 'surface', 'raised', 'text', 'secondary', 'primary', 'onPrimary', 'hover', 'pressed', 'borderStrong', 'borderSubtle', 'focus', 'selected', 'onSelected', 'subtle', 'onSubtle', 'link']);
  const PALETTE_IDS = Object.freeze(['olive', 'berry', 'caramel', 'lagoon', 'clay', 'slate', 'cocoa', 'lavender', 'forest', 'rose', 'midnight', 'plum']);
  const FONT_IDS = Object.freeze(['inter', 'manrope', 'jakarta', 'editorial', 'plex', 'system']);
  const TEMPLATE_IDS = Object.freeze(['dashboard', 'shopping', 'reading', 'mobile']);
  const STORAGE_KEY = 'chromatic-atlas-presets-v1';
  const MAX_PRESETS = 50;
  const MAX_IMPORT_BYTES = 250000;
  const MODES = ['light', 'dark'];
  const SURFACES = ['canvas', 'surface', 'raised'];

  function normalizeHex(value) {
    if (typeof value !== 'string') return null;
    let hex = value.trim();
    if (/^#[0-9a-f]{3}$/i.test(hex)) hex = '#' + [...hex.slice(1)].map(c => c + c).join('');
    return /^#[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : null;
  }

  function luminance(value) {
    const hex = normalizeHex(value);
    if (!hex) throw new Error('Contrast requires opaque #RGB or #RRGGBB colors.');
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  }

  function contrast(foreground, background) {
    const a = luminance(foreground), b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  function record(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' must be an object.');
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new Error(label + ' must be a plain object.');
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (typeof key !== 'string' || descriptor.get || descriptor.set || !descriptor.enumerable) throw new Error(label + ' contains an unsupported property.');
    }
    return value;
  }

  function exactKeys(value, allowed, required, label) {
    record(value, label);
    if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error(label + ' contains an unsupported field.');
    if (required.some(key => !Object.prototype.hasOwnProperty.call(value, key))) throw new Error(label + ' is missing a required field.');
  }

  function modeValues(value, label) {
    exactKeys(value, TOKENS, TOKENS, label);
    const result = {};
    for (const token of TOKENS) {
      const hex = normalizeHex(value[token]);
      if (!hex) throw new Error(label + '.' + token + ' must be an opaque hex color.');
      result[token] = hex;
    }
    return result;
  }

  function audit(theme) {
    record(theme, 'Theme');
    const rows = [];
    for (const mode of MODES) {
      const colors = modeValues(theme[mode], mode);
      function check(foreground, background, threshold, label) {
        const ratio = contrast(colors[foreground], colors[background]);
        rows.push({id: mode + ':' + foreground + ':' + background, mode, foreground, background, threshold, ratio, pass: ratio >= threshold, label});
      }
      for (const token of ['text', 'secondary', 'link']) {
        for (const surface of SURFACES) check(token, surface, 4.5, token + ' on ' + surface);
      }
      for (const fill of ['primary', 'hover', 'pressed']) check('onPrimary', fill, 4.5, 'Button label on ' + fill);
      check('onSelected', 'selected', 4.5, 'Selected text');
      check('onSubtle', 'subtle', 4.5, 'Text on contextual fill');
      for (const token of ['borderStrong', 'focus']) {
        for (const surface of SURFACES) check(token, surface, 3, token + ' against ' + surface);
      }
      check('focus', 'subtle', 3, 'Focus against contextual fill');
      for (const fill of ['primary', 'hover', 'pressed']) {
        for (const surface of SURFACES) check(fill, surface, 3, 'Button ' + fill + ' against ' + surface);
        check(fill, 'subtle', 3, 'Button ' + fill + ' against contextual fill');
      }
    }
    return rows;
  }

  function channels(hex) {
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  }

  function suggestion(theme, requestedIssue) {
    const rows = audit(theme);
    const issue = requestedIssue && rows.find(row => row.id === requestedIssue.id);
    if (!issue || issue.pass) return null;
    const token = issue.foreground;
    const mode = issue.mode;
    const colors = modeValues(theme[mode], mode);
    const original = channels(colors[token]);
    const affected = rows.filter(row => row.mode === mode && (row.foreground === token || row.background === token));
    const candidates = new Set();
    // Keep the search on the original color's paths toward black and white.
    for (const end of [0, 255]) {
      for (let step = 0; step <= 255; step++) {
        const next = original.map(c => Math.round(c + (end - c) * step / 255));
        candidates.add('#' + next.map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase());
      }
    }
    let best = null;
    let bestDistance = Infinity;
    for (const candidate of candidates) {
      const candidateChannels = channels(candidate);
      const distance = original.reduce((sum, c, i) => sum + (c - candidateChannels[i]) ** 2, 0);
      if (distance >= bestDistance) continue;
      const ratioFor = row => contrast(row.foreground === token ? candidate : colors[row.foreground], row.background === token ? candidate : colors[row.background]);
      // A foreground fix must also preserve the labels when that token is a fill.
      if (!affected.every(row => ratioFor(row) >= row.threshold)) continue;
      best = {token, color: candidate, beforeRatio: issue.ratio, afterRatio: ratioFor(issue), affectedPasses: affected.length, unresolved: []};
      bestDistance = distance;
    }
    return best;
  }

  const FILL_SURFACES = [...SURFACES, 'subtle'];
  const round = ratio => Math.round(ratio * 100) / 100;
  const mix = (hex, end, amount) => '#' + channels(hex).map(c => Math.round(c + (end - c) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();
  const reaches = (color, colors, tokens, threshold) => tokens.every(token => contrast(color, colors[token]) >= threshold);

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
  const labelFor = (colors, fills) => labelCandidates(colors).find(label => fills.every(fill => contrast(label, fill) >= 4.5));

  // Black or white, whichever is further from the label: hover and pressed move that way.
  const awayFrom = label => contrast(label, '#000000') > contrast(label, '#FFFFFF') ? 0 : 255;

  // A label for primary that also leaves room for a visible hover shade.
  const roomyLabel = (colors, primary) => labelCandidates(colors).find(label =>
    contrast(label, primary) >= 4.5 && reaches(mix(primary, awayFrom(label), 0.12), colors, FILL_SURFACES, 3));

  // A visibly different shade of primary for hover/pressed, preferably moving away from the label color.
  function shade(colors, amount, avoid = []) {
    const {primary, onPrimary} = colors;
    const away = awayFrom(onPrimary);
    let best = null, bestCost = Infinity;
    for (const end of [0, 255]) {
      for (let step = 2; step <= 50; step++) {
        const candidate = mix(primary, end, step / 100);
        const cost = Math.abs(step / 100 - amount) + (end === away ? 0 : 0.15);
        if (cost >= bestCost || avoid.includes(candidate) || contrast(candidate, primary) < 1.08) continue;
        if (contrast(onPrimary, candidate) < 4.5 || !reaches(candidate, colors, FILL_SURFACES, 3)) continue;
        best = candidate; bestCost = cost;
      }
    }
    if (best) return best;
    // With room for only one shade, hover and pressed share it so both still differ from primary.
    const passes = color => contrast(onPrimary, color) >= 4.5 && reaches(color, colors, FILL_SURFACES, 3);
    return avoid.find(color => color !== primary && passes(color)) || (passes(primary) ? primary : mix(primary, away, amount));
  }

  const shadeFails = (colors, token) => contrast(colors.onPrimary, colors[token]) < 4.5 || !reaches(colors[token], colors, FILL_SURFACES, 3);

  // Roles that follow primary unless they are set explicitly.
  const PRIMARY_FOLLOWERS = Object.freeze(['hover', 'pressed', 'focus', 'link', 'selected', 'onSelected']);

  // Updates the followers in colors to match its primary. Roles in explicit are left alone.
  function deriveFromPrimary(colors, explicit) {
    const before = {...colors};
    const open = token => !explicit.has(token);
    if (open('hover')) colors.hover = shade(colors, 0.12, [colors.pressed].filter(() => !open('pressed')));
    if (open('pressed')) colors.pressed = shade(colors, 0.24, [colors.hover]);
    if (open('focus')) colors.focus = nearest(colors.primary, c => reaches(c, colors, FILL_SURFACES, 3)) || colors.focus;
    if (open('link')) colors.link = nearest(colors.primary, c => reaches(c, colors, SURFACES, 4.5)) || colors.link;
    if (open('selected') && open('onSelected')) {
      colors.selected = colors.primary;
      colors.onSelected = labelFor(colors, [colors.primary]);
    } else if (open('selected') && contrast(colors.onSelected, colors.primary) >= 4.5) colors.selected = colors.primary;
    return TOKENS.filter(token => colors[token] !== before[token]).map(token => ({token, from: before[token], to: colors[token]}));
  }

  // Makes primary usable while changing it last: soft fill first, then primary itself, then its label.
  function settlePrimary(mode, colors, {keepPrimary, explicit, derived}) {
    const changes = [], warnings = [];
    const set = (token, to, fixed, ratio) => {
      changes.push({mode, token, from: colors[token], to, fixed, ratio: round(ratio)});
      colors[token] = to;
    };
    const failing = () => FILL_SURFACES.filter(token => contrast(colors.primary, colors[token]) < 3);

    if (failing().join() === 'subtle' && !explicit.has('subtle')) {
      // Roles about to be derived will adapt to the new fill; every other role must still pass on it.
      const others = ['focus', 'hover', 'pressed'].filter(token => !derived.has(token) && contrast(colors[token], colors.subtle) >= 3);
      const separation = Math.min(1.15, contrast(colors.subtle, colors.surface));
      const subtle = nearest(colors.subtle, c => contrast(colors.primary, c) >= 3 && contrast(colors.onSubtle, c) >= 4.5 &&
        contrast(c, colors.surface) >= separation && others.every(token => contrast(colors[token], c) >= 3));
      if (subtle) set('subtle', subtle, 'Button primary against contextual fill', contrast(colors.primary, subtle));
    }

    const blocked = failing();
    if (blocked.length) {
      const original = colors.primary;
      const detail = blocked.map(token => `${token} ${contrast(original, colors[token]).toFixed(2)}:1`).join(', ');
      const visible = c => reaches(c, colors, FILL_SURFACES, 3);
      const labelled = c => visible(c) && contrast(colors.onPrimary, c) >= 4.5;
      const replacement = keepPrimary ? null : (explicit.has('onPrimary') && nearest(original, labelled)) ||
        nearest(original, c => visible(c) && roomyLabel(colors, c)) || nearest(original, visible);
      if (replacement) {
        set('primary', replacement, 'Button primary against ' + blocked[0], contrast(replacement, colors[blocked[0]]));
        const label = roomyLabel(colors, replacement);
        if (!explicit.has('onPrimary') && label && label !== colors.onPrimary) set('onPrimary', label, 'Button label on primary', contrast(label, replacement));
        warnings.push(`${mode}.primary changed from ${original} to ${replacement}: the original is below 3:1 against ${detail}. To keep it exact, change those surfaces.`);
      } else {
        warnings.push(`${mode}.primary stays ${original} but is below 3:1 against ${detail}. Change those surfaces or use a different primary in ${mode} mode.`);
      }
    }

    if (contrast(colors.onPrimary, colors.primary) < 4.5) {
      const label = labelFor(colors, [colors.primary, ...['hover', 'pressed'].filter(token => !derived.has(token)).map(token => colors[token])]) || labelFor(colors, [colors.primary]);
      set('onPrimary', label, 'Button label on primary', contrast(label, colors.primary));
    }
    // Without this, one label may be unable to suit an old hover shade and the new primary at once.
    for (const [token, amount] of [['hover', 0.12], ['pressed', 0.24]]) {
      if (explicit.has(token) || derived.has(token) || !shadeFails(colors, token)) continue;
      const next = shade(colors, amount, [token === 'hover' ? colors.pressed : colors.hover]);
      if (next !== colors[token]) set(token, next, 'Button label on ' + token, contrast(colors.onPrimary, next));
    }
    return {changes, warnings};
  }

  // Followers that no longer match the source recipe or primary were customized, so they count as explicit.
  function explicitRoles(colors, source) {
    const expected = {...colors};
    for (const token of PRIMARY_FOLLOWERS) expected[token] = source[token];
    deriveFromPrimary(expected, new Set());
    return new Set(TOKENS.filter(token => colors[token] !== source[token] && !(PRIMARY_FOLLOWERS.includes(token) && colors[token] === expected[token])));
  }

  // Applies each customized primary to its mode. explicit is {light: Set, dark: Set} of roles the caller chose.
  // The playground and the agent tools both build themes through this function and repairTheme.
  function applyPrimary(input, {explicit, derive = true, fix = false, keepPrimary = false}) {
    const theme = {...input, light: modeValues(input.light, 'light'), dark: modeValues(input.dark, 'dark')};
    const derived = [], changes = [], warnings = [];
    for (const mode of MODES) {
      const chosen = explicit[mode] || new Set();
      if (!chosen.has('primary')) continue;
      if (fix) {
        const settled = settlePrimary(mode, theme[mode], {keepPrimary, explicit: chosen, derived: new Set(derive ? PRIMARY_FOLLOWERS.filter(token => !chosen.has(token)) : [])});
        changes.push(...settled.changes);
        warnings.push(...settled.warnings);
      }
      if (derive) derived.push(...deriveFromPrimary(theme[mode], chosen).map(item => ({mode, ...item})));
    }
    if (!fix) return {theme, derived, changes, warnings};
    const repaired = repairTheme(theme, {keepPrimary});
    return {theme: repaired.theme, derived, changes: [...changes, ...repaired.changes], warnings: [...new Set([...warnings, ...repaired.warnings])]};
  }

  // Repairs primary first, then applies single-role suggestions until everything passes or none is safe.
  function repairTheme(input, {keepPrimary = false} = {}) {
    const theme = {...input, light: modeValues(input.light, 'light'), dark: modeValues(input.dark, 'dark')};
    const changes = [], warnings = [];
    for (const mode of MODES) {
      const colors = theme[mode];
      const primaryFails = contrast(colors.onPrimary, colors.primary) < 4.5 || !reaches(colors.primary, colors, FILL_SURFACES, 3);
      if (!primaryFails) continue;
      const settled = settlePrimary(mode, colors, {keepPrimary, explicit: new Set(), derived: new Set()});
      changes.push(...settled.changes);
      warnings.push(...settled.warnings);
    }
    for (let step = 0; step < TOKENS.length * 2; step++) {
      const failing = audit(theme).filter(row => !row.pass && !(keepPrimary && row.foreground === 'primary'));
      let applied = false;
      for (const issue of failing) {
        const fix = suggestion(theme, issue);
        if (!fix) continue;
        changes.push({mode: issue.mode, token: fix.token, from: theme[issue.mode][fix.token], to: fix.color, fixed: issue.label, ratio: round(fix.afterRatio)});
        theme[issue.mode][fix.token] = fix.color;
        applied = true;
        break;
      }
      if (!applied) break;
    }
    return {theme, changes, warnings};
  }

  // CSS custom properties for both modes. Dark applies when data-theme="dark" is set, or when the
  // device prefers dark and the root element has no data-theme. fonts is {body, display, mono}.
  function themeCss({name, sourceColors, light, dark, semantic, fonts}) {
    const themes = {light, dark};
    const declarations = (mode, indent) => [
      `color-scheme: ${mode};`,
      ...TOKENS.map(token => `--${token.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}: ${themes[mode][token]};`),
      ...Object.entries(semantic[mode]).flatMap(([status, pair]) => [`--${status}-fg: ${pair.fg};`, `--${status}-bg: ${pair.bg};`]),
      `--font-body: ${fonts.body};`, `--font-heading: ${fonts.display};`, `--font-mono: ${fonts.mono};`
    ].map(line => indent + line).join('\n');
    return `/* Chromatic Atlas · ${name.replace(/\*\//g, '* /')}
   Opaque sRGB theme tokens; validate rendered states.
   Source palette: ${sourceColors.join(', ')}
   Follows the device's light/dark setting. Set data-theme="light" or "dark" on <html> to choose.
   Font binaries are bundled with the playground only.
   Supply the named fonts or use the fallback stack in your app. */

:root, [data-theme="light"] {
${declarations('light', '  ')}
}

[data-theme="dark"] {
${declarations('dark', '  ')}
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) {
${declarations('dark', '    ')}
  }
}
`;
  }

  function validatePreset(input) {
    const required = ['version', 'name', 'basePaletteId', 'font', 'light', 'dark', 'template'];
    exactKeys(input, [...required, 'id'], required, 'Preset');
    if (input.version !== 1) throw new Error('Unsupported preset version. Expected version 1.');
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 60 || /[\u0000-\u001F\u007F]/.test(input.name)) throw new Error('Preset name must contain 1–60 characters without control characters.');
    if (!PALETTE_IDS.includes(input.basePaletteId)) throw new Error('Preset has an unknown base palette.');
    if (!FONT_IDS.includes(input.font)) throw new Error('Preset has an unknown typography choice.');
    if (!TEMPLATE_IDS.includes(input.template)) throw new Error('Preset has an unknown screen template.');
    const result = {version: 1, name: input.name.trim(), basePaletteId: input.basePaletteId, font: input.font, light: modeValues(input.light, 'light'), dark: modeValues(input.dark, 'dark'), template: input.template};
    if (Object.prototype.hasOwnProperty.call(input, 'id')) {
      if (typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(input.id)) throw new Error('Preset ID must contain 1–80 letters, numbers, underscores or hyphens.');
      result.id = input.id;
    }
    return result;
  }

  function validatedList(values) {
    if (!Array.isArray(values) || values.length > MAX_PRESETS) throw new Error('A preset library can contain at most 50 presets.');
    const presets = values.map(validatePreset);
    const ids = new Set();
    for (const preset of presets) {
      if (!preset.id) continue;
      if (ids.has(preset.id)) throw new Error('The preset library contains duplicate IDs.');
      ids.add(preset.id);
    }
    return presets;
  }

  function parseImport(text) {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) throw new Error('Choose a preset JSON file smaller than 250 KB.');
    let value;
    try { value = JSON.parse(text); } catch (_) { throw new Error('The file is not valid JSON.'); }
    record(value, 'Preset file');
    if (Object.prototype.hasOwnProperty.call(value, 'presets')) {
      exactKeys(value, ['version', 'presets'], ['version', 'presets'], 'Preset library');
      if (value.version !== 1) throw new Error('Unsupported preset library version.');
      return validatedList(value.presets);
    }
    return [validatePreset(value)];
  }

  function storageOrDefault(storage) {
    const resolved = storage === undefined ? root.localStorage : storage;
    if (!resolved || typeof resolved.getItem !== 'function' || typeof resolved.setItem !== 'function') throw new Error('Storage unavailable');
    return resolved;
  }

  function loadLibrary(storage) {
    let text;
    try { text = storageOrDefault(storage).getItem(STORAGE_KEY); }
    catch (_) { return {presets: [], error: 'Browser storage is unavailable. Presets can still be exported as JSON.'}; }
    if (text === null) return {presets: [], error: null};
    try { return {presets: parseImport(text), error: null}; }
    catch (_) { return {presets: [], error: 'Saved presets could not be read. Import a backup or save a new preset library.'}; }
  }

  function saveLibrary(storage, values) {
    let presets;
    try { presets = validatedList(values); }
    catch (error) { return {presets: [], error: error.message}; }
    try {
      storageOrDefault(storage).setItem(STORAGE_KEY, JSON.stringify({version: 1, presets}));
      return {presets, error: null};
    } catch (_) {
      return {presets, error: 'Presets remain in this tab, but browser storage could not save them. Export a JSON backup.'};
    }
  }

  const api = Object.freeze({TOKENS, PALETTE_IDS, FONT_IDS, TEMPLATE_IDS, STORAGE_KEY, MAX_PRESETS, MAX_IMPORT_BYTES, normalizeHex, contrast, audit, suggestion, PRIMARY_FOLLOWERS, explicitRoles, applyPrimary, repairTheme, themeCss, validatePreset, parseImport, loadLibrary, saveLibrary});
  root.AtlasCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
