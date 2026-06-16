import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  assertGenerationConfirmed,
  calculateAttendanceScore,
  calculateProgressScore,
  calculateWeightedTotal,
  createZipFileFromDirectory,
  extractZipFile,
  getSofficeCandidates,
  getPresetRules,
  isCliEntryPoint,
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

test("zip helpers round-trip workbook-like directories without platform zip commands", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "course-grade-zip-test-"));
  const source = path.join(root, "source");
  const extracted = path.join(root, "extracted");
  const zipFile = path.join(root, "sample.xlsx");
  await fs.mkdir(path.join(source, "xl", "worksheets"), { recursive: true });
  await fs.writeFile(path.join(source, "[Content_Types].xml"), "<Types/>");
  await fs.writeFile(path.join(source, "xl", "worksheets", "sheet1.xml"), "<worksheet>数据</worksheet>");

  await createZipFileFromDirectory(source, zipFile);
  await extractZipFile(zipFile, extracted);

  assert.equal(await fs.readFile(path.join(extracted, "[Content_Types].xml"), "utf8"), "<Types/>");
  assert.equal(await fs.readFile(path.join(extracted, "xl", "worksheets", "sheet1.xml"), "utf8"), "<worksheet>数据</worksheet>");
});

test("soffice candidates include environment override plus Windows and macOS defaults", () => {
  const windowsCandidates = getSofficeCandidates(
    { SOFFICE_PATH: "D:\\LibreOffice\\program\\soffice.exe" },
    "win32",
  );
  assert.equal(windowsCandidates[0], "D:\\LibreOffice\\program\\soffice.exe");
  assert.ok(windowsCandidates.includes("C:\\Program Files\\LibreOffice\\program\\soffice.exe"));
  assert.ok(windowsCandidates.includes("C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe"));
  assert.ok(windowsCandidates.includes("soffice.exe"));

  const macCandidates = getSofficeCandidates({}, "darwin");
  assert.ok(macCandidates.includes("/Applications/LibreOffice.app/Contents/MacOS/soffice"));
  assert.ok(macCandidates.includes("/opt/homebrew/bin/soffice"));
  assert.ok(macCandidates.includes("/usr/local/bin/soffice"));
});

test("cli entry point detection accepts realpath-equivalent script paths", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "course-grade-entry-test-"));
  const realScript = path.join(root, "grade-calculator.mjs");
  const linkedScript = path.join(root, "linked-grade-calculator.mjs");
  await fs.writeFile(realScript, "");
  await fs.symlink(realScript, linkedScript);

  assert.equal(await isCliEntryPoint(pathToFileURL(realScript).href, linkedScript), true);
});

test("generation requires explicit confirmation", () => {
  assert.throws(() => assertGenerationConfirmed(false), /确认/);
  assert.doesNotThrow(() => assertGenerationConfirmed(true));
});
