// Builds "Rubber Duck.app" for Apple Silicon.
//
//   node build/package.mjs            sign with your Developer ID (and notarise if set up)
//   node build/package.mjs --adhoc    sign for this Mac only, no Apple account needed
//   node build/package.mjs --dmg      also make a release .dmg in dist/ (signed and
//                                     notarised too when the app is)
//
// Environment:
//   DUCK_SIGN_IDENTITY   e.g. "Developer ID Application: Gabriele Avanzo (TEAMID)".
//                        Optional: without it the first Developer ID in your keychain is used.
//   DUCK_NOTARY_PROFILE  name of a notarytool keychain profile. Optional: set it to notarise.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adhoc = process.argv.includes('--adhoc');
const makeDmg = process.argv.includes('--dmg');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const entitlements = path.join(root, 'build', 'entitlements.mac.plist');

// Speech to text uses the self contained browser build of transformers.js, so its
// own dependencies and other builds are dead weight (about 400 MB unpacked).
function trimModules(modules) {
  const unused = [
    'onnxruntime-node', 'onnxruntime-web', 'onnxruntime-common', 'sharp', '@img',
    'protobufjs', '@protobufjs', 'tar', '@types', 'undici-types', 'type-fest',
  ];
  for (const dir of unused) fs.rmSync(path.join(modules, dir), { recursive: true, force: true });

  // Keep only the files the page loads (see src/renderer/whisper.js and duck3d.js).
  keepOnly(path.join(modules, '@huggingface', 'transformers', 'dist'), [
    'transformers.min.js', 'ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm',
  ]);
  keepOnly(path.join(modules, 'three', 'build'), ['three.module.js', 'three.core.js']);
  for (const dir of ['src', 'types']) {
    fs.rmSync(path.join(modules, '@huggingface', 'transformers', dir), { recursive: true, force: true });
  }
  for (const dir of ['src', 'examples']) {
    fs.rmSync(path.join(modules, 'three', dir), { recursive: true, force: true });
  }
}

// Fails the build if a file the page needs has moved, rather than shipping without it.
function keepOnly(dir, files) {
  for (const file of files) {
    if (!fs.existsSync(path.join(dir, file))) throw new Error(`Expected ${file} in ${dir}. Update trimModules in build/package.mjs.`);
  }
  for (const entry of fs.readdirSync(dir)) {
    if (!files.includes(entry)) fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

// Turns off Electron's developer switches, so other software on the Mac cannot start the
// duck with its own code and borrow its permissions. Runs before signing.
function lockDown(electronDir) {
  return flipFuses(path.join(electronDir, 'Electron.app'), {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
  });
}

const options = {
  dir: root,
  name: 'Rubber Duck',
  platform: 'darwin',
  arch: 'arm64',
  out: path.join(root, 'dist'),
  overwrite: true,
  asar: false, // the Copilot helper runs in plain Node, which cannot read asar archives
  appBundleId: 'app.rubberduck.desktop',
  appCategoryType: 'public.app-category.developer-tools',
  extendInfo: path.join(root, 'build', 'extend-info.plist'),
  icon: path.join(root, 'build', 'icon.icns'),
  ignore: [/^\/dist($|\/)/, /^\/build($|\/)/, /^\/docs($|\/)/, /^\/packaging($|\/)/],
  afterExtract: [({ buildPath }) => lockDown(buildPath)],
  afterPrune: [({ buildPath }) => trimModules(path.join(buildPath, 'node_modules'))],
};

if (!adhoc) {
  options.osxSign = {
    ...(process.env.DUCK_SIGN_IDENTITY ? { identity: process.env.DUCK_SIGN_IDENTITY } : {}),
    optionsForFile: () => ({ hardenedRuntime: true, entitlements }),
  };
  if (process.env.DUCK_NOTARY_PROFILE) {
    options.osxNotarize = { keychainProfile: process.env.DUCK_NOTARY_PROFILE };
  }
}

const [appDir] = await packager(options);
const appPath = path.join(appDir, 'Rubber Duck.app');

if (adhoc) {
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
}

console.log(`\nBuilt ${appPath}`);

// Developer ID used to sign the app, so the .dmg can be signed with the same one.
function signingIdentity() {
  if (process.env.DUCK_SIGN_IDENTITY) return process.env.DUCK_SIGN_IDENTITY;
  const out = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  const match = out.match(/"(Developer ID Application:[^"]+)"/);
  if (!match) throw new Error('No Developer ID Application certificate found in your keychain.');
  return match[1];
}

if (makeDmg) {
  const dmg = path.join(root, 'dist', `Rubber-Duck-${version}-arm64.dmg`);
  const staging = fs.mkdtempSync(path.join(root, 'dist', 'dmg-'));
  try {
    // The usual layout: the app next to a shortcut to Applications.
    execFileSync('ditto', [appPath, path.join(staging, 'Rubber Duck.app')]);
    fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
    fs.rmSync(dmg, { force: true });
    execFileSync('hdiutil', ['create', '-volname', 'Rubber Duck', '-srcfolder', staging, '-ov', '-format', 'ULMO', dmg], { stdio: 'inherit' });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  if (!adhoc) {
    execFileSync('codesign', ['--force', '--sign', signingIdentity(), '--timestamp', dmg], { stdio: 'inherit' });
    if (process.env.DUCK_NOTARY_PROFILE) {
      execFileSync('xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', process.env.DUCK_NOTARY_PROFILE, '--wait'], { stdio: 'inherit' });
      execFileSync('xcrun', ['stapler', 'staple', dmg], { stdio: 'inherit' });
    }
  }
  const sha = execFileSync('shasum', ['-a', '256', dmg], { encoding: 'utf8' }).split(' ')[0];
  console.log(`\nRelease disk image: ${dmg}\nSHA-256: ${sha}`);
}
console.log(adhoc ? 'Signed for this Mac only.' : process.env.DUCK_NOTARY_PROFILE ? 'Signed and notarised.' : 'Signed with your Developer ID (not notarised).');
