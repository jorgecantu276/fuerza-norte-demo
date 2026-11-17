import { parse } from 'csv-parse/sync';
import { expirationAfterPaidThroughDate } from './domain-calendar';

export const memberCsvByteLimit = 256 * 1024;
const memberCsvRowLimit = 1_000;
const requiredColumns = ['nombre', 'correo', 'vigente_hasta'];

export interface MemberImportRow {
  line: number;
  name: string;
  email: string;
  paidThroughDate: string | null;
  status: 'ready' | 'existing' | 'invalid';
  message?: string;
}

export interface ParsedMemberRow extends MemberImportRow {
  expiry: Date | null;
}

export class MemberCsvError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = 'MemberCsvError';
  }
}

export function normalizeMemberName(value: unknown): string | null {
  if (typeof value !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) return null;
  const name = value.trim().replace(/\s+/g, ' ');
  return name.length >= 2 && name.length <= 100 ? name : null;
}

export function normalizeMemberEmail(value: unknown): string | null {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null;
  const email = value.trim().toLowerCase();
  return email.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

interface CsvRecord {
  record: string[];
  info: { lines: number };
}

function readCsv(value: string): CsvRecord[] {
  const firstLine = value.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).find((line) => line.trim());
  try {
    // The library's array overload omits the per-record wrapper from its types.
    return parse(value, {
      bom: true,
      delimiter: firstLine?.includes(';') ? ';' : ',',
      record_delimiter: ['\r\n', '\n', '\r'],
      info: true,
      max_record_size: 16 * 1024,
      relax_column_count: true,
      skip_empty_lines: true,
      trim: true,
    }) as unknown as CsvRecord[];
  } catch (error) {
    const line = error instanceof Error && 'lines' in error && Number.isInteger(error.lines) ? error.lines : null;
    throw new MemberCsvError(line ? `El formato del CSV no es válido cerca de la fila ${line}.` : 'El formato del CSV no es válido.');
  }
}

function validateRow({ record, info }: CsvRecord, indices: number[]): ParsedMemberRow {
  const [rawName = '', rawEmail = '', date = ''] = indices.map((index) => record[index]?.trim());
  const name = normalizeMemberName(rawName);
  const email = normalizeMemberEmail(rawEmail);
  const expiry = date ? expirationAfterPaidThroughDate(date) : null;
  const issues: string[] = [];
  if (record.length !== requiredColumns.length) issues.push('Se requieren tres columnas.');
  if (!name) issues.push('Escribe un nombre de 2 a 100 caracteres.');
  if (!email) issues.push('Escribe un correo electrónico válido.');
  if (date && !expiry) issues.push('Escribe una fecha válida con el formato AAAA-MM-DD.');
  return {
    line: info.lines,
    name: name ?? rawName.slice(0, 100),
    email: email ?? rawEmail.slice(0, 120),
    paidThroughDate: date ? date.slice(0, 24) : null,
    expiry,
    status: issues.length ? 'invalid' : 'ready',
    ...(issues.length ? { message: issues.join(' ') } : {}),
  };
}

export function parseMemberCsv(value: string): ParsedMemberRow[] {
  if (Buffer.byteLength(value, 'utf8') > memberCsvByteLimit) throw new MemberCsvError('El CSV supera los 256 KB.', 413);
  const [header, ...records] = readCsv(value);
  const columns = header?.record.map((column) => column.trim().toLowerCase()) ?? [];
  const indices = requiredColumns.map((name) => columns.indexOf(name));
  if (columns.length !== requiredColumns.length || indices.some((index) => index < 0)) {
    throw new MemberCsvError('Usa los encabezados nombre, correo y vigente_hasta.');
  }
  if (records.length === 0) throw new MemberCsvError('Agrega al menos un socio al CSV.');
  if (records.length > memberCsvRowLimit) throw new MemberCsvError('El CSV admite hasta 1,000 socios a la vez.', 413);

  const rows = records.map((record) => validateRow(record, indices));
  const firstByEmail = new Map<string, ParsedMemberRow>();
  for (const row of rows) {
    const email = normalizeMemberEmail(row.email);
    if (!email) continue;
    const first = firstByEmail.get(email);
    if (first) {
      if (first.status !== 'invalid') first.message = 'Este correo se repite en el CSV.';
      first.status = 'invalid';
      row.status = 'invalid';
      row.message = `Este correo ya aparece en la fila ${first.line}.`;
    } else {
      firstByEmail.set(email, row);
    }
  }
  return rows;
}
