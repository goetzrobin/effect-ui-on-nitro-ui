#!/bin/sh
# Runs the Kotlin tests on a plain JVM, and type-checks HybridNoteIndex.kt
# against Nitro's own Kotlin sources. No Android SDK is needed.
#
#   KOTLIN_HOME  an unzipped kotlin-compiler release from GitHub (it bundles
#                kotlinx-coroutines-core-jvm.jar and kotlin-test.jar)
#   NITRO_CORE   an unpacked nitro-core package, for example
#                node_modules/nitro-core (default)
set -e
here=$(cd "$(dirname "$0")" && pwd)
package=$(cd "$here/../.." && pwd)
lib="$KOTLIN_HOME/lib"
core="${NITRO_CORE:-$package/node_modules/nitro-core}/native/android/src/main/java/com/margelo/nitro/core"
out=$(mktemp -d)
trap 'find "$out" -delete' EXIT
main="$package/android/src/main/java/com/margelo/nitro/noteindex"

echo "1. Type-check the module against Nitro's Kotlin and the generated bindings"
# AnyJSON and ArrayBuffer need kotlinx.serialization and android.hardware, which the module does not use.
"$KOTLIN_HOME/bin/kotlinc" -cp "$lib/kotlinx-coroutines-core-jvm.jar" -d "$out/check" \
  "$here"/AndroidxStandIn.kt "$here"/ProguardStandIn.kt "$here"/FbjniStandIn.kt "$here"/DalvikStandIn.kt "$here"/AndroidOsStandIn.kt \
  $(find "$core" -name '*.kt' | grep -v -e Serialization -e ArrayBuffer -e AnyJSON) \
  $(find "$package/nitrogen/generated/android/kotlin" -name '*.kt') \
  "$main"/*.kt

echo "2. Run the engine and pipeline tests"
"$KOTLIN_HOME/bin/kotlinc" -cp "$lib/kotlinx-coroutines-core-jvm.jar:$lib/kotlin-test.jar" -d "$out/tests" \
  "$here/JUnitStandIn.kt" "$main/NoteSearchEngine.kt" "$main/NoteSearchPipeline.kt" \
  "$package"/android/src/test/java/com/margelo/nitro/noteindex/*.kt
cd "$package"
java -cp "$out/tests:$lib/kotlinx-coroutines-core-jvm.jar:$lib/kotlin-test.jar:$lib/kotlin-stdlib.jar" org.junit.Runner \
  com.margelo.nitro.noteindex.NoteSearchEngineTest com.margelo.nitro.noteindex.NoteSearchPipelineTest
