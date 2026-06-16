import test from "node:test";
import assert from "node:assert/strict";

import {
  assertGenerationConfirmed,
  calculateAttendanceScore,
  calculateProgressScore,
  calculateWeightedTotal,
  getPresetRules,
  parseWorksheetXml,
  validateConfig,
} from "./grade-calculator.mjs";

test("attendance deducts absences and lateness but not leave", () => {
  assert.equal(
    calculateAttendanceScore(
      { absent: 2, late: 3, leave: 7 },
      { initial_score: 100, absence_deduction: 10, late_deduction: 1, minimum_score: 0 },
    ),
    77,
  );
});

test("homework starts at 60 and reaches 100 at 80 percent", () => {
  const rule = { base_score: 60, full_score_ratio: 0.8 };
  assert.equal(calculateProgressScore(0, 30, rule), 0);
  assert.equal(calculateProgressScore(1, 30, rule), 60);
  assert.equal(calculateProgressScore(24, 30, rule), 100);
  assert.equal(calculateProgressScore(30, 30, rule), 100);
  assert.ok(Number.isInteger(calculateProgressScore(13, 30, rule)));
});

test("classroom performance stays at 60 through 50 percent then grows", () => {
  const rule = { base_score: 60, growth_start_ratio: 0.5 };
  assert.equal(calculateProgressScore(0, 30, rule), 0);
  assert.equal(calculateProgressScore(1, 30, rule), 60);
  assert.equal(calculateProgressScore(15, 30, rule), 60);
  assert.equal(calculateProgressScore(16, 30, rule), 63);
  assert.equal(calculateProgressScore(30, 30, rule), 100);
});

test("weighted total is rounded to an integer", () => {
  assert.equal(
    calculateWeightedTotal(
      { attendance: 88, homework: 91, classroom: 71 },
      [
        { key: "attendance", weight: 20 },
        { key: "homework", weight: 60 },
        { key: "classroom", weight: 20 },
      ],
    ),
    86,
  );
});

test("configuration accepts changed composition and rejects invalid weights", () => {
  const valid = {
    score_rules: { homework: { base_score: 60, full_score_ratio: 0.8 } },
    components: [
      { key: "attendance", label: "考勤", source: "attendance", weight: 30 },
      { key: "homework", label: "作业", source: "homework", rule: "homework", weight: 70 },
    ],
  };
  assert.doesNotThrow(() => validateConfig(valid));
  assert.throws(
    () => validateConfig({ components: [{ key: "attendance", label: "考勤", source: "attendance", weight: 90 }] }),
    /100/,
  );
});

test("assessment preset adds a blank 60 percent final project component", () => {
  const exam = getPresetRules("exam");
  assert.deepEqual(
    exam.components.map(({ key, weight }) => [key, weight]),
    [
      ["attendance", 20],
      ["homework", 60],
      ["classroom", 20],
    ],
  );

  const assessment = getPresetRules("assessment");
  assert.deepEqual(
    assessment.components.map(({ key, source, weight }) => [key, source, weight]),
    [
      ["attendance", "attendance", 10],
      ["homework", "homework", 20],
      ["classroom", "homework", 10],
      ["final_project", "manual", 60],
    ],
  );
  assert.doesNotThrow(() => validateConfig(assessment));
});

test("worksheet parser keeps shared strings after self-closing blank cells in their real columns", () => {
  const xml = `<worksheet><sheetData><row r="6"><c r="A6" s="7"/><c r="B6" s="7"/><c r="E6" s="7" t="s"><v>0</v></c></row></sheetData></worksheet>`;
  const rows = parseWorksheetXml(xml, ["考勤10%"]);
  assert.equal(rows[5][0], "");
  assert.equal(rows[5][1], "");
  assert.equal(rows[5][4], "考勤10%");
});

test("generation requires explicit confirmation", () => {
  assert.throws(() => assertGenerationConfirmed(false), /确认/);
  assert.doesNotThrow(() => assertGenerationConfirmed(true));
});
