package me.bilt.scout.translation

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.WindowManager
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.tasks.Task
import com.google.mlkit.common.MlKitException
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScoutTranslationModule : Module() {
  private enum class Operation(val code: String, val message: String) {
    CHECK("MODEL_STATUS", "Could not check the Persian language pack. Try checking again."),
    DOWNLOAD("MODEL_DOWNLOAD", "Could not download the offline Persian pack from Google ML Kit. Online translation is still available automatically."),
    TRANSLATE("TRANSLATE_FAILED", "Could not translate this story offline. Try Auto or Online mode, or reinstall the Persian pack in Library.")
  }

  private class OperationError(val code: String, message: String) : Exception(message)
  private class Job(val operation: Operation, val promise: Promise)

  // ML Kit starts, task completions and teardown all share one executor.
  private val main = Handler(Looper.getMainLooper())
  private var job: Job? = null
  private var destroyed = false
  private var client: Translator? = null

  private fun translator(): Translator = client ?: Translation.getClient(
    TranslatorOptions.Builder().setSourceLanguage(TranslateLanguage.ENGLISH)
      .setTargetLanguage(TranslateLanguage.PERSIAN).build()
  ).also { client = it }

  private fun closeTranslator() {
    val current = client
    client = null
    current?.close()
  }

  private fun installed(manager: RemoteModelManager): Task<Set<TranslateRemoteModel>> =
    manager.getDownloadedModels(TranslateRemoteModel::class.java)

  private fun hasPersian(models: Set<TranslateRemoteModel>): Boolean =
    models.any { it.language == TranslateLanguage.PERSIAN }

  private fun hasInternet(context: Context): Boolean {
    val network = context.getSystemService(ConnectivityManager::class.java) ?: return false
    val caps = network.getNetworkCapabilities(network.activeNetwork) ?: return false
    // Use NET_CAPABILITY_INTERNET rather than NET_CAPABILITY_VALIDATED so VPNs and
    // networks that block Google's captive-portal probe are not falsely marked offline.
    return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
  }

  private fun checkPlayServices(context: Context) {
    val status = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
    if (status != ConnectionResult.SUCCESS) {
      throw OperationError(
        "PLAY_SERVICES_UNAVAILABLE",
        "Google Play Services is unavailable or outdated on this device (code $status). Update Play Services for offline packs, or use Auto / Online translation."
      )
    }
  }

  private fun describeMlKitError(error: MlKitException, fallback: String): Pair<String, String> =
    when (error.errorCode) {
      MlKitException.NOT_ENOUGH_SPACE ->
        "NO_SPACE" to "Not enough free storage on this device for the offline Persian pack (~35 MB needed)."
      MlKitException.UNAVAILABLE ->
        "MLKIT_UNAVAILABLE" to "Google ML Kit model server could not be reached. Check your connection or VPN, or use Auto / Online translation."
      MlKitException.DEADLINE_EXCEEDED ->
        "MLKIT_TIMEOUT" to "The offline Persian pack download timed out. Try again on a faster connection, or use Auto / Online translation."
      17 ->
        "MLKIT_NETWORK" to "Network error while downloading the offline Persian pack from Google. Try with VPN or use Auto / Online translation."
      else ->
        "MLKIT_${error.errorCode}" to "$fallback (ML Kit code ${error.errorCode})."
    }

  private fun fail(current: Job, error: Exception) {
    if (job !== current) return
    job = null
    if (error is OperationError) {
      current.promise.reject(error.code, error.message ?: current.operation.message, null)
    } else {
      Log.e("ScoutTranslation", "${current.operation.code} in ML Kit", error)
      if (error is MlKitException) {
        val (code, detail) = describeMlKitError(error, current.operation.message)
        current.promise.reject(code, detail, null)
      } else {
        val detail = error.localizedMessage?.takeIf { it.isNotBlank() }
        val msg = if (detail != null) "${current.operation.message} ($detail)" else current.operation.message
        current.promise.reject(current.operation.code, msg, null)
      }
    }
  }

  private fun resolve(current: Job, result: Any) {
    if (job !== current) return
    job = null
    current.promise.resolve(result)
  }

  private fun start(operation: Operation, promise: Promise, run: (Job, Context) -> Unit) {
    main.post {
      if (destroyed) {
        promise.reject("MODULE_CLOSED", "Offline translation has closed. Reopen the app and try again.", null)
      } else if (job != null) {
        promise.reject("MODEL_BUSY", "Wait for the current language pack operation or translation to finish.", null)
      } else {
        val current = Job(operation, promise)
        job = current
        try {
          val context = appContext.reactContext?.applicationContext
            ?: throw OperationError("MODULE_NOT_READY", "Offline translation is starting. Try again in a moment.")
          run(current, context)
        } catch (error: Exception) { fail(current, error) }
      }
    }
  }

  private fun <T> await(current: Job, task: Task<T>, success: (Task<T>) -> Unit) {
    task.addOnCompleteListener { completed ->
      if (job === current) {
        try {
          if (completed.isCanceled) throw OperationError("CANCELLED", "Offline translation was interrupted. Try again.")
          if (!completed.isSuccessful) throw (completed.exception ?: IllegalStateException("ML Kit task failed"))
          success(completed)
        } catch (error: Exception) { fail(current, error) }
      }
    }
  }

  private fun changeModel(current: Job, context: Context, repair: Boolean) {
    checkPlayServices(context)
    val manager = RemoteModelManager.getInstance()
    await(current, installed(manager)) { result ->
      val ready = hasPersian(result.result)
      if (ready && !repair) {
        resolve(current, true)
      } else {
        if (!hasInternet(context)) {
          throw OperationError("OFFLINE", "Connect to the internet to download or repair the offline Persian pack.")
        }

        val conditions = DownloadConditions.Builder().build()
        val persianModel = TranslateRemoteModel.Builder(TranslateLanguage.PERSIAN).build()

        fun verifyInstalled() {
          await(current, installed(manager)) { status ->
            if (!hasPersian(status.result)) {
              throw OperationError("MODEL_MISSING", "The Persian language pack did not finish installing. Try again or use Auto / Online mode.")
            }
            resolve(current, true)
          }
        }

        fun download() {
          // Download via translator first; if that fails, retry directly via RemoteModelManager.
          translator().downloadModelIfNeeded(conditions).addOnCompleteListener { firstAttempt ->
            if (job !== current) return@addOnCompleteListener
            if (firstAttempt.isSuccessful) {
              verifyInstalled()
            } else {
              Log.w("ScoutTranslation", "downloadModelIfNeeded failed, retrying RemoteModelManager.download", firstAttempt.exception)
              await(current, manager.download(persianModel, conditions)) {
                verifyInstalled()
              }
            }
          }
        }

        if (ready) {
          closeTranslator()
          await(current, manager.deleteDownloadedModel(persianModel)) { download() }
        } else {
          download()
        }
      }
    }
  }

  private fun translateParts(current: Job, parts: List<String>) {
    await(current, installed(RemoteModelManager.getInstance())) { status ->
      if (!hasPersian(status.result)) {
        throw OperationError("MODEL_MISSING", "Offline Persian pack is not installed yet.")
      }
      val translator = translator()
      val output = ArrayList<String>(parts.size)
      fun next() {
        val index = output.size
        if (index == parts.size) {
          resolve(current, output)
        } else {
          await(current, translator.translate(parts[index])) { result ->
            val translated = result.result
            if (translated.isNullOrBlank()) throw IllegalStateException("ML Kit returned empty text")
            output.add(translated)
            next()
          }
        }
      }
      next()
    }
  }

  override fun definition() = ModuleDefinition {
    Name("ScoutTranslation")
    AsyncFunction("isReady") { promise: Promise ->
      start(Operation.CHECK, promise) { current, _ ->
        await(current, installed(RemoteModelManager.getInstance())) { status ->
          resolve(current, hasPersian(status.result))
        }
      }
    }
    AsyncFunction("download") { repair: Boolean, promise: Promise ->
      start(Operation.DOWNLOAD, promise) { current, context -> changeModel(current, context, repair) }
    }
    AsyncFunction("translateParts") { parts: List<String>, promise: Promise ->
      start(Operation.TRANSLATE, promise) { current, _ -> translateParts(current, parts) }
    }
    AsyncFunction("setImmersiveMode") { enabled: Boolean, promise: Promise ->
      main.post {
        try {
          val activity = appContext.currentActivity
          val window = activity?.window
          if (window != null) {
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            if (enabled) {
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                window.attributes = window.attributes.apply {
                  layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
              }
              controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
              controller.hide(WindowInsetsCompat.Type.systemBars())
            } else {
              controller.show(WindowInsetsCompat.Type.systemBars())
            }
          }
          promise.resolve(true)
        } catch (error: Exception) {
          Log.w("ScoutTranslation", "Could not update Android immersive mode", error)
          promise.resolve(false)
        }
      }
    }
    OnDestroy {
      main.post {
        destroyed = true
        job?.let { fail(it, OperationError("MODULE_CLOSED", "Offline translation has closed. Try again.")) }
        try { closeTranslator() } catch (error: Exception) {
          Log.e("ScoutTranslation", "Could not close the ML Kit translator", error)
        }
      }
    }
  }
}
