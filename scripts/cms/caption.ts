// The CMS's caption helpers, shared by the panel and scripts/check-cms.mjs. Pure: no DOM, no fs.

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// A caption suggested from the scan's file name: «25_07Jul_R2_Kentmere-400_03» → «julio de 2025 · Kentmere 400»,
// «26_02Feb_03Mar_Kentmere-400_19» → «febrero y marzo de 2026 · Kentmere 400»; null when the name says
// neither (a lab's «26938-4-scan-2»). The NN- order prefix and the extension are ignored.
export function suggestCaption(file: string | null): string | null {
  const stem = (file ?? '').replace(/\.[a-z]+$/i, '').replace(/^\d+-(?=\d\d_)/, '');
  const match = /^(\d\d)_((?:\d\d[a-z]{3}_)+)(?:R\d+_)?([a-z][a-z0-9]*(?:-[a-z0-9]+)*)_\d+(?:_|$)/i.exec(stem);
  if (!match) return null;
  const months = match[2].split('_').filter(Boolean).map((part) => MONTHS[Number(part.slice(0, 2)) - 1]);
  if (!months.length || months.some((month) => !month)) return null;
  const date = `${months.length > 1 ? `${months.slice(0, -1).join(', ')} y ${months.at(-1)}` : months[0]} de 20${match[1]}`;
  return `${date} · ${match[3].replace(/-/g, ' ')}`;
}

// «Pegar pies»: one caption per line for `rows` rows in order. A blank line leaves its row as it is
// (null); lines past the rows are counted in `extra`; `invalid` lists the rows whose line the API would
// refuse (over 120 characters, or a tab or other control character, as from a spreadsheet's columns).
export function planPaste(text: string, rows: number) {
  const lines = text.replace(/\r/g, '').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const captions = Array.from({ length: rows }, (_, i) => lines[i]?.trim() || null);
  const invalid = captions.flatMap((caption, i) => (caption && (caption.length > 120 || /\p{Cc}/u.test(caption)) ? [i] : []));
  return { captions, extra: Math.max(0, lines.length - rows), invalid };
}
