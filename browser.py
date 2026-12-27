"""Chromium product checks. No personal files or third-party fixtures."""
from contextlib import contextmanager
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import shutil
import subprocess
from hashlib import sha256
import sys

from playwright.sync_api import sync_playwright, expect
from release import ROOT, WEB, stage

@contextmanager
def site(live):
    if live:
        yield 'https://loaff123.github.io/weekweft/'
        return
    with TemporaryDirectory() as temp:
        stage(Path(temp)/'weekweft')
        handler = partial(SimpleHTTPRequestHandler, directory=temp)
        with ThreadingHTTPServer(('127.0.0.1',0), handler) as server:
            thread=Thread(target=server.serve_forever,daemon=True)
            thread.start()
            try:
                yield f'http://127.0.0.1:{server.server_port}/weekweft/'
            finally:
                server.shutdown()
                thread.join()


def exercise(browser, url, dest, width, height):
    page = browser.new_page(viewport=dict(width=width,height=height))
    page.set_default_timeout(12000)
    errors, requests = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('requestfailed', lambda r: errors.append(r.url))
    page.on('console',lambda x: errors.append(x.text) if x.type in ['warning','error'] else None)
    page.on('response',lambda r: errors.append(r.url) if r.status>=400 else None)
    page.context.on('request',lambda r: requests.append((r.method,r.url)))

    loc=page.locator
    def fits():
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
        assert page.evaluate("""()=>[...document.querySelectorAll('input:not([hidden]),button,select')]
            .every(e=>e.labels?.length||e.textContent.trim()||e.ariaLabel)""")
    def ready():
        expect(loc('#output')).to_be_visible()
        expect(loc('#score strong')).to_have_text('4')
    def downloads():
        out=dest/f'files-{width}'
        out.mkdir()
        for key,name in [('input','input.json'),('audit','audit.json'),('times','times.csv'),
                         ('budgets','budgets.csv'),('ics','draft.ics')]:
            with page.expect_download() as info:
                loc('#'+key).click()
            item=info.value
            assert item.suggested_filename==name
            item.save_as(out/name)
            if key!='ics':
                assert item.path().read_bytes()==(dest/'cli'/name).read_bytes(),name
        subprocess.run(['node','cli.mjs','check','examples/relay.json',out],cwd=ROOT,
                       check=True,stdout=subprocess.DEVNULL)
    page.goto(url)
    ready()
    page.reload()
    ready()
    expect(loc('#compare')).to_contain_text('Greedy 7')
    expect(loc('#detail')).to_contain_text('540')
    expect(loc('#delta')).to_contain_text('480')
    expect(loc('#rotationTable td')).to_have_count(24)
    expect(loc('#rotationTable td.off')).to_have_count(9)
    expect(loc('#rotationTable button b')).to_have_text(['21:00']*3+['12:00']*4+['22:00'])
    fits()
    page.screenshot(path=dest/f'en-{width}.png',full_page=True)
    page.keyboard.press('Tab')
    expect(loc('#lang')).to_be_focused()
    page.keyboard.press('Enter')
    expect(loc('html')).to_have_attribute('lang','zh-CN')
    expect(loc('#compare')).to_contain_text('最佳固定时段 8')
    fits()
    page.screenshot(path=dest/f'zh-{width}.png',full_page=True)
    loc('#lang').click()
    loc('#budget').press('Home')
    expect(loc('#score strong')).to_have_text('8')
    loc('#budget').press('ArrowRight')
    expect(loc('#score strong')).to_have_text('5')
    loc('#bars button').nth(3).press('Enter')
    expect(loc('#detail')).to_contain_text('480')
    loc('#rotationTable button').nth(3).click()
    expect(loc('#week')).to_have_value('3')
    expect(loc('.candidate .badge').last).to_have_text('Excluded')
    loc('.candidate button').last.click()
    expect(loc('#brief')).to_contain_text('2 excluded')
    loc('.candidate button').last.click()
    expect(loc('#brief')).to_contain_text('3 excluded')
    loc('#edit>summary').press('Enter')
    loc('#add').click()
    expect(loc('.site')).to_have_count(4)
    loc('.site button').last.click()
    expect(loc('.site')).to_have_count(3)
    loc('#weeks').fill('17')
    expect(loc('#output')).to_be_hidden()
    loc('#apply').click()
    expect(loc('#status')).to_contain_text('Weeks')
    fits()
    loc('#weeks').fill('16')
    loc('#apply').click()
    expect(loc('#bars button')).to_have_count(16)
    fits()
    loc('#example').select_option('forced')
    expect(loc('#compare')).to_contain_text('At least 2')
    expect(loc('#ics')).to_be_disabled()
    loc('#budget').press('ArrowRight')
    expect(loc('#ics')).to_be_enabled()
    loc('#example').select_option('closed')
    expect(loc('#compare')).to_contain_text('1, 2')
    expect(loc('#rotation')).to_be_hidden()
    loc('#example').select_option('published')
    expect(loc('#rotationTable td b')).to_have_text(['08:00','16:00','18:00'])
    loc('#example').select_option('fold')
    expect(loc('#story')).to_contain_text('01:30')
    loc('#next').click()
    for k,offset in enumerate(['-04:00','-05:00']):
        row=loc('.candidate').nth(k)
        row.locator('summary').press('Enter')
        expect(row.locator('p').first).to_contain_text('01:30'+offset)
    fits()
    count=len(requests)
    page.context.set_offline(True)
    loc('#file').set_input_files(dict(name='broken.json',mimeType='application/json',buffer=b'{"weeks":2,"weeks":3}'))
    expect(loc('#status')).to_contain_text('Duplicate')
    expect(loc('#output')).to_be_hidden()
    import json
    west=json.loads((ROOT/'examples/published.json').read_text())
    for v,zone in zip(west['sites'],['Etc/GMT+8','UTC','UTC']):
        v['zone']=zone
    loc('#file').set_input_files(dict(name='west.json',mimeType='application/json',buffer=json.dumps(west).encode()))
    expect(loc('tbody th b')).to_have_text(['UTC−08:00','#2 UTC','#3 UTC'])
    expect(loc('tbody td b').first).to_have_text('23:00')
    loc('#file').set_input_files(ROOT/'examples/relay.json')
    expect(loc('#example')).to_have_value('file')
    ready()
    loc('#budget').press('Home')
    expect(loc('#score strong')).to_have_text('8')
    loc('#edit>summary').click()
    loc('#reset').click()
    ready()
    expect(loc('#budget')).to_have_value('2')
    downloads()
    assert len(requests)==count
    page.context.set_offline(False)
    for name in WEB:
        if name=='.nojekyll':
            continue
        data=page.evaluate("""async name=>{
            const r=await fetch(name,{cache:'no-store'})
            if(!r.ok) throw Error(name)
            return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer())))
        }""",name)
        assert bytes(data)==sha256((ROOT/name).read_bytes()).digest(),name
    assert not errors,errors
    assert all(m=='GET' and u.startswith(url) for m,u in requests),requests
    page.close()
    print('PASS',width,height,'assets, layout, keyboard, language, weekly schedule, file privacy, downloads')


if __name__=='__main__':
    output=Path(sys.argv[1]).resolve()
    output.mkdir(parents=True)
    subprocess.run(['node','cli.mjs','demo',output/'cli'],cwd=ROOT,
                   check=True,stdout=subprocess.DEVNULL)
    with site('--live' in sys.argv) as base, sync_playwright() as p:
        with p.chromium.launch(executable_path=shutil.which('chromium')) as b:
            print(base,b.version)
            for view in [(1366,900),(390,844),(320,720),(768,1024)]:
                exercise(b,base,output,*view)
