import { addDays, addMonths, barText, dayEntries, daysBetween, inkFor, monthOf, monthWeeks, normalizeColor, toCsv, todayInSeoul, weekBars } from "./calendar.js";
import { PUBLISHABLE_KEY, SUPABASE_URL } from "./config.js";
import { host } from "./host.js";
import { scriptCode, scriptManifest } from "./yeogi-mail.js";

if (window.top !== window.self) throw new Error("다른 사이트 안에서는 열 수 없습니다");

const COLORS = [
  ["#f4b59f", "살구"], ["#a9c8ee", "하늘"], ["#a8d0b0", "세이지"], ["#c9b8ec", "라벤더"],
  ["#9ed6d0", "민트"], ["#efb0c1", "로즈"], ["#f0d48a", "버터"], ["#d6c3ad", "모래"],
];
const LISTING_FIELDS = "id, name, account_label, color, has_link, last_attempt_at, last_success_at, last_error, created_at, yeogi_room";
const RESERVATION_FIELDS = "id, listing_id, source, start_date, end_date, guest_name, memo";
const STALE_MS = 6 * 3_600_000;
const PAGE = 1000;
const CACHE = "calendar-cache-2";
const PREFS = "calendar-prefs";

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const read = (key, fallback) => {
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(key)) };
  } catch {
    return fallback;
  }
};

const today = () => todayInSeoul();
const prefs = read(PREFS, { hidden: [], showBlocked: false });
const state = {
  ...read(CACHE, { listings: [], reservations: [], mail: null }),
  month: monthOf(today()),
  selected: today(),
  from: addDays(`${monthOf(today())}-01`, -370),
  offline: false,
};

const savePrefs = () => localStorage.setItem(PREFS, JSON.stringify(prefs));
const listingOf = (id) => state.listings.find((l) => l.id === id);
const visibleListings = () => state.listings.filter((l) => !prefs.hidden.includes(l.id));
const visibleReservations = () => {
  const shown = new Set(visibleListings().map((l) => l.id));
  return state.reservations.filter((r) => shown.has(r.listing_id) && (prefs.showBlocked || r.source !== "blocked"));
};

/* ---------- 자료 불러오기 ---------- */

async function fetchAll() {
  const listings = await host.db.from("listings").select(LISTING_FIELDS).order("created_at");
  if (listings.error) throw listings.error;
  const reservations = [];
  // 취소된 예약은 서버에만 남기고 화면에는 가져오지 않는다.
  for (let at = 0;; at += PAGE) {
    const page = await host.db.from("reservations").select(RESERVATION_FIELDS)
      .eq("status", "active").gte("end_date", state.from).order("start_date").order("id").range(at, at + PAGE - 1);
    if (page.error) throw page.error;
    reservations.push(...page.data);
    if (page.data.length < PAGE) break;
  }
  const mail = await host.db.from("mail_links").select("created_at, last_seen_at, attention").maybeSingle();
  if (mail.error) throw mail.error;
  return { listings: listings.data, reservations, mail: mail.data };
}

async function load() {
  try {
    Object.assign(state, await fetchAll(), { offline: false });
    localStorage.setItem(CACHE, JSON.stringify({ listings: state.listings, reservations: state.reservations, mail: state.mail }));
  } catch (e) {
    console.error(e);
    if (!(await host.signedIn().catch(() => true))) return showLogin();
    state.offline = true;
  }
  render();
}

async function syncNow() {
  const button = $("sync");
  button.disabled = true;
  button.textContent = "확인 중…";
  try {
    const { error } = await host.db.functions.invoke("sync", { method: "POST" });
    if (error) console.error(error);
  } finally {
    await load();
    host.changed();
    button.disabled = false;
    button.textContent = "새로고침";
  }
}

/* ---------- 그리기 ---------- */

const dateLabel = (date, withYear = false) =>
  new Intl.DateTimeFormat("ko-KR", {
    timeZone: "UTC", month: "long", day: "numeric", weekday: "short", ...(withYear && { year: "numeric" }),
  }).format(new Date(`${date}T00:00:00Z`));

function ago(iso) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}시간 전`;
  return `${Math.floor(minutes / 1440)}일 전`;
}

function label(r) {
  const name = listingOf(r.listing_id)?.name ?? "";
  if (r.source === "blocked") return `${name} 예약 불가`;
  return r.guest_name ? `${name} · ${r.guest_name}` : name;
}

function renderNotice() {
  const linked = state.listings.filter((l) => l.has_link);
  const stale = linked.filter((l) => Date.now() - Date.parse(l.last_success_at ?? l.created_at) > STALE_MS);
  const mail = state.mail;
  let text = "";
  if (state.offline) {
    text = "서버에 연결하지 못해 마지막으로 받은 내용을 보여주고 있습니다. 계속되면 Supabase 프로젝트가 중지됐는지 확인해 주세요.";
  } else if (stale.length) {
    text = `${stale.map((l) => l.name).join(", ")}의 예약을 6시간 넘게 확인하지 못했습니다. 에어비앤비에서 직접 확인해 주세요.`;
  } else if (mail?.last_seen_at && Date.now() - Date.parse(mail.last_seen_at) > STALE_MS) {
    text = "여기어때 예약 메일을 6시간 넘게 확인하지 못했습니다. 구글 스크립트가 꺼졌는지 확인해 주세요.";
  } else if (mail?.attention?.length) {
    text = `자동으로 처리하지 못한 여기어때 메일이 있습니다. 메일함에서 확인하고 달력을 직접 고쳐 주세요: ${mail.attention.join(", ")}`;
  } else if (!state.listings.length) {
    text = "숙소·설정에서 첫 숙소를 추가해 주세요.";
  }
  $("notice").textContent = text;
  $("notice").hidden = !text;

  const times = linked.map((l) => l.last_success_at).filter(Boolean).sort();
  $("sync-status").textContent = [
    times.length && `에어비앤비 확인: ${ago(times[0])}`,
    mail?.last_seen_at && `여기어때 메일 확인: ${ago(mail.last_seen_at)}`,
  ].filter(Boolean).join(" · ") || "아직 자동으로 가져온 예약이 없습니다.";
}

function renderFilters() {
  $("filters").replaceChildren(...state.listings.map((l) => {
    const button = el("button");
    const dot = el("span", "dot");
    dot.style.background = l.color;
    button.append(dot, l.name);
    button.setAttribute("aria-pressed", String(!prefs.hidden.includes(l.id)));
    button.onclick = () => {
      prefs.hidden = prefs.hidden.includes(l.id) ? prefs.hidden.filter((id) => id !== l.id) : [...prefs.hidden, l.id];
      savePrefs();
      render();
    };
    return button;
  }));
}

function renderBar(bar) {
  const r = bar.reservation;
  const blocked = r.source === "blocked";
  const node = el(blocked ? "div" : "button", "bar");
  node.classList.toggle("opens", bar.opensHere);
  node.classList.toggle("closes", bar.closesHere);
  node.classList.toggle("blocked", blocked);
  node.style.left = `calc(${(bar.from / 7) * 100}% + ${bar.opensHere ? 1 : 0}px)`;
  node.style.width = `calc(${((bar.to - bar.from) / 7) * 100}% - ${(bar.opensHere ? 1 : 0) + (bar.closesHere ? 1 : 0)}px)`;
  node.style.top = `calc(32px + ${bar.lane} * var(--lane))`;
  node.title = `${label(r)} (${r.start_date} ~ ${r.end_date})`;
  node.setAttribute("aria-label", node.title);
  if (!blocked) {
    const color = listingOf(r.listing_id).color;
    node.style.setProperty("--bar", color);
    node.style.setProperty("--ink", inkFor(color));
    node.onclick = () => openReservation(r);
  }
  return node;
}

/** 화면에 그린 주마다 { row, bars, nodes } */
const barRows = [];

function renderCalendar() {
  const [y, m] = state.month.split("-").map(Number);
  $("month-title").textContent = `${y}년 ${m}월`;
  const now = today();
  const reservations = visibleReservations();
  const ids = visibleListings().map((l) => l.id);

  barRows.length = 0;
  $("weeks").replaceChildren(...monthWeeks(state.month).map((week) => {
    const row = el("div", "week");
    const { bars, lanes } = weekBars(week, reservations, ids);
    week.forEach((date, i) => {
      const day = el("button", "day");
      day.append(el("span", "num", String(Number(date.slice(8)))));
      day.classList.toggle("sun", i === 0);
      day.classList.toggle("sat", i === 6);
      day.classList.toggle("other", monthOf(date) !== state.month);
      day.classList.toggle("today", date === now);
      day.classList.toggle("selected", date === state.selected);
      day.style.height = `calc(40px + ${lanes} * var(--lane))`;
      const count = dayEntries(date, reservations).length;
      day.setAttribute("aria-label", `${dateLabel(date)}${count ? `, 예약 ${count}건` : ""}`);
      day.onclick = () => {
        state.selected = date;
        render();
      };
      row.append(day);
    });
    const nodes = bars.map(renderBar);
    barRows.push({ row, bars, nodes });
    row.append(...nodes);
    return row;
  }));
  labelBars();
}

const ruler = document.createElement("canvas").getContext("2d");

/** 막대 길이에 맞춰 글자를 쓴다. 화면 폭에 따라 달라지므로 크기가 바뀔 때도 다시 부른다. */
function labelBars() {
  const first = barRows.find(({ nodes }) => nodes.length)?.nodes[0];
  if (!first || !first.offsetParent) return;
  first.classList.remove("tight");
  const style = getComputedStyle(first);
  const size = parseFloat(style.fontSize);
  const padding = parseFloat(style.paddingLeft);
  ruler.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
  const width = (text) => Math.ceil(ruler.measureText(text).width) + 1;
  for (const { row, bars, nodes } of barRows) {
    nodes.forEach((node, i) => {
      const { reservation, from, to } = bars[i];
      const { text, tight } = barText({
        name: listingOf(reservation.listing_id)?.name ?? "", full: label(reservation),
        length: (to - from) * row.clientWidth / 7 - 1, padding, em: size, width,
      });
      node.classList.toggle("tight", tight);
      node.textContent = text;
    });
  }
}
new ResizeObserver(labelBars).observe($("weeks"));

function renderDay() {
  $("day-title").textContent = dateLabel(state.selected);
  const kinds = { out: "체크아웃", in: "체크인", stay: "숙박 중" };
  const items = dayEntries(state.selected, visibleReservations()).map(({ reservation: r, kind }) => {
    const li = el("li");
    const button = el("button");
    const dot = el("span", "dot");
    dot.style.background = r.source === "blocked" ? "var(--blocked)" : listingOf(r.listing_id)?.color;
    const state_ = r.source === "blocked" ? "예약 불가" : kinds[kind];
    button.append(
      dot,
      el("strong", "", `${state_} · ${listingOf(r.listing_id)?.name ?? ""}`),
      el("small", "", `${r.source === "yeogi" ? "여기어때 · " : ""}${r.guest_name ? `${r.guest_name} · ` : ""}${dateLabel(r.start_date)} ~ ${dateLabel(r.end_date)}, ${daysBetween(r.start_date, r.end_date)}박`),
    );
    if (r.memo) button.append(el("small", "memo", r.memo));
    if (r.source === "blocked") button.disabled = true;
    else button.onclick = () => openReservation(r);
    li.append(button);
    return li;
  });
  $("day-list").replaceChildren(...(items.length ? items : [el("li", "empty", "예약이 없습니다.")]));
}

function renderListings() {
  $("listing-list").replaceChildren(...state.listings.map((l) => {
    const li = el("li");
    const button = el("button");
    const dot = el("span", "dot");
    dot.style.background = l.color;
    const text = el("span");
    const upcoming = state.reservations.filter((r) =>
      r.listing_id === l.id && r.source !== "blocked" && r.end_date >= today()).length;
    const count = upcoming ? `예정된 예약 ${upcoming}건` : "예정된 예약 없음";
    const info = !l.has_link ? `${count} · ${l.yeogi_room ? "여기어때 메일로 등록" : "링크 없음, 직접 등록만 사용"}`
      : l.last_error ?? (l.last_success_at ? `${count} · ${ago(l.last_success_at)} 확인` : "확인 대기 중");
    text.append(
      el("strong", "", l.name),
      el("small", l.last_error ? "bad" : "", [l.account_label !== "여기어때" && l.account_label, info].filter(Boolean).join(" · ")),
    );
    button.append(dot, text);
    button.onclick = () => openListing(l);
    li.append(button);
    return li;
  }));
  $("show-blocked").checked = prefs.showBlocked;
}

function render() {
  renderNotice();
  renderFilters();
  renderCalendar();
  renderDay();
  renderListings();
}

function go(month) {
  state.month = month;
  const first = `${month}-01`;
  state.selected = monthOf(today()) === month ? today() : first;
  render();
  if (first < state.from) {
    state.from = addDays(first, -370);
    load();
  }
}

/* ---------- 대화상자 ---------- */

// 뒤로 가기(갤럭시 제스처 포함)로 대화상자를 닫을 수 있게 방문 기록과 맞춘다.
function openDialog(dialog) {
  const error = dialog.querySelector(".error");
  if (error) error.textContent = "";
  dialog.showModal();
  history.pushState({ dialog: dialog.id }, "");
}
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("close", () => {
    if (history.state?.dialog === dialog.id) history.back();
  });
  for (const button of dialog.querySelectorAll("[data-close]")) button.onclick = () => dialog.close();
}
window.addEventListener("popstate", () => {
  const open = [...document.querySelectorAll("dialog[open]")];
  const keep = history.state?.dialog;
  for (const dialog of open.reverse()) {
    if (dialog.id === keep) break;
    dialog.close();
  }
});

/** 저장이나 삭제를 실행하고, 성공하면 닫고 다시 불러온다. */
async function submit(dialog, work, failure) {
  const buttons = [...dialog.querySelectorAll("button")];
  const error = dialog.querySelector(".error");
  error.textContent = "";
  buttons.forEach((b) => (b.disabled = true));
  try {
    const result = await work();
    if (result.error) throw result.error;
    dialog.close();
    await load();
    host.changed();
    return true;
  } catch (e) {
    console.error(e);
    error.textContent = failure;
    return false;
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

const reservationDialog = $("reservation-dialog");
const reservationForm = reservationDialog.querySelector("form");
let editing = null;

function openReservation(r) {
  if (!state.listings.length) return openListing(null);
  editing = r;
  const synced = r?.source === "airbnb" || r?.source === "yeogi";
  $("reservation-title").textContent = r ? "예약 수정" : "예약 등록";
  $("reservation-hint").textContent = !synced ? ""
    : r.source === "yeogi" ? "여기어때 메일로 등록한 예약입니다. 이름과 메모를 고칠 수 있고, 취소 메일이 오면 자동으로 사라집니다."
    : "날짜는 에어비앤비에서 자동으로 가져옵니다. 이름과 메모만 고칠 수 있습니다.";
  const f = reservationForm.elements;
  f.listing_id.replaceChildren(...state.listings.map((l) => new Option(l.name, l.id)));
  f.listing_id.value = r?.listing_id ?? (visibleListings()[0] ?? state.listings[0]).id;
  f.start_date.value = r?.start_date ?? state.selected;
  f.end_date.value = r?.end_date ?? addDays(state.selected, 1);
  f.guest_name.value = r?.guest_name ?? "";
  f.memo.value = r?.memo ?? "";
  for (const name of ["listing_id", "start_date", "end_date"]) f[name].disabled = synced;
  reservationDialog.querySelector("[data-delete]").hidden = !r || r.source === "airbnb";
  openDialog(reservationDialog);
}

reservationForm.elements.start_date.onchange = () => {
  const { start_date, end_date } = reservationForm.elements;
  if (start_date.value && end_date.value <= start_date.value) end_date.value = addDays(start_date.value, 1);
};

reservationForm.onsubmit = (event) => {
  event.preventDefault();
  const f = reservationForm.elements;
  const row = { guest_name: f.guest_name.value.trim(), memo: f.memo.value.trim() };
  if (!editing || editing.source === "manual") {
    if (f.end_date.value <= f.start_date.value) {
      reservationForm.querySelector(".error").textContent = "체크아웃은 체크인보다 뒤여야 합니다.";
      return;
    }
    Object.assign(row, { listing_id: f.listing_id.value, start_date: f.start_date.value, end_date: f.end_date.value });
  }
  const table = host.db.from("reservations");
  submit(reservationDialog, () => (editing ? table.update(row).eq("id", editing.id) : table.insert(row)), "저장하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.");
};

reservationDialog.querySelector("[data-delete]").onclick = () => {
  if (!confirm("이 예약을 삭제할까요? 되돌릴 수 없습니다.")) return;
  submit(reservationDialog, () => host.db.from("reservations").delete().eq("id", editing.id), "삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.");
};

const listingDialog = $("listing-dialog");
const listingForm = listingDialog.querySelector("form");
let editingListing = null;

$("colors").append(...COLORS.map(([value, name]) => {
  const input = el("input");
  Object.assign(input, { type: "radio", name: "swatch", value, title: name });
  input.setAttribute("aria-label", name);
  input.style.setProperty("--swatch", value);
  input.onchange = () => setColor(value);
  return input;
}));

/** 색상 버튼, 색상 코드 칸, 미리보기를 서로 맞춘다. */
function setColor(value, keepText = false) {
  const color = normalizeColor(value);
  const f = listingForm.elements;
  if (!keepText) f.color.value = color ?? value;
  if (color) listingForm.querySelector(".error").textContent = "";
  for (const input of $("colors").children) input.checked = input.value === color;
  const preview = $("color-preview");
  preview.style.setProperty("--bar", color ?? "transparent");
  preview.style.setProperty("--ink", color ? inkFor(color) : "var(--muted)");
  preview.textContent = color ? f.name.value.trim() || "미리보기" : "코드 확인";
}
listingForm.elements.color.oninput = (event) => setColor(event.target.value, true);
listingForm.elements.color.onblur = (event) => setColor(event.target.value);
listingForm.elements.name.oninput = () => setColor(listingForm.elements.color.value, true);

function openListing(l) {
  editingListing = l;
  $("listing-title").textContent = l ? "숙소 수정" : "숙소 추가";
  const f = listingForm.elements;
  f.name.value = l?.name ?? "";
  f.account_label.value = l?.account_label ?? "";
  const used = state.listings.map((x) => x.color);
  setColor(l?.color ?? (COLORS.find(([c]) => !used.includes(c)) ?? COLORS[0])[0]);
  f.ical_url.value = "";
  $("link-hint").textContent = l?.has_link
    ? "등록된 링크가 있습니다. 보안을 위해 다시 표시하지 않으며, 바꿀 때만 새로 넣으세요."
    : "비워 두면 직접 등록한 예약만 표시합니다.";
  listingDialog.querySelector("[data-delete]").hidden = !l;
  openDialog(listingDialog);
}

const isCalendarLink = (value) =>
  /^https:\/\/(www\.)?airbnb\.[a-z.]{2,6}\/calendar\/ical\/[^/?#]+\.ics(\?[^#\s]*)?$/.test(value);

listingForm.onsubmit = async (event) => {
  event.preventDefault();
  const f = listingForm.elements;
  const link = f.ical_url.value.trim();
  if (link && !isCalendarLink(link)) {
    listingForm.querySelector(".error").textContent = "에어비앤비 달력 링크가 아닙니다. airbnb 주소로 시작하고 중간에 .ics가 들어 있는지 확인해 주세요.";
    return;
  }
  const color = normalizeColor(f.color.value);
  if (!color) {
    listingForm.querySelector(".error").textContent = "색상 코드가 올바르지 않습니다. #f4b59f처럼 숫자와 a~f로 된 6자리를 넣어 주세요.";
    return;
  }
  const row = { name: f.name.value.trim(), account_label: f.account_label.value.trim(), color };
  if (link) row.ical_url = link;
  const table = host.db.from("listings");
  const id = editingListing?.id;
  const saved = await submit(listingDialog, () => (id ? table.update(row).eq("id", id) : table.insert(row)), "저장하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.");
  f.ical_url.value = "";
  if (saved && link) syncNow();
};

listingDialog.querySelector("[data-delete]").onclick = () => {
  if (!confirm(`'${editingListing.name}' 숙소를 삭제할까요? 이 숙소의 예약과 메모도 모두 지워지며 되돌릴 수 없습니다.`)) return;
  submit(listingDialog, () => host.db.from("listings").delete().eq("id", editingListing.id), "삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.");
};

/* ---------- 버튼 ---------- */

$("prev").onclick = () => go(addMonths(state.month, -1));
$("next").onclick = () => go(addMonths(state.month, 1));
$("today").onclick = () => go(monthOf(today()));
$("sync").onclick = syncNow;
$("add").onclick = () => openReservation(null);
$("open-listings").onclick = () => openDialog($("listings-dialog"));
$("add-listing").onclick = () => openListing(null);
$("show-blocked").onchange = (event) => {
  prefs.showBlocked = event.target.checked;
  savePrefs();
  render();
};

for (const input of document.querySelectorAll('[name="theme"]')) {
  input.checked = input.value === window.calendarTheme.get();
  input.onchange = () => {
    window.calendarTheme.set(input.value);
    host.themeChanged(input.value);
  };
}
host.themeChanged(window.calendarTheme.get());

/* ---------- 비밀번호 바꾸기 ---------- */

/** 새 비밀번호 두 칸을 확인하고 바꾼다. 성공하면 true. */
async function changePassword(form, setPassword, failure) {
  const { password, again } = form.elements;
  const error = form.querySelector(".error");
  const button = form.querySelector(".primary");
  error.textContent = "";
  if (password.value !== again.value) {
    error.textContent = "두 비밀번호가 서로 다릅니다.";
    return false;
  }
  button.disabled = true;
  try {
    await setPassword(password.value);
    return true;
  } catch (e) {
    console.error(e);
    error.textContent = {
      current_password_invalid: "지금 비밀번호가 맞지 않습니다.",
      same_password: "이전과 다른 비밀번호를 넣어 주세요.",
      weak_password: "비밀번호가 너무 짧거나 쉽습니다. 12자 이상으로 넣어 주세요.",
    }[e.code] ?? failure;
    return false;
  } finally {
    button.disabled = false;
  }
}

const passwordDialog = $("password-dialog");
const passwordChange = passwordDialog.querySelector("form");

// 앱은 네이티브가 로그인 상태를 관리하므로 웹에서만 바꾼다.
$("open-password").hidden = host.isApp;
$("open-password").onclick = async () => {
  $("password-note").hidden = true;
  passwordChange.elements.email.value = await host.email();
  openDialog(passwordDialog);
};
passwordDialog.addEventListener("close", () => passwordChange.reset());
passwordChange.onsubmit = async (event) => {
  event.preventDefault();
  if (await changePassword(passwordChange, (next) => host.setPassword(next, passwordChange.elements.current.value), "바꾸지 못했습니다. 연결 상태를 확인하고, 계속되면 다시 로그인한 뒤 시도해 주세요.")) {
    passwordDialog.close();
    $("password-note").hidden = false;
  }
};

/* ---------- 여기어때 메일 연결 ---------- */

const mailDialog = $("mail-dialog");

function renderMail() {
  const seen = state.mail?.last_seen_at;
  $("mail-state").textContent = !state.mail ? "아직 연결하지 않았습니다."
    : seen ? `연결됨 · ${ago(seen)} 확인` : "연결 코드를 만들었지만 아직 구글 스크립트가 실행되지 않았습니다.";
  $("mail-make").textContent = state.mail ? "연결 코드 다시 만들기" : "연결 코드 만들기";
  mailDialog.querySelector("[data-delete]").hidden = !state.mail;
}

/** 연결 키는 여기서만 잠깐 보이므로 창을 닫으면 지운다. */
function showCode(code = "", manifest = "") {
  $("mail-code").value = code;
  $("mail-manifest").value = manifest;
  $("mail-steps").hidden = !code;
}

// 구글 스크립트 편집은 PC에서 해야 하므로 앱에서는 보이지 않는다.
$("open-mail").hidden = host.isApp;
$("open-mail").onclick = () => {
  showCode();
  renderMail();
  openDialog(mailDialog);
};
mailDialog.addEventListener("close", () => showCode());

$("mail-make").onclick = async (event) => {
  if (state.mail && !confirm("새 코드를 만들면 지금 쓰는 코드는 바로 멈춥니다. 계속할까요?")) return;
  const error = mailDialog.querySelector(".error");
  error.textContent = "";
  event.target.disabled = true;
  try {
    const { data, error: failed } = await host.db.rpc("create_mail_key");
    if (failed) throw failed;
    showCode(
      scriptCode({ server: SUPABASE_URL, publicKey: PUBLISHABLE_KEY, calendarKey: data }),
      scriptManifest({ server: SUPABASE_URL }),
    );
    await load();
    renderMail();
  } catch (e) {
    console.error(e);
    error.textContent = "코드를 만들지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.";
  } finally {
    event.target.disabled = false;
  }
};

for (const button of mailDialog.querySelectorAll("[data-copy]")) {
  button.onclick = async () => {
    const box = $(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(box.value);
      button.textContent = "복사했습니다";
    } catch {
      box.select();
      button.textContent = "Ctrl+C로 복사하세요";
    }
    setTimeout(() => (button.textContent = "복사"), 2000);
  };
}

mailDialog.querySelector("[data-delete]").onclick = () => {
  if (!confirm("여기어때 메일 연결을 끊을까요? 이미 등록한 예약은 남습니다.")) return;
  submit(mailDialog, () => host.db.from("mail_links").delete().not("created_at", "is", null), "연결을 끊지 못했습니다. 잠시 후 다시 시도해 주세요.");
};

$("export").hidden = host.isApp;
$("export").onclick = () => {
  const sources = { airbnb: "에어비앤비", blocked: "예약 불가", yeogi: "여기어때", manual: "직접 등록" };
  const rows = state.reservations.map((r) => [
    listingOf(r.listing_id)?.name, listingOf(r.listing_id)?.account_label, r.start_date, r.end_date,
    r.guest_name, r.memo, sources[r.source],
  ]);
  const csv = toCsv([["숙소", "계정", "체크인", "체크아웃", "게스트", "메모", "등록 방법"], ...rows]);
  const link = el("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = `예약내역-${today()}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
};

let touch = null;
$("calendar").addEventListener("touchstart", (e) => {
  touch = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null;
}, { passive: true });
$("calendar").addEventListener("touchend", (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch[0];
  const dy = e.changedTouches[0].clientY - touch[1];
  touch = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) go(addMonths(state.month, dx < 0 ? 1 : -1));
}, { passive: true });

/* ---------- 로그인 ---------- */

function showLogin() {
  $("app").hidden = true;
  $("login").hidden = false;
}

function showApp() {
  $("login").hidden = true;
  $("app").hidden = false;
  render();
  load();
}

$("login-form").onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector("button");
  const error = form.querySelector(".error");
  error.textContent = "";
  button.disabled = true;
  try {
    await host.login(form.elements.email.value.trim(), form.elements.password.value);
    form.reset();
    loginNote("");
    showApp();
    host.changed();
  } catch (e) {
    error.textContent = e.message === "credentials"
      ? "이메일 또는 비밀번호가 맞지 않습니다."
      : "로그인하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.";
  } finally {
    button.disabled = false;
  }
};

async function forgetLogin() {
  await host.logout();
  localStorage.removeItem(CACHE);
  localStorage.removeItem(PREFS);
}

$("logout").onclick = async () => {
  await forgetLogin();
  location.reload();
};

/* ---------- 비밀번호 초기화 메일로 들어왔을 때 ---------- */

function loginNote(text) {
  $("login-note").textContent = text;
  $("login-note").hidden = !text;
}

/** 초기화 링크로 들어왔으면 처리하고 true를 돌려준다. */
async function openRecovery() {
  const link = new URLSearchParams(location.hash.slice(1));
  if (host.isApp || !(link.has("error_code") || link.has("access_token"))) return false;
  history.replaceState(null, "", location.pathname);
  showLogin();
  let recovery;
  try {
    if (link.get("type") !== "recovery") throw new Error(link.get("error_code") ?? "link");
    recovery = await host.recover(link.get("access_token"), link.get("refresh_token"));
  } catch (e) {
    console.error(e);
    loginNote("비밀번호 초기화 링크가 만료됐거나 이미 사용됐습니다. 초기화 메일을 다시 받아, 가장 최근 메일의 링크를 눌러 주세요.");
    return true;
  }
  const form = $("password-form");
  const f = form.elements;
  f.email.value = recovery.email;
  $("login-form").hidden = true;
  form.hidden = false;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!(await changePassword(form, recovery.setPassword, "바꾸지 못했습니다. 초기화 메일을 다시 받아 시도해 주세요."))) return;
    // 다른 계정으로 로그인돼 있었더라도 그 내용이 섞이지 않게 비우고 새로 로그인한다.
    await forgetLogin();
    Object.assign(state, { listings: [], reservations: [], mail: null });
    form.reset();
    form.hidden = true;
    $("login-form").hidden = false;
    $("login-form").elements.email.value = recovery.email;
    loginNote("비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요.");
  };
  return true;
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !$("app").hidden) load();
});
setInterval(() => {
  if (!document.hidden && !$("app").hidden) load();
}, 10 * 60_000);

if (await openRecovery()) { /* 비밀번호 화면이나 안내를 보여 줬다 */ }
else if (await host.signedIn().catch(() => false)) showApp();
else showLogin();
