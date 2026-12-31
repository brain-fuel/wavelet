#!/usr/bin/env bash
# Refresh the seed's directory filter and help. Rebuild the parsers from source.
set -euo pipefail
seed=$(command -v "${1:?pass a beta.7 seed}")
out=${2:?pass an unused output path}
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$stage/disabled"
"$seed" rebuild stdlib/lawspec/sampling.rs.wvl -o "$stage/first"
awk '
  /^  return item.isFile/ && /py\|rs\|ml\|logo\|ex\|lisp\)/ {
    sub(/ex\|lisp\)/,"ex|lisp|law)")
    count++
  }
  /all six (syntax )?views/ {sub(/all six /,"all seven ")}
  /Go also supports Text and typed Go imports/ {
    sub(/Int, Bool and Unit[.] Go also supports Text and typed Go imports/, "Int, Bool, Unit and internal Char values. JS, TS, Go, BEAM, JVM and CLR also support Text and Char entry results. Go accepts typed Go imports")
    help++
  }
  /:M.*WaveletKit.targetCommand.*opts,src/ {
    q=sprintf("%c",39)
    print "      :verb===" q "build" q "&&target===" q "js" q
    print "      ?M[" q "WaveletKit.artifactCommand" q "](opts,src,path.join(libraryPath()," q "lawspec" q ")+path.sep)"
    artifact++
  }
  /^function specTransport\(args\)/ {
    print "function formatModels(paths){"
    print "  const path=require(\"node:path\");"
    print "  const inputs=paths.filter(f=>!path.resolve(f).split(path.sep).includes(\"node_modules\"));"
    print "  for(const f of inputs)if(!fs.lstatSync(f).isFile())throw Error(\"expected regular LawSpec input: \"+f);"
    print "  if(inputs.length&&formatTransport([\"--\",...inputs],true,true)!==0)"
    print "    throw Error(\"formatting failed before LawSpec command\");"
    print "}"
    auto++
  }
  /const isSource=p=>spec\?/ {
    print "  const isSource=p=>spec?p.endsWith(\".lawspec\")||(automatic&&M[\"Formatter.wavelet\"](p)):M[\"Formatter.wavelet\"](p);"
    kind++
    next
  }
  /const items=git.*--no-renames/ {
    sub(/,.[*].wvl.\).split/,",spec?\"*.lawspec\":\"*.wvl\").split")
    staged++
  }
  /const raw=verb===.*Buffer.alloc/ {
    print "  if(!units)formatModels([file,...opts[10]]);"
    single++
  }
  /job=M.*LawCommand.loadUnits/ {
    print "    formatModels([...files,...opts[10]]);"
    sub(/decoder.decode\(raw\)/,"verb===\"graph\"?\"\":decoder.decode(fs.readFileSync(file))")
    multi++
  }
  /const texts=paths.map\(file=>/ {
    print "  formatModels(paths);"
    suite++
  }
  /if\(!entry\)return new TextDecoder/ {
    sub(/return new TextDecoder/, "return M[\"Formatter.logical\"](new TextDecoder")
    sub(/decode\(raw\);/, "decode(raw));")
    unary++
  }
  /const \[,out,error\]=spec.*LawFormat.pretty/ {
    q=sprintf("%c",39)
    print "      const view=spec?M[" q "LawCommand.sourceView" q "](meta.name):M[" q "Formatter.dialect" q "](meta.name);"
    print "      const [,out,error]=view?M[" q "Formatter.format" q "](input,view):M[" q "LawFormat.checkedFormat" q "](input);"
    fmt++
    next
  }
  /if\(spec&&!out\)throw/ {print "      if(spec&&!out&&!error)throw Error(" q "invalid or unsupported LawSpec unit" q ");";next}
  {print}
  END {if (count != 1 || help != 1 || fmt != 1 || artifact != 1 ||
      auto != 1 || single != 1 || multi != 1 || kind != 1 ||
      suite != 1 || unary != 1 || staged != 1) exit 1}
' "$stage/first" > "$stage/next"
chmod +x "$stage/next"
"$stage/next" run --entry HegelTransport.main tools/property/transport.rs.wvl > "$stage/host"
bash tools/property/inject.sh "$stage/next" "$stage/host" "$stage/hegel"
"$stage/hegel" rebuild -o "$stage/check"
cmp "$stage/hegel" "$stage/check"
(set -C; cat "$stage/hegel" > "$out")
chmod +x "$out"
