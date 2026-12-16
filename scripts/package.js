// Builds a zip in dist/ to share with someone else.
//   npm run package                  app only: the recipient installs Node.js and adds their own app keys
//   npm run package -- --with-node   also bundles this computer's Node.js, so nothing needs installing
//   npm run package -- --with-keys   also includes your Meta/TikTok app keys (from App keys), so they just click Connect
//   npm run package:ready            both of the above
// Your data/ folder (account tokens, posts, uploads) never goes in. The .env file only goes in with --with-keys,
// and then only the app-key lines.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.on('uncaughtException', (err) => { console.error(err.message); process.exit(1); });
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INCLUDE = [
  'Start SoundWave.command', 'Start SoundWave.bat', 'GETTING STARTED.md', 'README.md',
  '.env.example', '.gitignore', 'package.json', 'launch.js', 'server.js', 'src', 'public',
];
const NEVER = [/^\.env$/, /^data$/, /^node_modules$/, /^\.DS_Store$/, /\.db(-wal|-shm)?$/];

const WITH_NODE = process.argv.includes('--with-node');
const WITH_KEYS = process.argv.includes('--with-keys');
const KEY_NAMES = ['META_APP_ID', 'META_APP_SECRET', 'META_LOGIN_CONFIG_ID', 'TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET', 'TIKTOK_REDIRECT_URI', 'PUBLIC_MEDIA_BASE_URL'];

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NAME = 'SoundWave Social Post';
const dist = path.join(ROOT, 'dist');
const stage = path.join(dist, 'stage');
const folder = path.join(stage, NAME);
const platformTag = { darwin: 'mac', win32: 'windows', linux: 'linux' }[process.platform] || process.platform;
const suffix = [WITH_NODE ? platformTag : null, WITH_KEYS ? 'ready' : null].filter(Boolean).join('-');
const zipFile = path.join(dist, `SoundWave-Social-Post-${version}${suffix ? '-' + suffix : ''}.zip`);

fs.rmSync(stage, { recursive: true, force: true });
fs.rmSync(zipFile, { force: true });
fs.mkdirSync(folder, { recursive: true });

for (const item of INCLUDE) {
  const src = path.join(ROOT, item);
  if (!fs.existsSync(src)) throw new Error(`Missing ${item}`);
  fs.cpSync(src, path.join(folder, item), {
    recursive: true,
    filter: (p) => !NEVER.some((re) => re.test(path.basename(p))),
  });
}

if (WITH_KEYS) {
  const envPath = path.join(ROOT, '.env');
  const lines = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];
  const keep = lines.filter((l) => KEY_NAMES.some((k) => new RegExp(`^\\s*${k}\\s*=\\s*\\S`).test(l)));
  const has = (k) => keep.some((l) => l.trim().startsWith(k + '='));
  if (!(has('META_APP_ID') && has('META_APP_SECRET')) && !(has('TIKTOK_CLIENT_KEY') && has('TIKTOK_CLIENT_SECRET'))) {
    throw new Error('No app keys to include. Start SoundWave, open Accounts → App keys, save your Meta and/or TikTok keys, then run this again.');
  }
  fs.writeFileSync(path.join(folder, '.env'), '# App keys included by the person who shared this copy.\n' + keep.join('\n') + '\n', { mode: 0o600 });
  console.log(`Including app keys: ${keep.map((l) => l.split('=')[0].trim()).join(', ')}`);
}

if (WITH_NODE) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw new Error(`This computer's Node.js ${process.version} is too old to bundle.`);
  const runtime = path.join(folder, 'runtime');
  fs.mkdirSync(runtime);
  const target = path.join(runtime, process.platform === 'win32' ? 'node.exe' : 'node');
  fs.copyFileSync(process.execPath, target);
  fs.chmodSync(target, 0o755);
  if (process.platform === 'darwin') {
    const arch = execFileSync('lipo', ['-archs', target]).toString().trim();
    console.log(`Bundling Node.js ${process.version} (${arch}).`);
    if (!arch.includes('x86_64') || !arch.includes('arm64')) console.log('Note: this Node.js build only runs on ' + arch + ' Macs. The installer from nodejs.org is universal.');
  } else console.log(`Bundling Node.js ${process.version} for ${process.platform}/${process.arch}.`);
}

// Belt and braces: refuse to build if anything secret slipped in.
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
const files = walk(folder);
const bad = files.filter((f) => NEVER.some((re) => re.test(path.basename(f))) && !(WITH_KEYS && path.relative(folder, f) === '.env'));
if (bad.length) throw new Error(`Refusing to package: ${bad.join(', ')}`);
fs.chmodSync(path.join(folder, 'Start SoundWave.command'), 0o755);

if (process.platform === 'win32') {
  execFileSync('tar', ['-a', '-c', '-f', zipFile, NAME], { cwd: stage, stdio: 'inherit' });
} else {
  execFileSync('zip', ['-r', '-X', '-q', zipFile, NAME], { cwd: stage, stdio: 'inherit' });
}
fs.rmSync(stage, { recursive: true, force: true });

const kb = Math.round(fs.statSync(zipFile).size / 1024);
console.log(`Created ${path.relative(ROOT, zipFile)} (${kb} KB, ${files.length} files).`);
console.log(WITH_KEYS
  ? 'Contains your app keys but no data/ folder. Share it only with the person you set it up for.'
  : 'Contains no .env and no data/ folder: your keys, tokens and posts stay on this computer.');
