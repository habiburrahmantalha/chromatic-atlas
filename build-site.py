"""Build the offline playground and the hosted site; no dependencies.

color-theme-playground.html embeds its fonts so the single file works offline.
dist/ loads the same fonts as separate files, so text appears before they arrive.
manifest.json lists the size and hash of every packaged file.
Run with --check to verify all of this and the size budget without writing.
"""
import base64
import gzip
import hashlib
import html
import json
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
src = root / 'src'
fonts = [
    ('Atlas Inter', 'Inter.ttf', '100 900'),
    ('Atlas Jakarta', 'PlusJakartaSans.ttf', '200 800'),
    ('Atlas Manrope', 'Manrope.ttf', '200 800'),
    ('Atlas Serif', 'SourceSerif4.ttf', '200 900'),
    ('Atlas Plex Sans', 'IBMPlexSans.ttf', '100 700'),
    ('Atlas Plex Mono', 'IBMPlexMono.ttf', '400'),
]
# Compressed size of the hosted page, which must arrive before any text can appear.
HOSTED_BUDGET = 80_000
embedded_faces, linked_faces = [], []
for family, filename, weights in fonts:
    content = (root / 'fonts' / filename).read_bytes()
    version = hashlib.sha256(content).hexdigest()[:8]
    sources = [
        (embedded_faces, f'data:font/ttf;base64,{base64.b64encode(content).decode("ascii")}'),
        (linked_faces, f'fonts/{filename}?v={version}'),
    ]
    for faces, url in sources:
        faces.append(f'@font-face{{font-family:"{family}";src:url({url}) format("truetype");font-weight:{weights};font-display:swap;}}')
data = json.loads((root / 'theme-tokens.json').read_text(encoding='utf-8'))
licenses = '\n\n'.join(p.name + '\n' + p.read_text(encoding='utf-8') for p in sorted((root / 'font-licenses').glob('*-OFL.txt')))
replacements = {
    '__STYLES__': '\n'.join((src / name).read_text(encoding='utf-8') for name in ['styles.css', 'workbench.css', 'screens.css', 'select-ui.css']),
    '__THEME_DATA__': json.dumps(data, ensure_ascii=False).replace('<', '\\u003c'),
    '__FONT_FILES__': json.dumps([item[1] for item in fonts]),
    '__FONT_LICENSES__': html.escape(licenses),
    '__PROJECT_LICENSE__': html.escape((root / 'LICENSE').read_text(encoding='utf-8')),
    '__CORE__': (src / 'theme-core.js').read_text(encoding='utf-8'),
    '__SELECTS__': (src / 'select-ui.js').read_text(encoding='utf-8'),
    '__SCREENS__': (src / 'screens.js').read_text(encoding='utf-8'),
    '__APP__': (src / 'app.js').read_text(encoding='utf-8') + '\n' + (src / 'workbench.js').read_text(encoding='utf-8'),
}


def render(font_faces, offline_note):
    output = (src / 'index.html').read_text(encoding='utf-8')
    for placeholder, content in {'__FONT_FACES__': '\n'.join(font_faces), '__OFFLINE_NOTE__': offline_note, **replacements}.items():
        if placeholder not in output:
            raise ValueError(f'Missing build placeholder: {placeholder}')
        output = output.replace(placeholder, content)
    return output.encode('utf-8')


# Everything in the package except manifest.json itself, third-party agent skills and generated dist/.
PACKAGED_FOLDERS = ['.github', 'evals', 'font-licenses', 'fonts', 'previews', 'src', 'tests', 'tools']
PACKAGED_FILES = [
    '.gitattributes', '.gitignore', '.mcp.json', 'AGENTS.md', 'CLAUDE.md', 'DEPLOY.txt', 'LICENSE', 'README.md', 'START-HERE.txt',
    'all-color-pairs.csv', 'build-site.py', 'chromatic-atlas.figcraft', 'color-theme-playground.html', 'contrast-audit.json',
    'figcraft-variables.json', 'playground-audit.json', 'sources-and-guidance.json', 'theme-tokens.css', 'theme-tokens.json', 'verification.json',
]


def build_manifest(playground_bytes):
    paths = PACKAGED_FILES + [
        path.relative_to(root).as_posix() for folder in PACKAGED_FOLDERS for path in (root / folder).rglob('*')
        if path.is_file() and path.name != '.DS_Store' and '__pycache__' not in path.parts
    ]
    files = []
    for name in sorted(paths):
        content = playground_bytes if name == playground.name else (root / name).read_bytes()
        files.append({'path': name, 'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()})
    details = {'title': 'Chromatic Atlas', 'version': '2.1', 'nativeAtlasVersion': '1.0', 'files': files}
    return (json.dumps(details, indent=2) + '\n').encode('utf-8')


playground = root / 'color-theme-playground.html'
manifest = root / 'manifest.json'
standalone = render(embedded_faces, 'Works offline')
hosted = render(linked_faces, 'Fonts load on demand')
manifest_bytes = build_manifest(standalone)
hosted_size = len(gzip.compress(hosted, 9))
if hosted_size > HOSTED_BUDGET:
    sys.exit(f'Hosted page is {hosted_size:,} bytes compressed; the budget is {HOSTED_BUDGET:,}.')
if '--check' in sys.argv[1:]:
    for target, expected in [(playground, standalone), (manifest, manifest_bytes)]:
        if not target.exists() or target.read_bytes() != expected:
            sys.exit(f'{target.name} is out of date. Run python3 build-site.py and commit the result.')
    print(f'Playground and manifest are up to date; hosted page is {hosted_size:,} bytes compressed.')
else:
    dist = root / 'dist'
    (dist / 'fonts').mkdir(parents=True, exist_ok=True)
    playground.write_bytes(standalone)
    manifest.write_bytes(manifest_bytes)
    (dist / 'index.html').write_bytes(hosted)
    for _, filename, _ in fonts:
        shutil.copyfile(root / 'fonts' / filename, dist / 'fonts' / filename)
    print(f'Built standalone playground ({len(standalone):,} bytes) and dist/ ({hosted_size:,} bytes compressed, fonts separate)')
