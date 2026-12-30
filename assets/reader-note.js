(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const form = byId('reader-letter');
  const { name, email, message, website } = form.elements;
  const preview = byId('private-preview'), status = byId('letter-status');
  const sent = byId('sent-body'), send = byId('send'), edit = byId('edit');
  const started = Date.now();
  const ts = window.apTsMount(form);
  let privateLetter;

  byId('reader-tools').hidden = false;
  byId('write').onclick = () => {
    byId('letter').hidden = false;
    byId('write').setAttribute('aria-expanded', 'true');
    if (form.hidden) {
      // Start a new private letter without discarding a separately composed public card.
      sent.value = byId('selection-status').textContent = '';
      byId('sent').hidden = true;
      editLetter();
      form.hidden = false;
      ts.reset();
    }
    (privateLetter ? preview : name).focus();
  };
  function editLetter() {
    privateLetter = null;
    preview.textContent = status.textContent = '';
    byId('confirmation').hidden = true;
    byId('draft').hidden = false;
  }
  byId('clear-draft').onclick = () => {
    form.reset();
    editLetter();
    name.focus();
  };
  edit.onclick = () => { editLetter(); message.focus(); };
  form.onsubmit = event => {
    event.preventDefault();
    if (privateLetter || form.hidden) return;
    if (name.value.trim().length < 2 || message.value.trim().length < 10) {
      status.textContent = 'Please enter a name of at least 2 characters and a letter of at least 10 characters.';
      return;
    }
    privateLetter = { name: name.value.trim(), email: email.value.trim(), message: message.value.trim() };
    preview.textContent = `Dear Aakash,\n\n${privateLetter.message}\n\n— ${privateLetter.name}\nReply to ${privateLetter.email}`;
    status.textContent = '';
    byId('draft').hidden = true;
    byId('confirmation').hidden = false;
    preview.focus();
  };
  send.onclick = async () => {
    if (send.disabled || !privateLetter) return;
    send.disabled = edit.disabled = true;
    status.textContent = 'Sending privately…';
    const letter = privateLetter, honeypot = website.value;
    try {
      const turnstile = await ts.get();
      if (privateLetter !== letter) return;
      const response = await fetch('/api/contact', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...letter, website: honeypot, topic: 'reader', page: location.pathname,
          landing: location.pathname, elapsed: Date.now() - started, turnstile })
      });
      const result = await response.json();
      if (privateLetter !== letter) return;
      if (!response.ok || !result.ok) {
        status.textContent = result.error || 'Please check your details and try again.';
        return;
      }
      sent.value = letter.message;
      form.reset();
      editLetter();
      form.hidden = true;
      byId('sent').hidden = false;
      status.textContent = 'Thank you for writing. I’ll reply to the email you gave me as soon as I can.';
      status.focus();
      if (!honeypot) window.apTrack('reader_letter_sent', {});
    } catch {
      if (privateLetter === letter) status.textContent = 'Couldn’t confirm delivery. Your draft is here. Please try again.';
    } finally {
      send.disabled = edit.disabled = false;
      if (!form.hidden) ts.reset();
    }
  };

  const cards = byId('cards'), canvas = byId('poster'), snippet = byId('snippet');
  const save = byId('save'), share = byId('share-image'), feedback = byId('card-status');
  let mode = 'finished', shape = 'story', art, image, revision = 0;
  const trackCard = event => window.apTrack(event, { kind: mode, shape });
  const link = () => cards.dataset.url + '?utm_source=reader&utm_medium=share&utm_campaign=book_launch&utm_content=' + mode + '_' + shape;
  function clearImage() {
    // A slower export must never replace a newer preview or restore discarded words.
    revision++;
    image = null;
    canvas.width = 0;
    canvas.setAttribute('aria-label', 'Share card preview');
    canvas.hidden = share.hidden = save.disabled = true;
    feedback.textContent = byId('copy-status').textContent = '';
  }
  async function render() {
    clearImage();
    const current = revision;
    const words = mode === 'letter' ? snippet.value.trim() : '';
    if (mode === 'letter' && !words) {
      feedback.textContent = 'Write a line to preview your public card.';
      return;
    }
    if (/@|https?:\/\/|www\.|(?:\d[\s()+.-]*){7}/i.test(words)) {
      feedback.textContent = 'Remove contact details and links before sharing.';
      return;
    }
    try {
      const generator = await import('./reader-art.js?v=' + cards.dataset.art);
      // Invalidate the shared load even if its original preview has since been discarded.
      art ||= generator.assets(cards.dataset.cover).catch(error => {
        art = null;
        throw error;
      });
      const images = await art;
      if (current !== revision) return;
      if (!generator.paint(canvas, images, mode, shape, words, cards.dataset)) {
        feedback.textContent = 'Shorten your excerpt to fit the card.';
        return;
      }
      canvas.hidden = false;
      canvas.setAttribute('aria-label', (words ? 'Dear Aakash, ' + words + ' — A reader' : mode === 'launch' ? 'Out now' : 'I just finished reading') + ' · A Happy Man Who Didn’t Cry · ' + shape);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (current !== revision) return;
      if (!blob) throw new Error();
      image = new File([blob], 'a-happy-man-' + mode + '-' + shape + '.png', { type: 'image/png' });
      save.disabled = false;
      share.hidden = !(navigator.share && navigator.canShare?.({ files: [image] }));
    } catch {
      if (current !== revision) return;
      feedback.textContent = 'Couldn’t prepare this image. Try another size or copy the book link.';
    }
  }
  function choose(next, size = shape) {
    mode = next;
    shape = size;
    document.querySelectorAll('[data-card]').forEach(b => b.setAttribute('aria-pressed', b.dataset.card === mode));
    document.querySelectorAll('[data-size-card]').forEach(b => b.setAttribute('aria-pressed', b.dataset.sizeCard === shape));
    byId('public-area').hidden = mode !== 'letter';
    cards.hidden = false;
    byId('finished').setAttribute('aria-expanded', 'true');
    render();
  }
  byId('finished').onclick = () => { choose('finished'); cards.querySelector('h2').focus(); };
  document.querySelectorAll('[data-card]').forEach(b => b.onclick = () => choose(b.dataset.card));
  document.querySelectorAll('[data-size-card]').forEach(b => b.onclick = () => choose(mode, b.dataset.sizeCard));
  snippet.oninput = render;
  byId('discard').onclick = () => { snippet.value = ''; render(); snippet.focus(); };
  function useExcerpt(text) {
    byId('selection-status').textContent = '';
    snippet.value = text;
    choose('letter');
    snippet.focus();
  }
  byId('new-excerpt').onclick = () => useExcerpt('');
  byId('use-selection').onclick = () => {
    const text = sent.value.slice(sent.selectionStart, sent.selectionEnd).trim();
    if (!text || text.length > 180) {
      byId('selection-status').textContent = 'Select between 1 and 180 characters in your letter first.';
      return;
    }
    useExcerpt(text);
  };
  function eraseLetter() {
    sent.value = snippet.value = '';
    byId('sent').hidden = true;
    clearImage();
  }
  byId('erase').onclick = () => {
    eraseLetter();
    if (!cards.hidden) choose('finished');
    status.focus();
  };
  window.addEventListener('pagehide', () => {
    form.reset();
    byId('letter').hidden = cards.hidden = true;
    editLetter();
    eraseLetter();
    byId('write').setAttribute('aria-expanded', 'false');
    byId('finished').setAttribute('aria-expanded', 'false');
    form.hidden = false;
  });
  save.onclick = () => {
    if (!image) return;
    const a = document.createElement('a');
    a.download = image.name;
    a.href = URL.createObjectURL(image);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    trackCard('card_download');
  };
  share.onclick = async () => {
    if (!image) return;
    const props = { kind: mode, shape, network: 'native' };
    try {
      await navigator.share({ files: [image] });
      window.apTrack('share', props);
    } catch (error) {
      if (error.name !== 'AbortError') feedback.textContent = 'Save the image and share it from your photos.';
    }
  };
  async function copy(caption) {
    const intro = { finished: 'I just finished reading', letter: 'I wrote to Aakash after reading', launch: 'Out now' };
    const value = (caption ? intro[mode] + ' A Happy Man Who Didn’t Cry by @aakash_the_wise. Read Chapter One free or find a copy here. ' : '') + link();
    try {
      await navigator.clipboard.writeText(value);
      byId('copy-status').textContent = caption ? 'Caption copied' : 'Book link copied';
      if (!caption) trackCard('copy_link');
    } catch { byId('copy-status').textContent = value; }
  }
  byId('copy-link').onclick = () => copy(false);
  byId('copy-caption').onclick = () => copy(true);
})();
