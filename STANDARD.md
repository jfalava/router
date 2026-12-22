# Standard exceptions

Exceptions to [@jfalava/ts-standard](https://github.com/jfalava/ts-standard) declared in `standard.config.ts`.

| Rule                      | Where                           | Script | Why                                                                                   |
| ------------------------- | ------------------------------- | ------ | ------------------------------------------------------------------------------------- |
| `workflows/release-build` | `.github/workflows/release.yml` |        | The package is one platform-independent build, so it runs `build` and has no targets. |
