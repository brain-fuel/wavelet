# LawSpec for Wavelet

Install with Node 26 or later. The package pins its Wavelet compiler. The CLI launcher delegates to the Wavelet implementation in that package.

```sh
npm install --save-dev @goforgedev/lawspec @goforgedev/wavelet
npx lawspec --version
npx lawspec project --list
npx lawspec project rules
npx lawspec project counter
npx lawspec project division
```

Use `lawspec check example.lawspec` to check a unit. Use `lawspec emit example.lawspec --view inventory` to list binding obligations, or `--view bindings` to generate a starting module. Supply the missing implementations before passing the module to `lawspec test example.lawspec --bindings bindings.rs.wvl`. The equivalent compiler command starts with `wvl spec`.

The project command runs this application's own Wavelet manifest. The older unscoped package has its own project format and commands. Use separate installation directories for projects that depend on different executables named lawspec. The supported language profile, evidence limits and examples are in the Wavelet package under source/docs/lawspec.md.
