import test from "node:test";
import assert from "node:assert/strict";
import { addMonths, dayEntries, monthWeeks, toCsv, weekBars } from "./calendar.js";

const r = (listing_id, start_date, end_date) => ({ listing_id, start_date, end_date });

test("월 이동은 연도를 넘긴다", () => {
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2027-01", -1), "2026-12");
});

test("달력은 일요일부터 시작하고 그 달을 모두 담는다", () => {
  const w = monthWeeks("2026-12");
  assert.equal(w[0][0], "2026-11-29");
  assert.equal(w.at(-1)[6], "2027-01-02");
  assert.equal(monthWeeks("2026-02").length, 4);
});

test("같은 날 퇴실과 입실은 한 줄에, 겹치는 예약은 다른 줄에 놓인다", () => {
  const week = monthWeeks("2026-12")[1]; // 12/6 ~ 12/12
  const turn = weekBars(week, [r("a", "2026-12-06", "2026-12-08"), r("a", "2026-12-08", "2026-12-10")], ["a"]);
  assert.equal(turn.lanes, 1);
  assert.equal(turn.bars[0].to, turn.bars[1].from);
  const clash = weekBars(week, [r("a", "2026-12-06", "2026-12-09"), r("a", "2026-12-08", "2026-12-10")], ["a"]);
  assert.equal(clash.lanes, 2);
});

test("주를 넘는 예약은 양쪽 주에서 이어진다", () => {
  const weeks = monthWeeks("2026-12");
  const list = [r("a", "2026-12-11", "2026-12-15")];
  const [one] = weekBars(weeks[1], list, ["a"]).bars;
  const [two] = weekBars(weeks[2], list, ["a"]).bars;
  assert.deepEqual([one.from, one.to, one.opensHere, one.closesHere], [5.5, 7, true, false]);
  assert.deepEqual([two.from, two.to, two.opensHere, two.closesHere], [0, 2.5, false, true]);
});

test("숨긴 숙소는 줄을 차지하지 않는다", () => {
  const week = monthWeeks("2026-12")[1];
  const list = [r("a", "2026-12-06", "2026-12-08"), r("b", "2026-12-06", "2026-12-08")];
  assert.equal(weekBars(week, list, ["b"]).lanes, 1);
});

test("하루 목록은 체크아웃, 체크인, 숙박 순서다", () => {
  const list = [r("a", "2026-12-07", "2026-12-10"), r("b", "2026-12-08", "2026-12-09"), r("c", "2026-12-06", "2026-12-08")];
  assert.deepEqual(dayEntries("2026-12-08", list).map((e) => e.kind), ["out", "in", "stay"]);
});

test("CSV는 따옴표와 수식을 안전하게 바꾼다", () => {
  assert.equal(toCsv([['a"b', "=1+1"]]), '﻿"a""b","\'=1+1"');
});
