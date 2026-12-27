"""Copies the Terms, Privacy Policy and About text from public/terms.html into the
in-app LEGAL_CONTENT in public/app.js, so the two never say different things.
Run after editing terms.html:  python3 tools/sync-legal.py"""
import re, pathlib, json
root = pathlib.Path(__file__).resolve().parent.parent
page = (root/'public/terms.html').read_text()
def section(id_, nxt):
    m = re.search(r'<h2 id="%s"[^>]*>.*?</h2>(.*?)(?=<h2 id="%s"|</main>)' % (id_, nxt or 'zzz'), page, re.S)
    return m.group(1).strip()
date = re.search(r'Last updated: ([A-Z][a-z]+ \d+, \d{4})', page).group(1)
parts = {
  'privacy': section('privacy', 'about'),
  'terms': '<p><small>Last updated: %s</small></p>\n    ' % date + section('terms', 'privacy'),
  'about': section('about', None),
}
app = (root/'public/app.js').read_text()
start = app.index('const LEGAL_CONTENT = {'); end = app.index('\n};', start) + 3
body = 'const LEGAL_CONTENT = {\n' + ',\n'.join('  %s: %s' % (k, json.dumps(v, ensure_ascii=False)) for k, v in parts.items()) + '\n};'
app = app[:start] + body + app[end:]
(root/'public/app.js').write_text(app)
print('synced', {k: len(v) for k, v in parts.items()})
