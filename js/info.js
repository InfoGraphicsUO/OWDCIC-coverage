import { openModal } from './modal.js';
import { revealPanel } from './about.js';
import { LATEST_UPDATE } from './config.js';
import { anchorSlug, formatAnchor } from './anchor-links.js';

// the Info splash: a short welcome and the latest camera update
// it opens by itself on a first visit and again after each new LATEST_UPDATE, and the
// banner's Info button opens it any time

const TITLE = 'Welcome to Fire Camera Coverage';
const INTRO = 'This interactive map shows what wildfire detection cameras in Oregon and Washington can see, so partners can review combined coverage across camera networks, find gaps, and plan new sites without conflicts.';
const LEARN_MORE = 'Learn more about the project';

// the LATEST_UPDATE date the visitor last saw the splash for
const SEEN_KEY = 'owdcic-info-seen-update';

/**
 * wires the banner's Info button and opens the splash on a first visit or a new update
 * openCamera(name) selects that camera on the map, after the splash has closed
 * autoOpen is false when the page was opened from a shared link, so the link's view shows first
 */
export function initInfo({ openCamera, autoOpen = true }) {
  const button = document.getElementById('info-button');
  if (!button) return;

  const openInfo = () => {
    button.setAttribute('aria-expanded', 'true');
    markSeen();
    openInfoModal({
      openCamera,
      onClose: () => button.setAttribute('aria-expanded', 'false'),
    });
  };
  button.addEventListener('click', openInfo);

  if (autoOpen && !seenLatest()) openInfo();
}

// the visitor's storage, or the tab's when that's blocked (as in some embedded frames),
// so blocked storage shows the splash once per tab instead of on every load
function storage() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const store = window[name];
      store.getItem(SEEN_KEY);
      return store;
    } catch {
      // blocked; try the next
    }
  }
  return null;
}

function seenLatest() {
  try {
    return storage()?.getItem(SEEN_KEY) === LATEST_UPDATE.date;
  } catch {
    return false;
  }
}

function markSeen() {
  try {
    storage()?.setItem(SEEN_KEY, LATEST_UPDATE.date);
  } catch {
    // nothing to remember it in
  }
}

function openInfoModal({ openCamera, onClose }) {
  const { overlay, dialog, close } = openModal({
    id: 'info',
    title: TITLE,
    closeLabel: 'Close info',
    className: 'about-modal',
    onClose,
  });
  overlay.classList.add('info-modal');
  dialog.classList.add('info-modal__dialog');

  // clicking Learn more swaps this dialog for About
  const showAbout = () => {
    close();
    document.getElementById('about-button')?.click();
  };

  const body = element('div', 'modal__body about-modal__body');
  const panel = element('div', 'about-modal__panel is-active info-modal__panel');

  const intro = element('div', 'info-modal__intro');
  const learnMore = element('button', 'modal__button info-modal__learn-more', LEARN_MORE);
  learnMore.type = 'button';
  learnMore.addEventListener('click', showAbout);
  intro.append(element('p', 'about-modal__lead info-modal__lead', INTRO), learnMore);

  panel.append(intro, latestUpdate(openCamera, close), logos());
  body.append(panel);
  dialog.append(body);
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) revealPanel(panel);
}

// "Latest update" callout; each {camera} is a link that closes the splash and opens the camera
function latestUpdate(openCamera, close) {
  const node = element('blockquote', 'about-modal__goal info-modal__update');
  const heading = element('h3', 'info-modal__update-heading', 'Latest update');
  const date = new Date(`${LATEST_UPDATE.date}T12:00:00`);
  if (!Number.isNaN(date.getTime())) {
    const time = element('time', 'info-modal__update-date',
      date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }));
    time.dateTime = LATEST_UPDATE.date;
    heading.append(' ', time);
  }

  const text = element('p');
  LATEST_UPDATE.text.split(/\{([^}]+)\}/).forEach((part, index) => {
    if (!part) return;
    if (index % 2 === 0) {
      text.append(part);
      return;
    }
    const link = element('a', 'info-modal__camera-link', part);
    link.href = formatAnchor('camera', anchorSlug(part)) || '?';
    link.addEventListener('click', (event) => {
      // plain clicks stay on the page; modified clicks open the link in a new tab
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      close();
      openCamera(part);
    });
    text.append(link);
  });

  node.append(heading, text);
  return node;
}

// the InfoGraphics Lab and OHAZ logos, centered under the update and linked to their sites
function logos() {
  const row = element('div', 'info-modal__logos');
  [
    ['https://infographics.uoregon.edu/', 'img/logos/IGL_MIDDLE_WHITE_UO_1200.png', 'UO InfoGraphics Lab', 'info-modal__logo--igl'],
    ['https://ohaz.uoregon.edu/', 'img/logos/ohaz-full-color.png', 'OHAZ', 'info-modal__logo--ohaz'],
  ].forEach(([href, src, alt, modifier]) => {
    const link = element('a', `info-modal__logo ${modifier}`);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(Object.assign(document.createElement('img'), { src, alt }));
    row.append(link);
  });
  return row;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
