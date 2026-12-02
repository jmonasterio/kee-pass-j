# Notes for agents

## Download page (keypass.argw.com)

The page is `site/` in this repo (moved from `C:\github\cf-static-sites` on 2026-11-25). It is
the Cloudflare Pages project `keypass-argw-com`, published by local wrangler:
`C:/bin/git/bin/bash.exe scripts/deploy-site.sh` (git-bash, not WSL `bash`; needs
`../cf-infra/.env`).

Its links use `releases/latest/download/<file>` and it reads the version from the GitHub API,
so a release needs no page change. Edit and deploy it when release file names change; the
`site-links` CI job fails when a page link no longer resolves.

## Releases

Every merge to `main` publishes a release that installed apps offer as an update. Every pull
request bumps the patch version in `Cargo.toml`, `src-tauri/Cargo.toml`,
`src-tauri/tauri.conf.json` and the two `ourlogins` entries of `Cargo.lock`; the `version` CI
job fails the pull request otherwise. After merging, watch the `main` run through its `release`
job and check that `releases/latest/download/latest.json` reports the new version.
