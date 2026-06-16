#!/usr/bin/env node

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { deflateRaw as deflateRawCallback, inflateRaw as inflateRawCallback } from "node:zlib";

const execFile = promisify(execFileCallback);
const deflateRaw = promisify(deflateRawCallback);
const inflateRaw = promisify(inflateRawCallback);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.dirname(scriptDir);
const defaultTemplate = path.join(skillDir, "assets/default-grade-template.xlsx");

const DEFAULT_RULES = {
  attendance: {
    initial_score: 100,
    absence_deduction: 10,
    late_deduction: 1,
    minimum_score: 0,
    missing_as_absent: true,
    absent_status_patterns: ["旷课", "缺勤", "未参与", "未签到"],
    late_status_patterns: ["迟到"],
    leave_status_patterns: ["请假", "事假", "病假"],
  },
  score_rules: {
    homework: { base_score: 60, full_score_ratio: 0.8 },
    classroom: { base_score: 60, growth_start_ratio: 0.5 },
  },
  components: [
    { key: "attendance", label: "考勤", source: "attendance", weight: 20 },
    { key: "homework", label: "作业", source: "homework", rule: "homework", weight: 60 },
    { key: "classroom", label: "课堂表现", source: "homework", rule: "classroom", weight: 20 },
  ],
};

const SCORE_PRESETS = {
  exam: {
    label: "考试课",
    components: DEFAULT_RULES.components,
  },
  assessment: {
    label: "考查课",
    components: [
      { key: "attendance", label: "考勤", source: "attendance", weight: 10 },
      { key: "homework", label: "作业", source: "homework", rule: "homework", weight: 20 },
      { key: "classroom", label: "课堂表现", source: "homework", rule: "classroom", weight: 10 },
      { key: "final_project", label: "期末项目", source: "manual", weight: 60 },
    ],
  },
};

const PRESET_ALIASES = {
  default: "exam",
  exam: "exam",
  examination: "exam",
  test: "exam",
  "考试": "exam",
  "考试课": "exam",
  assessment: "assessment",
  assess: "assessment",
  "考查": "assessment",
  "考查课": "assessment",
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizePresetName(preset = "exam") {
  const key = PRESET_ALIASES[String(preset || "exam").trim().toLowerCase()];
  if (!key) throw new Error(`未知计分预设：${preset}。可用预设：exam（考试课）、assessment（考查课）`);
  return key;
}

export function getPresetRules(preset = "exam") {
  const key = normalizePresetName(preset);
  return {
    preset: key,
    preset_label: SCORE_PRESETS[key].label,
    attendance: clone(DEFAULT_RULES.attendance),
    score_rules: clone(DEFAULT_RULES.score_rules),
    components: clone(SCORE_PRESETS[key].components),
  };
}

function xmlEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function xmlDecode(value) {
  return String(value ?? "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&")
    .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)))
    .replace(/&#x([0-9a-f]+);/gi, (_, number) => String.fromCodePoint(parseInt(number, 16)));
}

function columnIndex(reference) {
  const match = String(reference).match(/[A-Z]+/);
  if (!match) return -1;
  let value = 0;
  for (const character of match[0]) value = value * 26 + character.charCodeAt(0) - 64;
  return value - 1;
}

function columnLetter(index) {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function matchesAny(value, patterns = []) {
  return patterns.some((pattern) => String(value).includes(pattern));
}

export function calculateAttendanceScore(summary, rules) {
  const score =
    Number(rules.initial_score ?? 100) -
    Number(summary.absent ?? 0) * Number(rules.absence_deduction ?? 10) -
    Number(summary.late ?? 0) * Number(rules.late_deduction ?? 1);
  return Math.round(Math.max(Number(rules.minimum_score ?? 0), Math.min(100, score)));
}

export function calculateProgressScore(completed, total, rule) {
  const done = Number(completed ?? 0);
  const count = Number(total ?? 0);
  const base = Number(rule.base_score ?? 60);
  if (done <= 0 || count <= 0) return 0;

  if (rule.full_score_ratio !== undefined) {
    const threshold = Math.max(1, Math.ceil(count * Number(rule.full_score_ratio)));
    if (done >= threshold || threshold === 1) return 100;
    return Math.round(base + ((done - 1) * (100 - base)) / (threshold - 1));
  }

  if (rule.growth_start_ratio !== undefined) {
    const threshold = Math.max(1, Math.ceil(count * Number(rule.growth_start_ratio)));
    if (done <= threshold) return base;
    if (done >= count || count === threshold) return 100;
    return Math.round(base + ((done - threshold) * (100 - base)) / (count - threshold));
  }

  throw new Error("作业类计分规则必须包含 full_score_ratio 或 growth_start_ratio");
}

export function calculateWeightedTotal(scores, components) {
  const total = components.reduce(
    (sum, component) => sum + Number(scores[component.key] ?? 0) * (Number(component.weight) / 100),
    0,
  );
  return Math.round(total);
}

export function validateConfig(config) {
  if (!Array.isArray(config.components) || config.components.length === 0) throw new Error("至少需要一个平时成绩分项");
  if (config.components.length > 4) throw new Error("默认成绩模板最多支持四个平时成绩分项");
  const weightTotal = config.components.reduce((sum, item) => sum + Number(item.weight ?? 0), 0);
  if (Math.abs(weightTotal - 100) > 0.0001) throw new Error(`平时成绩分项权重之和必须为100，当前为${weightTotal}`);
  const keys = new Set();
  for (const component of config.components) {
    if (!component.key || !component.label) throw new Error("每个分项都必须包含 key 和 label");
    if (keys.has(component.key)) throw new Error(`分项 key 重复：${component.key}`);
    keys.add(component.key);
    if (!["attendance", "homework", "manual"].includes(component.source)) throw new Error(`不支持的数据来源：${component.source}`);
    if (component.source === "homework") {
      const rule = config.score_rules?.[component.rule];
      if (!rule) throw new Error(`找不到分项 ${component.label} 的计分规则：${component.rule}`);
      calculateProgressScore(1, 10, rule);
    }
  }
  if (config.classes && (!Array.isArray(config.classes) || config.classes.length === 0)) throw new Error("没有可生成的班级");
  return true;
}

export function assertGenerationConfirmed(confirmed) {
  if (!confirmed) throw new Error("尚未获得用户明确确认，禁止生成平时成绩文件");
}

const crc32Table = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) value = crc32Table[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { dosTime, dosDate };
}

function findEndOfCentralDirectory(buffer) {
  const minimumOffset = Math.max(0, buffer.length - 0xffff - 22);
  for (let offset = buffer.length - 22; offset >= minimumOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error("无效的 xlsx/zip 文件：找不到中央目录");
}

function decodeZipName(buffer, flags) {
  return buffer.toString(flags & 0x0800 ? "utf8" : "utf8");
}

function assertSafeZipEntryName(name) {
  const normalized = String(name).replaceAll("\\", "/");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) || normalized.split("/").includes("..")) {
    throw new Error(`不安全的 zip 条目路径：${name}`);
  }
  return normalized;
}

function readZipCentralDirectory(buffer) {
  const eocdOffset = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirectoryOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = [];
  let offset = centralDirectoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("无效的 xlsx/zip 文件：中央目录条目损坏");
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = assertSafeZipEntryName(decodeZipName(buffer.subarray(offset + 46, offset + 46 + nameLength), flags));
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export async function extractZipFile(file, destination) {
  const buffer = await fs.readFile(file);
  await fs.mkdir(destination, { recursive: true });
  const destinationRoot = path.resolve(destination);
  for (const entry of readZipCentralDirectory(buffer)) {
    if (entry.name.endsWith("/")) continue;
    const localHeaderOffset = entry.localHeaderOffset;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) throw new Error(`无效的 zip 本地文件头：${entry.name}`);
    const nameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const extraLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + nameLength + extraLength;
    const compressed = buffer.subarray(dataStart, dataStart + entry.compressedSize);
    let content;
    if (entry.method === 0) content = compressed;
    else if (entry.method === 8) content = await inflateRaw(compressed);
    else throw new Error(`不支持的 zip 压缩方法 ${entry.method}：${entry.name}`);
    if (content.length !== entry.uncompressedSize) throw new Error(`zip 条目解压长度不匹配：${entry.name}`);
    const outputFile = path.resolve(destinationRoot, ...entry.name.split("/"));
    if (outputFile !== destinationRoot && !outputFile.startsWith(destinationRoot + path.sep)) {
      throw new Error(`不安全的 zip 解压路径：${entry.name}`);
    }
    await fs.mkdir(path.dirname(outputFile), { recursive: true });
    await fs.writeFile(outputFile, content);
  }
}

async function listDirectoryFiles(root) {
  const files = [];
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  await walk(root);
  return files.sort();
}

function zipLocalHeader(nameBuffer, compressed, content, checksum, timeParts) {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(timeParts.dosTime, 10);
  header.writeUInt16LE(timeParts.dosDate, 12);
  header.writeUInt32LE(checksum, 14);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(content.length, 22);
  header.writeUInt16LE(nameBuffer.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, nameBuffer, compressed]);
}

function zipCentralDirectoryHeader(nameBuffer, compressed, content, checksum, localHeaderOffset, timeParts) {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(8, 10);
  header.writeUInt16LE(timeParts.dosTime, 12);
  header.writeUInt16LE(timeParts.dosDate, 14);
  header.writeUInt32LE(checksum, 16);
  header.writeUInt32LE(compressed.length, 20);
  header.writeUInt32LE(content.length, 24);
  header.writeUInt16LE(nameBuffer.length, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE(0, 38);
  header.writeUInt32LE(localHeaderOffset, 42);
  return Buffer.concat([header, nameBuffer]);
}

function zipEndOfCentralDirectory(entryCount, centralDirectorySize, centralDirectoryOffset) {
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50, 0);
  footer.writeUInt16LE(0, 4);
  footer.writeUInt16LE(0, 6);
  footer.writeUInt16LE(entryCount, 8);
  footer.writeUInt16LE(entryCount, 10);
  footer.writeUInt32LE(centralDirectorySize, 12);
  footer.writeUInt32LE(centralDirectoryOffset, 16);
  footer.writeUInt16LE(0, 20);
  return footer;
}

export async function createZipFileFromDirectory(sourceDirectory, outputFile) {
  const root = path.resolve(sourceDirectory);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const timeParts = dosDateTime();
  for (const file of await listDirectoryFiles(root)) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (!relative) continue;
    const nameBuffer = Buffer.from(relative, "utf8");
    const content = await fs.readFile(file);
    const compressed = await deflateRaw(content);
    const checksum = crc32(content);
    const localPart = zipLocalHeader(nameBuffer, compressed, content, checksum, timeParts);
    const centralPart = zipCentralDirectoryHeader(nameBuffer, compressed, content, checksum, offset, timeParts);
    localParts.push(localPart);
    centralParts.push(centralPart);
    offset += localPart.length;
  }
  const centralDirectoryOffset = offset;
  const centralDirectory = Buffer.concat(centralParts);
  const footer = zipEndOfCentralDirectory(centralParts.length, centralDirectory.length, centralDirectoryOffset);
  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  await fs.writeFile(outputFile, Buffer.concat([...localParts, centralDirectory, footer]));
}

function isPathLike(command) {
  return command.includes("/") || command.includes("\\") || /^[a-zA-Z]:/.test(command);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

export function getSofficeCandidates(env = process.env, platform = process.platform) {
  const configured = [env.SOFFICE_PATH, env.LIBREOFFICE_PATH];
  const platformCandidates =
    platform === "win32"
      ? [
          "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
          "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
          "soffice.exe",
          "soffice",
        ]
      : platform === "darwin"
        ? [
            "/Applications/LibreOffice.app/Contents/MacOS/soffice",
            "/opt/homebrew/bin/soffice",
            "/usr/local/bin/soffice",
            "soffice",
          ]
        : ["/usr/bin/soffice", "/usr/local/bin/soffice", "soffice"];
  return unique([...configured, ...platformCandidates]);
}

async function commandExists(command) {
  try {
    await execFile(command, ["--version"]);
    return true;
  } catch {
    return false;
  }
}

async function resolveSoffice(required = false) {
  const candidates = getSofficeCandidates();
  for (const candidate of candidates) {
    if (isPathLike(candidate) && !(await fileExists(candidate))) continue;
    if (await commandExists(candidate)) return candidate;
  }
  if (required) throw new Error("需要 LibreOffice 的 soffice 命令来转换 .xls 文件");
  return null;
}

async function fileExists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function ensureXlsx(file, label) {
  if (path.extname(file).toLowerCase() === ".xlsx") return file;
  if (path.extname(file).toLowerCase() !== ".xls") throw new Error(`不支持的表格格式：${file}`);
  const soffice = await resolveSoffice(true);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), `course-grade-convert-${label}-`));
  await execFile(soffice, ["--headless", "--convert-to", "xlsx", "--outdir", directory, file]);
  const converted = path.join(directory, `${path.basename(file, path.extname(file))}.xlsx`);
  if (!(await fileExists(converted))) throw new Error(`转换失败：${file}`);
  return converted;
}

async function extractXlsx(file, label) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), `course-grade-${label}-`));
  await extractZipFile(file, directory);
  return directory;
}

async function readSharedStrings(directory) {
  try {
    const xml = await fs.readFile(path.join(directory, "xl/sharedStrings.xml"), "utf8");
    return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) =>
      xmlDecode([...match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((item) => item[1]).join("")),
    );
  } catch {
    return [];
  }
}

async function listWorksheets(directory) {
  const workbookXml = await fs.readFile(path.join(directory, "xl/workbook.xml"), "utf8");
  const relationshipsXml = await fs.readFile(path.join(directory, "xl/_rels/workbook.xml.rels"), "utf8");
  const relationships = new Map();
  for (const match of relationshipsXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
    relationships.set(match[1], match[2]);
  }
  const sheets = [];
  for (const match of workbookXml.matchAll(/<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const target = relationships.get(match[2]).replace(/^\/?xl\//, "");
    sheets.push({ name: xmlDecode(match[1]), file: path.join(directory, "xl", target) });
  }
  return sheets;
}

export function parseWorksheetXml(xml, sharedStrings) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowNumber = Number((rowMatch[1].match(/\br="(\d+)"/) || [])[1] || rows.length + 1);
    const cells = [];
    for (const cellMatch of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributes = cellMatch[1];
      const body = cellMatch[2] ?? "";
      const reference = (attributes.match(/\br="([^"]+)"/) || [])[1] || "";
      const type = (attributes.match(/\bt="([^"]+)"/) || [])[1] || "";
      const rawValue = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let value = "";
      if (type === "s") value = sharedStrings[Number(rawValue)] ?? "";
      else if (type === "inlineStr") {
        value = xmlDecode([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((item) => item[1]).join(""));
      } else if (type === "str") value = xmlDecode(rawValue ?? "");
      else if (rawValue !== undefined) value = Number.isFinite(Number(rawValue)) ? Number(rawValue) : xmlDecode(rawValue);
      const index = columnIndex(reference);
      if (index >= 0) cells[index] = value;
    }
    rows[rowNumber - 1] = cells;
  }
  return rows;
}

async function parseWorksheet(file, sharedStrings) {
  const xml = await fs.readFile(file, "utf8");
  return parseWorksheetXml(xml, sharedStrings);
}

async function readWorkbook(file, label) {
  const xlsx = await ensureXlsx(file, label);
  const directory = await extractXlsx(xlsx, label);
  const sharedStrings = await readSharedStrings(directory);
  const sheets = await listWorksheets(directory);
  const parsedSheets = [];
  for (const sheet of sheets) parsedSheets.push({ name: sheet.name, rows: await parseWorksheet(sheet.file, sharedStrings) });
  return { directory, sheets: parsedSheets };
}

function findHeader(rows, requiredColumn) {
  const index = rows.findIndex((row) => row?.includes(requiredColumn));
  if (index < 0) throw new Error(`找不到表头列：${requiredColumn}`);
  return { index, header: rows[index] };
}

function readStudents(listWorkbook) {
  const rows = listWorkbook.sheets[0].rows;
  const { index, header } = findHeader(rows, "学号");
  const idColumn = header.indexOf("学号");
  const nameColumn = header.indexOf("姓名");
  const classColumn = header.indexOf("班级");
  return rows
    .slice(index + 1)
    .filter((row) => /^\d{6,}$/.test(String(row?.[idColumn] ?? "")))
    .map((row, studentIndex) => ({
      sequence: studentIndex + 1,
      id: String(row[idColumn]),
      name: String(row[nameColumn] ?? ""),
      className: String(row[classColumn] ?? ""),
    }));
}

function readCourseMetadata(listWorkbook) {
  const text = listWorkbook.sheets[0].rows.slice(0, 7).flat().filter(Boolean).join(" ");
  const courseMatch = text.match(/课程信息[：:]\s*([^()]+)\(([^()]+?)(?:-(\d+))?\)/);
  const academicYear = (text.match(/(20\d{2}-20\d{2})学年/) || [])[1] || "";
  const term = /春/.test(text) ? "春" : /秋/.test(text) ? "秋" : "";
  return {
    name: courseMatch?.[1]?.trim() || "",
    code: courseMatch?.[2]?.trim() || "",
    sequence: courseMatch?.[3]?.trim() || "",
    academic_year: academicYear,
    term,
  };
}

function summarizeCheckins(workbook, students, rules) {
  const summary = new Map(students.map((student) => [student.id, { absent: 0, late: 0, leave: 0 }]));
  const seen = new Set();
  for (const sheet of workbook.sheets) {
    const { index, header } = findHeader(sheet.rows, "签到状态");
    const idColumn = header.indexOf("学号/工号");
    const statusColumn = header.indexOf("签到状态");
    const statuses = new Map();
    for (const row of sheet.rows.slice(index + 1)) {
      const id = String(row?.[idColumn] ?? "").trim();
      if (id) statuses.set(id, String(row?.[statusColumn] ?? "").trim());
    }
    for (const student of students) {
      const hasStatus = statuses.has(student.id);
      if (hasStatus) seen.add(student.id);
      const status = hasStatus ? statuses.get(student.id) : rules.missing_as_absent ? "未参与" : "";
      const item = summary.get(student.id);
      if (matchesAny(status, rules.absent_status_patterns)) item.absent += 1;
      else if (matchesAny(status, rules.late_status_patterns)) item.late += 1;
      else if (matchesAny(status, rules.leave_status_patterns)) item.leave += 1;
    }
  }
  return { total: workbook.sheets.length, summary, seen };
}

function summarizeHomework(workbook, students) {
  const completed = new Map(students.map((student) => [student.id, 0]));
  const seen = new Set();
  for (const sheet of workbook.sheets) {
    const { index, header } = findHeader(sheet.rows, "提交时间");
    const idColumn = header.indexOf("学号/工号");
    const submitColumn = header.indexOf("提交时间");
    const submitted = new Set();
    for (const row of sheet.rows.slice(index + 1)) {
      const id = String(row?.[idColumn] ?? "").trim();
      if (id) seen.add(id);
      if (id && String(row?.[submitColumn] ?? "").trim()) submitted.add(id);
    }
    for (const student of students) if (submitted.has(student.id)) completed.set(student.id, completed.get(student.id) + 1);
  }
  return { total: workbook.sheets.length, completed, seen };
}

function calculateClassScores(students, checkins, homework, config) {
  return students.map((student) => {
    const attendance = checkins.summary.get(student.id);
    const componentScores = {};
    for (const component of config.components) {
      if (component.source === "attendance") {
        componentScores[component.key] = calculateAttendanceScore(attendance, config.attendance);
      } else if (component.source === "homework") {
        componentScores[component.key] = calculateProgressScore(
          homework.completed.get(student.id),
          homework.total,
          config.score_rules[component.rule],
        );
      }
    }
    return {
      ...student,
      checkinTotal: checkins.total,
      absent: attendance.absent,
      late: attendance.late,
      leave: attendance.leave,
      homeworkTotal: homework.total,
      completed: homework.completed.get(student.id),
      componentScores,
      totalScore: calculateWeightedTotal(componentScores, config.components),
    };
  });
}

async function listSpreadsheetFiles(root) {
  const files = [];
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith(".~lock")) continue;
      const full = path.join(directory, entry.name);
      const relative = path.relative(root, full);
      if (entry.isDirectory()) {
        if (/^(outputs?|平时成绩输出|\.git)$/i.test(entry.name)) continue;
        await walk(full);
      } else if (/\.(xls|xlsx)$/i.test(entry.name)) files.push({ full, relative });
    }
  }
  await walk(root);
  return files;
}

function classifyFile(file) {
  const name = path.basename(file);
  if (/学生名单/.test(name)) return "list";
  if (/签到/.test(name)) return "checkin";
  if (/随堂练习|作业活动|作业详情/.test(name)) return "homework";
  if (/平时成绩|成绩模板/.test(name)) return "template";
  return "unknown";
}

async function inspectInput(inputRoot, templateOverride, preset = "exam") {
  const root = path.resolve(inputRoot);
  const presetRules = getPresetRules(preset);
  const files = await listSpreadsheetFiles(root);
  const grouped = new Map();
  let detectedTemplate = templateOverride ? path.resolve(templateOverride) : null;
  const unmatched = [];

  for (const file of files) {
    const type = classifyFile(file.full);
    if (type === "template") {
      if (!detectedTemplate) detectedTemplate = file.full;
      continue;
    }
    if (type === "unknown") {
      unmatched.push(file.full);
      continue;
    }
    const parent = path.dirname(file.full);
    if (!grouped.has(parent)) grouped.set(parent, {});
    grouped.get(parent)[type] = file.full;
  }

  const classes = [];
  const commonCourse = {};
  for (const [directory, filesForClass] of grouped) {
    if (!filesForClass.list || !filesForClass.checkin || !filesForClass.homework) continue;
    const [listWorkbook, checkinWorkbook, homeworkWorkbook] = await Promise.all([
      readWorkbook(filesForClass.list, `inspect-list-${classes.length}`),
      readWorkbook(filesForClass.checkin, `inspect-checkin-${classes.length}`),
      readWorkbook(filesForClass.homework, `inspect-homework-${classes.length}`),
    ]);
    const students = readStudents(listWorkbook);
    const metadata = readCourseMetadata(listWorkbook);
    Object.assign(commonCourse, Object.fromEntries(Object.entries(metadata).filter(([, value]) => value)));
    const checkins = summarizeCheckins(checkinWorkbook, students, DEFAULT_RULES.attendance);
    const homework = summarizeHomework(homeworkWorkbook, students);
    const missingBoth = students.filter((student) => !checkins.seen.has(student.id) && !homework.seen.has(student.id));
    const className = students[0]?.className || path.basename(directory);
    classes.push({
      name: className,
      sequence: metadata.sequence || String(classes.length + 1).padStart(2, "0"),
      list_file: filesForClass.list,
      checkin_file: filesForClass.checkin,
      homework_file: filesForClass.homework,
      output_name: `${metadata.name || "课程"}-${path.basename(directory)}-平时成绩.xlsx`,
      stats: {
        students: students.length,
        checkins: checkins.total,
        homework: homework.total,
        students_missing_from_all_records: missingBoth.map((student) => `${student.id} ${student.name}`),
      },
    });
  }

  if (classes.length === 0) throw new Error("未识别到同时包含学生名单、签到和作业记录的班级目录");
  return {
    schema_version: 1,
    grading_preset: presetRules.preset,
    grading_preset_label: presetRules.preset_label,
    input_root: root,
    output_dir: path.join(root, "平时成绩输出"),
    template: detectedTemplate || defaultTemplate,
    course: {
      name: commonCourse.name || "课程名称待确认",
      code: commonCourse.code || "",
      academic_year: commonCourse.academic_year || "",
      term: commonCourse.term || "",
    },
    attendance: presetRules.attendance,
    score_rules: presetRules.score_rules,
    components: presetRules.components,
    classes,
    inspection: { unmatched_spreadsheets: unmatched },
  };
}

function proposalMarkdown(config) {
  const lines = [
    "# 平时成绩生成预检",
    "",
    `- 课程：${config.course.name}${config.course.code ? `（${config.course.code}）` : ""}`,
    `- 学期：${config.course.academic_year || "待确认"}${config.course.term ? `${config.course.term}季` : ""}`,
    `- 计分方案：${config.grading_preset_label || "考试课"}${config.grading_preset ? `（${config.grading_preset}）` : ""}`,
    `- 模板：${config.template}`,
    `- 输出目录：${config.output_dir}`,
    "",
    "## 已识别班级",
  ];
  for (const item of config.classes) {
    lines.push(
      `- ${item.name}：${item.stats.students}人，${item.stats.checkins}次签到，${item.stats.homework}次作业` +
        (item.stats.students_missing_from_all_records.length
          ? `；完全未匹配：${item.stats.students_missing_from_all_records.join("、")}`
          : ""),
    );
  }
  lines.push("", "## 计分规则");
  for (const component of config.components) {
    if (component.source === "attendance") {
      lines.push(
        `- ${component.label} ${component.weight}%：初始${config.attendance.initial_score}分；旷课/缺勤/未参与每次-${config.attendance.absence_deduction}；迟到每次-${config.attendance.late_deduction}；请假不扣分。`,
      );
    } else if (component.source === "manual") {
      lines.push(`- ${component.label} ${component.weight}%：手工录入，生成时分数留空。`);
    } else {
      const rule = config.score_rules[component.rule];
      if (rule.full_score_ratio !== undefined) {
        lines.push(
          `- ${component.label} ${component.weight}%：完成1次${rule.base_score}分；完成${Math.round(rule.full_score_ratio * 100)}%得100分。`,
        );
      } else {
        lines.push(
          `- ${component.label} ${component.weight}%：完成1次${rule.base_score}分；超过${Math.round(rule.growth_start_ratio * 100)}%后按比例加分，全部完成得100分。`,
        );
      }
    }
  }
  lines.push("- 所有分项和总分均四舍五入为整数。", "", "必须获得用户明确确认后才能执行 generate。", "");
  lines.push("可改用默认方案：考试课（exam）、考查课（assessment），也可按用户要求自定义权重。", "");
  return lines.join("\n");
}

function inlineCell(reference, style, value) {
  return `<c r="${reference}" s="${style}" t="inlineStr"><is><t>${xmlEscape(value)}</t></is></c>`;
}

function numberCell(reference, style, value, formula = null) {
  const formulaXml = formula ? `<f>${xmlEscape(formula)}</f>` : "";
  return `<c r="${reference}" s="${style}" t="n">${formulaXml}<v>${value}</v></c>`;
}

function blankCell(reference, style) {
  return `<c r="${reference}" s="${style}"/>`;
}

function progressFormula(row, completedColumn, totalColumn, rule) {
  const completed = `${completedColumn}${row}`;
  const total = `${totalColumn}${row}`;
  const base = Number(rule.base_score ?? 60);
  if (rule.full_score_ratio !== undefined) {
    const ratio = Number(rule.full_score_ratio);
    return `IF(${completed}=0,0,IF(${completed}>=ROUNDUP(${total}*${ratio},0),100,ROUND(${base}+(${completed}-1)*(100-${base})/(ROUNDUP(${total}*${ratio},0)-1),0)))`;
  }
  const ratio = Number(rule.growth_start_ratio);
  return `IF(${completed}=0,0,IF(${completed}<=ROUNDUP(${total}*${ratio},0),${base},ROUND(${base}+(${completed}-ROUNDUP(${total}*${ratio},0))*(100-${base})/(${total}-ROUNDUP(${total}*${ratio},0)),0)))`;
}

function buildMainSheet(templateXml, classConfig, scores, config) {
  const componentCount = config.components.length;
  const totalColumnIndex = 4 + componentCount;
  const remarkColumnIndex = totalColumnIndex + 1;
  const totalColumn = columnLetter(totalColumnIndex);
  const remarkColumn = columnLetter(remarkColumnIndex);
  const lastColumn = remarkColumn;
  const sheetDataStart = templateXml.indexOf("<sheetData>");
  const sheetDataEnd = templateXml.indexOf("</sheetData>") + "</sheetData>".length;
  const originalSheetData = templateXml.slice(sheetDataStart, sheetDataEnd);
  const originalRows = [...originalSheetData.matchAll(/<row\b[^>]*r="(\d+)"[\s\S]*?<\/row>/g)];
  const headerRows = originalRows.filter((match) => Number(match[1]) <= 4).map((match) => match[0]);
  headerRows[1] = headerRows[1]
    .replace(/<c r="D2"[\s\S]*?<\/c>/, inlineCell("D2", 3, config.course.academic_year || ""))
    .replace(/<c r="F2"[\s\S]*?<\/c>/, inlineCell("F2", 5, config.course.term || ""));
  headerRows[3] = headerRows[3].replace(
    /<c r="A4"[\s\S]*?<\/c>/,
    inlineCell(
      "A4",
      7,
      `课程号：  ${config.course.code || ""}      课序号：   ${classConfig.sequence || ""}     课程名：${config.course.name}`,
    ),
  );

  const row5Cells = [
    inlineCell("A5", 8, "序号"),
    inlineCell("B5", 8, "学号"),
    inlineCell("C5", 8, "姓名"),
    inlineCell("D5", 8, "班级"),
  ];
  const row6Cells = [blankCell("A6", 8), blankCell("B6", 8), blankCell("C6", 8), blankCell("D6", 8)];
  config.components.forEach((component, index) => {
    const column = columnLetter(4 + index);
    row5Cells.push(inlineCell(`${column}5`, 8, `考核项目${index + 1}`));
    row6Cells.push(inlineCell(`${column}6`, 8, `${component.label}${component.weight}%`));
  });
  row5Cells.push(inlineCell(`${totalColumn}5`, 8, "平时成绩总分"), inlineCell(`${remarkColumn}5`, 9, "备注"));
  row6Cells.push(blankCell(`${totalColumn}6`, 8), blankCell(`${remarkColumn}6`, 10));
  const row5 = `<row r="5" ht="15">${row5Cells.join("")}</row>`;
  const row6 = `<row r="6" ht="15">${row6Cells.join("")}</row>`;

  const dataRows = scores.map((student, index) => {
    const row = index + 7;
    const detailRow = index + 3;
    const cells = [
      numberCell(`A${row}`, 11, student.sequence),
      inlineCell(`B${row}`, 12, student.id),
      inlineCell(`C${row}`, 13, student.name),
      inlineCell(`D${row}`, 14, student.className || classConfig.name),
    ];
    config.components.forEach((component, componentIndex) => {
      const column = columnLetter(4 + componentIndex);
      const detailScoreColumn = columnLetter(10 + componentIndex);
      if (component.source === "manual") {
        cells.push(blankCell(`${column}${row}`, 8));
      } else {
        cells.push(numberCell(`${column}${row}`, 8, student.componentScores[component.key], `'计算明细'!${detailScoreColumn}${detailRow}`));
      }
    });
    const weightedTerms = config.components.map((component, componentIndex) => {
      const column = columnLetter(4 + componentIndex);
      return `${column}${row}*${Number(component.weight) / 100}`;
    });
    cells.push(numberCell(`${totalColumn}${row}`, 8, student.totalScore, `ROUND(${weightedTerms.join("+")},0)`));
    cells.push(
      inlineCell(
        `${remarkColumn}${row}`,
        15,
        `旷${student.absent} 迟${student.late} 请${student.leave} 作业${student.completed}/${student.homeworkTotal}`,
      ),
    );
    return `<row r="${row}" ht="15">${cells.join("")}</row>`;
  });

  const footerRowNumber = scores.length + 7;
  const footerCells = [inlineCell(`A${footerRowNumber}`, 16, "任课教师签字：               系部负责人签字：")];
  for (let index = 1; index <= remarkColumnIndex; index += 1) footerCells.push(blankCell(`${columnLetter(index)}${footerRowNumber}`, 16));
  const footerRow = `<row r="${footerRowNumber}" ht="15">${footerCells.join("")}</row>`;
  const newSheetData = `<sheetData>${headerRows.join("")}${row5}${row6}${dataRows.join("")}${footerRow}</sheetData>`;

  let xml = templateXml.slice(0, sheetDataStart) + newSheetData + templateXml.slice(sheetDataEnd);
  xml = xml.replace(/<dimension ref="[^"]+"\/>/, `<dimension ref="A1:${lastColumn}${footerRowNumber}"/>`);
  const columnDefinitions = [
    '<col min="1" max="1" width="7" customWidth="1"/>',
    '<col min="2" max="2" width="14" customWidth="1"/>',
    '<col min="3" max="3" width="12" customWidth="1"/>',
    '<col min="4" max="4" width="22" customWidth="1"/>',
  ];
  for (let index = 0; index < componentCount; index += 1) {
    const column = 5 + index;
    columnDefinitions.push(`<col min="${column}" max="${column}" width="12" customWidth="1"/>`);
  }
  columnDefinitions.push(
    `<col min="${totalColumnIndex + 1}" max="${totalColumnIndex + 1}" width="14" customWidth="1"/>`,
    `<col min="${remarkColumnIndex + 1}" max="${remarkColumnIndex + 1}" width="20" customWidth="1"/>`,
  );
  xml = xml.replace(/<cols>[\s\S]*?<\/cols>/, `<cols>${columnDefinitions.join("")}</cols>`);
  const merges = ["A1:" + lastColumn + "1", "A4:" + lastColumn + "4", "A5:A6", "B5:B6", "C5:C6", "D5:D6"];
  merges.push(`${totalColumn}5:${totalColumn}6`, `A${footerRowNumber}:${lastColumn}${footerRowNumber}`);
  xml = xml.replace(/<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/, `<mergeCells count="${merges.length}">${merges.map((range) => `<mergeCell ref="${range}"/>`).join("")}</mergeCells>`);
  return xml;
}

function buildDetailSheet(scores, config) {
  const componentStartIndex = 10;
  const totalColumnIndex = componentStartIndex + config.components.length;
  const lastColumn = columnLetter(totalColumnIndex);
  const rows = [];
  rows.push(`<row r="1" ht="25.5">${inlineCell("A1", 2, "平时成绩计算明细")}</row>`);
  const headers = ["序号", "学号", "姓名", "班级", "签到次数", "旷课", "迟到", "请假", "完成作业", "作业总数"];
  headers.push(...config.components.map((component) => `${component.label}分`), "平时成绩总分");
  rows.push(`<row r="2" ht="22">${headers.map((header, index) => inlineCell(`${columnLetter(index)}2`, 8, header)).join("")}</row>`);

  for (const [index, student] of scores.entries()) {
    const row = index + 3;
    const cells = [
      numberCell(`A${row}`, 11, student.sequence),
      inlineCell(`B${row}`, 12, student.id),
      inlineCell(`C${row}`, 13, student.name),
      inlineCell(`D${row}`, 14, student.className),
      numberCell(`E${row}`, 8, student.checkinTotal),
      numberCell(`F${row}`, 8, student.absent),
      numberCell(`G${row}`, 8, student.late),
      numberCell(`H${row}`, 8, student.leave),
      numberCell(`I${row}`, 8, student.completed),
      numberCell(`J${row}`, 8, student.homeworkTotal),
    ];
    config.components.forEach((component, componentIndex) => {
      const column = columnLetter(componentStartIndex + componentIndex);
      let formula;
      if (component.source === "attendance") {
        formula = `MAX(${config.attendance.minimum_score},${config.attendance.initial_score}-F${row}*${config.attendance.absence_deduction}-G${row}*${config.attendance.late_deduction})`;
      } else if (component.source === "homework") {
        formula = progressFormula(row, "I", "J", config.score_rules[component.rule]);
      } else {
        cells.push(blankCell(`${column}${row}`, 8));
        return;
      }
      cells.push(numberCell(`${column}${row}`, 8, student.componentScores[component.key], formula));
    });
    const terms = config.components.map((component, componentIndex) => {
      const column = columnLetter(componentStartIndex + componentIndex);
      return `${column}${row}*${Number(component.weight) / 100}`;
    });
    cells.push(numberCell(`${lastColumn}${row}`, 8, student.totalScore, `ROUND(${terms.join("+")},0)`));
    rows.push(`<row r="${row}" ht="18">${cells.join("")}</row>`);
  }
  const lastRow = scores.length + 2;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastColumn}${lastRow}"/><sheetViews><sheetView showGridLines="false" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols><col min="1" max="1" width="7" customWidth="1"/><col min="2" max="2" width="14" customWidth="1"/><col min="3" max="3" width="12" customWidth="1"/><col min="4" max="4" width="20" customWidth="1"/><col min="5" max="${totalColumnIndex + 1}" width="12" customWidth="1"/></cols><sheetData>${rows.join("")}</sheetData><mergeCells count="1"><mergeCell ref="A1:${lastColumn}1"/></mergeCells><autoFilter ref="A2:${lastColumn}${lastRow}"/><pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

function describeComponent(component, config) {
  if (component.source === "attendance") {
    return `初始${config.attendance.initial_score}分；旷课/缺勤/未参与每次扣${config.attendance.absence_deduction}分；迟到每次扣${config.attendance.late_deduction}分；请假不扣分。`;
  }
  if (component.source === "manual") {
    return "手工录入分数；生成时留空，填入分数后参与总分计算。";
  }
  const rule = config.score_rules[component.rule];
  if (rule.full_score_ratio !== undefined) {
    return `未完成为0分；完成1次为${rule.base_score}分；完成${Math.round(rule.full_score_ratio * 100)}%作业为100分，中间按比例增加。`;
  }
  return `未完成为0分；完成1次为${rule.base_score}分；完成量超过${Math.round(rule.growth_start_ratio * 100)}%后按比例增加，全部完成为100分。`;
}

function buildRuleSheet(classConfig, config) {
  const rows = [["计分说明", ""], ["班级", classConfig.name]];
  config.components.forEach((component) => rows.push([`${component.label}（${component.weight}%）`, describeComponent(component, config)]));
  rows.push(
    ["总分", config.components.map((component) => `${component.label}×${component.weight}%`).join(" + ")],
    ["取整规则", "所有分项和总分均四舍五入为整数，不保留小数。"],
    ["签到状态", "请假、教师代签和已签不扣分；未参与按旷课处理。"],
  );
  const xmlRows = rows.map((values, index) => {
    const row = index + 1;
    if (row === 1) return `<row r="1" ht="25.5">${inlineCell("A1", 2, values[0])}</row>`;
    return `<row r="${row}" ht="34">${inlineCell(`A${row}`, 8, values[0])}${inlineCell(`B${row}`, 8, values[1])}</row>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B${rows.length}"/><sheetViews><sheetView showGridLines="false" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols><col min="1" max="1" width="22" customWidth="1"/><col min="2" max="2" width="95" customWidth="1"/></cols><sheetData>${xmlRows.join("")}</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/></worksheet>`;
}

async function createWorkbook(classConfig, scores, config) {
  const template = await ensureXlsx(path.resolve(config.template || defaultTemplate), `template-${classConfig.sequence}`);
  const directory = await extractXlsx(template, `build-${classConfig.sequence}`);
  const sheet1File = path.join(directory, "xl/worksheets/sheet1.xml");
  const templateSheetXml = await fs.readFile(sheet1File, "utf8");
  await fs.writeFile(sheet1File, buildMainSheet(templateSheetXml, classConfig, scores, config));
  await fs.writeFile(path.join(directory, "xl/worksheets/sheet2.xml"), buildDetailSheet(scores, config));
  await fs.writeFile(path.join(directory, "xl/worksheets/sheet3.xml"), buildRuleSheet(classConfig, config));

  const workbookFile = path.join(directory, "xl/workbook.xml");
  let workbookXml = await fs.readFile(workbookFile, "utf8");
  workbookXml = workbookXml
    .replace(/name="[^"]+" sheetId="1"/, 'name="平时成绩" sheetId="1"')
    .replace(/name="[^"]+" sheetId="2"/, 'name="计算明细" sheetId="2"')
    .replace(/name="[^"]+" sheetId="3"/, 'name="计分说明" sheetId="3"')
    .replace(/<calcPr\b[^>]*\/>/, '<calcPr calcMode="auto" fullCalcOnLoad="true" forceFullCalc="true" refMode="A1"/>');
  await fs.writeFile(workbookFile, workbookXml);

  const outputDir = path.resolve(config.output_dir);
  await fs.mkdir(outputDir, { recursive: true });
  const rawDir = await fs.mkdtemp(path.join(os.tmpdir(), "course-grade-output-"));
  const rawFile = path.join(rawDir, classConfig.output_name);
  await createZipFileFromDirectory(directory, rawFile);
  const finalFile = path.join(outputDir, classConfig.output_name);
  await fs.rm(finalFile, { force: true });
  const soffice = await resolveSoffice(false);
  if (soffice) {
    await execFile(soffice, ["--headless", "--convert-to", "xlsx", "--outdir", outputDir, rawFile]);
  } else {
    await fs.copyFile(rawFile, finalFile);
  }
  if (!(await fileExists(finalFile))) throw new Error(`成绩文件生成失败：${finalFile}`);
  return finalFile;
}

async function generate(configFile, confirmed) {
  assertGenerationConfirmed(confirmed);
  const config = JSON.parse(await fs.readFile(path.resolve(configFile), "utf8"));
  validateConfig(config);
  const outputs = [];
  for (const classConfig of config.classes) {
    const [listWorkbook, checkinWorkbook, homeworkWorkbook] = await Promise.all([
      readWorkbook(classConfig.list_file, `list-${classConfig.sequence}`),
      readWorkbook(classConfig.checkin_file, `checkin-${classConfig.sequence}`),
      readWorkbook(classConfig.homework_file, `homework-${classConfig.sequence}`),
    ]);
    const students = readStudents(listWorkbook);
    const checkins = summarizeCheckins(checkinWorkbook, students, config.attendance);
    const homework = summarizeHomework(homeworkWorkbook, students);
    const scores = calculateClassScores(students, checkins, homework, config);
    const output = await createWorkbook(classConfig, scores, config);
    outputs.push({ class: classConfig.name, students: students.length, output });
  }
  return outputs;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const args = { command };
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (token === "--confirmed") args.confirmed = true;
    else if (token.startsWith("--")) {
      const key = token.slice(2).replaceAll("-", "_");
      args[key] = rest[index + 1];
      index += 1;
    }
  }
  return args;
}

function usage() {
  return [
    "用法：",
    "  node grade-calculator.mjs inspect --input <目录> [--template <模板>] [--preset exam|assessment] [--config-output <草案.json>]",
    "  node grade-calculator.mjs generate --config <配置.json> --confirmed",
  ].join("\n");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "inspect") {
    if (!args.input) throw new Error(usage());
    const config = await inspectInput(args.input, args.template, args.preset || "exam");
    validateConfig(config);
    if (args.config_output) {
      const destination = path.resolve(args.config_output);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, JSON.stringify(config, null, 2));
    }
    process.stdout.write(proposalMarkdown(config));
    return;
  }
  if (args.command === "generate") {
    if (!args.config) throw new Error(usage());
    const outputs = await generate(args.config, Boolean(args.confirmed));
    process.stdout.write(`${JSON.stringify(outputs, null, 2)}\n`);
    return;
  }
  throw new Error(usage());
}

export async function isCliEntryPoint(moduleUrl, argvPath) {
  if (!argvPath) return false;
  const modulePath = fileURLToPath(moduleUrl);
  try {
    const [moduleRealPath, argvRealPath] = await Promise.all([fs.realpath(modulePath), fs.realpath(argvPath)]);
    return moduleRealPath === argvRealPath;
  } catch {
    return path.resolve(modulePath) === path.resolve(argvPath);
  }
}

if (await isCliEntryPoint(import.meta.url, process.argv[1])) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
