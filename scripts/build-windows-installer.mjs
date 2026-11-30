import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = 'x86_64-pc-windows-msvc';

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function publishInstaller(source, destination) {
  const checksum = destination + '.sha256';
  const hash = await sha256(source);
  await copyFile(source, destination, constants.COPYFILE_EXCL);
  try {
    if (await sha256(destination) !== hash) throw new Error('SHA-256 mismatch after copying the installer.');
    await writeFile(checksum, `${hash}  ${basename(destination)}\n`, { flag: 'wx' });
  } catch (error) {
    await unlink(destination);
    throw error;
  }
  return hash;
}

async function requireAvailable(path) {
  try {
    await access(path);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error(`Already exists: ${path}. Use a new version or explicitly remove the previous artifact first.`);
}

async function main(args) {
  if (args.includes('--help')) {
    console.log('npm run installer:windows -- [--rc] [--no-sign]');
    return;
  }
  if (args.some(arg => arg !== '--rc' && arg !== '--no-sign')) throw new Error('Unsupported installer option. Use --help.');
  if (process.platform !== 'win32') throw new Error('The Windows x64 installer must be built on Windows.');

  const config = JSON.parse(await readFile(join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
  const { productName, version } = config;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a numeric Tauri app version.');
  const directory = join(root, 'Installer');
  const label = args.includes('--rc') ? '_RC' : '';
  const destination = join(directory, `ManaTeca_Scry_and_Tell_${version}${label}_x64-setup.exe`);
  await requireAvailable(destination);
  await requireAvailable(destination + '.sha256');

  const cli = join(root, 'node_modules/@tauri-apps/cli/tauri.js');
  const result = spawnSync(process.execPath, [
    cli, 'build', '--target', target, '--bundles', 'nsis',
    ...args.filter(arg => arg === '--no-sign'),
  ], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Tauri build failed (${result.status ?? result.signal}).`);

  const source = join(root, 'src-tauri', 'target', target, 'release', 'bundle', 'nsis', `${productName}_${version}_x64-setup.exe`);
  await mkdir(directory, { recursive: true });
  const hash = await publishInstaller(source, destination);
  console.log(`Installer: ${destination}\nSHA-256: ${hash}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
