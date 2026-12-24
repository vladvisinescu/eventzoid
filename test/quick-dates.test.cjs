// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const { parseDates, dateChoices } = require("../src/quick-dates");

const today = new Date(2026, 11, 22, 23, 55);
const parse = (input, config) => parseDates(input, today, config);

test("quick dates use local civil days, next Monday and the configured weekend", () => {
  for (const [expressions, date] of [
    [["today", "tod", "tue"], "2026-12-22"],
    [["tomorrow", "tom", "tmr", "Wednesday", "in 1 day"], "2026-12-23"],
    [["day after tomorrow"], "2026-12-24"],
    [["friday", "Fri", "25 dec", "December 25", "25/12", "in 3 days"], "2026-12-25"],
    [["weekend", "this weekend"], "2026-12-26"],
    [["next week", "nw", "next Mon"], "2026-12-28"],
    [["next month", "next Friday", "1/1"], "2027-01-01"],
    [["next weekend", "nwe"], "2027-01-02"],
    [["in 2 weeks"], "2027-01-05"],
    [["in 1 month"], "2027-01-22"],
  ]) {
    for (const input of expressions) assert.equal(parse("Call " + input)[0]?.date, date, input);
  }
  assert.equal(parse("next weekend", { weekendDay: "Sunday" })[0].date, "2027-01-03");
  assert.equal(parseDates("in 1 month", new Date(2028, 0, 31))[0].date, "2028-02-29");
  assert.equal(parseDates("tomorrow", new Date(2026, 2, 29))[0].date, "2026-03-30");
});

test("quick times use the configured duration or both explicit endpoints", () => {
  for (const [phrase, start, end] of [
    ["at 10", "10:00", "10:15"], ["10am", "10:00", "10:15"], ["14:30", "14:30", "14:45"],
    ["noon", "12:00", "12:15"], ["at 12 am", "00:00", "00:15"], ["10:00-11:30", "10:00", "11:30"],
    ["from 2pm to 4pm", "14:00", "16:00"], ["at 10:30 – 12:45", "10:30", "12:45"],
  ]) {
    const input = "Call tomorrow " + phrase + " #work";
    const [day, time] = parse(input, { defaultEventDuration: 15 });
    assert.equal(day.date, "2026-12-23");
    assert.equal(input.slice(time.from, time.to), phrase);
    assert.deepEqual([time.startTime, time.endTime], [start, end]);
  }
});

test("leave literal text, recurrence, invalid expressions and identifiers untouched", () => {
  for (const text of ["Call Tom", "A #tomorrow @Friday +today", "tom@example.com", "tomorrowland",
    "every Friday at 9", "every 2 weeks", "daily at 10", "31/02", "30 Feb", "at 28", "13pm",
    "15:00-10:00", "10:30 to 25:00", "pages 10 to 12", "https://example.com/12/12",
    "2026-12-22", "25 Dec 2028"]) assert.deepEqual(parse(text), [], text);
  assert.equal(parse("Call Tom today #daily")[0].raw, "today");
  assert.equal(parse("Send weekly report tomorrow")[0].raw, "tomorrow");
});

test("completion covers the entire trailing phrase and previews a resolved date", () => {
  const choices = dateChoices("Call next w", today);
  assert.deepEqual(choices.map(c => c.value), ["next week", "next weekend", "next wednesday"]);
  assert.ok(choices.every(c => c.from === 5 && c.detail));
  for (const text of ["#next", "every fri", "today", "finished"]) assert.deepEqual(dateChoices(text, today), []);
});
