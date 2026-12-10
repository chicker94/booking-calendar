package app.bookingcalendar

import java.time.LocalDate
import java.time.YearMonth
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** ui/calendar.test.mjs 와 같은 사례로 웹과 위젯의 배치가 같은지 확인한다. */
class MonthLayoutTest {
    private fun stay(id: String, start: String, end: String) = Stay(id, LocalDate.parse(start), LocalDate.parse(end))
    private val december = monthWeeks(YearMonth.of(2026, 12))

    @Test fun weeksStartOnSundayAndCoverMonth() {
        assertEquals("2026-11-29", december.first().first().toString())
        assertEquals("2027-01-02", december.last().last().toString())
        assertEquals(4, monthWeeks(YearMonth.of(2026, 2)).size)
    }

    @Test fun turnoverSharesLaneAndOverlapDoesNot() {
        val turn = weekBars(december[1], listOf(stay("a", "2026-12-06", "2026-12-08"), stay("a", "2026-12-08", "2026-12-10")), listOf("a"))
        assertEquals(1, turn.lanes)
        assertEquals(turn.bars[0].to, turn.bars[1].from)
        val clash = weekBars(december[1], listOf(stay("a", "2026-12-06", "2026-12-09"), stay("a", "2026-12-08", "2026-12-10")), listOf("a"))
        assertEquals(2, clash.lanes)
    }

    @Test fun inkFollowsBarColor() {
        for (light in listOf(0xF4B59F, 0xA9C8EE, 0xFFFFFF, 0xFFD400)) assertEquals(0xFF1F2A2C.toInt(), inkFor(light))
        for (dark in listOf(0x1D4ED8, 0x000000, 0x7A1F3D)) assertEquals(0xFFFFFFFF.toInt(), inkFor(dark))
    }

    @Test fun stayContinuesAcrossWeeks() {
        val list = listOf(stay("a", "2026-12-11", "2026-12-15"))
        val one = weekBars(december[1], list, listOf("a")).bars.single()
        val two = weekBars(december[2], list, listOf("a")).bars.single()
        assertEquals(listOf(5.5f, 7f), listOf(one.from, one.to))
        assertTrue(one.opens && !one.closes)
        assertEquals(listOf(0f, 2.5f), listOf(two.from, two.to))
        assertTrue(!two.opens && two.closes)
    }
}
