import { defineStandard } from "@jfalava/ts-standard";

export default defineStandard({
  exceptions: [
    {
      rule: "workflows/release-build",
      where: ".github/workflows/release.yml",
      why: "The package is one platform-independent build, so it runs `build` and has no targets.",
    },
  ],
});
