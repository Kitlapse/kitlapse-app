import { getAll } from '../db.js';
import { esc } from '../util.js';
import { STATUSES } from './kits.js';

// Costs: totals worked out from the prices on kits, their detail-up parts and paints.
// Nothing is stored here; every number is added up fresh each time the page opens.
//
// What counts as "spent":
//   - the price of every kit that isn't on the Wishlist
//   - detail-up parts marked "Got it" (on any kit)
//   - paints marked Got or Low (you own them)
//   - tools marked Got
// What counts as "still to buy":
//   - Wishlist kits at their expected price
//   - detail-up parts marked "Need it"
//   - paints marked Need
//   - Wishlist tools at their expected price

const money = n => '£' + (Math.round(n * 100) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = v => (v === '' || v == null || isNaN(Number(v))) ? 0 : Number(v);
const hasPrice = v => v !== '' && v != null && !isNaN(Number(v));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'en-GB', { sensitivity: 'base' });

const isOwned = k => k.status !== 'wishlist';
const kitPrice = k => isOwned(k) ? num(k.price) : 0;
const partsGot = k => (k.parts || []).filter(p => p.have).reduce((s, p) => s + num(p.price), 0);
const partsNeed = k => (k.parts || []).filter(p => !p.have).reduce((s, p) => s + num(p.price), 0);
const kitSpent = k => kitPrice(k) + partsGot(k);
const paintOwned = p => p.stock !== 'need';
const toolOwned = t => t.status !== 'wishlist';

const monthKey = k => /^\d{4}-\d{2}/.test(k.bought || '') ? k.bought.slice(0, 7) : 'none';
const monthLabel = key => key === 'none' ? 'No date bought'
  : new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1).toLocaleString('en-GB', { month: 'long', year: 'numeric' });
// Gifted kits all go on one "Gifts" line rather than a line for each giver.
const GIFTS = ':gifts';
const shopKey = k => k.gift ? GIFTS : (k.shop || '').trim() || 'none';
const shopLabel = key => key === 'none' ? 'Shop not recorded' : key === GIFTS ? 'Gifts' : key;
const shopOrder = key => key === 'none' ? 2 : key === GIFTS ? 1 : 0;
const statusLabel = id => (STATUSES.find(s => s.id === id) || {}).label || id;

// Add up kits into groups, e.g. by month. Returns [{ key, total, count }].
function groupKits(kits, keyOf, valueOf) {
  const map = new Map();
  for (const k of kits) {
    const key = keyOf(k);
    const g = map.get(key) || { key, total: 0, count: 0 };
    g.total += valueOf(k);
    g.count += 1;
    map.set(key, g);
  }
  return [...map.values()];
}

const row = (label, sub, amount, href) => {
  const inner = `
    <span class="cost-label">${esc(label)}${sub ? `<span class="small">${esc(sub)}</span>` : ''}</span>
    <span class="cost-amt">${esc(amount)}</span>`;
  return href
    ? `<a class="row cost-row link" href="${esc(href)}">${inner}<span class="chev" aria-hidden="true">›</span></a>`
    : `<div class="row cost-row">${inner}</div>`;
};
const drill = key => `#/costs/${encodeURIComponent(key)}`;

export async function render(view, param) {
  const [kits, paints, tools] = await Promise.all([getAll('kits'), getAll('paints'), getAll('tools')]);
  if (param === 'tools' || param === 'wishtools') return renderTools(view, tools, param === 'tools');
  if (param) return renderDrill(view, param, kits);

  if (!kits.length && !paints.length && !tools.length) {
    view.innerHTML = `<div class="empty"><h2>Nothing to total yet</h2><p>Add kits with a price and your spending will be added up here.</p></div>`;
    return;
  }

  const owned = kits.filter(isOwned);
  const wish = kits.filter(k => !isOwned(k));
  const ownedPaints = paints.filter(paintOwned);
  const needPaints = paints.filter(p => !paintOwned(p));

  const kitsTotal = owned.reduce((s, k) => s + num(k.price), 0);
  const partsTotal = kits.reduce((s, k) => s + partsGot(k), 0);
  const paintsTotal = ownedPaints.reduce((s, p) => s + num(p.price), 0);
  const ownedTools = tools.filter(toolOwned);
  const wishTools = tools.filter(t => !toolOwned(t));
  const toolsTotal = ownedTools.reduce((s, t) => s + num(t.price), 0);
  const spent = kitsTotal + partsTotal + paintsTotal + toolsTotal;

  const wishTotal = wish.reduce((s, k) => s + num(k.price), 0);
  const partsNeedTotal = kits.reduce((s, k) => s + partsNeed(k), 0);
  const partsNeedCount = kits.reduce((s, k) => s + (k.parts || []).filter(p => !p.have).length, 0);
  const paintsNeedTotal = needPaints.reduce((s, p) => s + num(p.price), 0);
  const toolsWishTotal = wishTools.reduce((s, t) => s + num(t.price), 0);
  const toBuy = wishTotal + partsNeedTotal + paintsNeedTotal + toolsWishTotal;

  const noPrice = owned.filter(k => !hasPrice(k.price));
  const unpricedPaints = ownedPaints.filter(p => !hasPrice(p.price)).length;
  const unpricedTools = ownedTools.filter(t => !hasPrice(t.price)).length;

  // By status: kit + its bought parts. Wishlist only appears if parts were bought for one.
  const statusRows = STATUSES.map(s => {
    const list = kits.filter(k => k.status === s.id);
    return { id: s.id, label: s.label, count: list.length, total: list.reduce((t, k) => t + kitSpent(k), 0) };
  }).filter(s => s.id !== 'wishlist' ? s.count : s.total);

  // By month: kit prices by date bought. Parts and paints have no date, so they get their own lines.
  const months = groupKits(owned, monthKey, k => num(k.price))
    .sort((a, b) => a.key === 'none' ? 1 : b.key === 'none' ? -1 : b.key.localeCompare(a.key));

  const shops = groupKits(owned, shopKey, k => num(k.price))
    .sort((a, b) => shopOrder(a.key) - shopOrder(b.key) || b.total - a.total);

  view.innerHTML = `
    <section class="card cost-hero">
      <h2>Total spent</h2>
      <div class="cost-big">${money(spent)}</div>
      ${row('Kits', plural(owned.length, 'kit'), money(kitsTotal), drill('owned'))}
      ${row('Detail-up parts', 'marked Got it', money(partsTotal), drill('parts'))}
      ${row('Paints', `${plural(ownedPaints.length, 'paint')} marked Got or Low`, money(paintsTotal), '#/paints')}
      ${row('Tools', `${plural(ownedTools.length, 'tool')} marked Got`, money(toolsTotal), drill('tools'))}
    </section>

    ${noPrice.length || unpricedPaints || unpricedTools ? `
    <section class="card cost-note">
      ${noPrice.length ? row(`${plural(noPrice.length, 'kit')} with no price`, 'Not in the totals until a price is added', '', drill('noprice')) : ''}
      ${unpricedPaints ? row(`${plural(unpricedPaints, 'paint')} with no price`, 'Not in the totals until a price is added', '', '#/paints') : ''}
      ${unpricedTools ? row(`${plural(unpricedTools, 'tool')} with no price`, 'Not in the totals until a price is added', '', drill('tools')) : ''}
    </section>` : ''}

    <section class="card">
      <h2>By status</h2>
      ${statusRows.map(s => row(s.label, plural(s.count, 'kit') + ' with parts', money(s.total), drill('status:' + s.id))).join('')}
      ${row('Paints', '', money(paintsTotal), '#/paints')}
      ${row('Tools', '', money(toolsTotal), drill('tools'))}
    </section>

    <section class="card">
      <h2>By month bought</h2>
      ${months.map(m => row(monthLabel(m.key), plural(m.count, 'kit'), money(m.total), drill('month:' + m.key))).join('') || `<p class="small">No kits bought yet.</p>`}
      ${partsTotal ? row('Detail-up parts', 'no date recorded', money(partsTotal), drill('parts')) : ''}
      ${paintsTotal ? row('Paints', 'no date recorded', money(paintsTotal), '#/paints') : ''}
      ${toolsTotal ? row('Tools', '', money(toolsTotal), drill('tools')) : ''}
    </section>

    <section class="card">
      <h2>By shop (kits)</h2>
      ${shops.map(s => row(shopLabel(s.key), plural(s.count, 'kit'), money(s.total), drill('shop:' + s.key))).join('') || `<p class="small">No kits bought yet.</p>`}
    </section>

    <section class="card">
      <h2>Still to buy</h2>
      <div class="cost-big small-big">${money(toBuy)}</div>
      ${row('Wishlist kits', plural(wish.length, 'kit') + ' at expected price', money(wishTotal), drill('status:wishlist'))}
      ${row('Detail-up parts', plural(partsNeedCount, 'part') + ' marked Need it', money(partsNeedTotal), drill('needparts'))}
      ${row('Paints', plural(needPaints.length, 'paint') + ' marked Need', money(paintsNeedTotal), '#/paints')}
      ${row('Tools', plural(wishTools.length, 'tool') + ' on the wishlist', money(toolsWishTotal), drill('wishtools'))}
      <p class="small">Not included in Total spent.</p>
    </section>`;
}

// Tapping a total shows the kits behind it, so it can be checked.
function renderDrill(view, param, kits) {
  const [kind, ...rest] = param.split(':');
  const key = rest.join(':');
  let title, list, valueOf = kitSpent, subOf = k => {
    const bits = [];
    if (k.status === 'wishlist') bits.push(hasPrice(k.price) ? `Expected ${money(num(k.price))}` : 'No expected price');
    else if (k.gift) bits.push(k.shop ? `Gift from ${k.shop}` : 'Gift');
    else bits.push(hasPrice(k.price) ? `Kit ${money(num(k.price))}` : 'Kit: no price');
    if (partsGot(k)) bits.push(`parts ${money(partsGot(k))}`);
    if (/^\d{4}-\d{2}-\d{2}/.test(k.bought || '')) bits.push(new Date(+k.bought.slice(0, 4), +k.bought.slice(5, 7) - 1, +k.bought.slice(8, 10)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }));
    return bits.join(' · ');
  };

  if (kind === 'status') {
    title = statusLabel(key);
    list = kits.filter(k => k.status === key);
    if (key === 'wishlist') valueOf = k => num(k.price); // expected price, as in Still to buy
  } else if (kind === 'month') {
    title = monthLabel(key);
    list = kits.filter(k => isOwned(k) && monthKey(k) === key);
    valueOf = k => num(k.price);
  } else if (kind === 'shop') {
    title = shopLabel(key);
    list = kits.filter(k => isOwned(k) && shopKey(k) === key);
    valueOf = k => num(k.price);
  } else if (kind === 'owned') {
    title = 'Kits';
    list = kits.filter(isOwned);
    valueOf = k => num(k.price);
  } else if (kind === 'noprice') {
    title = 'Kits with no price';
    list = kits.filter(k => isOwned(k) && !hasPrice(k.price));
    valueOf = () => 0;
  } else if (kind === 'parts' || kind === 'needparts') {
    return renderParts(view, kits, kind === 'parts');
  } else {
    title = 'Costs';
    list = [];
  }

  list.sort(byName);
  const total = list.reduce((s, k) => s + valueOf(k), 0);
  view.innerHTML = `
    <a class="link-btn back" href="#/costs">‹ Costs</a>
    <div class="cost-drill-head"><span>${plural(list.length, 'kit')}</span><strong>${money(total)}</strong></div>
    <ul class="list">
      ${list.map(k => `
        <li><a class="item" href="#/kits/${encodeURIComponent(k.id)}">
          <div class="item-main">
            <div class="item-title">${esc(k.name || 'Untitled kit')}</div>
            <div class="item-sub">${esc(subOf(k))}</div>
          </div>
          <span class="cost-amt">${kind === 'noprice' ? '' : money(valueOf(k))}</span>
        </a></li>`).join('') || `<li class="empty"><p>No kits here.</p></li>`}
    </ul>`;
  return { title };
}

// Detail-up parts, grouped under their kit.
function renderParts(view, kits, got) {
  const rows = kits
    .map(k => ({ k, parts: (k.parts || []).filter(p => !!p.have === got) }))
    .filter(r => r.parts.length)
    .sort((a, b) => byName(a.k, b.k));
  const total = rows.reduce((s, r) => s + r.parts.reduce((t, p) => t + num(p.price), 0), 0);
  const count = rows.reduce((s, r) => s + r.parts.length, 0);
  view.innerHTML = `
    <a class="link-btn back" href="#/costs">‹ Costs</a>
    <div class="cost-drill-head"><span>${plural(count, 'part')}</span><strong>${money(total)}</strong></div>
    ${rows.map(({ k, parts }) => `
      <a class="card cost-parts" href="#/kits/${encodeURIComponent(k.id)}">
        <h2>${esc(k.name || 'Untitled kit')}</h2>
        ${parts.map(p => row(p.name || 'Unnamed part', [p.maker, p.partNo].filter(Boolean).join(' · '), hasPrice(p.price) ? money(num(p.price)) : 'no price')).join('')}
      </a>`).join('') || `<div class="empty"><p>No parts here.</p></div>`}`;
  return { title: got ? 'Parts bought' : 'Parts needed' };
}

// Tools you own, or wishlist tools at their expected price.
function renderTools(view, tools, got) {
  const list = tools.filter(t => toolOwned(t) === got).sort(byName);
  const total = list.reduce((s, t) => s + num(t.price), 0);
  view.innerHTML = `
    <a class="link-btn back" href="#/costs">‹ Costs</a>
    <div class="cost-drill-head"><span>${plural(list.length, 'tool')}</span><strong>${money(total)}</strong></div>
    <ul class="list">
      ${list.map(t => `
        <li><a class="item" href="#/tools/${encodeURIComponent(t.id)}">
          <div class="item-main">
            <div class="item-title">${esc(t.name || 'Untitled tool')}</div>
            <div class="item-sub">${esc([t.category, t.brand, t.shop].filter(Boolean).join(' · '))}</div>
          </div>
          <span class="cost-amt">${hasPrice(t.price) ? money(num(t.price)) : 'no price'}</span>
        </a></li>`).join('') || `<li class="empty"><p>No tools here.</p></li>`}
    </ul>`;
  return { title: got ? 'Tools' : 'Wishlist tools' };
}
