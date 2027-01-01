import fs from 'node:fs';

export function renderFilms({ page, webPage, websiteLD, personLD, bookLD, chapterLive, origin, esc, av }) {
  const films = JSON.parse(fs.readFileSync(new URL('../content/films.json', import.meta.url), 'utf8'));
  for (const film of films) {
    if (!/^[a-z0-9-]+$/.test(film.slug)) throw new Error('Invalid film slug');
    film.route = '/films/' + film.slug;
    film.src = '/assets/films/' + film.slug + '.mp4';
    film.poster = '/assets/img/films/' + film.slug + '.jpg';
    film.size = (fs.statSync(new URL('..' + film.src, import.meta.url)).size / 1e6).toFixed(1);
  }
  // Use the plain text of our English WebVTT cues for a readable, no-script transcript.
  function transcript(film) {
    const vtt = fs.readFileSync(new URL('../assets/films/' + film.slug + '.vtt', import.meta.url), 'utf8');
    const lines = vtt.trim().split(/\r?\n(?:[ \t]*\r?\n)+/).slice(1).map(block => {
      const cue = block.split(/\r?\n/);
      const time = cue.findIndex(line => line.includes(' --> '));
      return time < 0 ? '' : cue.slice(time + 1).join(' ').trim();
    }).filter(Boolean);
    if (!lines.length) throw new Error('Missing caption text for ' + film.slug);
    return lines;
  }
  const [trailer] = films;
  const reader = films.find(f => f.slug === 'for-someone');
  const originals = films.filter(f => f !== reader);
  const head = `<link rel="stylesheet" href="/assets/films.css?v=${av('films.css')}">
<script defer src="/assets/films.js?v=${av('films.js')}"></script>`;
  const play = `<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>`;
  const watch = `<a class="film-trigger" href="${trailer.route}" data-trailer>${play} Watch trailer <span>0:${trailer.seconds}</span></a>`;
  const poster = f => `<span class="film-poster"><img src="${f.poster}" width="640" height="800" alt="" loading="lazy" decoding="async">
    <span class="film-play" aria-hidden="true">${play}</span><span class="film-time">0:${f.seconds}</span></span>`;
  const url = (f, source) => `${origin}${f.route}?utm_source=${source}&utm_medium=share&utm_campaign=book_films&utm_content=${f.slug}`;
  function actions(f, compact = false) {
    const message = f === reader ? 'I thought of you when I saw this.' : f.title + ' · A short film by Aakash Priyadarshi';
    return `<div class="film-actions" data-film="${f.slug}">
      <a href="https://wa.me/?text=${encodeURIComponent(message + '\n' + url(f, 'whatsapp'))}" data-film-action="whatsapp" target="_blank" rel="noreferrer" aria-label="Share ${esc(f.title)} on WhatsApp">WhatsApp</a>
      <a href="${f.src}" download="${f.slug}.mp4" data-film-action="download" aria-label="Download ${esc(f.title)} for Instagram, ${f.size} MB">Download${compact ? '' : ' MP4'} · ${f.size} MB</a>
      ${compact ? '' : `<button hidden type="button" data-copy="${esc(url(f,'copy'))}">Copy link</button>
      <button hidden type="button" data-send>Share video</button>
      <span role="status"></span>`}
    </div>`;
  }
  const player = f => `<div class="film-screen">
    <video controls playsinline preload="none" width="720" height="1280" src="${f.src}" poster="${f.poster}" aria-label="${esc(f.title)}">
      <track kind="captions" src="/assets/films/${f.slug}.vtt" srclang="en" label="English">
      <a href="${f.src}">Open the video</a>
    </video>
    <p role="status" hidden>Having trouble playing this film? <a href="${f.src}" download>Save the MP4</a> to watch it on your device.</p>
  </div>`;
  const ctas = `<div class="row film-next">
    ${chapterLive ? '<a href="/read" class="btn btn-primary" data-track="excerpt_cta" data-film-action="chapter">Read Chapter One free</a>' : ''}
    <a href="/book#editions" class="btn btn-ghost" data-film-action="editions">Get your copy</a></div>`;
  const cinema = (f, inGallery) => `<dialog class="cinema" aria-label="${esc(f.title)}" data-film="${f.slug}">
    <form method="dialog"><h2 class="h3">${esc(f.title)}</h2>
    <button type="submit" aria-label="Close film" autofocus>×</button></form>
    <template>${player(f)}</template>
    ${f === reader ? '' : `<div class="cinema-end" hidden>${ctas}</div>`}
    ${inGallery ? actions(f) : `<div class="cinema-links"><a href="${f.route}#share">Share trailer</a><a href="/films">All films</a></div>`}
  </dialog>`;
  const dialog = cinema(trailer, false);
  const galleryPlayers = films.map(f => cinema(f, true)).join('');
  const feature = `<section class="film-feature"><div class="container">
    <a href="${trailer.route}" data-trailer aria-label="Watch ${esc(trailer.title)}">${poster(trailer)}</a>
    <div class="stack"><p class="eyebrow">A short film · ${trailer.seconds} seconds</p>
    <h2 class="h2">When was the last time someone told you it was <em>okay to cry?</em></h2>
    <p class="lead">On a bench at sunset, Aarav asks his father why boys can’t cry.</p>
    <div class="row"><a href="${trailer.route}" data-trailer class="btn btn-primary">${play} Watch the short film</a>
    <a class="film-more" href="/films">Watch &amp; share all films →</a></div></div>
  </div></section>`;
  function gallery() {
    return `<div class="film-grid">${originals.map(f => `<article>
      <a class="film-tile" href="${f.route}" data-play-film>${poster(f)}
      <span class="eyebrow">${esc(f.format)}</span><h3 class="h3">${esc(f.title)}</h3></a>
      ${actions(f, true)}</article>`).join('\n')}</div>`;
  }
  const personal = `<div class="film-personal"><a href="${reader.route}" class="film-mini" data-play-film aria-label="Watch ${esc(reader.title)}">${poster(reader)}</a>
    <div><p class="eyebrow">Reader’s cut · ${reader.seconds} seconds</p>
    <a href="${reader.route}" data-play-film class="h3">${esc(reader.title)}</a>
    <p class="muted">This cut ends with the dedication. Send it to someone who’s always been strong for you.</p>
    ${actions(reader, true)}</div></div>`;
  const sharing = `<p class="muted film-tip">Send a link on WhatsApp, or download a vertical video for Instagram Stories and Reels.</p>`;
  const thanks = `<section class="container film-thanks" id="films">
    <h2 class="h2">Did this story remind you of someone?</h2>
    <p>Sometimes it’s easier to send a story than to find the words yourself.</p>
    ${personal}<h3 class="h3">More films to share</h3>${sharing}${gallery()}
  </section>${galleryPlayers}`;
  const title = 'Stories Beyond the Pages';
  const index = page({
    route: '/films', current: '/films', head, title: 'Short films from ' + bookLD.name + ' | Aakash Priyadarshi',
    desc: 'Watch and share three short films about fathers, sons and the courage to cry, inspired by A Happy Man Who Didn’t Cry by Aakash Priyadarshi.',
    og: 'films/og-' + trailer.slug + '.jpg',
    jsonld: [websiteLD, personLD, webPage('/films', title, { mainEntity: { '@type': 'ItemList',
      itemListElement: films.map((f,i) => ({ '@type': 'ListItem', position: i + 1, name: f.title, url: origin + f.route })) } })],
    body: `<section class="container film-library" data-film="library">
      <p class="eyebrow">Short films by Aakash Priyadarshi</p>
      <h1 class="h1">Stories <em>Beyond the Pages</em></h1>
      <p class="lead">Three films inspired by <a href="/book">${esc(bookLD.name)}</a>.</p>
      ${sharing}<h2 class="sr-only">Choose a film</h2>${gallery()}${personal}
      ${ctas}</section>${galleryPlayers}`,
  });
  function watchPage(f) {
    const name = f.title + ' — ' + f.format;
    const lines = transcript(f);
    const id = origin + f.route + '#video';
    const video = {
      '@type': 'VideoObject', '@id': id, name: f.title, description: f.description,
      url: origin + f.route, mainEntityOfPage: { '@id': origin + f.route + '#page' },
      thumbnailUrl: origin + f.poster, contentUrl: origin + f.src, encodingFormat: 'video/mp4',
      isAccessibleForFree: true, transcript: lines.join('\n'),
      uploadDate: f.uploaded, duration: `PT${f.seconds}S`, inLanguage: 'en',
      creator: { '@id': personLD['@id'] }, isBasedOn: { '@id': bookLD['@id'] },
    };
    return page({
      route: f.route, current: '/films', title: name + ' | ' + bookLD.name, desc: f.description,
      og: 'films/og-' + f.slug + '.jpg', ogType: 'video.other',
      head: head + `\n<meta property="og:video" content="${video.contentUrl}"><meta property="og:video:type" content="video/mp4">
<meta property="og:video:width" content="720"><meta property="og:video:height" content="1280">`,
      jsonld: [websiteLD, personLD, bookLD, webPage(f.route, name, { mainEntity: { '@id': id } }), video],
      body: `<article class="container film-watch" data-film="${f.slug}">
        ${player(f)}
        <div class="stack">
          <a class="film-more" href="/films">← All films</a>
          <p class="eyebrow">${esc(f.format)} · ${f.seconds} seconds</p>
          <h1 class="h1">${esc(f.title)}</h1><p class="lead">${esc(f.description)}</p>
          <p class="muted">Inspired by <a href="/book">${esc(bookLD.name)}</a> by <a href="/about">${esc(personLD.name)}</a>.</p>
          <details class="film-transcript"><summary>Read the transcript</summary>
            ${lines.map(line => `<p>${esc(line)}</p>`).join('\n')}
          </details>
          <div id="share" class="film-send"><h2 class="h3">Share this film</h2>${actions(f)}
            <p class="muted">Save the video to post it as a Story or Reel.</p></div>
          ${f === reader ? '' : ctas}
        </div></article>`,
    });
  }
  const markdown = films.map(f => `- [${f.title}](${origin}${f.route}) · ${f.format}, ${f.seconds} seconds. ${f.description}`).join('\n');
  // Only the dedicated watch pages have a film as their primary content.
  const sitemapVideos = new Map(films.map(f => [f.route, `
    <video:video>
      <video:thumbnail_loc>${esc(origin + f.poster)}</video:thumbnail_loc>
      <video:title>${esc(f.title)}</video:title>
      <video:description>${esc(f.description)}</video:description>
      <video:content_loc>${esc(origin + f.src)}</video:content_loc>
      <video:duration>${f.seconds}</video:duration>
    </video:video>`]));
  return { head, watch, dialog, feature, thanks, markdown, sitemapVideos, routes: [['/films', index], ...films.map(f => [f.route, watchPage(f)])] };
}
