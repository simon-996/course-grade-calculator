# Configuration Reference

## Top-level fields

```json
{
  "schema_version": 1,
  "grading_preset": "exam",
  "grading_preset_label": "考试课",
  "input_root": "/absolute/course/path",
  "output_dir": "/absolute/course/path/平时成绩输出",
  "template": "/absolute/template.xlsx",
  "course": {},
  "attendance": {},
  "score_rules": {},
  "components": [],
  "classes": []
}
```

## Course and classes

```json
{
  "course": {
    "name": "面向对象程序设计",
    "code": "1113067",
    "academic_year": "2025-2026",
    "term": "春"
  },
  "classes": [
    {
      "name": "24软件技术01",
      "sequence": "01",
      "list_file": "/path/学生名单.xls",
      "checkin_file": "/path/签到活动详情.xlsx",
      "homework_file": "/path/随堂练习活动详情.xlsx",
      "output_name": "面向对象程序设计-24软件技术1-平时成绩.xlsx"
    }
  ]
}
```

Use absolute paths. POSIX, macOS, and Windows paths are supported. In JSON, Windows backslashes must be escaped, for example `D:\\课程数据\\网页设计与制作`. Remove the inspection-only `stats` field if desired; generation ignores it.

## Platform and file conversion

The calculator runs on native macOS, native Windows, Linux, and WSL with Node.js 18 or newer. `.xlsx` workbooks use built-in ZIP handling, so system `zip` and `unzip` commands are not required.

LibreOffice is required only when reading `.xls` input files or using an `.xls` template. Set `SOFFICE_PATH` or `LIBREOFFICE_PATH` to the `soffice` executable if it is not discoverable automatically.

## Attendance rules

```json
{
  "attendance": {
    "initial_score": 100,
    "absence_deduction": 10,
    "late_deduction": 1,
    "minimum_score": 0,
    "missing_as_absent": true,
    "absent_status_patterns": ["旷课", "缺勤", "未参与", "未签到"],
    "late_status_patterns": ["迟到"],
    "leave_status_patterns": ["请假", "事假", "病假"]
  }
}
```

Set `missing_as_absent` to `false` only when absence from an attendance sheet should not deduct points.

## Homework-derived rules

Full score at a completion ratio:

```json
"homework": {
  "base_score": 60,
  "full_score_ratio": 0.8
}
```

Hold the base score until a ratio, then grow to 100:

```json
"classroom": {
  "base_score": 60,
  "growth_start_ratio": 0.5
}
```

Each homework-derived rule must use exactly one of `full_score_ratio` or `growth_start_ratio`.

## Components and weights

Built-in exam-course preset (`--preset exam`):

```json
[
  { "key": "attendance", "label": "考勤", "source": "attendance", "weight": 20 },
  { "key": "homework", "label": "作业", "source": "homework", "rule": "homework", "weight": 60 },
  { "key": "classroom", "label": "课堂表现", "source": "homework", "rule": "classroom", "weight": 20 }
]
```

Built-in assessment-course preset (`--preset assessment`):

```json
[
  { "key": "attendance", "label": "考勤", "source": "attendance", "weight": 10 },
  { "key": "homework", "label": "作业", "source": "homework", "rule": "homework", "weight": 20 },
  { "key": "classroom", "label": "课堂表现", "source": "homework", "rule": "classroom", "weight": 10 },
  { "key": "final_project", "label": "期末项目", "source": "manual", "weight": 60 }
]
```

Manual-entry components leave the generated score cells blank and still include those cells in total formulas. Use them for items such as 期末项目 when the scores will be filled later.

Example without classroom performance:

```json
[
  { "key": "attendance", "label": "考勤", "source": "attendance", "weight": 30 },
  { "key": "homework", "label": "作业", "source": "homework", "rule": "homework", "weight": 70 }
]
```

Requirements:

- Weights must total 100.
- Keys must be unique.
- `source` is `attendance`, `homework`, or `manual`.
- Homework components must name a rule from `score_rules`.
- Manual components do not use a rule and must not be auto-filled unless the user supplies scores.
- The bundled template supports one to four components.

## Confirmation contract

`inspect` never creates grade workbooks. `generate` exits with an error unless `--confirmed` is present. The flag must only be supplied after explicit user confirmation or explicit pre-confirmation such as “按默认规则直接生成”.
