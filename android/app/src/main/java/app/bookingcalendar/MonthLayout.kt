package app.bookingcalendar

import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit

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
