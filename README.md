# Rubber Duck 🦆

A 3D rubber duck that floats on your Mac desktop. Explain your code to it by typing, talking, dropping in files or letting it see your screen. It asks the sharp questions a good colleague would, so you often spot the bug yourself, and when you just want the answer, press **Just tell me** for the likely cause and the fix.

<p align="center">
  <img src="docs/demo.gif" alt="Rubber Duck asks a question about a bug, then gives the cause and fix after Just tell me" width="400" />
</p>

## Features

* **Questions or answers, your call.** In **Ask me** mode it replies with one pointed question at a time, and **Just tell me** gets you the answer for that message. Switch to **Just answer** for the cause and fix straight away.
* **Four brains.** GitHub Copilot (default), the Claude API, an OpenAI-compatible server, or a fully local model through Ollama.
* **Talk to it.** Push to talk, transcribed locally with Whisper. Your voice never leaves your Mac.
* **Show it code.** Paste it, or drag files onto the duck.
* **Let it see your screen.** One screenshot, only when you press **Look**.
* **A proper desk toy.** Floats above your windows, bobs, blinks, glances around and turns to look at you.
* **Hide it for calls.** One hotkey, or the duck in the menu bar.
* **Name it.** It asks what to call it the first time it starts.

## Requirements

* A Mac with Apple Silicon and macOS 13 or later
* Node 20 or newer, for running from source and for the Copilot brain
* One of: a GitHub Copilot subscription, an Anthropic API key, or [Ollama](https://ollama.com)

## Download

1. Download the latest `Rubber-Duck-<version>-arm64.dmg` from [Releases](https://github.com/gabri83/rubber-duck/releases/latest).
2. Open it and drag **Rubber Duck** into **Applications**.
3. Open Rubber Duck. It appears in the bottom right corner of your screen and asks for a name.

Or with Homebrew: `brew install --cask gabri83/tap/rubber-duck`

To use the Copilot brain, sign in once in Terminal with `npx @github/copilot`, then type `/login`. Otherwise pick Claude, OpenAI-compatible or Ollama in settings.

## Run from source

```bash
git clone https://github.com/gabri83/rubber-duck.git
cd rubber-duck
npm install
npx @github/copilot   # then type /login (only needed for the Copilot brain)
npm start
```

The duck appears in the bottom right corner of your screen and asks for a name.

Running with `npm start` makes macOS treat the duck as part of your terminal, so the microphone and Screen Recording permissions go to Terminal, iTerm or VS Code. Install it as an app (below) to give it its own permissions.

## Install as a Mac app

```bash
npm run install-app
```

This builds **Rubber Duck.app**, copies it to Applications and opens it. Then press **Look** once, allow **Rubber Duck** under Screen Recording, and reopen the app.

How the build is signed:

| Command | Signing | Who it is for |
| --- | --- | --- |
| `npm run package` | Your Developer ID, hardened runtime | You have an Apple Developer account |
| `npm run package:adhoc` | Ad hoc, this Mac only | No Apple account needed. macOS may ask for permissions again after each rebuild |

Developer ID signing picks the first **Developer ID Application** certificate in your keychain. To choose one, list them with `security find-identity -v -p codesigning` and set:

```bash
export DUCK_SIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)"
```

To notarise as well, so the app opens cleanly on other Macs, store your credentials once and point the build at them:

```bash
xcrun notarytool store-credentials rubber-duck-notary
export DUCK_NOTARY_PROFILE=rubber-duck-notary
npm run package
```

## Using it

| Action | How |
| --- | --- |
| Open or close the chat | Click the duck, or **Cmd+Shift+D** |
| Hide or show the duck | **Cmd+Option+D**, or the duck in the menu bar |
| Move the duck | Drag it |
| Talk | **Talk**, speak, then **Stop**. The text lands in the box for you to check |
| Show it code | Drag files onto the duck or the chat, or paste |
| Let it see your screen | **Look** or **Cmd+Shift+L** |
| Questions or answers | **Ask me** or **Just answer** at the top of the chat |
| Get the answer once, in Ask me mode | **Just tell me** |
| Switch brain, rename, models | Settings (the cog), or right click the duck |

## Brains

* **GitHub Copilot** uses your Copilot subscription through the [Copilot SDK](https://github.com/github/copilot-sdk). The model is `auto` unless you set one. Every tool is switched off, so it can only talk: no shell, no file edits.
* **Claude API** needs an Anthropic API key, pasted in settings (stored encrypted in your macOS keychain) or set as `ANTHROPIC_API_KEY`.
* **Ollama** runs fully on your Mac. Run `ollama pull qwen2.5-coder:7b`, then pick Ollama in settings. To read screenshots, use a vision model such as `qwen2.5vl:7b`.
* **OpenAI-compatible** needs a server that streams chat completions. In Settings, pick the brain, enter the API base URL (without `/chat/completions`) and the exact model ID, then enter a key if required. For LM Studio, try `http://localhost:1234/v1` and the ID of your loaded model. For a hosted text example, pair `https://api.deftrouter.com/v1` with `openai-gpt-5-4-mini` and your Deftrouter key. Hosted requests may incur charges.

Use HTTPS outside localhost. The duck encrypts the optional key with macOS safe storage. Changing the base URL clears the saved key, so enter the URL first. Try a short text question before using **Look**, which requires a model that accepts images.

## Privacy

* The duck sends what you type, the files you drop and the screenshots you take to the brain you picked. With Ollama, nothing leaves your Mac.
* Screenshots are taken only when you press **Look**. Each one appears as a chip you can remove before sending, and is dropped from the conversation after one reply.
* Speech to text runs locally. The Whisper model (about 140 MB) downloads from Hugging Face shortly after the first launch, so **Talk** is ready when you need it.
* Rubber Duck itself collects no usage data. GitHub's Copilot runtime can send its own to GitHub when you use the Copilot brain. To turn that off, run `launchctl setenv COPILOT_TELEMETRY_DISABLED true` in Terminal and reopen the duck (you need to run it again after restarting your Mac).

## What it can access

* **Files:** only the ones you drop on it, plus its own settings file. It does not search your disk.
* **Passwords and keys:** it does not look for them. A Claude API key you paste in settings is encrypted with a key kept in your macOS keychain.
* **Your screen and microphone:** only when you press **Look** or **Talk**.
* **Copilot:** every tool is switched off, so it cannot read files or run commands. Its helper process gets only the environment variables it needs to run, sign in and reach the network.

Be careful with what you share: a key in a file you drop, or visible on screen when you press **Look**, goes to the brain you picked.

Like most Mac apps from outside the App Store, Rubber Duck does not run in Apple's App Sandbox. The installed app has Electron's developer switches turned off, which makes it harder for other software to misuse its permissions. No app can fully protect you from malware already running on your Mac.

## Hiding during calls

Press **Cmd+Option+D** before you share your screen. The duck in the menu bar has a line through it while it is hidden. Hiding is the reliable option because macOS 15 and later let most screen sharing apps capture windows that ask to be excluded.

## Customising

* **Personality:** edit `DUCK_SYSTEM_PROMPT` in `src/providers.js`.
* **How often it looks at you:** `nextLook` in `src/renderer/duck3d.js`, in milliseconds.
* **Settings file:** `~/Library/Application Support/rubber-duck/settings.json`.

## Project layout

```
src/main.js              window, menu bar icon, hotkeys, settings, screenshots
src/preload.js           bridge between the page and the main process
src/providers.js         the three brains and the duck's instructions
src/copilot-bridge.mjs   Copilot SDK helper, run in plain Node
src/renderer/            the 3D duck (Three.js), chat, voice and file drop
build/                   packaging, signing and entitlements
```

## Known limits

* Apple Silicon only for now (`arch` in `build/package.mjs`).
* The Copilot brain needs Node 20+ on your Mac. The app looks in Homebrew, nvm and Volta locations, or set `DUCK_NODE`.

## Contributing

Ideas, bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and look for issues labelled [good first issue](https://github.com/gabri83/rubber-duck/labels/good%20first%20issue).

## Licence

[MIT](LICENSE) © 2026 Gabriele Avanzo

Icons from [Font Awesome Free](https://fontawesome.com), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
