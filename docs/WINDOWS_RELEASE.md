# Windows release pipeline

The Windows Release workflow packages the exact triggering commit on a Windows runner and publishes a portable x64 EXE plus its SHA-256 checksum.

- Version 2.0.1 includes the Fein El Sanyoura rename and numbered RTL answer alignment.
- To release a future version, change the version in package.json and both root version fields in package-lock.json (or use `npm version patch --no-git-tag-version`), add a matching release notes file under `docs/releases/v<version>.md`, then push to main.
- The workflow also supports manual dispatch on main. Existing release versions are never overwritten; increment the version before publishing again.
- The build job has read-only repository access. Only the separate publish job gets contents:write. It runs only after all automated checks and packaging succeed.
- If GitHub Actions is disabled or restricted by repository settings, enable Actions and allow the required workflow actions before using the pipeline.
- For local Windows builds, run `npm ci`, then `npm run package:win`. Output is in release-v2. The regression summary is in release-check/FINAL_REGRESSION_SUMMARY.txt.
- Automated checks do not substitute for a manual Electron visual/playtest. The EXE is not Authenticode-signed unless signing credentials are configured separately.
