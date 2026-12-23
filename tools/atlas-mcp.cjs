#!/usr/bin/env node
'use strict';
// Chromatic Atlas MCP server: stdio transport, newline-delimited JSON-RPC 2.0, no dependencies.
// Register it with an agent as: node /absolute/path/to/tools/atlas-mcp.cjs
const engine = require('./atlas-engine.cjs');

const SERVER = {name: 'chromatic-atlas', version: '1.1.0'};
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const {core} = engine;

const hex = {type: 'string', description: 'Opaque #RGB or #RRGGBB color'};
const modeColors = {type: 'object', properties: Object.fromEntries(core.TOKENS.map(t => [t, {...hex, description: engine.ROLE_USES[t]}])), additionalProperties: false};
const presetSchema = {
  type: 'object',
  description: 'A Chromatic Atlas preset, as returned by create_theme or exported by the playground.',
  properties: {
    version: {type: 'integer', const: 1}, id: {type: 'string'}, name: {type: 'string'},
    basePaletteId: {type: 'string', enum: [...core.PALETTE_IDS]}, font: {type: 'string', enum: [...core.FONT_IDS]},
    template: {type: 'string', enum: [...core.TEMPLATE_IDS]},
    light: {...modeColors, required: [...core.TOKENS]}, dark: {...modeColors, required: [...core.TOKENS]}
  },
  required: ['version', 'name', 'basePaletteId', 'font', 'template', 'light', 'dark']
};

const TOOLS = [
  {
    name: 'list_options',
    title: 'List palettes, fonts and roles',
    description: 'Lists the 12 source palettes (with mood and intended use), 6 typography directions, the 17 color roles each mode defines, and the screen templates. Call this first to choose a palette.',
    inputSchema: {type: 'object', properties: {}, additionalProperties: false},
    annotations: {readOnlyHint: true},
    run: () => engine.listOptions()
  },
  {
    name: 'closest_palettes',
    title: 'Find palettes for a brand color',
    description: 'Ranks the source palettes by how close they are to a brand color, with their mood and use. For each one, shows the primary color that light and dark mode would end up with after contrast fixes and whether the brand color stays exact. Call this before create_theme when the user gives a brand color.',
    inputSchema: {type: 'object', properties: {color: hex, limit: {type: 'integer', default: 3, description: 'How many palettes to return, 1 to 12'}}, required: ['color'], additionalProperties: false},
    annotations: {readOnlyHint: true},
    run: ({color, limit}) => engine.closestPalettes(color, limit)
  },
  {
    name: 'create_theme',
    title: 'Create a theme',
    description: 'Creates a light + dark theme preset from a source palette, optionally overriding individual roles (for example a brand primary color). Overriding primary also derives hover, pressed, focus, selected, onSelected and link from it in that mode, except roles you override too. With fix=true, failing contrast pairs are repaired, changing primary only when it cannot be seen against the surfaces. Returns the preset, derived roles, fixes, warnings to pass on to the user, and any contrast failures left.',
    inputSchema: {
      type: 'object',
      properties: {
        palette: {type: 'string', enum: [...core.PALETTE_IDS], description: 'Source palette id from list_options or closest_palettes'},
        name: {type: 'string', description: 'Theme name, 1–60 characters (defaults to the palette name)'},
        font: {type: 'string', enum: [...core.FONT_IDS], default: 'inter'},
        template: {type: 'string', enum: [...core.TEMPLATE_IDS], default: 'dashboard'},
        overrides: {type: 'object', description: 'Role colors to replace, e.g. {"light": {"primary": "#2F5D50"}, "dark": {"primary": "#8FC7B5"}}', properties: {light: modeColors, dark: modeColors}, additionalProperties: false},
        derive: {type: 'boolean', default: true, description: 'Derive the roles related to an overridden primary'},
        fix: {type: 'boolean', default: false, description: 'Repair failing contrast pairs automatically'},
        keep_primary: {type: 'boolean', default: false, description: 'With fix=true, never change primary; pairs it cannot pass are returned as unresolved'}
      },
      required: ['palette'],
      additionalProperties: false
    },
    annotations: {readOnlyHint: true},
    run: ({keep_primary, ...args}) => engine.createTheme({...args, keepPrimary: keep_primary})
  },
  {
    name: 'audit_theme',
    title: 'Audit theme contrast',
    description: 'Checks the 66 WCAG contrast relationships of a preset (33 per mode): text and links need 4.5:1, borders, focus and button fills need 3:1. Returns counts and every failing pair; set include_pairs for all pairs.',
    inputSchema: {type: 'object', properties: {theme: presetSchema, include_pairs: {type: 'boolean', default: false}}, required: ['theme'], additionalProperties: false},
    annotations: {readOnlyHint: true},
    run: ({theme, include_pairs}) => {
      const report = engine.auditTheme(theme);
      if (!include_pairs) delete report.pairs;
      return report;
    }
  },
  {
    name: 'fix_theme',
    title: 'Fix theme contrast',
    description: 'Repairs failing contrast pairs by moving colors the shortest distance toward black or white that passes. Changes primary only when it cannot be seen against the surfaces, and never with keep_primary=true. Returns the fixed preset, the changes, warnings to pass on to the user, and failures that need a manual change.',
    inputSchema: {type: 'object', properties: {theme: presetSchema, keep_primary: {type: 'boolean', default: false, description: 'Never change primary'}}, required: ['theme'], additionalProperties: false},
    annotations: {readOnlyHint: true},
    run: ({theme, keep_primary}) => engine.fixTheme(theme, {keepPrimary: keep_primary})
  },
  {
    name: 'export_theme',
    title: 'Export theme',
    description: 'Exports a preset as CSS custom properties (follows the device light/dark setting unless data-theme="light" or "dark" is set on the root element), as a design-token JSON with the contrast audit, or as a preset JSON the playground can import. Returns the file text for you to save in the project.',
    inputSchema: {type: 'object', properties: {theme: presetSchema, format: {type: 'string', enum: engine.FORMATS, default: 'css'}}, required: ['theme'], additionalProperties: false},
    annotations: {readOnlyHint: true},
    text: true,
    run: ({theme, format}) => engine.exportTheme(theme, format)
  }
];
const TOOL_MAP = new Map(TOOLS.map(tool => [tool.name, tool]));

// Checks arguments against the subset of JSON Schema the tool definitions above use.
function validate(value, schema, label) {
  const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value;
  if (schema.type && actual !== schema.type) throw new Error(`${label} must be ${schema.type}, not ${actual}.`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${label} must be one of: ${schema.enum.join(', ')}.`);
  if ('const' in schema && value !== schema.const) throw new Error(`${label} must be ${schema.const}.`);
  if (schema.type !== 'object') return;
  for (const key of schema.required || []) if (!Object.hasOwn(value, key)) throw new Error(`${label} is missing "${key}".`);
  for (const [key, item] of Object.entries(value)) {
    if (Object.hasOwn(schema.properties, key)) validate(item, schema.properties[key], `${label}.${key}`);
    else if (schema.additionalProperties === false) throw new Error(`${label} has an unknown field "${key}". Allowed: ${Object.keys(schema.properties).join(', ') || 'none'}.`);
  }
}

function callTool(params) {
  const tool = TOOL_MAP.get(params && params.name);
  if (!tool) return {error: {code: -32602, message: `Unknown tool: ${params && params.name}`}};
  try {
    const args = params.arguments === undefined ? {} : params.arguments;
    validate(args, tool.inputSchema, 'arguments');
    const value = tool.run(args);
    if (tool.text) return {result: {content: [{type: 'text', text: value}]}};
    return {result: {content: [{type: 'text', text: JSON.stringify(value, null, 2)}], structuredContent: value}};
  } catch (error) {
    return {result: {content: [{type: 'text', text: error.message}], isError: true}};
  }
}

function handle(message) {
  const {method, params} = message;
  if (method === 'initialize') {
    const requested = params && params.protocolVersion;
    return {result: {
      protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
      capabilities: {tools: {listChanged: false}},
      serverInfo: SERVER,
      instructions: 'Generate app color themes: list_options (or closest_palettes for a brand color) → create_theme (fix=true) → audit_theme → export_theme, then save the exported text in the project.'
    }};
  }
  if (method === 'ping') return {result: {}};
  if (method === 'tools/list') return {result: {tools: TOOLS.map(({run, text, ...tool}) => tool)}};
  if (method === 'tools/call') return callTool(params);
  return {error: {code: -32601, message: `Method not found: ${method}`}};
}

function send(payload) { process.stdout.write(JSON.stringify({jsonrpc: '2.0', ...payload}) + '\n'); }

function receive(line) {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); }
  catch (_) { send({id: null, error: {code: -32700, message: 'Parse error'}}); return; }
  const isRequest = message && typeof message === 'object' && typeof message.method === 'string' && message.id !== undefined && message.id !== null;
  if (!isRequest) return; // Notifications (initialized, cancelled) and stray responses need no reply.
  send({id: message.id, ...handle(message)});
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    receive(line);
  }
});
process.stdin.on('end', () => { receive(buffer); process.exit(0); });
