(() => {
  const { gaId, gaPage } = document.currentScript.dataset;
  const choice = document.querySelector('[data-ga-choice]');
  const status = choice.querySelector('[data-ga-status]');
  const key = 'ap-ga-consent';
  const disable = 'ga-disable-' + gaId;
  const adsOff = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  const retailers = new Map([['Amazon', 'amazon'], ['Amazon Paperback', 'amazon'], ['Amazon Hardcover', 'amazon'], ['Kindle', 'kindle'], ['Flipkart', 'flipkart'], ['Flipkart Paperback', 'flipkart'], ['Flipkart Hardcover', 'flipkart'], ['Clever Fox Publishing', 'clever_fox'], ['Ziffybees', 'ziffybees'], ['Ziffybees Paperback', 'ziffybees'], ['Ziffybees Hardcover', 'ziffybees']]);
  const allowedMarkets = new Set(['IN', 'GB', 'US', 'CA', 'AU', 'DE', 'FR', 'IT', 'ES', 'NL', 'IE', 'JP', 'BR', 'MX', 'PL', 'SE', 'BE', 'all']);
  const allowedFormats = new Set(['paperback', 'hardcover', 'kindle']);
  let started = false;

  function savedChoice() {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function pageLocation() {
    const url = new URL(gaPage, location.origin);
    const query = new URLSearchParams(location.search);
    let firstCampaign = {};
    try { firstCampaign = JSON.parse(sessionStorage.getItem('ap_landing'))?.utm || {}; } catch {}
    for (const name of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) {
      const value = query.get(name) || firstCampaign[name];
      if (typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value)) url.searchParams.set(name, value);
    }
    return url.href;
  }

  function referrerOrigin() {
    try { return new URL(document.referrer).origin; } catch { return ''; }
  }

  function start() {
    const page_location = pageLocation();
    const page_referrer = referrerOrigin();
    started = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', { ...adsOff, analytics_storage: 'denied' });
    window.gtag('consent', 'update', { ...adsOff, analytics_storage: 'granted' });
    window.gtag('js', new Date());
    window.gtag('config', gaId, {
      send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false,
      page_location, page_referrer,
    });
    window.gtag('event', 'page_view', { page_location, page_referrer });
    if (gaPage === '/read' && document.querySelector('.story p')) window.gtag('event', 'excerpt_open');
    const tag = document.createElement('script');
    tag.async = true;
    tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + gaId;
    tag.referrerPolicy = 'origin';
    document.head.append(tag);
  }

  function syncChoice() {
    const saved = savedChoice();
    const granted = saved === 'granted';
    window[disable] = !granted;
    choice.hidden = Boolean(gaPage && (granted || saved === 'denied'));
    status.textContent = granted ? 'Google Analytics is allowed.' : saved === 'denied' ? 'Google Analytics is off.' : '';
    if (granted && gaPage && !started) start();
  }

  for (const button of choice.querySelectorAll('[data-ga-consent]')) {
    button.addEventListener('click', () => {
      const next = button.dataset.gaConsent;
      try { localStorage.setItem(key, next); } catch {
        status.textContent = 'Your browser could not save this choice. Google Analytics stays off.';
        return;
      }
      syncChoice();
      if (next === 'denied') {
        for (const name of ['_ga', '_ga_' + gaId.slice(2)]) {
          document.cookie = `${name}=; Max-Age=0; Path=/`;
          document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${location.hostname}`;
        }
      }
      if (gaPage) document.querySelector('main').focus({ preventScroll: true });
    });
  }
  window.addEventListener('storage', e => { if (e.key === key || e.key === null) syncChoice(); });

  window.apGaEvent = (name, props = {}) => {
    if (!started || savedChoice() !== 'granted') return;
    if (name === 'excerpt_cta' || name === 'excerpt_end_cta') window.gtag('event', name);
    if (['video_start', 'video_complete', 'video_download', 'video_copy_link', 'video_copy_message', 'video_share', 'video_whatsapp', 'chapter_read_click', 'purchase_click'].includes(name)
        && ['youre-someones-son-too', 'strong-as-stone', 'on-the-bench', 'for-someone', 'tum-bhi-kisi-ke-bete-ho', 'papa-ko-kaun', 'library'].includes(props.film)) {
      window.gtag('event', name, { film: props.film });
    }
    if (name === 'signup_success') window.gtag('event', 'generate_lead', { lead_type: 'newsletter' });
    if (name === 'excerpt_progress' && [25, 50, 75, 100].includes(props.percent)) {
      window.gtag('event', name, { percent: props.percent });
    }
    if (name === 'retailer_click') {
      const retailer = retailers.get(props.label);
      const params = retailer ? { retailer } : {};
      const format = allowedFormats.has(props.format) ? props.format : / (Paperback|Hardcover)$/.exec(props.label)?.[1].toLowerCase();
      const placement = new Map([['/', 'home'], ['/book', 'book'], ['/read', 'chapter_end'], ['/book/buy', 'shop'], ['/book/worldwide', 'worldwide']]).get(gaPage);
      if (retailer && format) params.format = format;
      if (retailer && allowedMarkets.has(props.market)) params.marketplace = props.market;
      if (placement) params.placement = placement;
      window.gtag('event', name, params);
    }
    if (name === 'reader_letter_sent') window.gtag('event', name);
    if (name === 'review_click') window.gtag('event', name, {
      ...(allowedMarkets.has(props.market) && { marketplace: props.market }),
      ...(allowedFormats.has(props.format) && { format: props.format })
    });
    if (name === 'marketplace_selected' && allowedMarkets.has(props.market)) window.gtag('event', name, { marketplace: props.market });
    if (name === 'edition_unavailable' && allowedFormats.has(props.format) && allowedMarkets.has(props.market)) {
      window.gtag('event', name, { format: props.format, marketplace: props.market });
    }
    if (['card_download', 'share', 'copy_link'].includes(name)) {
      const params = {};
      if (['letter', 'launch', 'finished'].includes(props.kind)) params.card_type = props.kind;
      if (['story', 'post'].includes(props.shape)) params.shape = props.shape;
      window.gtag('event', name, params);
    }
  };
  syncChoice();
})();
