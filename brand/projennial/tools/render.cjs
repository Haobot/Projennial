const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');

const [inputArg, outputArg, widthArg, heightArg] = process.argv.slice(2);
const input = path.resolve(inputArg || '');
const output = path.resolve(outputArg || '');
const width = Number(widthArg || 1600);
const height = Number(heightArg || 1000);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width,
    height,
    show: false,
    useContentSize: true,
    backgroundColor: '#000000',
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false,
      sandbox: true,
    },
  });

  try {
    await win.loadFile(input);
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    await new Promise((resolve) => setTimeout(resolve, 350));
    const image = await win.webContents.capturePage({ x: 0, y: 0, width, height });
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, image.toPNG());
    console.log(`rendered ${width}x${height} -> ${output}`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    win.destroy();
    app.quit();
  }
});
