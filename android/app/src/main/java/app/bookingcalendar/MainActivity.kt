package app.bookingcalendar

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.res.Configuration
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.window.OnBackInvokedDispatcher
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import java.util.concurrent.Executors
import org.json.JSONObject

/** 앱에 내장된 달력 화면을 보여준다. 외부 페이지는 열지 않는다. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val worker = Executors.newSingleThreadExecutor()

    @SuppressLint("SetJavaScriptEnabled") // 실행되는 스크립트는 앱에 내장된 파일뿐이다.
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        Theme.load(this).applyTo(this)
        web = WebView(this)
        web.setBackgroundColor(getColor(R.color.background))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        web.webChromeClient = ConfirmClient()
        web.webViewClient = LockedClient()
        WebViewCompat.addWebMessageListener(web, "NativeHost", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            if (isMainFrame) message.data?.let { handle(JSONObject(it), reply) }
        }

        val frame = FrameLayout(this)
        frame.addView(web, MATCH_PARENT, MATCH_PARENT)
        frame.setOnApplyWindowInsetsListener { view: View, insets: WindowInsets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsets.CONSUMED
        }
        setContentView(frame)
        paintWindow(resources.configuration)

        onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) {
            if (web.canGoBack()) web.goBack() else finish()
        }
        web.loadUrl("$ORIGIN/ui/index.html")
    }

    /** 테마가 바뀌어도 화면을 다시 열지 않고 색만 바꾼다. 보던 달과 입력 중인 내용이 유지된다. */
    override fun onConfigurationChanged(config: Configuration) {
        super.onConfigurationChanged(config)
        paintWindow(config)
    }

    private fun paintWindow(config: Configuration) {
        val dark = config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val background = getColor(R.color.background)
        window.setBackgroundDrawable(ColorDrawable(background))
        web.setBackgroundColor(background)
        val lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(if (dark) 0 else lightBars, lightBars)
    }

    override fun onDestroy() {
        worker.shutdown()
        web.destroy()
        super.onDestroy()
    }

    /** 화면이 요청하는 일. 토큰은 내장 화면에만 전달된다. */
    private fun handle(request: JSONObject, reply: JavaScriptReplyProxy) {
        worker.execute {
            val answer = JSONObject().put("id", request.getInt("id"))
            try {
                val value: Any = when (request.getString("op")) {
                    "signedIn" -> Server.signedIn(this)
                    "token" -> Server.accessToken(this)
                    "login" -> {
                        Server.login(this, request.getString("email"), request.getString("password"))
                        true
                    }
                    "logout" -> {
                        Server.logout(this)
                        WidgetData.clear(this)
                        CalendarWidget.redraw(this)
                        true
                    }
                    "changed" -> {
                        CalendarWidget.onDataChanged(this)
                        true
                    }
                    "theme" -> {
                        val theme = Theme.of(request.getString("theme"))
                        if (Theme.save(this, theme)) {
                            theme.applyTo(this)
                            CalendarWidget.redraw(this)
                        }
                        true
                    }
                    else -> error("unknown")
                }
                answer.put("ok", true).put("value", value)
            } catch (e: Exception) {
                val reason = when (e) {
                    is BadCredentialsException -> "credentials"
                    is SignedOutException -> "signed-out"
                    else -> "network"
                }
                answer.put("ok", false).put("value", reason)
            }
            runOnUiThread { if (!isDestroyed) reply.postMessage(answer.toString()) }
        }
    }

    /** 삭제 확인 창에 내부 주소 대신 질문만 보여준다. */
    private inner class ConfirmClient : WebChromeClient() {
        override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult): Boolean {
            AlertDialog.Builder(this@MainActivity)
                .setMessage(message)
                .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
                .setOnCancelListener { result.cancel() }
                .show()
            return true
        }
    }

    private inner class LockedClient : WebViewClient() {
        private val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this@MainActivity))
            .build()
        private val server = Uri.parse(BuildConfig.SUPABASE_URL)

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

        /** 메모리 부족 등으로 화면 엔진이 꺼지면 앱이 죽는 대신 화면을 다시 연다. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate()
            return true
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (url.scheme == server.scheme && url.authority == server.authority) return null
            return assets.shouldInterceptRequest(url) ?: WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), null)
        }
    }

    private companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
    }
}
