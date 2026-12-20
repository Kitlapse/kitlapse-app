import { esc } from '../util.js';

// KITLAPSE channels. Put each address in url; a link with no url is not shown.
// Tapping a link opens it in Safari, or in the YouTube / Instagram etc. app if installed.
const LINKS = [
  { id: 'youtube',   name: 'YouTube',   handle: '@Kitlapse',       url: 'https://www.youtube.com/@Kitlapse' },
  { id: 'instagram', name: 'Instagram', handle: 'kitlapse',        url: 'https://www.instagram.com/kitlapse' },
  { id: 'tiktok',    name: 'TikTok',    handle: '@kitlapse',       url: 'https://www.tiktok.com/@kitlapse' },
  { id: 'facebook',  name: 'Facebook',  handle: 'kitlapse',        url: 'https://www.facebook.com/kitlapse' },
  { id: 'website',   name: 'Website',   handle: 'kitlapse.co.uk',  url: 'https://www.kitlapse.co.uk' },
];

// Simple outline icons, same style as the tab bar.
const ICONS = {
  youtube:   '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="M10 9.2v5.6l4.8-2.8L10 9.2Z" fill="currentColor"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r="1" fill="currentColor" stroke="none"/>',
  tiktok:    '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.4 2.6 2.2 4.4 5 4.6"/>',
  facebook:  '<path d="M14.5 21v-7.5H17l.5-3h-3V8.6c0-.9.4-1.6 1.7-1.6h1.4V4.3A17 17 0 0 0 15.3 4c-2.4 0-3.8 1.4-3.8 4v2.5H9v3h2.5V21"/>',
  website:   '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3Z"/>',
  link:      '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
};

const icon = id => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[id] || ICONS.link}</svg>`;

export function render(view) {
  const links = LINKS.filter(l => l.url);
  if (!links.length) {
    view.innerHTML = `<div class="empty"><h2>No links yet</h2><p>KITLAPSE channel links will appear here.</p></div>`;
    return;
  }
  view.innerHTML = `
    <p class="links-intro">Follow KITLAPSE</p>
    <div class="links">
      ${links.map(l => `
        <a class="link-card link-${esc(l.id)}" href="${esc(l.url)}" target="_blank" rel="noopener">
          ${icon(l.id)}
          <span class="link-text"><b>${esc(l.name)}</b>${l.handle ? `<span>${esc(l.handle)}</span>` : ''}</span>
          <svg class="link-go" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>
        </a>`).join('')}
    </div>`;
}
