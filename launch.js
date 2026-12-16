// Starts SoundWave Social Post and opens it in the browser. Used by the Start scripts and `npm start`.
import { spawn } from 'node:child_process';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`\nSoundWave Social Post needs Node.js 22.13 or newer. This computer has ${process.version}.`);
  console.error('Download the LTS version from https://nodejs.org, install it, then start SoundWave again.\n');
  process.exit(1);
}

function openBrowser(url) {
  if (process.argv.includes('--no-open') || process.env.NO_OPEN) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch {}
}

try {
  const { ready } = await import('./server.js');
  const url = await ready;
  openBrowser(url);
  console.log('Keep this window open: posts only publish while SoundWave is running. Press Ctrl+C to stop.');
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.log(err.message);
    const { config } = await import('./src/config.js');
    openBrowser(config.baseUrl);
    process.exit(0);
  }
  console.error(err);
  process.exit(1);
}
