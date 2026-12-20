/* Fallback check: the brand story must stay readable even if JavaScript is unavailable. */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1440, height: 1000, show: false, useContentSize: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, javascript: false },
  });
  try {
    await win.loadFile(path.resolve(__dirname, '..', 'site', 'index.html'));
    await wait(900);
    const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 1000 });
    const out = path.resolve(__dirname, '..', 'previews', 'site-nojs.png');
    fs.writeFileSync(out, image.toPNG());
    console.log('wrote', out, image.getSize());
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    win.destroy();
    app.quit();
  }
});
