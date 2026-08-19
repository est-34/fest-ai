import { crc32, deflateRawSync } from "node:zlib";

function cell(value) {
  if (typeof value === "boolean") return value ? "True" : "False";
  const text =
    typeof value === "object" && value !== null
      ? JSON.stringify(value)
      : String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function build_table_artifact(rows, columns, format, stem) {
  const csv = format === "CSV";
  const content = Buffer.from(
    csv
      ? `\uFEFF${[columns.join(","), ...rows.map((row) => columns.map((key) => cell(row[key])).join(","))].join("\r\n")}\r\n`
      : JSON.stringify(rows, null, 2),
  );
  return {
    fileName: `${stem}.${format.toLowerCase()}`,
    mimeType: `${csv ? "text/csv" : "application/json"}; charset=utf-8`,
    contentBase64: content.toString("base64"),
    byteSize: content.length,
    generatedAt: new Date().toISOString(),
  };
}

function formatDate(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value.timestamp === "string") return value.timestamp;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function formatPeriod(report) {
  const from = formatDate(report.period_from);
  const to = formatDate(report.period_to);
  return from && to ? `${from} ~ ${to}` : "";
}

function reportLines(report) {
  const snapshot = report.snapshot || {};
  const metrics = snapshot.metrics || [];
  const edits = report.edit_metadata || {};
  const comparison = snapshot.comparison || {};
  const lines = [
    String(edits.title || report.title),
    `기간: ${formatPeriod(report)}`,
    `생성 시각: ${snapshot.generatedAt ?? "-"}`,
  ];
  if (edits.intro) lines.push("", String(edits.intro));
  lines.push("", "지표");
  if (!metrics.length) {
    lines.push("- 승인된 실적이 없습니다.");
  }
  for (const metric of metrics) {
    const value = metric.value;
    const unit = metric.unit || "";
    const target = metric.target;
    let line =
      `- ${metric.name} (${metric.category}): ${value}${unit}` +
      ` / 목표 ${target}${unit} / 측정 ${metric.measurementCount ?? 0}건` +
      ` / 증빙 ${metric.evidenceCount ?? 0}건`;
    if (metric.comparisonValue != null) {
      const delta = metric.comparisonDelta;
      const signed = delta >= 0 ? `+${delta}` : `${delta}`;
      line += ` / 비교 축제 ${metric.comparisonValue}${unit} (차이 ${signed}${unit})`;
    }
    lines.push(line);
  }
  if (comparison.metrics?.length) {
    lines.push(
      "",
      `비교 축제: ${comparison.festivalId ?? "-"} 같은 기간 승인 실적 ${comparison.metrics.length}건`,
    );
  }
  if (edits.note) lines.push("", "비고", String(edits.note));
  return lines;
}

function toLatin1(text) {
  let out = "";
  let dropped = 0;
  for (const ch of text) {
    if ((ch.codePointAt(0) ?? 0) <= 0xff) out += ch;
    else {
      out += "?";
      dropped++;
    }
  }
  return { text: out, dropped };
}

// shortcut: PDF는 외부 폰트 임베딩 없이 표준 14폰트(Helvetica, Latin-1)만 사용한다; 한글 PDF 출력 요구 시 폰트 임베딩으로 전환한다.
function minimalPdf(lines) {
  const escapePdf = (text) =>
    text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
  const y = 760;
  const streamParts = ["BT", "/F1 11 Tf", "12 TL"];
  let dropped = 0;
  for (const [index, line] of lines.entries()) {
    const converted = toLatin1(line);
    dropped += converted.dropped;
    const safe = escapePdf(converted.text).slice(0, 110);
    streamParts.push(
      index === 0 ? `72 ${y} Td (${safe}) Tj` : `T* (${safe}) Tj`,
    );
  }
  streamParts.push("ET");
  const streamBytes = Buffer.from(streamParts.join("\n"), "latin1");
  const objects = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "latin1"),
    Buffer.from(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "latin1",
    ),
    Buffer.from(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "latin1",
    ),
    Buffer.concat([
      Buffer.from(`<< /Length ${streamBytes.length} >>\nstream\n`, "latin1"),
      streamBytes,
      Buffer.from("\nendstream", "latin1"),
    ]),
  ];
  const chunks = [Buffer.from("%PDF-1.4\n", "latin1")];
  let offset = chunks[0].length;
  const offsets = [0];
  for (const [index, obj] of objects.entries()) {
    offsets.push(offset);
    const entry = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj `, "latin1"),
      obj,
      Buffer.from(" endobj\n", "latin1"),
    ]);
    chunks.push(entry);
    offset += entry.length;
  }
  const xrefOffset = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const pos of offsets.slice(1)) {
    xref += `${String(pos).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref + trailer, "latin1"));
  return { content: Buffer.concat(chunks), dropped };
}

const DOCX_CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ' +
  'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  "</Types>";

const DOCX_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" ' +
  'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" ' +
  'Target="word/document.xml"/>' +
  "</Relationships>";

function escapeXml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function zipEntries(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const raw = Buffer.from(text, "utf8");
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    localParts.push(local, nameBuf, compressed);
    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function minimalDocx(lines) {
  const paragraphs = lines
    .map(
      (line) =>
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`,
    )
    .join("");
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${paragraphs}</w:body></w:document>`;
  return zipEntries([
    ["[Content_Types].xml", DOCX_CONTENT_TYPES],
    ["_rels/.rels", DOCX_RELS],
    ["word/document.xml", documentXml],
  ]);
}

function artifact(content, fileName, mimeType) {
  return {
    fileName,
    mimeType,
    contentBase64: content.toString("base64"),
    byteSize: content.length,
    generatedAt: new Date().toISOString(),
  };
}

export function build_report_artifact(report, exportFormat) {
  const lines = reportLines(report);
  if (exportFormat === "DOCX") {
    return {
      ...artifact(
        minimalDocx(lines),
        `esg-report-${report.id}.docx`,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
      textLossWarning: null,
    };
  }
  const { content, dropped } = minimalPdf(lines);
  return {
    ...artifact(content, `esg-report-${report.id}.pdf`, "application/pdf"),
    textLossWarning: dropped
      ? `PDF는 라틴 문자 전용 표준 폰트만 사용해 한글 ${dropped}자가 '?'로 표시됩니다. 한글이 그대로 필요하면 DOCX로 내보내 주세요.`
      : null,
  };
}
