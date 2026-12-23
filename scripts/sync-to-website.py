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
# The demo video lives on the website only, behind the access code (its file is under /preview/gridtrace-video/).
VIDEO = """    <details class="mc-fold gt-fold gt-about" id="demo"><summary><h3>Watch the demo</h3><span>90 seconds on how GridTrace is used</span></summary>
      <p class="gt-hint">Billing figures and crew results in the video are sample data.</p>
      <video controls playsinline preload="none" poster="/preview/gridtrace-video/gridtrace-demo-poster.jpg" width="1920" height="1080" style="width:100%;height:auto;border-radius:14px;background:#000">
        <source src="/preview/gridtrace-video/gridtrace-demo.mp4" type="video/mp4">
        <p>Your browser can’t play this video. <a href="/preview/gridtrace-video/gridtrace-demo.mp4">Download the video (MP4, 6 MB)</a>.</p>
      </video>
    </details>
"""
anchor = "    </details>\n  </div>\n</section>\n</main>"
assert anchor in html, "video anchor"
html = html.replace(anchor, "    </details>\n" + VIDEO + "  </div>\n</section>\n</main>", 1)
lab = 'GridTrace<span class="mc-beta">DEMO</span></p>'
assert lab in html, "label"
html = html.replace(lab, 'GridTrace<span class="mc-beta">DEMO</span><a href="#demo" onclick="document.getElementById(\'demo\').open=true" style="margin-left:.9rem">Watch the 90-second demo</a></p>', 1)
(dst / "gridtrace.html").write_text(html)
print("Copied GridTrace into", dst)
