// Play-through test of Nudge in real Chromium with a fake camera, at iPhone size.
// Run: NODE_PATH=/opt/node-tools/node_modules node tests/e2e.js   (needs ffprobe for the video checks)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = process.env.OUT || '/tmp/nudge-test'; fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(d); });
});
let fails = 0, passes = 0;
const check = (c, msg) => { if (c) { passes++; console.log('ok  ', msg); } else { fails++; console.log('FAIL', msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const vdur = f => parseFloat(execSync(`ffmpeg -i "${f}" -map 0:v:0 -f null - 2>&1 | grep -o "time=[0-9:.]*" | tail -1 | cut -d= -f2 | awk -F: '{print $1*3600+$2*60+$3}'`).toString());
const probe = f => JSON.parse(execSync(`ffprobe -v error -show_entries format=duration:stream=codec_type,codec_name,width,height -of json "${f}"`).toString());

(async () => {
  await new Promise(r => server.listen(8765, r));
  // Playwright's own Chromium if present, else @sparticuz/chromium (npm) when the browser download is blocked
  let exe = chromium.executablePath(), extra = [];
  if (!fs.existsSync(exe)) { const sc = require('@sparticuz/chromium').default; exe = await sc.executablePath(); extra = sc.args.filter(a => !/single-process|headless/.test(a)); }
  const browser = await chromium.launch({ executablePath: exe, args: [...extra, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, permissions: ['camera'], acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto('http://localhost:8765/');
  await sleep(500);
  const S = () => page.evaluate(() => ({ n: Nudge.S.film ? Nudge.S.film.order.length : -1, sel: Nudge.S.sel, order: Nudge.S.film ? Nudge.S.film.order.slice() : [], undo: Nudge.S.undo.length, ready: Nudge.S.camReady }));
  const settle = async () => { await page.evaluate(() => Nudge.S.capQueue); await sleep(80); };

  check(await page.isVisible('#emptyNote'), 'home shows the empty how-to on first run');
  check(await page.evaluate(() => document.querySelector('.wordmark img').naturalWidth > 0), 'wordmark image loads');
  await page.screenshot({ path: OUT + '/1-home.png' });

  // new film
  await page.click('#newBtn'); await page.fill('#newName', 'Test film'); await page.click('#shapeSeg [data-shape="4:3"]');
  await page.click('#createBtn');
  await page.waitForFunction(() => Nudge.S.camReady, null, { timeout: 8000 });
  check(true, 'camera starts');
  // tap and keys
  for (let i = 0; i < 3; i++) { await page.tap('#viewfinder'); await sleep(300); }
  for (const k of ['Enter', 'Space', 'ArrowRight', 'PageDown']) { await page.keyboard.press(k); await sleep(300); }
  await settle();
  let s = await S();
  check(s.n === 7, 'three taps and four remote keys make 7 frames (got ' + s.n + ')');
  check(s.sel === 6, 'insert point sits on the newest frame');
  check(await page.evaluate(() => !document.getElementById('onion1').hidden && document.getElementById('onion1').src.startsWith('blob:')), 'onion skin shows the last frame');
  check(await page.evaluate(() => document.querySelectorAll('.tl-frame').length) === 7, 'timeline shows 7 thumbnails');
  check((await page.textContent('#counter')).includes('7 frames'), 'counter reads 7 frames');
  await page.screenshot({ path: OUT + '/2-studio.png' });

  // quick repeat presses are ignored (remotes sometimes double-send)
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await sleep(300); await settle();
  s = await S(); check(s.n === 8, 'two instant presses count once (got ' + s.n + ')');

  // editing
  const before = s.order.slice();
  await page.tap('.tl-frame:nth-child(2)'); s = await S(); check(s.sel === 1, 'tapping a thumbnail selects it');
  await page.tap('#dupBtn'); s = await S(); check(s.n === 9 && s.order[2] === s.order[1], 'Copy duplicates the frame next to it');
  await page.tap('#delBtn'); s = await S(); check(s.n === 8, 'Delete removes it');
  await page.tap('#moveRightBtn'); s = await S(); check(s.order[2] === before[1] && s.order[1] === before[2], 'Move right swaps it forward');
  await page.tap('#undoBtn'); await page.tap('#undoBtn'); await page.tap('#undoBtn'); s = await S();
  check(JSON.stringify(s.order) === JSON.stringify(before), 'three undos put everything back');
  // capture inserts after the selected frame
  await page.tap('.tl-frame:nth-child(1)'); await sleep(250); await page.tap('#shutter'); await settle(); s = await S();
  check(s.n === 9 && s.order[0] === before[0] && !before.includes(s.order[1]) && s.sel === 1, 'a new frame goes right after the selected one');

  // player
  await page.keyboard.press('ArrowLeft'); await sleep(400);
  check(await page.isVisible('#player'), 'left arrow / page up opens playback');
  await page.fill('#fpsRange', '8'); await page.dispatchEvent('#fpsRange', 'change'); await sleep(700);
  const pos = await page.textContent('#playPos'); check(/\d+ \/ 9/.test(pos), 'playback runs (' + pos + ')');
  await page.screenshot({ path: OUT + '/3-player.png' });
  await page.keyboard.press('Enter'); await sleep(200);
  check(!(await page.isVisible('#player')), 'a remote press closes playback instead of shooting');
  s = await S(); check(s.n === 9, 'no frame taken while closing playback');
  check(await page.evaluate(() => Nudge.S.film.fps) === 8, 'speed change is saved');

  // timer
  await page.tap('#timerBtn'); await page.tap('#intervalSeg [data-sec="1"]'); await page.tap('#timerStartBtn');
  await sleep(2500); await page.tap('#shutter'); await settle(); s = await S();
  check(s.n === 11, 'timer at 1 s took 2 frames in 2.5 s, then stopped (got ' + s.n + ')');
  check(!(await page.isVisible('#timerBadge')), 'timer badge goes away when stopped');

  // settings
  await page.tap('#settingsBtn'); await page.tap('#gridBtn'); await page.fill('#onionRange', '70'); await page.dispatchEvent('#onionRange', 'input');
  await page.tap('#ghostSeg [data-ghost="2"]'); await sleep(1500);
  await page.screenshot({ path: OUT + '/4-settings.png' });
  check((await page.textContent('#lockNote')).length > 10, 'lock note explains what the browser allows: ' + (await page.textContent('#lockNote')));
  await page.tap('#settingsSheet [data-close]');
  check(await page.evaluate(() => !document.getElementById('grid').hidden && document.getElementById('onion1').style.opacity === '0.7' && !document.getElementById('onion2').hidden), 'grid, 70% onion and two ghosts apply');
  await page.screenshot({ path: OUT + '/5-studio-grid.png' });

  // export with a built-in tune and title card
  await page.tap('#exportBtn'); await page.tap('#musicSeg [data-music="romp"]'); await page.tap('#expTitle');
  await page.fill('#expFps', '12'); await page.dispatchEvent('#expFps', 'change');
  await page.screenshot({ path: OUT + '/6-export.png' });
  const expected = await page.evaluate(() => { const f = Nudge.S.film; return f.order.length / f.fps + f.hold + 1.5; });
  await page.tap('#makeBtn');
  await sleep(1500); await page.screenshot({ path: OUT + '/7-recording.png' });
  await page.waitForSelector('#expDone:not([hidden])', { timeout: 30000 });
  await page.screenshot({ path: OUT + '/8-done.png' });
  const vid = await page.evaluate(async () => { const v = document.getElementById('expVideo'); const b = await (await fetch(v.src)).blob(); const r = new FileReader(); return await new Promise(res => { r.onload = () => res({ data: r.result.split(',')[1], type: b.type }); r.readAsDataURL(b); }); });
  const vf = OUT + '/film1.' + (vid.type.includes('mp4') ? 'mp4' : 'webm'); fs.writeFileSync(vf, Buffer.from(vid.data, 'base64'));
  let pr = probe(vf); const vs = pr.streams.find(x => x.codec_type === 'video'), as = pr.streams.find(x => x.codec_type === 'audio');
  check(vs && vs.width === 1280 && vs.height === 960, 'video is 1280x960 (' + (vs && vs.width) + 'x' + (vs && vs.height) + ', ' + vid.type + ')');
  check(!!as, 'video has the music track');
  // webm from MediaRecorder often has no duration header; count it by decoding
  const dur = vdur(vf);
  check(Math.abs(dur - expected) < 0.5, 'video picture runs ' + dur.toFixed(2) + ' s, planned ' + expected.toFixed(2) + ' s');
  execSync(`ffmpeg -y -v error -ss 0.5 -i "${vf}" -frames:v 1 "${OUT}/frame-title.png" && ffmpeg -y -v error -ss ${Math.max(0, dur - 0.4)} -i "${vf}" -frames:v 1 "${OUT}/frame-end.png"`);

  // zip of frames
  const dl = page.waitForEvent('download', { timeout: 10000 });
  await page.tap('#zipBtn'); const d = await dl; const zp = OUT + '/frames.zip'; await d.saveAs(zp);
  const list = execSync(`python3 -c "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print(len(z.namelist()))" ${zp}`).toString().trim().split('\n');
  check(list[0] === 'None' && list[1] === '11', 'zip of frames is valid with 11 photos (' + list.join(',') + ')');
  await page.tap('#expDone [data-close]');

  // own song + back-and-forth + no smoothing
  execSync(`ffmpeg -y -v error -f lavfi -i "sine=frequency=330:duration=6" -ac 2 "${OUT}/song.wav"`);
  await page.tap('#exportBtn');
  const fc = page.waitForEvent('filechooser'); await page.tap('#musicSeg [data-music="own"]'); const ch = await fc; await ch.setFiles(OUT + '/song.wav');
  await sleep(300);
  check((await page.textContent('#musicName')) === 'song.wav', 'picked song shows by name');
  await page.tap('#expPing'); await page.tap('#expSmooth'); await page.tap('#expTitle'); await page.tap('#holdSeg [data-hold="0"]');
  const expected2 = await page.evaluate(() => { const f = Nudge.S.film; return (2 * f.order.length - 2) / f.fps; });
  await page.tap('#makeBtn'); await page.waitForSelector('#expDone:not([hidden])', { timeout: 30000 });
  const vid2 = await page.evaluate(async () => { const v = document.getElementById('expVideo'); const b = await (await fetch(v.src)).blob(); const r = new FileReader(); return await new Promise(res => { r.onload = () => res(r.result.split(',')[1]); r.readAsDataURL(b); }); });
  const vf2 = OUT + '/film2.' + (vid.type.includes('mp4') ? 'mp4' : 'webm'); fs.writeFileSync(vf2, Buffer.from(vid2, 'base64'));
  pr = probe(vf2);
  const dur2 = vdur(vf2);
  check(!!pr.streams.find(x => x.codec_type === 'audio') && Math.abs(dur2 - expected2) < 0.6, 'own song + back and forth: audio present, ' + dur2.toFixed(2) + ' s vs ' + expected2.toFixed(2) + ' s');
  await page.tap('#expDone [data-close]');

  // survives a reload
  const orderNow = (await S()).order;
  await page.reload(); await sleep(800);
  check((await page.textContent('.film .sub')).startsWith('11 frames'), 'after reload the film card shows 11 frames');
  await page.screenshot({ path: OUT + '/9-home-film.png' });
  await page.tap('.film'); await page.waitForFunction(() => Nudge.S.camReady, null, { timeout: 8000 });
  s = await S(); check(JSON.stringify(s.order) === JSON.stringify(orderNow), 'frames and their order come back after reload');
  check(await page.evaluate(() => getComputedStyle(document.getElementById('tapHint')).opacity) === '0', 'tap hint stays hidden once you know it');

  // landscape
  await page.setViewportSize({ width: 844, height: 390 }); await sleep(400);
  await page.screenshot({ path: OUT + '/10-landscape.png' });
  const vfBox = await page.locator('#viewfinder').boundingBox(); const barBox = await page.locator('#shutter').boundingBox();
  check(vfBox.height <= 390 && barBox.x > vfBox.x + vfBox.width - 5, 'landscape: picture on the left, shutter on the right');
  await page.setViewportSize({ width: 390, height: 844 }); await sleep(300);

  // tall film fits the screen
  await page.tap('#backBtn'); await page.tap('#newBtn'); await page.tap('#shapeSeg [data-shape="9:16"]'); await page.tap('#createBtn');
  await page.waitForFunction(() => Nudge.S.camReady, null, { timeout: 8000 });
  await page.tap('#viewfinder'); await settle();
  const tall = await page.evaluate(() => { const r = document.getElementById('viewfinder').getBoundingClientRect(); const a = document.querySelector('.stage-area').getBoundingClientRect(); return { w: r.width, h: r.height, ah: a.height }; });
  check(tall.h <= tall.ah + 1 && Math.abs(tall.w / tall.h - 9 / 16) < 0.02, 'tall 9:16 viewfinder fits (' + Math.round(tall.w) + 'x' + Math.round(tall.h) + ')');
  const fr = await page.evaluate(async () => { const f = Nudge.S.frames.get(Nudge.S.film.order[0]); const b = await createImageBitmap(f.full); return [b.width, b.height]; });
  check(Math.abs(fr[0] / fr[1] - 9 / 16) < 0.01 && fr[1] <= 1280 && fr[0] % 2 === 0, 'tall frames save as an even 9:16 crop, long side up to 1280 (' + fr.join('x') + ' from a landscape test camera)');
  await page.screenshot({ path: OUT + '/11-tall.png' });

  // rename and delete
  await page.tap('#filmName'); await page.fill('#renName', 'Renamed'); await page.tap('#renSave'); await sleep(200);
  check((await page.textContent('#filmName')) === 'Renamed', 'rename works');
  await page.tap('#filmName'); await page.tap('#deleteFilmBtn'); await sleep(500);
  check(await page.evaluate(() => document.querySelectorAll('.film').length) === 1, 'delete removes the film and goes home');
  check(await page.evaluate(async () => (await new Promise(r => { const q = indexedDB.open('nudge'); q.onsuccess = () => { const t = q.result.transaction('frames').objectStore('frames').count(); t.onsuccess = () => r(t.result); }; })) === 11), 'its frames are gone from storage');

  // no double-tap zoom
  check(await page.evaluate(() => document.querySelector('meta[name=viewport]').content.includes('user-scalable=no') && getComputedStyle(document.body).touchAction === 'manipulation'), 'double-tap zoom is off');
  check(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log(`\n${passes} passed, ${fails} failed`);
  await browser.close(); server.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
