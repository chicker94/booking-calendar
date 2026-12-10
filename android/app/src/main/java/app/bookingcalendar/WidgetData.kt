package app.bookingcalendar

import android.content.Context
import android.graphics.Color
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

val SEOUL: ZoneId = ZoneId.of("Asia/Seoul")
private const val STALE_HOURS = 6L

/** 위젯이 마지막으로 받은 내용. 서버가 멈춰도 이 파일로 계속 보여준다. */
class WidgetData(private val json: JSONObject) {
    val listings: List<Listing> = json.getJSONArray("listings").objects().map {
        Listing(it.getString("id"), it.getString("name"), Color.parseColor(it.getString("color")))
    }
    val stays: List<Stay> = json.getJSONArray("stays").objects().map {
        Stay(it.getString("listing_id"), LocalDate.parse(it.getString("start_date")), LocalDate.parse(it.getString("end_date")))
    }

    /** 링크가 있는 숙소 가운데 가장 오래전에 확인한 시각. 한 번도 성공하지 못했으면 등록 시각 */
    val checkedAt: Instant? = json.getJSONArray("listings").objects()
        .filter { it.getBoolean("has_link") }
        .minOfOrNull { Instant.parse(normalize(if (it.isNull("last_success_at")) it.getString("created_at") else it.getString("last_success_at"))) }

    val isStale: Boolean
        get() {
            val limit = Instant.now().minusSeconds(STALE_HOURS * 3600)
            return Instant.ofEpochMilli(json.getLong("fetched_ms")) < limit || (checkedAt != null && checkedAt < limit)
        }

    companion object {
        private fun file(context: Context) = File(context.filesDir, "widget.json")

        // PostgREST는 "+00:00" 형식으로 준다.
        private fun normalize(time: String) = time.replace("+00:00", "Z")

        fun load(context: Context): WidgetData? =
            runCatching { WidgetData(JSONObject(file(context).readText())) }.getOrNull()

        fun fetch(context: Context) {
            val from = YearMonth.now(SEOUL).minusMonths(CalendarWidget.MONTHS_BACK).atDay(1)
            val listings = Server.rows(context, "listings?select=id,name,color,has_link,created_at,last_success_at&order=created_at")
            val stays = Server.rows(
                context,
                "reservations?select=listing_id,start_date,end_date&status=eq.active&source=neq.blocked" +
                    "&end_date=gte.$from&order=start_date&limit=1000",
            )
            val json = JSONObject().put("listings", listings).put("stays", stays).put("fetched_ms", System.currentTimeMillis())
            WidgetData(json) // 읽을 수 없는 내용이면 여기서 실패하고 기존 파일을 지킨다.
            val temp = File(context.filesDir, "widget.json.tmp")
            temp.writeText(json.toString())
            check(temp.renameTo(file(context)))
        }

        fun clear(context: Context) {
            file(context).delete()
        }
    }
}

private fun JSONArray.objects(): List<JSONObject> = List(length()) { getJSONObject(it) }
