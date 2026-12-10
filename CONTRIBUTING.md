# Contributing to Rubber Duck

Thanks for helping the duck get smarter. Bug reports, ideas and pull requests are all welcome.

## Ways to help

* **Report a bug** with the bug report template. Include your macOS version, the brain you use, and what the duck did.
* **Suggest an idea** in [Discussions](https://github.com/gabri83/rubber-duck/discussions) first if it is big, so we can agree on the shape before you write code.
* **Pick up an issue.** Issues labelled [good first issue](https://github.com/gabri83/rubber-duck/labels/good%20first%20issue) are small and well scoped. Comment on one to claim it.

## Getting set up

You need a Mac with Apple Silicon and Node 20 or newer.

```bash
git clone https://github.com/gabri83/rubber-duck.git
cd rubber-duck
npm install
npm start
```

The duck appears in the bottom right corner of your screen. Changes to files in `src/renderer/` show up after you reload the window (open DevTools from the window with Cmd+Option+I, then Cmd+R). Changes to `src/main.js`, `src/preload.js` or `src/providers.js` need a restart.

You do not need a Copilot subscription to work on the duck. Ollama is free and runs locally: `ollama pull qwen2.5-coder:7b`, then pick Ollama in settings.

## Where things live

| File | What it does |
| --- | --- |
| `src/main.js` | Window, menu bar icon, hotkeys, settings, screenshots |
| `src/preload.js` | The narrow bridge between the page and the main process |
| `src/providers.js` | The brains (Copilot, Claude, Ollama) and the duck's instructions |
| `src/copilot-bridge.mjs` | Copilot SDK helper, run in plain Node |
| `src/renderer/duck3d.js` | The 3D duck (Three.js) |
| `src/renderer/app.js` | Chat, dragging, file drop, voice and Look |
| `build/` | Packaging, signing, icon and entitlements |

### Adding a brain

A brain is a class in `src/providers.js` with three methods: `ask(text, images, onDelta)`, `reset()` and `dispose()`. Stream the reply through `onDelta`, keep the conversation history inside the class, and add it to `createProvider` and the settings dropdown in `src/renderer/index.html`.

## Pull requests

1. Branch from `main`.
2. Keep each pull request to one change. Small ones get reviewed faster.
3. Run `npm run check` before you push. CI runs it too.
4. If you change how the duck looks or behaves, add a screenshot or a short GIF to the pull request.
5. Write user facing text (README, UI, the duck's replies) in British English.

You do not need an Apple Developer certificate to contribute. Run from source with `npm start`, or build a copy for your own Mac with `npm run package:adhoc`. Official releases are signed and notarised by the maintainer only.

## Releasing (maintainers)

```bash
export DUCK_NOTARY_PROFILE=rubber-duck-notary   # see the README for setting this up once
npm version patch                                # or minor / major
npm run dist
```

Upload `dist/Rubber-Duck-<version>-arm64.dmg` to a new GitHub release, then update the version and `sha256` in the Homebrew cask (`packaging/homebrew/rubber-duck.rb`) with the values `npm run dist` prints.

## Code of behaviour

Be kind and assume good intent. The duck is patient with everyone, and so are we.
