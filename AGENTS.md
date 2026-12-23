# Chromatic Atlas — instructions for AI agents

Chromatic Atlas generates accessible light and dark app color themes. You do not need the browser UI: use the CLI or the MCP server below. Both use the same engine as the playground (`src/theme-core.js`), so results match what a person sees there: setting `primary` updates its related roles in both, and the playground's **Fix all** button does the same as `--fix`.

## Making a theme for a user

1. **Choose a palette.** Run `node tools/atlas.cjs options` (or the MCP tool `list_options`). Match the user's request to a palette's mood and use. If they give a brand color, run `node tools/atlas.cjs closest "#2F5D50"` (or `closest_palettes`) to rank palettes for it and see whether each mode can keep it exact, then weigh that against mood. Override `primary` in each mode. `hover`, `pressed`, `focus`, `selected`, `onSelected` and `link` are then derived from it. Set any of them yourself to override that, or pass `--no-derive` to change only `primary`.
2. **Create it with fixes:**
   ```sh
   node tools/atlas.cjs create --palette lagoon --name "Acme" --font inter \
     --set light.primary=#2F5D50 --set dark.primary=#8FC7B5 --fix --out acme.preset.json
   ```
   `--fix` keeps the brand color when it can, adjusting the soft `subtle` fill or the button label first. If the color is too close to the main surfaces, it is changed and a warning says so; pass that on to the user. Add `--keep-primary` when the brand color must not change: failing pairs are then reported instead. Add `--json` to `create`, `fix`, `audit` or `closest` for output you can parse: `create` and `fix` then print `{theme, derived, changes, warnings, unresolved}` (`fix` has no `derived`). The MCP equivalents are `derive`, `fix` and `keep_primary`.
3. **Confirm contrast:** `node tools/atlas.cjs audit acme.preset.json` must report `66/66`. If `--fix` reports unresolved pairs, it found no safe automatic change. Change the conflicting roles yourself (usually a fill and its `on…` label) and audit again.
4. **Export what the app needs:**
   - `node tools/atlas.cjs export acme.preset.json --format css --out theme.css` writes CSS custom properties. It follows the device's light/dark setting by default. To let people choose, set `data-theme="light"` or `data-theme="dark"` on `<html>`.
   - `--format tokens` writes a design-token JSON with the full audit.
   - `--format preset` writes a JSON file a person can import into the playground to review the theme visually.
5. **Report honestly.** Tell the user which palette you picked and why, what was overridden or auto-fixed, and that the audit covers role pairs only: rendered states, transparency and images still need checking in their app.

## Rules

- Colors must be opaque `#RGB` or `#RRGGBB`. Alpha, `rgb()` and color names are rejected.
- Text, secondary text, links and labels on fills need **4.5:1**. Strong borders, focus rings and button fills need **3:1** against surfaces. `borderSubtle` is decorative and is not checked.
- Roles: `canvas surface raised text secondary primary onPrimary hover pressed borderStrong borderSubtle focus selected onSelected subtle onSubtle link`. Every mode must define all 17.
- Never edit the source palettes in `theme-tokens.json` to make a theme pass. Override roles in the preset instead.

## MCP server

`tools/atlas-mcp.cjs` is a zero-dependency stdio MCP server with six tools: `list_options`, `closest_palettes`, `create_theme`, `audit_theme`, `fix_theme` and `export_theme`. Tools take and return preset objects. `export_theme` returns file text; save it where the user's app expects it.

- **Claude Code:** registered in this repo's `.mcp.json`. To use it from any project:
  `claude mcp add chromatic-atlas --scope user -- node /absolute/path/to/ui-ux/tools/atlas-mcp.cjs`
- **Codex:** add to `~/.codex/config.toml`:
  ```toml
  [mcp_servers.chromatic-atlas]
  command = "node"
  args = ["/absolute/path/to/ui-ux/tools/atlas-mcp.cjs"]
  ```
- **Other MCP clients** (Cursor, Claude Desktop and others): command `node`, args `["/absolute/path/to/ui-ux/tools/atlas-mcp.cjs"]`.

## Working on this repo

- Requires Node 18 or later. There is no package install.
- Edit `src/`, then run `python3 build-site.py`. Run `node --test tests/*.test.cjs` and `python3 build-site.py --check` before finishing; GitHub Actions runs both. The build also refreshes `manifest.json`, so rebuild after editing any packaged file, including docs.
- Palette and contrast rules, including brand-color derivation and repair, belong in `src/theme-core.js` so the playground and tools cannot drift apart.
- `tools/atlas-engine.cjs` holds what only the tools need: presets from a palette and exports. Keep the CLI and MCP server as thin wrappers around it. Its font stacks mirror `exportFonts` in `src/app.js`; update both together.
- After changing tool names, descriptions or results, run `node evals/run.cjs`. It gives eight real requests to Claude Code with only these tools and grades the themes. It needs a signed-in `claude` command and uses the person's Claude usage, so ask first. `--only bakery` runs one task and `--model` picks the model.
