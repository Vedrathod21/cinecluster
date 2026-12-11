#!/usr/bin/env bash
# builds DOCX, converts to PDF, computes TOC page numbers from the PDF, rebuilds until stable
set -e
cd "$(dirname "$0")/.."
rm -f docs/toc.json
for pass in 1 2 3; do
  node docs/build_docx.js >/dev/null
  zip -d CINECLUSTER_Phase1_Report.docx '*/' >/dev/null 2>&1 || true
  python3 /mnt/skills/public/docx/scripts/office/soffice.py --headless --convert-to pdf CINECLUSTER_Phase1_Report.docx >/dev/null 2>&1
  python3 - <<'PY'
import json, re, subprocess
n = int(re.search(r"Pages:\s+(\d+)", subprocess.run(["pdfinfo","CINECLUSTER_Phase1_Report.pdf"],capture_output=True,text=True).stdout).group(1))
heads = re.findall(r'H1\("([^"]+)"', open("docs/build_docx.js").read())
toc = {}
for pg in range(3, n+1):
    txt = subprocess.run(["pdftotext","-f",str(pg),"-l",str(pg),"-layout","CINECLUSTER_Phase1_Report.pdf","-"],capture_output=True,text=True).stdout
    for h in heads:
        if h not in toc and re.search(r"^\s*"+re.escape(h)+r"\s*$", txt, re.M): toc[h] = pg
old = {}
try: old = json.load(open("docs/toc.json"))
except Exception: pass
json.dump(toc, open("docs/toc.json","w"), indent=1)
print("pages", n, "toc stable:", old == toc, len(toc), "of", len(heads))
PY
done
