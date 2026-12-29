/* The January announcement follows the visitor's calendar. Publication is managed separately. */
(() => {
  const announcement = document.querySelector('[data-new-year]');
  if (!announcement) return;

  const now = new Date();
  const localDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const expectedDay = Date.parse(announcement.dataset.newYear);
  const daysToRelease = (expectedDay - localDay) / 86_400_000;
  if (localDay < Date.UTC(2026, 11, 29) || daysToRelease < 0) return;
  if (announcement.hasAttribute('data-launched') && daysToRelease !== 0) return;

  const countdown = announcement.querySelector('.new-year-countdown');
  const january = now.getFullYear() === 2027;
  if (january && daysToRelease > 0) {
    countdown.textContent = daysToRelease === 1 ? '1 day to go' : daysToRelease + ' days to go';
    countdown.hidden = false;
  }
  announcement.hidden = false;

  // Visitors on the expected release day see the static announcement.
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (motion.matches || daysToRelease === 0 || window.scrollY > 40 || location.hash) return;
  const sessionKey = 'ap-new-year-2027';
  try {
    if (sessionStorage.getItem(sessionKey)) return;
    sessionStorage.setItem(sessionKey, 'seen');
  } catch {
    // On browsers that block storage, let the visitor skip during this page view.
  }

  const skip = announcement.querySelector('.new-year-skip');
  const greeting = announcement.querySelector('.new-year-greeting');
  const fromY = window.scrollY;
  let timer;
  function finish() {
    clearTimeout(timer);
    announcement.classList.remove('new-year-playing', 'new-year-turning');
    if (document.activeElement === skip) greeting.focus({ preventScroll: true });
    skip.hidden = true;
    skip.removeEventListener('click', finish);
    window.removeEventListener('scroll', onScroll);
    motion.removeEventListener('change', onMotionChange);
  }
  function onScroll() {
    if (Math.abs(window.scrollY - fromY) > 36) finish();
  }
  function onMotionChange(event) {
    if (event.matches) finish();
  }

  announcement.classList.add('new-year-playing');
  if (!january) announcement.classList.add('new-year-turning');
  skip.hidden = false;
  skip.addEventListener('click', finish);
  window.addEventListener('scroll', onScroll, { passive: true });
  motion.addEventListener('change', onMotionChange);
  timer = setTimeout(finish, 5000);
})();
