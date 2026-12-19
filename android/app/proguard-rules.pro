-keepattributes *Annotation*,Signature
-keep @kotlinx.serialization.Serializable class * { *; }
-keep class **$$serializer { *; }
-keepclassmembers class * {
    @kotlinx.serialization.Serializable static ** Companion;
}
-keep class kotlinx.serialization.** { *; }
-dontwarn org.apache.commons.compress.**
-keep class com.k2fsa.sherpa.onnx.** { *; }
-dontwarn com.k2fsa.sherpa.onnx.**
