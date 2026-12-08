import { readSheet } from "read-excel-file/browser";

const pad = (n: number) => String(n).padStart(2, "0");

/** Excel dates carry no time zone; read-excel-file returns them as UTC, so format with UTC parts. */
function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    const d = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    const hasTime = v.getUTCHours() || v.getUTCMinutes() || v.getUTCSeconds();
    return hasTime ? `${d} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}` : d;
  }
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Reads the first sheet of an .xlsx file in the browser and returns it as CSV text for the importer. */
export async function xlsxToCsv(file: File): Promise<string> {
  const rows = await readSheet(file);
  return rows.map((r) => r.map(cell).join(",")).join("\n");
}

export const isExcel = (name: string) => /\.xlsx$/i.test(name);
