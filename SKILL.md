---
name: course-grade-calculator
description: Use when generating or recalculating Chinese course regular grades from student rosters, attendance/check-in records, homework or in-class exercise workbooks, especially when grading components, weights, deductions, thresholds, or Excel templates may vary by course.
---

# Course Grade Calculator

## Overview

Generate auditable `.xlsx` regular-grade workbooks from student rosters, attendance records, and homework records. Always separate rule confirmation from generation so course-specific grading assumptions are visible before files are produced.

## Required Workflow

1. Locate the course data directory. Identify each class's student roster, attendance workbook, homework/in-class exercise workbook, and optional grade template.
2. Run inspection only. Use `--preset exam` for the 考试课默认比例 or `--preset assessment` for the 考查课默认比例 when the user has already specified one; otherwise use `--preset exam` and present both defaults as options. Use a platform-native temporary config path, such as `/tmp/course-grade-config.json` on macOS/Linux or `%TEMP%\course-grade-config.json` on Windows:

```bash
node <skill-directory>/scripts/grade-calculator.mjs inspect \
  --input "<course-directory>" \
  --preset exam \
  --config-output "<config-json-path>"
```

3. Present the inspection output to the user. Include:
   - course, classes, student counts, attendance count, and homework count;
   - unmatched students or suspicious files;
   - the selected grading preset and the available defaults: 考试课、考查课, or custom;
   - every grading component, weight, deduction, threshold, manual-entry item, and rounding rule;
   - selected template and output directory.
4. Stop and wait for explicit confirmation of one of: 考试课默认比例, 考查课默认比例, or a custom rule set. Do not generate merely because the defaults look reasonable.
5. If the user changes a rule, edit the draft JSON, present the complete revised rule set, and wait for confirmation again.
6. Treat an initial request such as “按考试课默认规则直接生成” or “按考查课默认规则直接生成” as explicit pre-confirmation for that preset. Treat the ambiguous phrase “按默认规则直接生成” as exam unless course context clearly says 考查课. Inspection and anomaly checks are still required.
7. Generate only after confirmation:

```bash
node <skill-directory>/scripts/grade-calculator.mjs generate \
  --config "<config-json-path>" \
  --confirmed
```

8. Verify each output workbook:
   - every roster student appears once and in roster order;
   - component weights total 100;
   - scores and totals are integers from 0 to 100;
   - formulas contain no Excel error tokens;
   - the workbook opens and contains `平时成绩`, `计算明细`, and `计分说明` sheets.
9. Return links to the final `.xlsx` files and summarize any unmatched or zero-record students.

## Default Scoring Presets

### 考试课（exam）

| Component | Weight | Rule |
|---|---:|---|
| 考勤 | 20% | Start at 100; absence/缺勤/未参与 `-10`; late `-1`; leave and teacher-signed attendance do not deduct |
| 作业 | 60% | Zero completions = 0; one completion = 60; 80% completion = 100; interpolate and round |
| 课堂表现 | 20% | Zero completions = 0; one completion = 60; stay at 60 through 50%; above 50% interpolate to 100 |

### 考查课（assessment）

| Component | Weight | Rule |
|---|---:|---|
| 考勤 | 10% | Same attendance deduction rule as exam |
| 作业 | 20% | Same homework completion rule as exam |
| 课堂表现 | 10% | Same classroom performance rule as exam |
| 期末项目 | 60% | Manual-entry score; leave blank in generated files and include it in total formulas |

All component scores and weighted totals use standard rounding to integers. Missing attendance records count as `未参与` by default.

## Configuration

Read [references/configuration.md](references/configuration.md) when changing components, weights, thresholds, deductions, file paths, output names, or templates.

The default template is [assets/default-grade-template.xlsx](assets/default-grade-template.xlsx). A supplied template must be an `.xls` or `.xlsx` regular-grade registration workbook with three worksheets and a compatible first-sheet title area.

The script supports native macOS, native Windows, Linux, and WSL. `.xlsx` workbooks are read and written with built-in Node.js ZIP code and do not require system `zip` or `unzip`. Reading `.xls` input or using an `.xls` template requires LibreOffice; set `SOFFICE_PATH` or `LIBREOFFICE_PATH` when `soffice` is not in a standard location.

## Guardrails

- Never infer user confirmation from silence or from the presence of complete files.
- Never silently rebalance weights. Report any total other than 100.
- Never match students by name when a student ID is available.
- Never omit roster students because they have no activity records.
- Never count a homework sheet as completed without a non-empty submission time.
- Never fill manual-entry components such as `期末项目` unless the user supplies scores.
- Never overwrite source rosters, attendance records, homework records, or templates.
- If classification is ambiguous, report the files and ask which is which before generation.

## Common Requests

- “生成这个目录里的平时成绩” → inspect, show defaults, wait.
- “按考试课默认规则直接生成” → inspect with `--preset exam`, report anomalies, generate without another confirmation round.
- “按考查课默认规则直接生成” → inspect with `--preset assessment`, report anomalies, generate without another confirmation round.
- “考勤30%、作业70%，不要课堂表现” → edit `components`, validate 100%, show revised rules, wait.
- “作业完成70%就满分” → set `score_rules.homework.full_score_ratio` to `0.7`, show revised rules, wait.
