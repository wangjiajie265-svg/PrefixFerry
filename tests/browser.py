from pathlib import Path
import argparse
import json
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("path", type=Path, nargs="?", default=Path("dist/PrefixFerry.html"))
parser.add_argument("--channel")
parser.add_argument("--screens", type=Path)
args = parser.parse_args()
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=args.channel)
    page = browser.new_page(offline=True, viewport={"width": 1400, "height": 950})
    page.set_default_timeout(7000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda req: errors.append(req.url) if req.url.startswith("http") else None)
    page.goto(args.path.resolve().as_uri())
    loc = page.locator
    for width in (1400, 1024, 820, 320, 390):
        page.set_viewport_size({"width":width, "height":844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        if args.screens and width in (1400,390):
            args.screens.mkdir(exist_ok=True, parents=True)
            img = "preview.png" if width == 1400 else "mobile.png"
            page.screenshot(path=args.screens / img, full_page=True)
    assert loc("#fresh").inner_text()=="10,704"
    loc("#frontier button").first.click()
    assert loc("#fresh").inner_text()=="25,232"
    loc("#d").fill("2")
    assert loc("#fresh").inner_text()=="14,736"
    loc("#cap").select_option("128")
    assert loc("#fresh").inner_text()=="25,232"
    loc("#work").click()
    loc("#demo").click()
    loc("#flow [data-row='5']").focus()
    assert loc("#detail b").inner_text()=="B2"
    with page.expect_download() as get:
        loc("#save").click()
    rows=[json.loads(x) for x in get.value.path().read_text().splitlines()]
    with page.expect_download() as get:
        loc("#plan").click()
    result=json.loads(get.value.path().read_text())
    assert rows[result["restore"][0]]["id"]=="A1"
    assert result["plan"]["fresh"]==10704
    loc("#intro").click()
    with page.expect_download() as get:
        loc("#example").click()
    page.keyboard.press("Escape")
    loc("#file").set_input_files(get.value.path())
    page.wait_for_function("document.getElementById('batch').textContent.includes('本地')")
    raw=json.dumps({"id":"<a/>","input_ids":[40,31],"fixed":True}).encode()
    loc("#file").set_input_files({"name":"tiny.jsonl","buffer":raw,"mimeType":"application/x-ndjson"})
    page.wait_for_function("document.querySelector('#fresh').textContent==='2'")
    assert loc("#flow a").count()==0
    loc("#file").set_input_files({"name":"bad.jsonl","buffer":b"invalid","mimeType":"text/plain"})
    loc("#notice").wait_for(state="visible")
    assert loc("#fresh").inner_text()=="2"
    assert not errors, errors
    browser.close()
    print("PASS offline desktop, mobile, interactions and exports")
