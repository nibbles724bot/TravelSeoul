"""Run from project root after itinerary changes with Python Playwright and Chromium."""
from pathlib import Path
from shutil import which
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root = Path.cwd()
output = root / 'print'
output.mkdir(exist_ok=True)
origin = 'https://nibbles724bot.github.io/TravelSeoul/'

def serve(route):
    url = route.request.url
    path = (root / urlsplit(url).path.removeprefix('/TravelSeoul/')).resolve()
    if url.startswith(origin) and root in path.parents and path.is_file():
        route.fulfill(path=path)
    else:
        route.abort()

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which('chromium'))
    page = browser.new_page()
    page.route('**/*', serve)
    page.goto(origin + 'index.html#journey')
    page.add_style_tag(content="""@media print {
      footer, .departure-countdown, .place-scene, .route-section { display:none!important }
      #journey .stop { grid-template-columns:52px 1fr; break-inside:avoid }
      #journey .day-layout { break-inside:auto; padding:0; border:none }
      #journey .stop-content { grid-column:2 }
      #journey .day-summary { break-after:avoid }
      #journey .stop {padding:6px 0}
      #journey p { font-size:10pt; line-height:1.45; margin:4px 0 }
    }""")
    page.evaluate("document.querySelectorAll('img').forEach(img=>img.loading='eager')")
    page.evaluate("document.querySelector('.subway-figure img').decode()")
    options = dict(format='A4', margin=dict.fromkeys(['top','bottom','left','right'],'12mm'))
    for i in range(page.locator('.day-tab').count()):
        page.locator('.day-tab').nth(i).click()
        page.evaluate("document.body.classList.add('print-one-day')")
        page.pdf(path=output / f'day-{i+1}.pdf', **options)
    page.evaluate("document.body.classList.remove('print-one-day')")
    page.pdf(path=output / 'seoul.pdf', **options)
    browser.close()
