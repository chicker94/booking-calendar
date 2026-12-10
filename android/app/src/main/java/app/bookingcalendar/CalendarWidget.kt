package app.bookingcalendar

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Bundle
import android.util.Log
import android.widget.RemoteViews
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors
import kotlin.math.sqrt

class CalendarWidget : AppWidgetProvider() {

    /** 시스템이 약 1시간마다 부른다. 이번 달로 돌아가고 새 내용을 받는다. */
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        months(context).edit().clear().apply()
        redraw(context)
        inBackground(context) { refresh(context, sync = false) }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = redraw(context)

    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)
        when (intent.action) {
            ACTION_PREVIOUS -> move(context, id, -1)
            ACTION_NEXT -> move(context, id, 1)
            ACTION_REFRESH -> {
                redraw(context, "확인 중…")
                inBackground(context) { refresh(context, sync = true) }
            }
            else -> super.onReceive(context, intent)
        }
    }

    private fun inBackground(context: Context, work: () -> Unit) {
        val pending = goAsync()
        worker.execute {
            try {
                work()
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val MONTHS_BACK = 2L
        private const val MONTHS_AHEAD = 12L
        private const val ACTION_PREVIOUS = "app.bookingcalendar.PREVIOUS"
        private const val ACTION_NEXT = "app.bookingcalendar.NEXT"
        private const val ACTION_REFRESH = "app.bookingcalendar.REFRESH"
        private val worker = Executors.newSingleThreadExecutor()

        private fun months(context: Context) = context.getSharedPreferences("widget-months", Context.MODE_PRIVATE)

        private fun monthOf(context: Context, id: Int): YearMonth =
            months(context).getString("$id", null)?.let(YearMonth::parse) ?: YearMonth.now(SEOUL)

        private fun move(context: Context, id: Int, by: Long) {
            val now = YearMonth.now(SEOUL)
            val month = monthOf(context, id).plusMonths(by).coerceIn(now.minusMonths(MONTHS_BACK), now.plusMonths(MONTHS_AHEAD))
            months(context).edit().putString("$id", month.toString()).apply()
            redraw(context)
        }

        private fun ids(context: Context): IntArray =
            AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, CalendarWidget::class.java))

        /** 앱에서 예약을 바꾼 뒤 위젯에 반영한다. */
        fun onDataChanged(context: Context) {
            if (ids(context).isNotEmpty()) worker.execute { refresh(context, sync = false) }
        }

        private fun refresh(context: Context, sync: Boolean) {
            if (ids(context).isEmpty()) return
            val problem = try {
                if (sync) runCatching { Server.sync(context) }.onFailure { if (it is SignedOutException) throw it }
                WidgetData.fetch(context)
                null
            } catch (_: SignedOutException) {
                WidgetData.clear(context)
                null
            } catch (e: Exception) {
                Log.w("CalendarWidget", "refresh failed: ${e.javaClass.simpleName}")
                "연결 안 됨"
            }
            redraw(context, problem)
        }

        fun redraw(context: Context, note: String? = null) {
            val manager = AppWidgetManager.getInstance(context)
            val data = WidgetData.load(context)
            for (id in ids(context)) manager.updateAppWidget(id, views(context, manager.getAppWidgetOptions(id), id, data, note))
        }

        private fun status(context: Context, data: WidgetData?, note: String?): String = when {
            !Server.signedIn(context) -> "눌러서 로그인하세요"
            note != null && data?.isStale != true -> note
            data == null -> "불러오는 중"
            data.isStale -> "⚠ 6시간 넘게 확인 못 함"
            data.checkedAt == null -> ""
            else -> "${data.checkedAt.atZone(SEOUL).format(DateTimeFormatter.ofPattern("HH:mm"))} 확인"
        }

        private fun views(context: Context, options: Bundle, id: Int, data: WidgetData?, note: String?): RemoteViews {
            val month = monthOf(context, id)
            val metrics = context.resources.displayMetrics
            // 세로 화면 기준 크기. 안쪽 여백(16dp)과 제목 줄(40dp)을 뺀다.
            val widthDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 320).coerceAtLeast(160) - 16
            val heightDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 360).coerceAtLeast(160) - 56
            // 밝은 그림과 어두운 그림 두 장이 시스템의 위젯 용량 제한을 넘지 않게 줄인다.
            val wanted = 2f * widthDp * heightDp * metrics.density * metrics.density
            val allowed = 1.2f * metrics.widthPixels * metrics.heightPixels
            val dp = metrics.density * minOf(1f, sqrt(allowed / wanted))
            val today = LocalDate.now(SEOUL)
            val theme = Theme.load(context)
            fun image(dark: Boolean) = Icon.createWithBitmap(
                MonthPainter(Palette(dark), dp).paint((widthDp * dp).toInt(), (heightDp * dp).toInt(), month, today, data),
            )

            return RemoteViews(context.packageName, R.layout.widget).apply {
                setTextViewText(R.id.title, "${month.year}년 ${month.monthValue}월")
                paintChrome(theme)
                setTextViewText(R.id.status, status(context, data, note))
                setIcon(R.id.month, "setImageIcon", image(theme.darkByDay), image(theme.darkByNight))
                setContentDescription(R.id.month, "${month.monthValue}월 예약 달력. 누르면 앱이 열립니다")
                setOnClickPendingIntent(R.id.previous, action(context, id, ACTION_PREVIOUS))
                setOnClickPendingIntent(R.id.next, action(context, id, ACTION_NEXT))
                setOnClickPendingIntent(R.id.refresh, action(context, id, ACTION_REFRESH))
                setOnClickPendingIntent(
                    android.R.id.background,
                    PendingIntent.getActivity(
                        context, 0,
                        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                    ),
                )
            }
        }

        private fun action(context: Context, id: Int, name: String): PendingIntent = PendingIntent.getBroadcast(
            context, id,
            Intent(context, CalendarWidget::class.java).setAction(name).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }
}
