export const documentTypes = [".csv", ".tsv", ".md", ".txt", ".json", ".log", ".docx", ".xlsx", ".pptx", ".pdf"];
export const maxDocuments = 4;
export const documentBytes = 48 * 1024;
export type AssignmentDocument = { name: string; text: string };
export function supportedDocument(name: string) {
  return (
    name.length <= 160 &&
    !/[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/.test(name) &&
    documentTypes.some(
      (ext) => name.toLowerCase().endsWith(ext) && name.length > ext.length,
    )
  );
}
export function usableText(value: string) {
  return (
    !!value.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]/.test(value)
  );
}
export function validDocuments(docs: AssignmentDocument[]) {
  return (
    docs.length > 0 &&
    docs.length <= maxDocuments &&
    new Set(docs.map((d) => d.name)).size === docs.length &&
    docs.every((d) => supportedDocument(d.name) && usableText(d.text)) &&
    docs.reduce((sum, d) => sum + new TextEncoder().encode(d.text).length, 0) <=
      documentBytes
  );
}
