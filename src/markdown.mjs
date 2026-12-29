// Only these public pages offer Markdown. The build omits /read.md while the chapter is gated.
export const markdownAlternates = new Map([
  ['/', 'llms.md'],
  ['/book', 'book.md'],
  ['/read', 'read.md'],
  ['/developer', 'developer.md'],
]);

export function prefersMarkdown(accept = '') {
  const quality = new Map();
  for (const range of accept.toLowerCase().split(',')) {
    const [type, ...parameters] = range.split(';').map(value => value.trim());
    if (type !== 'text/markdown' && type !== 'text/html') continue;
    const weight = parameters.find(value => value.startsWith('q='));
    const q = weight ? Number(weight.slice(2)) : 1;
    if (q >= 0 && q <= 1) quality.set(type, q);
  }
  const markdown = quality.get('text/markdown') || 0;
  return markdown > 0 && markdown >= (quality.get('text/html') || 0);
}
