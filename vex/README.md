# VEX

`openvex.json` says which reported vulnerabilities do not affect Roviq's images, and why. It is
an [OpenVEX](https://github.com/openvex/spec) document: scanners such as Trivy and Grype read it
and drop the findings it covers, so a scan of the images shows what matters.

## What a statement says

Each statement names one vulnerability (the CVE id, with the GitHub advisory id as an alias),
the images it covers (`pkg:oci/api-gateway`, `pkg:oci/migrator`: the names in
`.github/workflows/publish-images.yaml`), the package by its package URL with the exact version
(`pkg:npm/%40graphql-tools/utils@12.0.1`), and a status:

- **`not_affected`**: the image holds the package, but the vulnerability cannot be used in it.
  It needs a `justification` from the OpenVEX list and an `impact_statement` that a reader can
  check without asking us: the code path, and why the image does not reach it.
- **`fixed`**: the image holds a fix the scanner does not see.

`affected` and `under_investigation` are not recorded here. A vulnerability that affects an
image, or whose reach is not known, is fixed.

## How a statement gets here

The order of work for a new advisory, and when a statement is the right answer, is in
[docs/dependency-updates.md](../docs/dependency-updates.md) → "Security advisories".
`pnpm check:audit` reads this file: a high or critical advisory in the production dependencies
passes the pre-push gate only when a statement covers the installed version. The same check
refuses a statement without its reasons, one that names a package version the lockfile no
longer holds, and one not looked at for 90 days. After re-reading a statement against the code,
set its `last_updated`.

Each edit raises the document's `version` by one and sets its `timestamp`.

## Scanning with it

```bash
trivy image --vex vex/openvex.json <image>
grype <image> --vex vex/openvex.json
```

A finding a statement covers is no longer listed (`--show-suppressed` lists it with the reason).
