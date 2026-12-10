# Releasing FinaFlow

One version per merge, one tag per version, one GitHub Release per tag. The
same shape FinaBill uses, so both products are tracked the same way.

## The rule

A version is only "released" when its tag and GitHub Release exist. Listing a
version inside the app without a release is the drift this process prevents:
if you bump the version, you release it.

## Steps

1. **Bump the version** in `package.json` (the only source of truth; the API
   reports it from `FINAFLOW_VERSION` in `api/lib/instance-control.ts`, which
   must match).
2. **Move the CHANGELOG.** Rename `## [Unreleased]` entries under
   `## [x.y.z] - YYYY-MM-DD` and leave a fresh empty `## [Unreleased]` on top.
3. **Merge to main** through a pull request.
4. **The `Release tag` workflow does the rest**: it reads the merged version,
   creates the annotated tag `vx.y.z` at the merge commit when it is new, and
   opens a GitHub Release whose body is that version's CHANGELOG section.

`gh release list` is the authoritative history. A manual fallback, if Actions
is unavailable:

```bash
git tag -a v1.7.0 -m "Release v1.7.0" && git push origin v1.7.0
gh release create v1.7.0 --title v1.7.0 --notes-file <notes.md>
```

## Versioning

Semantic versioning: a breaking API change is major, a new feature minor, a
fix patch. The tag is derived from `package.json`, so never reuse a version
that already has a tag.
