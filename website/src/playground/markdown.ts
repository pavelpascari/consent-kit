// Just enough Markdown to show the documents @consent-kit/documents writes: headings, paragraphs,
// lists, tables, block quotes, rules, hard line breaks, **bold**, `code` and links. Every piece of
// text is escaped first, so the registry (which the visitor types) can never inject markup.

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** Only http(s) and mailto links, and site-relative or in-page ones: never `javascript:`. */
function safeHref(href: string): string | null {
  return /^(https?:|mailto:|\/|#)/i.test(href) ? href : null;
}

function inline(text: string): string {
  // Code spans first, so nothing inside them is formatted.
  return text
    .split(/(`[^`]*`)/)
    .map((part) => {
      if (part.length > 1 && part.startsWith('`') && part.endsWith('`')) return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      let html = escapeHtml(part);
      html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label: string, href: string) => {
        const url = safeHref(href.replace(/&#38;/g, '&'));
        return url === null ? match : `<a href="${escapeHtml(url)}">${label}</a>`;
      });
      html = html.replace(/&#60;((?:https?:|mailto:)[^\s&]+(?:&#38;[^\s&]+)*)&#62;/g, (_match, href: string) => {
        const url = href.replace(/&#38;/g, '&');
        return `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
      });
      return html;
    })
    .join('');
}

function cells(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const result: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const char = trimmed[i];
    if (char === '\\' && i + 1 < trimmed.length) {
      current += trimmed[i + 1];
      i++;
    } else if (char === '|') {
      result.push(current.trim());
      current = '';
    } else current += char;
  }
  result.push(current.trim());
  return result;
}

const cellHtml = (text: string) => inline(text).replace(/&#60;br&#62;/g, '<br>');

/** Renders Markdown to HTML. Headings are shifted by `headingOffset` levels (h1 → h3 with 2). */
export function renderMarkdown(markdown: string, headingOffset = 0): string {
  const lines = markdown.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i++;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(6, (heading[1] ?? '#').length + headingOffset);
      out.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`);
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }
    if (line.startsWith('>')) {
      const quoted: string[] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('>')) quoted.push((lines[i++] ?? '').replace(/^>\s?/, ''));
      out.push(`<blockquote>${renderMarkdown(quoted.join('\n'), headingOffset)}</blockquote>`);
      continue;
    }
    if (line.trimStart().startsWith('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) {
      const header = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').trimStart().startsWith('|')) rows.push(cells(lines[i++] ?? ''));
      out.push(
        '<div class="pg-table-scroll"><table><thead><tr>' +
          header.map((cell) => `<th scope="col">${cellHtml(cell)}</th>`).join('') +
          '</tr></thead><tbody>' +
          rows.map((row) => `<tr>${row.map((cell) => `<td>${cellHtml(cell)}</td>`).join('')}</tr>`).join('') +
          '</tbody></table></div>',
      );
      continue;
    }
    const bullet = /^(\s*)([-*]|\d+\.)\s+/;
    if (bullet.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && bullet.test(lines[i] ?? '')) {
        let item = (lines[i++] ?? '').replace(bullet, '');
        // Continuation lines, indented under the item.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i] ?? '') && !bullet.test(lines[i] ?? '')) item += `\n${(lines[i++] ?? '').trim()}`;
        items.push(item);
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((item) => `<li>${paragraphText(item)}</li>`).join('')}</${tag}>`);
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && !/^(#{1,6}\s|>|\s*\||\s*([-*]|\d+\.)\s|-{3,}\s*$)/.test(lines[i] ?? '')) {
      paragraph.push(lines[i++] ?? '');
    }
    if (paragraph.length === 0) paragraph.push(lines[i++] ?? '');
    out.push(`<p>${paragraphText(paragraph.join('\n'))}</p>`);
  }
  return out.join('\n');
}

/** Lines of one paragraph: two trailing spaces are a hard break, a plain newline is a space. */
function paragraphText(text: string): string {
  return text
    .split('\n')
    .map((line, index, all) => inline(line.replace(/\s+$/, '')) + (index < all.length - 1 ? (/ {2,}$/.test(line) ? '<br>' : ' ') : ''))
    .join('');
}
