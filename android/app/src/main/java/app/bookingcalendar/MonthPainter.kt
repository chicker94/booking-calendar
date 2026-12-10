package app.bookingcalendar

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import android.text.TextPaint
import android.text.TextUtils
import java.time.LocalDate
import java.time.YearMonth

/** 여러 날에 걸친 막대를 그릴 수 있도록 달력을 그림 한 장으로 만든다. */
class MonthPainter(private val dark: Boolean, private val dp: Float) {
    private val text = if (dark) 0xFFE8EDED.toInt() else 0xFF1A2224.toInt()
    private val muted = if (dark) 0xFF9DABAD.toInt() else 0xFF5D6A6D.toInt()
    private val line = if (dark) 0xFF313A3C.toInt() else 0xFFDFE3E3.toInt()
    private val accent = if (dark) 0xFF8FD0D4.toInt() else 0xFF14595F.toInt()
    private val onAccent = if (dark) 0xFF0D2B2D.toInt() else 0xFFFFFFFF.toInt()
    private val sunday = if (dark) 0xFFFF9B92.toInt() else 0xFFB3261E.toInt()
    private val saturday = if (dark) 0xFF93BDF2.toInt() else 0xFF245FA8.toInt()

    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val label = TextPaint(Paint.ANTI_ALIAS_FLAG)

    private fun dayColor(column: Int) = when (column) {
        0 -> sunday
        6 -> saturday
        else -> text
    }

    private fun Canvas.centered(value: String, x: Float, centerY: Float) {
        label.textAlign = Paint.Align.CENTER
        drawText(value, x, centerY - (label.ascent() + label.descent()) / 2, label)
    }

    fun paint(width: Int, height: Int, month: YearMonth, today: LocalDate, data: WidgetData?): Bitmap {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val listings = data?.listings.orEmpty()
        val weekdayHeight = 18 * dp
        val legendHeight = if (listings.isEmpty()) 0f else 20 * dp
        val column = width / 7f
        val weeks = monthWeeks(month)
        val row = (height - weekdayHeight - legendHeight) / weeks.size

        label.textSize = 11 * dp
        label.typeface = Typeface.DEFAULT
        "일월화수목금토".forEachIndexed { i, name ->
            label.color = if (i == 0 || i == 6) dayColor(i) else muted
            canvas.centered(name.toString(), column * (i + 0.5f), weekdayHeight / 2)
        }

        weeks.forEachIndexed { index, week ->
            val top = weekdayHeight + row * index
            fill.color = line
            canvas.drawRect(0f, top, width.toFloat(), top + maxOf(1f, dp / 2), fill)
            paintDays(canvas, week, month, today, top, column)
            paintBars(canvas, weekBars(week, data?.stays.orEmpty(), listings.map { it.id }), listings, top + 20 * dp, row - 22 * dp, column)
        }
        paintLegend(canvas, listings, height - legendHeight / 2, width.toFloat())
        return bitmap
    }

    private fun paintDays(canvas: Canvas, week: List<LocalDate>, month: YearMonth, today: LocalDate, top: Float, column: Float) {
        label.textSize = 12 * dp
        week.forEachIndexed { i, day ->
            val x = column * (i + 0.5f)
            val y = top + 11 * dp
            val isToday = day == today
            if (isToday) {
                fill.color = accent
                canvas.drawCircle(x, y, 9 * dp, fill)
            }
            label.typeface = if (isToday) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            label.color = if (isToday) onAccent else dayColor(i)
            label.alpha = if (isToday || YearMonth.from(day) == month) 255 else 90
            canvas.centered(day.dayOfMonth.toString(), x, y)
        }
        label.alpha = 255
    }

    private fun paintBars(canvas: Canvas, layout: WeekLayout, listings: List<Listing>, top: Float, space: Float, column: Float) {
        if (layout.lanes == 0 || space <= 0) return
        val lane = minOf(15 * dp, space / layout.lanes)
        val thickness = lane - minOf(2 * dp, lane * 0.2f)
        val radius = thickness / 2
        label.textSize = minOf(10 * dp, thickness * 0.78f)
        label.typeface = Typeface.DEFAULT
        label.textAlign = Paint.Align.LEFT
        for (bar in layout.bars) {
            val listing = listings.first { it.id == bar.stay.listingId }
            val left = bar.from * column + if (bar.opens) dp / 2 else 0f
            val right = bar.to * column - if (bar.closes) dp / 2 else 0f
            val y = top + lane * bar.lane
            val l = if (bar.opens) radius else 0f
            val r = if (bar.closes) radius else 0f
            fill.color = listing.color
            canvas.drawPath(
                Path().apply {
                    addRoundRect(left, y, right, y + thickness, floatArrayOf(l, l, r, r, r, r, l, l), Path.Direction.CW)
                },
                fill,
            )
            if (label.textSize >= 7 * dp) {
                val pad = 4 * dp
                val name = TextUtils.ellipsize(listing.name, label, right - left - 2 * pad, TextUtils.TruncateAt.END).toString()
                label.color = BAR_TEXT
                if (name.length > 1) {
                    canvas.drawText(name, left + pad, y + thickness / 2 - (label.ascent() + label.descent()) / 2, label)
                }
            }
        }
    }

    private fun paintLegend(canvas: Canvas, listings: List<Listing>, centerY: Float, width: Float) {
        if (listings.isEmpty()) return
        label.textSize = 11 * dp
        label.typeface = Typeface.DEFAULT
        label.textAlign = Paint.Align.LEFT
        label.color = text
        val slot = width / listings.size
        var x = 4 * dp
        for (listing in listings) {
            val name = TextUtils.ellipsize(listing.name, label, slot - 22 * dp, TextUtils.TruncateAt.END).toString()
            fill.color = listing.color
            canvas.drawCircle(x + 4 * dp, centerY, 4 * dp, fill)
            canvas.drawText(name, x + 12 * dp, centerY - (label.ascent() + label.descent()) / 2, label)
            x += 12 * dp + label.measureText(name) + 10 * dp
        }
    }

    private companion object {
        /** 연한 숙소 색상 위에서 잘 읽히는 짙은 글자색. 밝은 화면과 어두운 화면에서 같다. */
        const val BAR_TEXT = 0xFF1F2A2C.toInt()
    }
}
