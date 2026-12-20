// Public marketing pages. The Android app and its release process live separately.
export function renderApps({ config, page, webPage, websiteLD, personLD, book, pic, signup, esc, origin, assetVersion }) {
  const appsPath = '/apps';
  const appPath = '/apps/dearyou';
  const app = config.products.find(p => p.slug === 'dearyou');
  const playStore = product => product.status === 'available' && /^https:\/\/play\.google\.com\/store\/apps\/details\?id=[a-z0-9_]+(?:\.[a-z0-9_]+)+$/i.test(product.playUrl) ? product.playUrl : '';
  if (config.products.some(p => p.status === 'available' && !playStore(p))) throw new Error('An available app needs its Google Play listing URL.');
  const play = playStore(app);
  const status = product => playStore(product) ? 'Available on Google Play' : 'Coming soon to Android';
  const contact = `mailto:${esc(config.supportEmail)}?subject=DearYou%20support`;
  const privacyContact = `mailto:${esc(config.supportEmail)}?subject=DearYou%20privacy`;
  const cl = name => `${appPath}/${name}`;
  const leaf = `<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M7 25c1-9 5-16 17-18 1 10-6 16-14 15M7 25c4-4 8-8 12-11" stroke-linecap="round"/><path d="M6 15c3 0 5 1 6 3" stroke-linecap="round"/></svg>`;
  const productMark = `<span class="app-mark">${leaf}<span>${esc(app.name)}</span></span>`;
  const brandMark = `<span class="app-mark app-mark--brand"><span class="app-coin" aria-hidden="true">50</span><span>${esc(config.name)}</span></span>`;
  const button = (href, label, style = 'primary') => `<a class="btn btn-${style}" href="${esc(href)}">${esc(label)}</a>`;
  const list = entries => `<ul class="app-list">${entries.map(item => `<li>${esc(item)}</li>`).join('')}</ul>`;
  const screens = {
    today: { file: 'dearyou-screen-today.png', alt: 'DearYou Today screen with a mood check-in and a daily encouragement card.' },
    wallpapers: { file: 'dearyou-screen-wallpapers.png', alt: 'DearYou wallpaper screen with a live preview and wallpaper choices.' },
    journey: { file: 'dearyou-screen-journey.png', alt: 'DearYou My Journey screen with sections for important days, goals and small wins.' },
    circle: { file: 'dearyou-screen-circle.png', alt: 'DearYou My Circle screen with a quiet moment and calming sound options.' }
  };
  const screenUrl = name => `/assets/img/apps/${screens[name].file}?v=${assetVersion(`img/apps/${screens[name].file}`)}`;
  const screenImage = (name, cls = 'app-device-image', loading = 'lazy') => `<img class="${cls}" src="${screenUrl(name)}" alt="${esc(screens[name].alt)}" loading="${loading}" decoding="async">`;
  const mockup = (dashboard = true) => `<figure class="app-device-figure${dashboard ? ' app-device-figure--pair' : ''}">
  <div class="app-device-stage">
    <div class="app-device app-device--wallpaper">${screenImage('wallpapers', 'app-device-image', 'eager')}</div>
    ${dashboard ? `<div class="app-device app-device--journal">${screenImage('today')}</div>` : ''}
  </div><figcaption>Real screens from the DearYou Android app</figcaption>
  </figure>`;
  const appScreens = [
    ['today', 'A check-in for this moment', 'Choose how you feel and find a little encouragement for the day.'],
    ['wallpapers', 'Make the wallpaper yours', 'Preview a calming scene and adjust the look and note position.'],
    ['journey', 'Keep track of small moments', 'Make space for important days, personal goals and small wins.'],
    ['circle', 'Take a quiet moment', 'Find gentle prompts and calming activities in My Circle.']
  ];
  const screenGallery = `<div class="app-wallpaper-grid">${appScreens.map(([name, title, description]) => `<figure class="app-screen-card">${screenImage(name, 'app-screen-image')}<figcaption><strong>${esc(title)}</strong><span>${esc(description)}</span></figcaption></figure>`).join('')}</div>`;
  const links = `<nav class="app-resource-links" aria-label="DearYou resources"><a href="${cl('privacy')}">Privacy policy</a><a href="${cl('terms')}">Terms draft</a><a href="${cl('support')}">Support</a></nav>`;
  const wrap = content => `<div class="app-surface">${content}</div>`;
  const styles = `<link rel="stylesheet" href="/assets/apps.css?v=${assetVersion('apps.css')}">`;
  const meta = (route, title, desc, media, extra = {}) => ({
    route, current: route === appsPath ? appsPath : route.startsWith(`${appsPath}/`) ? appsPath : route,
    title, desc, og: `/assets/img/apps/${media}.jpg`, head: styles,
    jsonld: [websiteLD, personLD, webPage(route, title, extra.mainEntity ? { mainEntity: { '@id': extra.mainEntity['@id'] } } : {}), extra.mainEntity],
    noindex: !!extra.noindex
  });

  const brandTitle = '50 Cent Apps | Affordable, Thoughtful Apps by Aakash Priyadarshi';
  const brand = page({ ...meta(appsPath, brandTitle, 'Explore 50 Cent Apps, a collection of affordable, privacy-minded applications by Aakash Priyadarshi. Meet DearYou, our first Android app.', 'og-50-cent-apps'), body: wrap(`
    <section class="app-hero app-hero--brand"><div class="container app-hero-grid">
      <div class="app-hero-text">${brandMark}<h1>Technology for everyone. <em>Not just those who can afford it.</em></h1>
      <p class="app-lead">Thoughtfully built applications, generous free features and affordable AI-powered experiences. Created for everyday life.</p>
      <div class="row">${button('#catalogue', 'Explore our apps')}${button('/about', 'Meet Aakash', 'ghost')}</div></div>
      ${mockup(false)}
    </div></section>
    <section id="catalogue" class="app-section app-catalogue"><div class="container">
      <h2>Thoughtful apps for everyday life</h2>
      <div class="app-catalogue-list">${config.products.map(product => `<article class="app-product-row"><figure class="app-product-visual" data-app="${esc(product.slug)}">${screenImage('today', 'app-product-image')}</figure><div class="app-product-text">
        <p class="app-status">${status(product)}</p><h3>${esc(product.name)}</h3><p>${esc(product.tagline)}</p><p>${esc(product.description)}</p>
        ${button(`${appsPath}/${product.slug}`, `Explore ${product.name}`)}</div></article>`).join('')}</div>
    </div></section>
    <section class="app-section app-mission"><div class="container app-editorial-grid">
      <div><h2>${esc(config.tagline)}</h2><p class="app-statement">${esc(config.philosophy)}</p>
      <p>I’m Aakash Priyadarshi, an author, software engineer and founder. I started 50 Cent Apps to make useful, thoughtful software affordable. DearYou is our first app, and it grew out of themes I care about as a writer.</p><p>DearYou’s proposed AI membership is ${esc(app.plus.monthly)} a month. Pricing can vary by app and region.</p><a class="link-arrow" href="/about">More about Aakash</a></div>
      ${list(['Generous free features', 'No intrusive advertising', 'Privacy-first engineering', 'Affordable optional AI', 'Accessible design', 'Clear pricing and useful free access'])}
    </div></section>` ) });

  const productTitle = 'DearYou | Personalised Affirmations and Calming Android Wallpapers';
  const productData = { '@type': 'SoftwareApplication', '@id': `${origin}${appPath}#app`, name: app.name, operatingSystem: 'Android', applicationCategory: 'LifestyleApplication', description: app.description, url: `${origin}${appPath}`, author: { '@id': personLD['@id'] }, image: `${origin}/assets/img/apps/og-dearyou.jpg` };
  const situations = [
    ['When work feels uncertain', 'Career uncertainty and financial stress can make it hard to see past today. DearYou is designed to help you find a small, manageable next step.'],
    ['When connection feels difficult', 'Relationship difficulties or loneliness may call for a gentler tone. Choose the kind of encouragement that feels right to you.'],
    ['When something matters to you', 'Personal growth, a job interview or an exam can bring up mixed feelings. Make space for your progress and the moments ahead.']
  ];
  const free = ['Curated affirmations', 'Mood-based encouragement', 'Calming live wallpapers', 'Daily check-ins', 'Private journal', 'Basic reflections', 'Offline access', 'Essential wellbeing and safety resources', 'No advertisements'];
  const plus = ['AI-generated affirmations', 'Intelligent Life Memory', 'Context-aware encouragement', 'Personalised follow-ups', 'AI-assisted journal reflections', 'Event-based personalisation'];
  const faq = [
    ['What is DearYou?', 'A planned Android wellbeing companion for daily encouragement, live wallpapers, private journaling and reflection.'],
    ['Is DearYou free?', 'Yes. The planned Free Forever tier covers the core experience. DearYou Plus is an optional AI membership.'],
    ['What does the AI membership include?', 'Planned Plus features include AI-generated affirmations, optional Life Memory, personalised follow-ups and AI-assisted journal reflections.'],
    ['Can I use it without internet access?', 'The core experience is designed for offline use. Optional cloud AI features will need an internet connection.'],
    ['Will it work on my Android lock screen?', 'Live wallpaper support on the lock screen varies by Android version, device and manufacturer. Some devices may only support live wallpapers on the home screen.'],
    ['How will my private information be handled?', 'DearYou is being designed around local-first storage, permission for optional AI processing and controls for your journal and memories. The launch privacy policy will describe the final implementation.'],
    ['Is DearYou a therapy application?', 'DearYou is designed for everyday wellbeing. It does not provide diagnosis, therapy, treatment or crisis support.'],
    ['When will it be available?', play ? 'DearYou is available on Google Play.' : 'DearYou is coming to Android. An exact release date has yet to be announced.'],
    ['Will it support multiple languages?', 'Supported languages will be confirmed closer to release.']
  ];

  function productPage(canSubscribe) {
    const primary = play ? button(play, 'View on Google Play') : canSubscribe ? button('#release', 'Get a release email') : button('#experience', 'Explore the experience');
    const releasePanel = play ? button(play, 'View on Google Play') : canSubscribe ? signup({
      id: 'dearyou', choose: [], hidden: ['dearyou_release'], button: 'Notify me',
      consentText: 'Email me when DearYou launches. You’ll get a confirmation email first, and you can unsubscribe at any time.'
    }) + '<noscript><p>Enable JavaScript to submit the email form.</p></noscript>' : `<p>Release emails will open closer to launch. Check this page for availability or <a href="${cl('support')}">contact DearYou support</a>.</p>`;
    return page({ ...meta(appPath, productTitle, `Meet DearYou, ${play ? 'an Android' : 'a planned Android'} wellbeing companion for personalised affirmations, calming live wallpapers, mood check-ins and private journaling.`, 'og-dearyou', { mainEntity: productData }), body: wrap(`
      <section class="app-hero app-hero--dearyou"><div class="container app-hero-grid">
        <div class="app-hero-text"><a class="app-back" href="/apps">50 Cent Apps</a>${productMark}
        <h1>A little kindness, <em>when you need it most.</em></h1><p class="app-lead">${esc(app.description)}</p>
        <div class="row">${primary}${button('#pricing', 'See pricing', 'ghost')}</div>
        <p class="app-status app-status--hero">${status(app)} <span>·</span> ${esc(app.tagline)}</p></div>
        ${mockup()}
      </div></section>
      <section id="experience" class="app-section app-experience"><div class="container">
        <div class="app-editorial-grid"><h2>Encouragement for the day you’re actually having</h2><p>Tell DearYou how you’re feeling or choose a tone. It’s designed to offer affirmations that reflect your mood, preferences and what’s going on in your life.</p></div>
        <div class="app-situations">${situations.map(([title, desc]) => `<article><h3>${esc(title)}</h3><p>${esc(desc)}</p></article>`).join('')}</div>
      </div></section>
      <section class="app-section app-wallpapers"><div class="container">
        <div class="app-editorial-grid"><h2>See DearYou as it is</h2><p>These are real screens from the Android app, showing daily check-ins, wallpaper controls, My Journey and My Circle.</p></div>
        ${screenGallery}
      </div></section>
      <section class="app-section app-routine"><div class="container app-editorial-grid">
        <div><h2>Make a little time for yourself</h2><p>DearYou is being designed for small, everyday moments. Take a breath, write privately or notice something that went well.</p></div>
        ${list(['Daily mood check-ins', 'Private journaling', 'Morning and evening reflections', 'Calming environments', 'Breathing and grounding activities', 'Meaningful life events', 'Personal goals and small achievements'])}
      </div></section>
      <section class="app-section app-memory"><div class="container app-editorial-grid">
        <div><h2>Life Memory and optional AI</h2><p>With your permission, DearYou Plus is designed to remember an event you’ve chosen to share and use it to make encouragement more relevant. You choose what to save and can review, edit or remove memories.</p></div>
        <ol class="app-memory-example"><li><strong>Before the interview</strong><p>You mention an upcoming job interview and choose to save the date.</p></li><li><strong>On the day</strong><p>DearYou can offer encouragement tailored to the occasion.</p></li><li><strong>Afterwards</strong><p>It can ask how it went and offer space for a reflection.</p></li></ol>
      </div></section>
      <section id="pricing" class="app-section app-pricing"><div class="container">
        <h2>Free forever, with optional AI</h2><p class="app-lead">Planned launch prices are in USD and may vary by region. Android subscriptions will be handled in Google Play.</p>
        <div class="app-price-grid"><article><h3>Free Forever</h3><p class="app-price">$0</p>${list(free)}</article><article><h3>DearYou Plus</h3><p class="app-price">${esc(app.plus.monthly)}<span> / month</span></p><p class="app-annual">${esc(app.plus.annual)} / year</p>${list(plus)}</article></div>
      </div></section>
      <section class="app-section app-privacy"><div class="container app-editorial-grid">
        <div><h2>Private by design</h2><p>The first Android release is designed to work without a DearYou account or cloud AI. Your journal and memories stay on your device unless you choose to export them.</p><a class="link-arrow" href="${cl('privacy')}">Read the DearYou privacy policy</a></div>
        ${list(['No advertising or analytics trackers in the app', 'Internet voices require your permission', 'You can export or delete your data', 'Lock-screen wallpapers use general affirmations'])}
      </div></section>
      <section class="app-section app-beyond"><div class="container app-beyond-grid">
        ${pic('book-cover', `Cover of ${book.title}`, { w: 640, h: 965 })}
        <div><h2>Beyond the pages.</h2><p>Some emotions are difficult to put into words. Some days, we simply need a little reminder to be kind to ourselves.</p>
        <p>DearYou carries the same spirit as <em>${esc(book.title)}</em> beyond the pages of the book and into everyday life.</p><p>The book tells a story. DearYou offers a moment for your own.</p>${button('/book', 'Explore the book', 'ghost')}</div>
      </div></section>
      <section class="app-section app-faq"><div class="container app-editorial-grid"><h2>Frequently asked questions</h2><div>
        ${faq.map(([question, answer]) => `<details><summary>${esc(question)}</summary><p>${esc(answer)}</p></details>`).join('')}
      </div></div></section>
      <section id="release" class="app-section app-release"><div class="container app-editorial-grid"><div><h2>${play ? 'DearYou is available' : 'DearYou release updates'}</h2>${links}</div><div>${releasePanel}</div></div></section>` ) });
  }

  const info = (slug, heading, desc, content, draft = false) => {
    const route = cl(slug);
    return page({ ...meta(route, `${heading} | DearYou`, desc, 'og-dearyou', { noindex: draft }), body: wrap(`<div class="container app-info">
      <a class="app-back" href="${appPath}">Back to DearYou</a><h1>${esc(heading)}</h1>
      ${draft ? '<p class="app-draft">Pre-release draft · Subject to review before launch.</p>' : ''}<div class="app-info-content">${content}</div>${links}
    </div>`) });
  };
  const privacy = info('privacy', 'Privacy policy', 'How DearYou for Android handles your profile, journal and other app data, and how to control, export or delete it.', `
    <p><time datetime="2026-12-13">Last updated 13 December 2026</time></p>
    <p>This policy covers the first Android release of DearYou. Aakash Priyadarshi develops DearYou under the Google Play publisher name <strong>50 cent games</strong>. For privacy questions, email <a href="${privacyContact}">${esc(config.supportEmail)}</a>.</p>
    <p>You can use DearYou without creating an app account. This release has no cloud AI, in-app purchases, advertising, analytics or third-party crash reporting. DearYou does not sell personal data.</p>

    <h2>What DearYou keeps on your device</h2>
    <p>DearYou uses the optional name, topics and encouragement style you choose to personalise the app on your device. It saves the journal entries, mood check-ins, goals, small wins, life events and memories you choose to keep. The app also stores settings such as your language, wallpaper, check-in schedule and preferred country for support resources.</p>
    <p>DearYou encrypts your profile and private records with a key held by Android Keystore. General app settings are stored in Android preferences and are not encrypted with that key. DearYou excludes its app data from Android cloud backups and device-to-device transfers. When the app checks for words that may suggest a crisis, it runs the check on your device and does not keep or send the result.</p>

    <h2>When data can leave your device</h2>
    <p><strong>Read aloud.</strong> DearYou uses your Android text-to-speech service and prefers a voice that works offline. If the selected voice needs internet access, DearYou asks first. If you agree, the app gives the current affirmation to your selected speech service, which may send that text to its provider. That provider’s privacy policy governs how it handles the text. You can decline or choose an offline voice in Android’s text-to-speech settings.</p>
    <p><strong>Exporting your data.</strong> If you choose a cloud folder or share an exported file, the service or recipient you choose may receive a copy. DearYou does not upload your records to its own servers in this release.</p>

    <h2>Android permissions</h2>
    <p>DearYou uses Android’s wallpaper service to apply the wallpaper you choose. Lock-screen wallpaper uses general affirmations. The app asks for notification permission when you enable a check-in on devices that require it. Reminders omit mood selections and event names, and Android controls what appears on your lock screen. Background audio uses Android’s media playback service while sound is playing.</p>

    <h2>Keeping, exporting and deleting your data</h2>
    <p>DearYou keeps saved records on your device until you delete them. Open <strong>Settings → Your data</strong> and choose <strong>Export all my data</strong> to save a readable JSON file to a location you choose. Treat the file as private because it can contain your journal and other personal information.</p>
    <p>Choose <strong>Delete all my data</strong> in the same section to erase DearYou’s records and preferences from this device and stop scheduled check-ins. This cannot be undone. Files you exported are separate copies and must be deleted wherever you saved them.</p>

    <h2>Support, website and release emails</h2>
    <p>If you contact support, Aakash uses your email address and message to respond and keeps the correspondence for as long as it is useful for handling your request. Please leave journal entries and other sensitive information out of support emails. If you previously subscribed for DearYou release updates through this website, Kit processes your email address and subscription preference. You can unsubscribe from the email. The <a href="/privacy">website privacy policy</a> explains how this site and its email services handle that information and how to request access, correction or deletion.</p>`);
  const terms = info('terms', 'Terms of use', 'Read the pre-release draft terms for the planned DearYou Android app.', `
    <h2>Scope of this draft</h2><p>The launch pages describe the planned Android app, features and prices. Availability and regional pricing will be confirmed through Google Play at launch.</p>
    <h2>Wellbeing</h2><p>DearYou is for general wellbeing and reflection. It does not provide medical advice, diagnosis, therapy, treatment or crisis support. If you are in immediate danger or need urgent help, contact your local emergency services.</p>
    <h2>Optional membership</h2><p>DearYou Plus is optional. The final subscription terms, billing, renewal, cancellation and refund information will be available before purchase. Questions about this draft can be sent to <a href="${contact}">DearYou support</a>.</p>`, true);
  const support = info('support', 'DearYou support', 'Contact DearYou support for launch, Android compatibility, accessibility or privacy questions.', `
    <p>For questions about the Android launch, device compatibility, accessibility or privacy, <a href="${contact}">email DearYou support</a>.</p>
    <p>For a technical question, your Android version and device model are enough to start. Keep journal entries, passwords and other sensitive information out of your message.</p>
    <h2>Urgent help</h2><p>DearYou is a general wellbeing companion. If you are in immediate danger or need urgent help, contact your local emergency services.</p>`);

  return { routes: [[appsPath, brand], [appPath, productPage(false)], [cl('privacy'), privacy], [cl('terms'), terms], [cl('support'), support]],
    releasePage: productPage(true), bookNote: `<section class="section" style="padding-top:0"><div class="narrow"><div class="panel stack">
      <h2 class="h3">A little kindness beyond the book.</h2><p class="muted">My book explores the emotions we often carry silently. DearYou is another expression of that philosophy: a thoughtful wellbeing companion designed to bring a little encouragement into everyday life.</p>
      <div class="row"><a class="link-arrow" href="${appPath}">Meet DearYou</a></div></div></div></section>` };
}