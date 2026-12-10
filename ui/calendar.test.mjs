import test from "node:test";
import assert from "node:assert/strict";
import { addMonths, dayEntries, inkFor, monthWeeks, normalizeColor, placeNames, toCsv, weekBars } from "./calendar.js";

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

test("짧은 막대의 이름은 같은 줄의 빈 곳에 쓴다", () => {
  const weeks = monthWeeks("2026-12");
  const sides = (week, list, width = 28) => {
    const { bars } = weekBars(week, list, ["a"]);
    return placeNames(bars, { column: 52, padding: 4, gap: 3, least: 33, nameWidth: () => width }).map((p) => p.side);
  };
  const weekend = [r("a", "2026-12-12", "2026-12-13")];
  assert.deepEqual(sides(weeks[1], weekend), ["left"]);
  assert.deepEqual(sides(weeks[2], weekend), ["right"]);
  // 1박도 한 칸이면 안에 들어간다
  assert.deepEqual(sides(weeks[1], [r("a", "2026-12-08", "2026-12-09")]), ["in"]);
  // 바로 옆에 같은 숙소의 막대가 붙어 있으면 잘린 글자를 쓰지 않는다
  assert.deepEqual(sides(weeks[1], [r("a", "2026-12-09", "2026-12-12"), ...weekend]), ["in", null]);
  // 앞 막대의 이름이 차지한 자리에는 겹쳐 쓰지 않는다
  const pair = [r("a", "2026-12-10", "2026-12-11"), r("a", "2026-12-12", "2026-12-13")];
  assert.deepEqual(sides(weeks[1], pair, 46), ["right", null]);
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

test("색상 코드는 여러 형식을 받아 하나로 맞춘다", () => {
  assert.equal(normalizeColor(" F4B59F "), "#f4b59f");
  assert.equal(normalizeColor("#fa0"), "#ffaa00");
  for (const bad of ["", "#12345", "red", "#gggggg", "#f4b59f;"]) assert.equal(normalizeColor(bad), null);
});

test("글자색은 막대 색에 맞춰 바뀐다", () => {
  for (const light of ["#f4b59f", "#a9c8ee", "#ffffff", "#ffd400"]) assert.equal(inkFor(light), "#1f2a2c");
  for (const dark of ["#1d4ed8", "#000000", "#7a1f3d"]) assert.equal(inkFor(dark), "#ffffff");
});
