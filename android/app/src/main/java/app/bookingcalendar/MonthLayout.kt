package app.bookingcalendar

import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import kotlin.math.pow

/** 위젯에 필요한 최소 정보. 게스트 이름과 메모는 담지 않는다. */
data class Listing(val id: String, val name: String, val color: Int)
data class Stay(val listingId: String, val start: LocalDate, val end: LocalDate)

data class Bar(val stay: Stay, val lane: Int, val from: Float, val to: Float, val opens: Boolean, val closes: Boolean)
data class WeekLayout(val bars: List<Bar>, val lanes: Int)

/** ui/calendar.js 의 monthWeeks 와 같은 규칙 */
fun monthWeeks(month: YearMonth): List<List<LocalDate>> {
    val first = month.atDay(1)
    var day = first.minusDays((first.dayOfWeek.value % 7).toLong())
    return buildList {
        while (day <= month.atEndOfMonth()) {
            add(List(7) { day.plusDays(it.toLong()) })
            day = day.plusDays(7)
        }
    }
}

/** ui/calendar.js 의 weekBars 와 같은 규칙 */
fun weekBars(week: List<LocalDate>, stays: List<Stay>, listingIds: List<String>): WeekLayout {
    val bars = mutableListOf<Bar>()
    var base = 0
    for (id in listingIds) {
        val laneEnds = mutableListOf<Float>()
        stays.filter { it.listingId == id && it.start <= week[6] && it.end >= week[0] }
            .sortedWith(compareBy({ it.start }, { it.end }))
            .forEach { stay ->
                val start = ChronoUnit.DAYS.between(week[0], stay.start) + 0.5f
                val end = ChronoUnit.DAYS.between(week[0], stay.end) + 0.5f
                var lane = laneEnds.indexOfFirst { it <= start }
                if (lane < 0) {
                    lane = laneEnds.size
                    laneEnds.add(end)
                } else {
                    laneEnds[lane] = end
                }
                bars += Bar(stay, base + lane, maxOf(0f, start), minOf(7f, end), start >= 0, end <= 7)
            }
        base += laneEnds.size
    }
    return WeekLayout(bars, base)
}

private const val DARK_INK = 0xFF1F2A2C.toInt()

private fun luminance(color: Int): Double {
    fun channel(shift: Int): Double {
        val c = (color shr shift and 0xFF) / 255.0
        return if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    }
    return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
}

/** ui/calendar.js 의 inkFor 와 같은 규칙 */
fun inkFor(color: Int): Int {
    val l = luminance(color)
    return if ((l + 0.05) / (luminance(DARK_INK) + 0.05) >= 1.05 / (l + 0.05)) DARK_INK else 0xFFFFFFFF.toInt()
}
