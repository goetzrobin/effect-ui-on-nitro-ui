// Compile-only stand-ins for the Android and fbjni names that Nitro's Kotlin
// and the generated bindings use (this file and the other *StandIn.kt files
// except JUnitStandIn.kt). They let HybridNoteIndex.kt be type-checked on a
// plain JVM against Nitro's real Kotlin sources. They are never run.
@file:Suppress("unused")
package androidx.annotation
annotation class Keep
annotation class CallSuper
