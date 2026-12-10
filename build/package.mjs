// Builds "Rubber Duck.app" for Apple Silicon.
//
//   node build/package.mjs            sign with your Developer ID (and notarise if set up)
//   node build/package.mjs --adhoc    sign for this Mac only, no Apple account needed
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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adhoc = process.argv.includes('--adhoc');
const entitlements = path.join(root, 'build', 'entitlements.mac.plist');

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
  ignore: [/^\/dist($|\/)/, /^\/build($|\/)/],
  // Speech to text uses the browser build of transformers.js, so its native
  // Node backends are dead weight (about 240 MB).
  afterPrune: [
    ({ buildPath }) => {
      for (const dir of ['onnxruntime-node', '@img', 'sharp']) {
        fs.rmSync(path.join(buildPath, 'node_modules', dir), { recursive: true, force: true });
      }
    },
  ],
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
console.log(adhoc ? 'Signed for this Mac only.' : process.env.DUCK_NOTARY_PROFILE ? 'Signed and notarised.' : 'Signed with your Developer ID (not notarised).');
