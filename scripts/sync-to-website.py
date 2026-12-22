#!/usr/bin/env python3
"""Copy GridTrace into the Root 7 website (root7.co.za/gridtrace.html), so the site never serves an old copy.
Usage: python3 scripts/sync-to-website.py /path/to/root7-website
The page sits behind the site's preview access code; its files go under /preview/gridtrace/."""
import sys, shutil, pathlib, re
src = pathlib.Path(__file__).resolve().parent.parent
dst = pathlib.Path(sys.argv[1]).resolve()
out = dst / "preview" / "gridtrace"
if out.exists(): shutil.rmtree(out)
out.mkdir(parents=True)
for f in ["app.js", "gridtrace.css"]: shutil.copy2(src / f, out / f)
shutil.copy2(src / "assets" / "steps.css", out / "steps.css")
shutil.copytree(src / "b", out / "b")
cfg = (src / "config.js").read_text().replace('pilotId: "stellenbosch",', 'pilotId: "stellenbosch",\n  tileBase: "/preview/gridtrace/b/",')
(out / "config.js").write_text(cfg)
html = (src / "index.html").read_text()
for a, b in [('href="/gridtrace.css', 'href="/preview/gridtrace/gridtrace.css'), ('href="/assets/steps.css', 'href="/preview/gridtrace/steps.css'),
             ('src="/config.js"', 'src="/preview/gridtrace/config.js"'), ('src="/app.js', 'src="/preview/gridtrace/app.js')]:
    assert a in html, a; html = html.replace(a, b)
html = re.sub(r'<meta name="robots"[^>]*>', '', html).replace("<head>", '<head>\n<meta name="robots" content="noindex,follow">', 1)
(dst / "gridtrace.html").write_text(html)
print("Copied GridTrace into", dst)
