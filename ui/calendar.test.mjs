import test from "node:test";
import assert from "node:assert/strict";
import { addMonths, barText, dayEntries, inkFor, monthWeeks, normalizeColor, toCsv, weekBars } from "./calendar.js";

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

test("막대가 짧아지면 게스트 이름, 호, 글자 순으로 줄인다", () => {
  // 한 글자를 10px로 친다
  const text = (length, name = "201호", full = `${name} · 김민서`) =>
    barText({ name, full, length, padding: 4, em: 10, width: (t) => t.length * 10 });
  assert.deepEqual(text(200), { text: "201호 · 김민서", tight: false });
  assert.deepEqual(text(50), { text: "201호", tight: false });
  assert.deepEqual(text(34), { text: "201", tight: true });
  assert.deepEqual(text(20), { text: "", tight: false });
  assert.deepEqual(text(50, "연남 스튜디오"), { text: "연남 스튜디오", tight: false });
  assert.deepEqual(text(34, "연남 스튜디오"), { text: "", tight: false });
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
