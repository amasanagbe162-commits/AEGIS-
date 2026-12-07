#!/usr/bin/env python3
"""One-off: rename AEGIS -> Guardwright across the repo (run from repo root)."""
import re, subprocess, os, json

def tx(s):
    s = s.replace('AEGIS (AI Engineering Guard & Inspection System)', 'Guardwright')
    s = s.replace('AEGIS (AI Engineering Guard &amp; Inspection System)', 'Guardwright')
    s = re.sub(r'AEGIS( —|:| -) AI Engineering Guard (&|&amp;) Inspection System', r'Guardwright\1 guardrails for AI coding agents', s)
    s = re.sub(r'AI Engineering Guard (&|&amp;) Inspection System', 'guardrails for AI coding agents', s)
    s = s.replace('AEGIS-(UNI', 'GW-(UNI')
    s = re.sub(r'AEGIS-(\[A-Z\]|[A-Z]{3})', lambda m: 'GW-' + m.group(1), s)
    s = s.replace('aegis-engineering', 'guardwright').replace('aegis-guard', 'guardwright')
    s = s.replace('AEGIS', 'GUARDWRIGHT').replace('Aegis', 'Guardwright').replace('aegis', 'guardwright')
    s = s.replace('GUARDWRIGHT-${', 'GW-${')
    return s

def pathtx(p):
    p = re.sub(r'AEGIS-([A-Z]{3})', r'GW-\1', p)
    return p.replace('AEGIS', 'GUARDWRIGHT').replace('aegis', 'guardwright')

files = subprocess.check_output(['git', 'ls-files'], text=True).splitlines()
skip = lambda f: f in ('package-lock.json', 'scripts/gw-rename.py') or f.startswith('.github/workflows/')
for f in files:
    if skip(f) or not os.path.exists(f):
        continue
    try:
        d = open(f, encoding='utf-8').read()
    except Exception:
        continue
    n = tx(d)
    if n != d:
        open(f, 'w', encoding='utf-8', newline='').write(n)
for f in files:
    if f.startswith('.github/workflows/'):
        continue
    np_ = pathtx(f)
    if np_ != f:
        os.makedirs(os.path.dirname(np_) or '.', exist_ok=True)
        subprocess.check_call(['git', 'mv', f, np_])

def edit(path, old, new, count=1):
    t = open(path, encoding='utf-8').read()
    assert t.count(old) == count, (path, old, t.count(old))
    open(path, 'w', encoding='utf-8', newline='').write(t.replace(old, new))

edit('package.json', '"name": "guardwright",', '"name": "guardwright-monorepo",')
edit('packages/cli/package.json',
     '    "guardwright": "bin/guardwright.js",\n    "guardwright": "bin/guardwright.js"',
     '    "guardwright": "bin/guardwright.js"')
edit('packages/cli/tests/package.test.ts',
     'toEqual({ guardwright: "bin/guardwright.js", "guardwright": "bin/guardwright.js" })',
     'toEqual({\n      guardwright: "bin/guardwright.js",\n    })')
edit('packages/cli/tests/package.test.ts', 'offers both command names, and stays', 'offers one command name, and stays')

t = open('package-lock.json', encoding='utf-8').read()
t = t.replace('aegis-engineering', 'guardwright').replace('@aegis/', '@guardwright/').replace('"aegis"', '"guardwright"').replace('node_modules/aegis', 'node_modules/guardwright')
t = t.replace('        "guardwright": "bin/aegis.js",\n        "guardwright": "bin/aegis.js"', '        "guardwright": "bin/guardwright.js"')
d = json.loads(t)
d['name'] = 'guardwright-monorepo'
d['packages']['']['name'] = 'guardwright-monorepo'
open('package-lock.json', 'w', encoding='utf-8', newline='').write(json.dumps(d, indent=2) + '\n')
