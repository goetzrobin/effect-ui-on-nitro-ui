// A stand-in for JUnit, which could not be downloaded here: only the @Test
// annotation and a runner that calls each @Test method. The assertions are
// kotlin.test's own. In Android Studio the real JUnit is used instead.
package org.junit

@Retention(AnnotationRetention.RUNTIME)
@Target(AnnotationTarget.FUNCTION)
annotation class Test

object Runner {
  @JvmStatic
  fun main(args: Array<String>) {
    var failed = 0
    var passed = 0
    for (name in args) {
      val type = Class.forName(name)
      for (method in type.declaredMethods.filter { it.isAnnotationPresent(Test::class.java) }.sortedBy { it.name }) {
        val instance = type.getDeclaredConstructor().newInstance()
        try {
          method.invoke(instance)
          passed++
          println("PASS ${type.simpleName}.${method.name}")
        } catch (e: java.lang.reflect.InvocationTargetException) {
          failed++
          println("FAIL ${type.simpleName}.${method.name}: ${e.targetException}")
        }
      }
    }
    println("$passed passed, $failed failed")
    if (failed > 0) kotlin.system.exitProcess(1)
  }
}
