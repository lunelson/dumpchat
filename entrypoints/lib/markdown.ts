import type { ExtractedTurn } from "./types";

export function normalizeText(value: string): string {
  return value.replace(/\r\n/g, "\n").trim();
}

export function escapeTurnBody(content: string): string {
  return normalizeText(content).replace(/<\/turn\s*>/gi, "&lt;/turn&gt;");
}

function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatTranscriptMarkdown(input: {
  title: string;
  origin: string;
  url: string;
  exportedAt: string;
  turns: ExtractedTurn[];
}): string {
  const chunks = input.turns.map((turn, idx) => {
    const index = String(idx + 1).padStart(3, "0");
    const open = `<turn index="${index}" role="${turn.role}" url="${escapeXmlAttribute(input.url)}">`;
    return [open, escapeTurnBody(turn.content), "</turn>"].join("\n\n");
  });

  return [
    `# ${input.title}`,
    "",
    `- Source: ${input.origin}`,
    `- URL: ${input.url}`,
    `- Exported: ${input.exportedAt}`,
    "- Format: XML-style turn markers with markdown bodies",
    "",
    chunks.join("\n\n"),
  ].join("\n");
}

export function sanitizeFilename(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");

  return cleaned || "conversation-export";
}

export function formatTimestampForFilename(isoTimestamp: string): string {
  return isoTimestamp.replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
}

export function triggerDownload(filename: string, content: string, doc: Document = document): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = doc.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  doc.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
