package app.bookingcalendar

import android.app.UiModeManager
import android.content.Context
import android.content.res.ColorStateList
import android.widget.RemoteViews

/** 사용자가 고른 화면 테마. 기본은 라이트다. */
enum class Theme(val id: String, private val nightMode: Int) {
    LIGHT("light", UiModeManager.MODE_NIGHT_NO),
    DARK("dark", UiModeManager.MODE_NIGHT_YES),
    SYSTEM("system", UiModeManager.MODE_NIGHT_AUTO);

    /** 앱 창, 시작 화면, 날짜 선택 창 등에 적용한다. 시스템이 기억하므로 다음 실행 때도 유지된다. */
    fun applyTo(context: Context) {
        context.getSystemService(UiModeManager::class.java).setApplicationNightMode(nightMode)
    }

    /** 휴대폰이 밝은 모드일 때와 어두운 모드일 때 위젯을 각각 어둡게 그릴지 */
    val darkByDay get() = this == DARK
    val darkByNight get() = this != LIGHT

    companion object {
        private fun prefs(context: Context) = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

        fun of(id: String?): Theme = entries.firstOrNull { it.id == id } ?: LIGHT

        fun load(context: Context): Theme = of(prefs(context).getString("theme", null))

        /** 바뀌었으면 true */
        fun save(context: Context, theme: Theme): Boolean {
            if (load(context) == theme) return false
            prefs(context).edit().putString("theme", theme.id).apply()
            return true
        }
    }
}

/** 그림과 글자가 함께 쓰는 색 */
class Palette(dark: Boolean) {
    val surface = if (dark) 0xFF1B2223.toInt() else 0xFFFFFFFF.toInt()
    val text = if (dark) 0xFFE8EDED.toInt() else 0xFF1A2224.toInt()
    val muted = if (dark) 0xFF9DABAD.toInt() else 0xFF5D6A6D.toInt()
    val line = if (dark) 0xFF313A3C.toInt() else 0xFFDFE3E3.toInt()
    val accent = if (dark) 0xFF8FD0D4.toInt() else 0xFF14595F.toInt()
    val onAccent = if (dark) 0xFF0D2B2D.toInt() else 0xFFFFFFFF.toInt()
    val sunday = if (dark) 0xFFFF9B92.toInt() else 0xFFB3261E.toInt()
    val saturday = if (dark) 0xFF93BDF2.toInt() else 0xFF245FA8.toInt()
}

/** 위젯의 배경, 글자, 버튼 색을 테마에 맞춘다. */
fun RemoteViews.paintChrome(theme: Theme) {
    val day = Palette(theme.darkByDay)
    val night = Palette(theme.darkByNight)
    setColorStateList(
        android.R.id.background, "setBackgroundTintList",
        ColorStateList.valueOf(day.surface), ColorStateList.valueOf(night.surface),
    )
    setColorInt(R.id.title, "setTextColor", day.text, night.text)
    setColorInt(R.id.status, "setTextColor", day.muted, night.muted)
    for (button in listOf(R.id.previous, R.id.next, R.id.refresh)) setColorInt(button, "setColorFilter", day.text, night.text)
}
