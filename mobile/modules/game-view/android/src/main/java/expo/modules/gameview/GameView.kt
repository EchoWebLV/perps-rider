package expo.modules.gameview

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject
import java.io.FileNotFoundException

/** The game page in a WebView. https://appassets.androidplatform.net/<path> (the host Android
 *  keeps for apps' own files) is answered from the APK's assets/game/<path>; every other URL
 *  goes to the network as usual. Not https://localhost, as Capacitor had it: Solana's public
 *  RPC refuses that origin (HTTP and websocket), and takes this one.
 *
 *  The page talks to the app through window.PaperWheelsNative.postMessage(json), which
 *  Android puts only into frames from that origin: the app signs with the game key on
 *  the page's word, so no other page or iframe may reach it. The WebView never leaves the
 *  game either; a link to anywhere else opens in the phone's browser. */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class GameView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onMessage by EventDispatcher()
  private val onLoad by EventDispatcher()
  private val onCrash by EventDispatcher()

  private var web: WebView? = null
  private var src: String? = null

  init {
    if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
      WebView.setWebContentsDebuggingEnabled(true)
    }
    setBackgroundColor(PAPER)
    build()
  }

  private fun build() {
    val w = WebView(context)
    w.layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    w.setBackgroundColor(PAPER)
    w.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      mediaPlaybackRequiresUserGesture = false
      allowFileAccess = false
      allowContentAccess = false
      userAgentString = "$userAgentString PaperWheelsNative/1"
    }
    if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      WebViewCompat.addWebMessageListener(w, "PaperWheelsNative", setOf(ORIGIN)) { _, message, origin, isMainFrame, _ ->
        // on the UI thread; only the game's own page, never an iframe inside it
        val data = message.data
        if (isMainFrame && origin.toString().trimEnd('/') == ORIGIN && data != null) onMessage(mapOf("data" to data))
      }
    } else {
      Log.w(TAG, "this WebView has no WEB_MESSAGE_LISTENER: the game runs without the app")
    }
    w.webViewClient = Client()
    w.webChromeClient = object : WebChromeClient() {
      override fun onConsoleMessage(m: ConsoleMessage): Boolean {
        Log.d(TAG, "${m.messageLevel()} ${m.message()} (${m.sourceId()}:${m.lineNumber()})")
        return true
      }
    }
    addView(w)
    web = w
  }

  fun open(url: String) {
    if (url == src) return
    src = url
    web?.loadUrl(url)
  }

  /** Hands `json` to the page's window.__pwNative.receive (a no-op before the page set it,
   *  and while anything but the game is showing). */
  fun post(json: String) {
    val w = web ?: return
    val js = "window.__pwNative&&window.__pwNative.receive(${JSONObject.quote(json)})"
    w.post { if (isGame(w.url)) w.evaluateJavascript(js, null) }
  }

  private inner class Client : WebViewClient() {
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
      val url = request.url
      if (url.scheme != "https" || url.host != HOST) return null
      return asset(url.path ?: "/")
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      if (isGame(request.url.toString())) return false
      val scheme = request.url.scheme
      if (scheme == "https" || scheme == "http" || scheme == "mailto") {
        try {
          context.startActivity(Intent(Intent.ACTION_VIEW, request.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
          Log.w(TAG, "nothing opens ${request.url}")
        }
      }
      return true
    }

    override fun onPageFinished(view: WebView, url: String) {
      onLoad(mapOf("url" to url))
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      // the page's process died (out of memory, or a crash): drop this WebView and open the
      // page again in a new one, so the app itself keeps running
      Log.w(TAG, "render process gone, didCrash=${detail.didCrash()}")
      removeView(view)
      view.destroy()
      web = null
      val last = src
      src = null
      build()
      if (last != null) open(last)
      onCrash(mapOf("didCrash" to detail.didCrash()))
      return true
    }
  }

  private fun isGame(url: String?) = url != null && (url == ORIGIN || url.startsWith("$ORIGIN/"))

  private fun asset(rawPath: String): WebResourceResponse {
    var path = rawPath.trimStart('/')
    if (path.isEmpty() || path.endsWith("/")) path += "index.html"
    val headers = mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-cache")
    return try {
      val stream = context.assets.open("game/$path")
      WebResourceResponse(mime(path), null, 200, "OK", headers, stream)
    } catch (e: FileNotFoundException) {
      WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, "not found".byteInputStream())
    }
  }

  private fun mime(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
    "html" -> "text/html"
    "js", "mjs" -> "text/javascript"
    "css" -> "text/css"
    "json", "webmanifest" -> "application/json"
    "wasm" -> "application/wasm"
    "png" -> "image/png"
    "jpg", "jpeg" -> "image/jpeg"
    "webp" -> "image/webp"
    "svg" -> "image/svg+xml"
    "glb" -> "model/gltf-binary"
    "gltf" -> "model/gltf+json"
    "ktx2" -> "image/ktx2"
    "woff2" -> "font/woff2"
    "woff" -> "font/woff"
    "ttf" -> "font/ttf"
    "mp3" -> "audio/mpeg"
    "ogg" -> "audio/ogg"
    "wav" -> "audio/wav"
    "m4a" -> "audio/mp4"
    "mp4" -> "video/mp4"
    else -> "application/octet-stream"
  }

  companion object {
    private const val TAG = "PaperWheelsGame"
    private const val HOST = "appassets.androidplatform.net"
    private const val ORIGIN = "https://appassets.androidplatform.net"
    private val PAPER = Color.parseColor("#EDE5D0")
  }
}
