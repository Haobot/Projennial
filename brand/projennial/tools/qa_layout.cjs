/* Responsive overflow + anchor-jump check for the Projennial brand page. */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const site = path.resolve(__dirname, '..', 'site', 'index.html');
const output = path.resolve(__dirname, '..', 'previews', 'site-qa', 'layout-report.json');

app.whenReady().then(async () => {
  const errors = [];
  const win = new BrowserWindow({
    width: 1440, height: 900, show: false, useContentSize: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true },
  });
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) errors.push(message);
  });
  try {
    await win.loadFile(site);
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    await wait(800);
    const report = { widths: [], anchors: errors };
    for (const width of [320, 360, 390, 768, 1024, 1280, 1440]) {
      win.setContentSize(width, 900);
      await wait(420);
      const data = await win.webContents.executeJavaScript(`(() => {
        const d = document.documentElement;
        const vw = window.innerWidth;
        const overflow = [];
        if (d.scrollWidth > vw + 1) {
          for (const el of document.querySelectorAll('main *, header *, footer *')) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0 && (r.right > vw + 1 || r.left < -1)) {
              const style = getComputedStyle(el);
              let p = el.parentElement, clipped = false;
              while (p) {
                const s = getComputedStyle(p);
                if (s.overflowX === 'hidden' || s.overflowX === 'clip') { clipped = true; break; }
                p = p.parentElement;
              }
              if (!clipped) overflow.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 90), left: Math.round(r.left), right: Math.round(r.right) });
            }
          }
        }
        return { viewport: vw, scrollWidth: d.scrollWidth, overflow: overflow.slice(0, 8) };
      })()`);
      report.widths.push({ target: width, ...data });
    }

    win.setContentSize(1440, 1000);
    await wait(500);
    await win.webContents.executeJavaScript(`document.querySelector('.hero .btn-gold').click()`);
    await wait(1500);
    report.anchors = await win.webContents.executeJavaScript(`(() => {
      const target = document.querySelector('#rings-stage');
      const range = document.querySelector('#ringRange');
      const rect = target.getBoundingClientRect();
      const rangeRect = range.getBoundingClientRect();
      return {
        targetTop: Math.round(rect.top), rangeTop: Math.round(rangeRect.top),
        rangeBottom: Math.round(rangeRect.bottom), viewportHeight: window.innerHeight,
        rangeVisible: rangeRect.top >= 76 && rangeRect.bottom <= window.innerHeight,
        activeNav: [...document.querySelectorAll('.site-nav a.is-current')].map(a => a.getAttribute('href')),
      };
    })()`);
    fs.writeFileSync(output, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    win.destroy();
    app.quit();
  }
});
