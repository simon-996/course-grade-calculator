# Course Grade Calculator

用于从中国高校课程数据中生成可审计的平时成绩登记表。适用数据包括学生名单、签到活动详情、作业/随堂练习活动详情，以及可选的平时成绩模板。

该仓库本身就是一个 Codex skill。安装后可通过 `$course-grade-calculator` 触发，也可以直接运行 `scripts/grade-calculator.mjs`。

## 功能

- 自动识别一个课程目录下的多个班级。
- 按学生名单顺序生成成绩表，未参与活动的学生不会被遗漏。
- 支持两套默认计分比例：
  - 考试课 `exam`：考勤 20%、作业 60%、课堂表现 20%。
  - 考查课 `assessment`：考勤 10%、作业 20%、课堂表现 10%、期末项目 60%。期末项目为手工录入列，生成时留空。
- 支持自定义分项、权重、扣分规则、作业满分阈值和模板。
- 输出 `.xlsx` 工作簿，包含 `平时成绩`、`计算明细`、`计分说明` 三张工作表。
- 内置生成前确认流程，避免未经确认直接产生成绩文件。

## 安装

将仓库克隆到 Codex skills 目录。

macOS/Linux：

```bash
git clone git@github.com:simon-996/course-grade-calculator.git ~/.codex/skills/course-grade-calculator
```

Windows PowerShell：

```powershell
git clone git@github.com:simon-996/course-grade-calculator.git "$env:USERPROFILE\.codex\skills\course-grade-calculator"
```

如果已存在同名目录，可先备份旧目录后再替换。安装后，在 Codex 中使用：

```text
$course-grade-calculator 生成成绩
```

## 环境要求

- Node.js 18 或更高版本。
- 支持原生 macOS、原生 Windows、Linux 和 WSL。
- `.xlsx` 文件读写使用内置 Node.js ZIP 实现，不依赖系统 `zip` 或 `unzip` 命令。
- 如需读取 `.xls` 文件或使用 `.xls` 模板，需要安装 LibreOffice。纯 `.xlsx` 输入和模板不需要 LibreOffice。
- 可通过 `SOFFICE_PATH` 或 `LIBREOFFICE_PATH` 环境变量指定 LibreOffice 的 `soffice` 可执行文件。

未指定环境变量时，脚本会查找以下位置：

| 平台 | 默认查找位置 |
|---|---|
| macOS | `/Applications/LibreOffice.app/Contents/MacOS/soffice`, `/opt/homebrew/bin/soffice`, `/usr/local/bin/soffice`, `soffice` |
| Windows | `C:\Program Files\LibreOffice\program\soffice.exe`, `C:\Program Files (x86)\LibreOffice\program\soffice.exe`, `soffice.exe`, `soffice` |
| Linux/WSL | `/usr/bin/soffice`, `/usr/local/bin/soffice`, `soffice` |

## 目录结构

推荐每门课一个根目录，每个班一个子目录：

```text
课程目录/
├── 平时成绩.xls                         # 可选，成绩登记模板
├── 25软件技术1/
│   ├── 学生名单.xls
│   ├── 网页设计与制作-25软件技术1-签到活动详情.xlsx
│   └── 网页设计与制作-25软件技术1-随堂练习活动详情.xlsx
└── 25软件技术2/
    ├── 学生名单.xls
    ├── 网页设计与制作-25软件技术2-签到活动详情.xlsx
    └── 网页设计与制作-25软件技术2-随堂练习活动详情.xlsx
```

脚本按文件名识别类型：

| 文件类型 | 文件名关键字 | 支持格式 |
|---|---|---|
| 学生名单 | `学生名单` | `.xls`, `.xlsx` |
| 签到记录 | `签到` | `.xls`, `.xlsx` |
| 作业/随堂练习 | `随堂练习`, `作业活动`, `作业详情` | `.xls`, `.xlsx` |
| 模板 | `平时成绩`, `成绩模板` | `.xls`, `.xlsx` |

无法识别的表格文件会在预检中列为 suspicious/unmatched 文件。生成时不会覆盖源学生名单、签到记录、作业记录或模板。

## 输入表格格式

### 学生名单

学生名单第一张工作表中必须包含以下表头：

| 表头 | 用途 |
|---|---|
| `学号` | 学生唯一标识。脚本优先按学号匹配，不按姓名匹配。 |
| `姓名` | 输出成绩表姓名。 |
| `班级` | 输出成绩表班级。 |

学号需为 6 位或更长数字字符串。输出成绩表会严格按学生名单顺序排列，每名学生出现一次。

### 签到活动详情

每个签到活动工作表必须包含：

| 表头 | 用途 |
|---|---|
| `学号/工号` | 匹配学生。 |
| `签到状态` | 判断考勤扣分。 |

默认规则：

- `旷课`、`缺勤`、`未参与`、`未签到`：每次扣 10 分。
- `迟到`：每次扣 1 分。
- `请假`、`事假`、`病假`：不扣分。
- 学生在某次签到表中没有记录时，默认按 `未参与` 处理。
- 考勤分从 100 分开始扣，最低 0 分，最高 100 分。

### 作业/随堂练习活动详情

每个作业工作表必须包含：

| 表头 | 用途 |
|---|---|
| `学号/工号` | 匹配学生。 |
| `提交时间` | 非空才计为完成一次。 |

只有 `提交时间` 非空的记录才算完成。不能仅凭名单中出现过该学生就算完成。

## 计分规则

### 考试课默认比例 `exam`

| 分项 | 权重 | 规则 |
|---|---:|---|
| 考勤 | 20% | 100 分起扣；旷课/缺勤/未参与每次扣 10；迟到每次扣 1；请假不扣分。 |
| 作业 | 60% | 0 次为 0；完成 1 次为 60；完成 80% 得 100；中间插值。 |
| 课堂表现 | 20% | 0 次为 0；完成 1 次为 60；完成率 50% 前保持 60；超过 50% 后插值到 100。 |

### 考查课默认比例 `assessment`

| 分项 | 权重 | 规则 |
|---|---:|---|
| 考勤 | 10% | 同考试课考勤规则。 |
| 作业 | 20% | 同考试课作业规则。 |
| 课堂表现 | 10% | 同考试课课堂表现规则。 |
| 期末项目 | 60% | 手工录入列，生成时留空，填分后参与总分公式。 |

所有分项和总分均四舍五入为 0 到 100 的整数。权重必须合计 100，脚本不会自动重平衡权重。

## 使用命令

### 预检

预检只读取文件并生成配置草案，不生成成绩表。

macOS/Linux 示例：

```bash
node scripts/grade-calculator.mjs inspect \
  --input "/path/to/课程目录" \
  --preset exam \
  --config-output "/tmp/course-grade-config.json"
```

Windows PowerShell 示例：

```powershell
node scripts\grade-calculator.mjs inspect `
  --input "D:\课程数据\网页设计与制作" `
  --preset assessment `
  --config-output "$env:TEMP\course-grade-config.json"
```

考试课使用 `--preset exam`，考查课使用 `--preset assessment`。例如 macOS/Linux 考查课：

```bash
node scripts/grade-calculator.mjs inspect \
  --input "/path/to/课程目录" \
  --preset assessment \
  --config-output "/tmp/course-grade-config.json"
```

预检输出会列出课程、班级、学生数、签到次数、作业次数、未匹配学生、计分方案、模板和输出目录。必须确认规则后再生成。

### 生成

macOS/Linux：

```bash
node scripts/grade-calculator.mjs generate \
  --config "/tmp/course-grade-config.json" \
  --confirmed
```

Windows PowerShell：

```powershell
node scripts\grade-calculator.mjs generate `
  --config "$env:TEMP\course-grade-config.json" `
  --confirmed
```

`--confirmed` 表示用户已明确确认计分规则。没有该标记时，脚本会拒绝生成。

## 配置文件格式

预检会生成 JSON 配置。常用字段如下：

路径使用运行平台的绝对路径即可。Windows 路径写入 JSON 时需要转义反斜杠，例如 `D:\\课程数据\\网页设计与制作`。

```json
{
  "schema_version": 1,
  "grading_preset": "assessment",
  "grading_preset_label": "考查课",
  "input_root": "/absolute/course/path",
  "output_dir": "/absolute/course/path/平时成绩输出",
  "template": "/absolute/course/path/平时成绩.xls",
  "course": {
    "name": "网页设计与制作",
    "code": "1113048",
    "academic_year": "2025-2026",
    "term": "春"
  },
  "attendance": {
    "initial_score": 100,
    "absence_deduction": 10,
    "late_deduction": 1,
    "minimum_score": 0,
    "missing_as_absent": true
  },
  "score_rules": {
    "homework": { "base_score": 60, "full_score_ratio": 0.8 },
    "classroom": { "base_score": 60, "growth_start_ratio": 0.5 }
  },
  "components": [
    { "key": "attendance", "label": "考勤", "source": "attendance", "weight": 10 },
    { "key": "homework", "label": "作业", "source": "homework", "rule": "homework", "weight": 20 },
    { "key": "classroom", "label": "课堂表现", "source": "homework", "rule": "classroom", "weight": 10 },
    { "key": "final_project", "label": "期末项目", "source": "manual", "weight": 60 }
  ],
  "classes": [
    {
      "name": "25软件技术01",
      "sequence": "01",
      "list_file": "/absolute/path/学生名单.xls",
      "checkin_file": "/absolute/path/签到活动详情.xlsx",
      "homework_file": "/absolute/path/随堂练习活动详情.xlsx",
      "output_name": "网页设计与制作-25软件技术1-平时成绩.xlsx"
    }
  ]
}
```

`components[].source` 支持：

| source | 含义 |
|---|---|
| `attendance` | 从签到记录计算。 |
| `homework` | 从作业提交记录计算，必须指定 `rule`。 |
| `manual` | 手工录入列，生成时留空，不需要 `rule`。 |

更详细的配置说明见 `references/configuration.md`。

## 输出文件

默认输出到课程目录下的 `平时成绩输出/`。每个班级一个 `.xlsx` 文件。

每个输出工作簿包含：

| 工作表 | 内容 |
|---|---|
| `平时成绩` | 登记表主表，适合提交或打印。 |
| `计算明细` | 每名学生的签到、作业完成数、分项得分和公式。 |
| `计分说明` | 当前班级使用的计分规则和总分公式说明。 |

考查课的 `期末项目` 列会留空，但总分公式会包含该列。后续在 Excel/LibreOffice 中填入期末项目分数后，总分会自动更新。

## 测试与校验

运行脚本单元测试：

```bash
node --test scripts/grade-calculator.test.mjs
```

Windows PowerShell 中也可以运行同一命令：

```powershell
node --test scripts\grade-calculator.test.mjs
```

验证 skill 元数据和目录结构：

```bash
python3 /path/to/skill-creator/scripts/quick_validate.py /path/to/course-grade-calculator
```

生成后建议检查：

- 每个名单学生出现一次且顺序一致。
- 分项权重合计 100。
- 分项分和总分为 0 到 100 的整数。
- 工作簿包含 `平时成绩`、`计算明细`、`计分说明`。
- 公式没有 Excel 错误标记。
- 手工分项在未提供分数时保持空白。

## 仓库文件说明

```text
.
├── SKILL.md                         # Codex skill 主说明
├── README.md                        # GitHub 使用文档
├── agents/openai.yaml               # Codex UI 元数据
├── assets/default-grade-template.xlsx
├── references/configuration.md      # 配置字段说明
└── scripts/
    ├── grade-calculator.mjs         # 预检和生成脚本
    └── grade-calculator.test.mjs    # Node.js 单元测试
```
