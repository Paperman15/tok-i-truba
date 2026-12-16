#!/usr/bin/env node
/**
 * Экспорт заявок из data/leads.jsonl в CSV (для Excel).
 *
 * Запуск:
 *   npm run leads:csv
 *   node scripts/export-leads.mjs path/to/leads.jsonl path/to/leads.csv
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const inputFile = path.resolve(process.argv[2] || path.join(rootDir, 'data', 'leads.jsonl'));
const outputFile = path.resolve(process.argv[3] || path.join(rootDir, 'data', 'leads.csv'));

const columns = [
  ['id', 'Номер'],
  ['createdAt', 'Дата и время (UTC)'],
  ['name', 'Имя'],
  ['phone', 'Телефон'],
  ['serviceLabel', 'Услуга'],
  ['comment', 'Комментарий'],
  ['details', 'Расчёт с сайта'],
  ['source', 'Источник'],
];

function escapeCsv(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function main() {
  if (!fs.existsSync(inputFile)) {
    console.error(`Файл с заявками не найден: ${inputFile}`);
    console.error('Заявок пока нет — файл создастся после первой отправки формы.');
    process.exitCode = 1;
    return;
  }

  const lines = fs
    .readFileSync(inputFile, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim());

  const records = [];
  for (const [index, line] of lines.entries()) {
    try {
      records.push(JSON.parse(line));
    } catch {
      console.warn(`Строка ${index + 1} пропущена: некорректный JSON.`);
    }
  }

  const csvRows = [
    columns.map(([, title]) => escapeCsv(title)).join(';'),
    ...records.map((record) =>
      columns.map(([key]) => escapeCsv(record[key])).join(';')
    ),
  ];

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  // BOM + точка с запятой — чтобы Excel корректно открыл кириллицу.
  fs.writeFileSync(outputFile, `\uFEFF${csvRows.join('\r\n')}\r\n`, 'utf8');

  console.log(`Экспортировано заявок: ${records.length}`);
  console.log(`Файл: ${outputFile}`);
}

main();
