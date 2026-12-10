# Security policy

## Supported versions

Security fixes go into the newest release only. Please update to the [latest version](https://github.com/gabri83/rubber-duck/releases/latest) and check that the problem is still there before you report it.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private form instead: [report a vulnerability](https://github.com/gabri83/rubber-duck/security/advisories/new). You need a GitHub account, and only you and the maintainer can see the report.

It helps to include:

* the Rubber Duck and macOS versions
* the brain you were using (GitHub Copilot, the Claude API or Ollama)
* the steps to reproduce the problem
* what someone could do with it

Please leave out real keys, passwords and private code.

This is a small project run by one person in their spare time, so there is no guaranteed response time and no paid bounty.

## What to report

Examples of problems that matter here:

* reading files, the screen or the microphone without you asking
* exposing a saved Claude API key
* running code through a dropped file or a reply from a brain
* getting around the protections in the installed app

Problems in GitHub Copilot, the Claude API or Ollama themselves should go to their own maintainers.

The README explains [what the app can access](README.md#what-it-can-access) and its known limits.
