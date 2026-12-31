# Java Hegel runner

Use a JDK 22 or newer and Maven. The generated POM pins
[Hegel 0.14.7](https://central.sonatype.com/artifact/dev.hegel/hegel/0.14.7).
The Java frontend uses the foreign function and memory API to run the native
engine. Grant native access only to the runner with the resolved classpath.

From the Wavelet checkout, run the regression suite with
`tests/property/java/check.sh /absolute/path/to/wvl`. Optionally pass two more
absolute executable paths for a passing checker and one rejecting integers at
or above 7. To run a single property, generate the source and manifest with

```sh
mkdir -p target/hegel-java
wvl run --entry JavaHegel.main tools/property/java.rs.wvl > target/hegel-java/LawCheck.java
wvl run --entry JavaHegel.manifest tools/property/java.rs.wvl > target/hegel-java/pom.xml
cd target/hegel-java
mvn -q -B org.apache.maven.plugins:maven-dependency-plugin:3.8.1:build-classpath \
    -Dmdep.outputFile=classpath
javac -cp "$(cat classpath)" LawCheck.java
WVL_CHECK=/absolute/path/to/check.mjs WVL_COUNT=100 WVL_SEED=42 \
    java --enable-native-access=ALL-UNNAMED -cp ".:$(cat classpath)" LawCheck
```

The classpath syntax above assumes a POSIX shell. Hegel draws a signed 32-bit
integer and invokes the checker with its decimal value in `WVL_CASE`. Reserve
exit code 1 for a false property. Exit 0 accepts a sample, 2 discards it,
and any other status is a checker error. Handle exceptions in the checker
so that a crash cannot accidentally return 1.

The runner exits 0 for success, 1 for a reproducible counterexample, and
3 for a checker error, failed health check or unstable result. It defaults
to 100 valid cases and signed 64-bit seed 42. Stored examples are disabled.
