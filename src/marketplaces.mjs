import { escHtml as esc } from './mail.mjs';

export const worldwide = '/book/worldwide';
export const indiaKindleCutover = '2027-02-27';
export const formats = { paperback: 'Paperback', hardcover: 'Hardcover', kindle: 'Kindle' };
export const markets = {
  IN: { name: 'India', host: 'www.amazon.in', currency: 'INR', formats: ['kindle'] },
  GB: { name: 'United Kingdom', host: 'www.amazon.co.uk', currency: 'GBP' },
  US: { name: 'United States', host: 'www.amazon.com', currency: 'USD' },
  CA: { name: 'Canada', host: 'www.amazon.ca', currency: 'CAD' },
  AU: { name: 'Australia', host: 'www.amazon.com.au', currency: 'AUD' },
  DE: { name: 'Germany', host: 'www.amazon.de', currency: 'EUR' },
  FR: { name: 'France', host: 'www.amazon.fr', currency: 'EUR' },
  IT: { name: 'Italy', host: 'www.amazon.it', currency: 'EUR' },
  ES: { name: 'Spain', host: 'www.amazon.es', currency: 'EUR' },
  NL: { name: 'Netherlands', host: 'www.amazon.nl', currency: 'EUR' },
  IE: { name: 'Ireland', host: 'www.amazon.ie', currency: 'EUR' },
  JP: { name: 'Japan', host: 'www.amazon.co.jp', currency: 'JPY' },
  BR: { name: 'Brazil', host: 'www.amazon.com.br', currency: 'BRL' },
  MX: { name: 'Mexico', host: 'www.amazon.com.mx', currency: 'MXN' },
  PL: { name: 'Poland', host: 'www.amazon.pl', currency: 'PLN' },
  SE: { name: 'Sweden', host: 'www.amazon.se', currency: 'SEK' },
  BE: { name: 'Belgium', host: 'www.amazon.com.be', currency: 'EUR' }
};

// Amazon India's switch takes effect on the local calendar date.
export const todayInIndia = () => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
const validDate = value => typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const priceText = (price, currency) => new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' }).format(price);
const destination = ({ market, asin }) => `https://${markets[market].host}/dp/${asin}`;
export const listingKey = ({ market, format }) => `${market}.${format}`;

export function validateListing(input) {
  const { market, format, published, review, indiaKindle, starts, ends } = input ?? {};
  const code = markets[market];
  if (typeof market !== 'string' || typeof format !== 'string' || !Object.hasOwn(markets, market) ||
    !Object.hasOwn(formats, format) || (code.formats && !code.formats.includes(format))) {
    throw new Error('Choose a marketplace and a format it supports.');
  }
  const asin = typeof input.asin === 'string' ? input.asin.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{10}$/.test(asin)) throw new Error('Enter the 10-character ASIN from the verified Amazon product page.');
  const isbn = typeof input.isbn === 'string' ? input.isbn.trim() : '';
  if (isbn && (!/^97[89]\d{10}$/.test(isbn) || [...isbn].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10)) {
    throw new Error('Enter a valid ISBN-13 or leave it blank.');
  }
  const price = input.price === '' || input.price == null ? null : Number(input.price);
  if (price !== null && (!['string', 'number'].includes(typeof input.price) || !Number.isFinite(price) ||
    price <= 0 || price > 100000 || Math.abs(price * 100 - Math.round(price * 100)) > 0.000001 ||
    (code.currency === 'JPY' && !Number.isInteger(price)))) throw new Error('Enter a valid local price or leave it blank.');
  if (typeof published !== 'boolean' || (starts && !validDate(starts)) || (ends && !validDate(ends)) || (starts && ends && starts >= ends)) {
    throw new Error('Check the publishing status and the availability dates.');
  }
  if (indiaKindle && (market !== 'US' || format !== 'kindle')) throw new Error('India availability applies to the Amazon.com Kindle listing.');
  return { market, format, asin, isbn, price, published, review: review === true, indiaKindle: indiaKindle === true,
    starts: starts || '', ends: ends || '' };
}

export function publicListings(saved, date = todayInIndia()) {
  const listings = [];
  for (const row of Array.isArray(saved) ? saved : []) {
    let item;
    try { item = validateListing(row); } catch { continue; }
    if (!item.published || !validDate(row.verifiedOn) || (item.starts && item.starts > date) || (item.ends && item.ends <= date)) continue;
    if (item.market === 'IN' && date >= indiaKindleCutover) continue;
    listings.push({ ...item, url: destination(item), region: item.market, verifiedOn: row.verifiedOn });
  }
  const usKindle = listings.find(item => item.market === 'US' && item.format === 'kindle' && item.indiaKindle);
  if (usKindle && !listings.some(item => item.market === 'IN' && item.format === 'kindle')) {
    listings.push({ ...usKindle, region: 'IN' });
  }
  return listings;
}

// Saved settings replace the matching static marketplace + format row, including
// withdrawals. Keep this raw merged view for the admin editor; publicListings
// applies validation, dates, publication state, and India Kindle fallback once.
export function mergedListingRows(book, saved) {
  const savedRows = Array.isArray(saved) ? saved : [];
  const savedKeys = new Set(savedRows
    .filter(row => row && typeof row.market === 'string' && typeof row.format === 'string')
    .map(listingKey));
  const staticRows = (Array.isArray(book.marketplaceListings) ? book.marketplaceListings : [])
    .filter(row => row && !savedKeys.has(listingKey(row)));
  return [...staticRows, ...savedRows];
}

export const marketSlot = (name, fallback = '') => `<!--market:${name}-->${fallback}<!--/market:${name}-->`;
export const markListings = '<!--market:listings-->';
export const endListings = '<!--/market:listings-->';
export function catalogFor(book, rows, date = todayInIndia()) {
  const savedRows = Array.isArray(rows) ? rows : [];
  const kdp = book.launchConfirmed ? publicListings(mergedListingRows(book, savedRows), date) : [];
  const indian = book.launchConfirmed ? book.retailers.filter(r => r.url && / (Paperback|Hardcover)$/.test(r.name)).map(r => ({
    region: 'IN', market: 'IN', format: r.name.split(' ').at(-1).toLowerCase(), label: r.name, url: r.url,
    name: r.name.replace(/ (Paperback|Hardcover)$/, '').replace(/^Amazon$/, 'Amazon India'), isbn: book.editions.find(e => r.name.endsWith(e.name))?.isbn,
    price: null, publisher: book.publisher
  })) : [];
  const all = [...indian, ...kdp.map(row => ({
    ...row, label: row.format === 'kindle' ? 'Kindle' : `Amazon ${formats[row.format]}`,
    name: `Amazon ${markets[row.market].name}`, publisher: 'KDP edition'
  }))];
  return { all, kdp };
}

function retailerLink(row) {
  return `<a href="${esc(row.url)}" rel="noopener" data-track="retailer_click" data-label="${esc(row.label)}" data-market="${row.market}" data-retail-format="${row.format}">${esc(row.name)} · ${formats[row.format]}</a>`;
}

function marketHtml(catalog, type, book) {
  let all = catalog.all;
  if (type === 'reviews') {
    all = catalog.kdp.filter(r => r.review).map(r => ({ ...r, name: `Amazon ${markets[r.market].name}`, url: `https://${markets[r.market].host}/review/create-review?asin=${r.asin}` }));
    if (book.reviewUrl && /^https:\/\/www\.amazon\.in\/review\/create-review\?asin=[A-Z0-9]{10}$/.test(book.reviewUrl)) {
      all = [{ region: 'IN', market: 'IN', format: 'paperback', name: 'Amazon India', url: book.reviewUrl }, ...all];
    }
  }
  if (!book.launchConfirmed) return '';
  const ids = Object.keys(markets).filter(region => type !== 'reviews' || all.some(row => row.region === region));
  const groups = ids.map(region => {
    const rows = all.filter(row => row.region === region);
    if (!rows.length) return '';
    const links = rows.map(row => {
      const a = type === 'reviews'
        ? `<a href="${esc(row.url)}" rel="noreferrer" data-track="review_click" data-label="amazon" data-market="${row.market}" data-retail-format="${row.format}">${esc(row.name)} · ${formats[row.format]}</a>`
        : retailerLink(row);
      const details = row.asin ? [row.publisher, `ASIN ${row.asin}`, row.isbn && `ISBN ${row.isbn}`, row.price != null && priceText(row.price, markets[row.market].currency)].filter(Boolean).join(' · ') : '';
      return `<li>${a}${details ? ` <small>${esc(details)}</small>` : ''}</li>`;
    }).join('');
    return `<section data-market-group="${region}"><h3>${markets[region].name}</h3><ul>${links}</ul></section>`;
  }).join('');
  const heading = type === 'reviews' ? 'Find your edition to leave a review' : 'Where to buy worldwide';
  const list = type === 'directory' ? groups : `<details class="market-all"><summary>${heading}</summary>${groups || '<p>Check back as more editions become available.</p>'}</details>`;
  const options = ids.map(id => `<option value="${id}">${markets[id].name}</option>`).join('');
  return `<div class="marketplaces" data-marketplaces="${type}">
<div class="market-control" hidden><label for="market-${type}">${type === 'reviews' ? 'Purchase region' : 'Shopping region'}</label>
<select id="market-${type}" data-market-select><option value="">All regions</option>${options}</select></div>
<p class="muted" role="status" data-market-status hidden></p><div data-market-recommended hidden></div>
${list}
${type === 'buy' ? `<a href="${worldwide}">Worldwide buying guide</a>` : ''}
</div>`;
}

export function renderMarketSlots(body, catalog, book, siteUrl) {
  return body.replace(/<!--market:(buy|directory|reviews|schema)-->([\s\S]*?)<!--\/market:\1-->/g, (_, type) => {
    if (type !== 'schema') return marketHtml(catalog, type, book);
    const editions = Map.groupBy(catalog.kdp, item => `${item.format}-${item.asin}`);
    const workExample = [...editions].map(([key, offers]) => {
      const { format, isbn, asin } = offers[0];
      return { '@type': 'Book', '@id': `${siteUrl}/book#kdp-${key}`, name: book.title, bookEdition: 'KDP edition',
        bookFormat: `https://schema.org/${{ paperback: 'Paperback', hardcover: 'Hardcover', kindle: 'EBook' }[format]}`,
        ...(isbn && { isbn }), identifier: { '@type': 'PropertyValue', propertyID: 'ASIN', value: asin },
        offers: offers.filter(row => row.price !== null).map(row => ({ '@type': 'Offer', url: row.url, price: row.price,
          priceCurrency: markets[row.market].currency, eligibleRegion: row.region })) };
    });
    if (!workExample.length) return '';
    const ld = { '@context': 'https://schema.org', '@type': 'Book', '@id': `${siteUrl}/book#book`, workExample };
    return `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;
  });
}

export function marketplaceMarkdown(catalog) {
  return Object.keys(markets).map(region => {
    const rows = catalog.all.filter(row => row.region === region);
    if (!rows.length) return '';
    return `## ${markets[region].name}\n\n${rows.map(row => `- [${row.name} · ${formats[row.format]}](${row.url})${row.asin ? ` · KDP ASIN ${row.asin}` : ''}${row.isbn ? ` · ISBN ${row.isbn}` : ''}${row.price != null ? ` · ${priceText(row.price, markets[row.market].currency)}` : ''}`).join('\n')}\n`;
  }).filter(Boolean).join('\n');
}
