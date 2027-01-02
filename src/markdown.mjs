// Only these public pages offer Markdown. The build omits /read.md while the chapter is gated.
export const markdownAlternates = new Map([
  ['/', 'llms.md'],
  ['/book', 'book.md'],
  ['/book/worldwide', 'book/worldwide.md'],
  ['/films', 'films.md'],
  ['/read', 'read.md'],
  ['/developer', 'developer.md'],
]);

export function prefersMarkdown(accept = '') {
  const ranges = String(accept || '').toLowerCase().split(',').map(range => {
    const [type, ...parameters] = range.split(';').map(value => value.trim());
    const weight = parameters.find(value => value.startsWith('q='));
    const quality = weight ? Number(weight.slice(2)) : 1;
    return { type, quality };
  });
  const qualityFor = mediaType => {
    const [major] = mediaType.split('/');
    let specificity = -1;
    let quality = 0;
    for (const range of ranges) {
      if (!Number.isFinite(range.quality) || range.quality < 0 || range.quality > 1) continue;
      const match = range.type === mediaType ? 2 : range.type === `${major}/*` ? 1 : range.type === '*/*' ? 0 : -1;
      if (match < 0) continue;
      if (match > specificity) {
        specificity = match;
        quality = range.quality;
      } else if (match === specificity) quality = Math.max(quality, range.quality);
    }
    return quality;
  };
  const markdown = qualityFor('text/markdown');
  const html = qualityFor('text/html');
  return markdown > 0 && markdown > html;
}
