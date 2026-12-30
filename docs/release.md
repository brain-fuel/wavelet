# Release Wavelet

Start with a previously released `wvl` on PATH. The [first beta](https://github.com/brain-fuel/wavelet/releases/tag/v0.25.0-beta.1) supplies a compiler seed. The release commands use its file and process bindings. Use Node 26, npm, Git, tar, zip, unzip, shasum, Z3, Chrome and an authenticated GitHub CLI. The tested build host is macOS on Apple Silicon.

## Prepare the source

Use a clean clone of [brain-fuel/wavelet](https://github.com/brain-fuel/wavelet) with the changes for release already committed. Install the formatting hook once per clone with `wvl format --install-hook`. Run each block from the repository root and stop on any error.

Set the version without a leading `v`. The example is the next beta.

```sh
git switch main
git pull --ff-only
VERSION=0.25.0-beta.2
wvl release bump "$VERSION"
wvl format --check .
git diff -- README.md compiler/driver/kit.rs.wvl
git add README.md compiler/driver/kit.rs.wvl
git commit -m "Prepare Wavelet $VERSION"
```

## Build and verify

```sh
wvl release build "$VERSION"
wvl release check "$VERSION"
BUNDLE=".artifacts/$VERSION/release"
cat "$BUNDLE/manifest.json"
```

Build exports the committed tree, rebuilds the compiler, emits example pages and packages a ZIP and an npm tarball. The [release plan](../compiler/driver/release.rs.wvl) defines the package metadata and acceptance commands. Checks compare the commit, checksums, license, compiler stages and installed executables. They exercise both packages in temporary directories with reference-toolchain fallback disabled. The ZIP also runs the proof, formatter, browser and WebGL checks.

Build refuses to overwrite a bundle. If a check fails after a source change, move the old bundle aside, commit the fix and build again. Give any already published version a new number.

## Publish a beta

Review the manifest and confirm the origin points to the public repository. These commands push the current branch and annotated tag together, then create a public GitHub prerelease with all four assets.

```sh
git remote get-url origin
git tag -a "v$VERSION" -m "Wavelet $VERSION"
git push --atomic origin main "v$VERSION"
gh release create "v$VERSION" --verify-tag --prerelease --title "Wavelet $VERSION" --generate-notes \
  "$BUNDLE/Wavelet-$VERSION.zip" "$BUNDLE/wavelet-$VERSION.tgz" \
  "$BUNDLE/manifest.json" "$BUNDLE/SHA256SUMS"
```

If the upload fails after the push, check `gh release view "v$VERSION"` before retrying. Keep the existing tag.

## Check the public install

```sh
PREFIX=$(mktemp -d)
npm install --global --prefix "$PREFIX" --ignore-scripts --no-fund --no-audit \
  "https://github.com/brain-fuel/wavelet/releases/download/v$VERSION/wavelet-$VERSION.tgz"
"$PREFIX/bin/wvl" --version
"$PREFIX/bin/wvl" run tests/grammar/arithmetic.rs.wvl
```

Expect the new version followed by `42`. GitHub hosts the npm tarball. Publishing to the npm registry is optional and requires publish access to the `@goforgedev` scope. To publish the tested archive under the beta channel, run `npm publish "$BUNDLE/wavelet-$VERSION.tgz" --access public --tag beta`.
