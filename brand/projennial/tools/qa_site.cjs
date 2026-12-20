/* Headless browser QA for the Projennial brand page.
   Usage: electron qa_site.cjs <width> <height> <outDir> [label]
   Captures section screenshots and checks the interactive state transitions. */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');

const [widthArg, heightArg, outArg, labelArg] = process.argv.slice(2);
const width = Number(widthArg || 1440);
const height = Number(heightArg || 1000);
const label = labelArg || `${width}`;
const outDir = path.resolve(outArg || 'qa');
const site = path.resolve(__dirname, '..', 'site', 'index.html');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const consoleErrors = [];
  const win = new BrowserWindow({
    width, height, show: false, useContentSize: true,
    backgroundColor: '#102e27',
    webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true },
  });
  win.webContents.on('console-message', (_event, level, message) => {
    // The Electron security notice is about CSP in a local test shell, not a
    // page error. The shipped page is a self-contained local brand story.
    if (level >= 2 && !message.includes('Electron Security Warning')) consoleErrors.push(message);
  });
  win.webContents.on('render-process-gone', (_event, details) => consoleErrors.push(`renderer gone: ${details.reason}`));

  try {
    fs.mkdirSync(outDir, { recursive: true });
    await win.loadFile(site);
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    await wait(1100);

    const shot = async (name) => {
      const image = await win.webContents.capturePage({ x: 0, y: 0, width, height });
      fs.writeFileSync(path.join(outDir, name), image.toPNG());
    };
    const scrollTo = async (selector, offset = 76) => {
      const result = await win.webContents.executeJavaScript(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return { ok: false };
        const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - ${offset});
        window.scrollTo(0, top);
        return { ok: true, top, docHeight: document.documentElement.scrollHeight };
      })()`);
      if (!result.ok) throw new Error(`selector not found: ${selector}`);
      await wait(1050);
      return result;
    };

    const report = { label, width, height, checks: [], consoleErrors };

    await shot(`${label}-01-hero.png`);
    if (width >= 1000) {
      for (const [selector, name] of [
        ['#why', '02-why'], ['#name', '03-name'], ['#rings', '04-rings'],
        ['#capture', '05-capture'], ['#principles', '06-principles'],
        ['#future', '07-future'], ['#brand-assets', '08-assets'], ['footer', '09-footer'],
      ]) {
        await scrollTo(selector);
        await shot(`${label}-${name}.png`);
      }
    } else {
      for (const [selector, name] of [
        ['#why', '02-why'], ['#rings', '04-rings'], ['#capture', '05-capture'],
        ['#future', '07-future'], ['#brand-assets', '08-assets'],
      ]) {
        await scrollTo(selector, 68);
        await shot(`${label}-${name}.png`);
      }
    }

    /* ── interaction checks (on desktop viewport only for brevity) ── */
    if (width >= 1000) {
      // timeline
      await scrollTo('#why');
      await win.webContents.executeJavaScript(`document.querySelector('[data-time="day90"]').click()`);
      await wait(450);
      report.checks.push(await win.webContents.executeJavaScript(`({
        name: 'timeline', title: document.querySelector('#timeTitle').textContent,
        pressed: [...document.querySelectorAll('.time-tab')].filter(b => b.getAttribute('aria-pressed') === 'true').length,
        tags: document.querySelectorAll('#timeTags .time-tag').length,
      })`));

      // rings: jump to stage 2, ensure rings / panels / slider align
      await scrollTo('#rings');
      await win.webContents.executeJavaScript(`document.querySelector('[data-ring-step="2"]').click()`);
      await wait(1100);
      report.checks.push(await win.webContents.executeJavaScript(`({
        name: 'rings-stage-2', range: document.querySelector('#ringRange').value,
        visibleStage: [...document.querySelectorAll('.stage-panel')].findIndex(p => !p.hidden),
        inner: document.querySelector('.ring-inner').classList.contains('is-on'),
        mid: document.querySelector('.ring-mid').classList.contains('is-on'),
        outer: document.querySelector('.ring-outer').classList.contains('is-on'),
        stem: document.querySelector('.stem').classList.contains('is-on'),
        readout: document.querySelector('#rangeReadout').textContent,
      })`));
      await shot(`${label}-04-rings-stage2.png`);
      await win.webContents.executeJavaScript(`document.querySelector('[data-ring-step="3"]').click()`);
      await wait(1200);
      report.checks.push(await win.webContents.executeJavaScript(`({
        name: 'rings-stage-3', outer: document.querySelector('.ring-outer').classList.contains('is-on'),
        stem: document.querySelector('.stem').classList.contains('is-on'),
        visibleStage: [...document.querySelectorAll('.stage-panel')].findIndex(p => !p.hidden),
      })`));
      await shot(`${label}-04-rings-stage3.png`);

      // capture demo: click feature sample, wait for preset result
      await scrollTo('#capture');
      await win.webContents.executeJavaScript(`document.querySelector('[data-sample="feature"]').click()`);
      await wait(900);
      report.checks.push(await win.webContents.executeJavaScript(`({
        name: 'capture-feature', title: document.querySelector('#captureTitle').textContent,
        kind: document.querySelector('#captureResult').dataset.kind,
        busy: document.querySelector('#captureResult').getAttribute('aria-busy'),
        processing: document.querySelector('[data-capture]').classList.contains('is-processing'),
      })`));
      await shot(`${label}-05-capture-feature.png`);

      // future switch
      await scrollTo('#future');
      await win.webContents.executeJavaScript(`document.querySelector('[data-future="tomorrow"]').click()`);
      await wait(500);
      report.checks.push(await win.webContents.executeJavaScript(`({
        name: 'future-tomorrow',
        todayHidden: document.querySelector('[data-future-panel="today"]').hidden,
        tomorrowHidden: document.querySelector('[data-future-panel="tomorrow"]').hidden,
        activeTabs: [...document.querySelectorAll('.future-tab')].filter(b => b.getAttribute('aria-pressed') === 'true').length,
      })`));
      await shot(`${label}-07-future-tomorrow.png`);

      // gallery switch
      await scrollTo('#brand-assets');
      await win.webContents.executeJavaScript(`document.querySelector('[data-lang="en"]').click()`);
      await wait(500);
      report.checks.push(await win.webContents.executeJavaScript(`({
        name: 'gallery-en', srcKind: (document.querySelector('#galleryImage').getAttribute('src') || '').startsWith('data:') ? 'embedded' : 'external',
        caption: document.querySelector('#galleryCaption').textContent,
        loaded: document.querySelector('#galleryImage').complete && document.querySelector('#galleryImage').naturalWidth > 0,
      })`));
      await shot(`${label}-08-assets-en.png`);
    }

    fs.writeFileSync(path.join(outDir, `${label}-report.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    win.destroy();
    app.quit();
  }
});
