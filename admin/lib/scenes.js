'use strict';
// The moving pictures on the Games page. A game picks one in the dashboard ("Animation"); without one it
// simply shows its photos. Their artwork lives in assets/games/.

const NAVY = '#17163b', WHITE = '#efedee', RED = '#e9564a', YELLOW = '#f6cd10';
const SHAPES = {
  heart: '<path d="M50 90C20 68 6 52 6 33C6 19 17 9 30 9C39 9 46 14 50 23C54 14 61 9 70 9C83 9 94 19 94 33C94 52 80 68 50 90Z"/>',
  spade: '<path d="M50 6C80 31 94 46 94 61C94 74 84 82 73 82C65 82 59 79 55 74C56 84 60 89 69 95H31C40 89 44 84 45 74C41 79 35 82 27 82C16 82 6 74 6 61C6 46 20 31 50 6Z"/>',
  club: '<circle cx="50" cy="26" r="21"/><circle cx="27" cy="60" r="21"/><circle cx="73" cy="60" r="21"/><path d="M42 42H58V62C58 80 62 88 70 95H30C38 88 42 80 42 62Z"/>',
};
function suit(name, x, y, size, ink, paper) {
  if (name === 'dice') {
    return `<g transform="translate(${x} ${y}) scale(${size / 100})" fill="${ink}" stroke="${paper}" stroke-width="5" stroke-linejoin="round"><path d="M50 6L92 28L50 50L8 28Z"/><path d="M8 28L50 50V96L8 74Z"/><path d="M92 28L50 50V96L92 74Z"/><text x="20" y="73" font-size="34" font-weight="800" fill="${paper}" stroke="none" transform="skewY(26) translate(0 -14)">b</text></g>`;
  }
  return `<g transform="translate(${x} ${y}) scale(${size / 100})" fill="${ink}">${SHAPES[name]}<path d="M68 22q11 3 13 15" fill="none" stroke="${paper}" stroke-width="5" stroke-linecap="round"/></g>`;
}
function face(rank, kind, paper) {
  const ink = paper === WHITE ? NAVY : '#fff';
  const joker = rank === 'JOKER';
  const corner = joker
    ? `<rect x="12" y="14" width="30" height="100" fill="${paper}"/><text transform="translate(34 108) rotate(-90)" font-size="21" letter-spacing="1" fill="${ink}">JOKER</text>`
    : `<rect x="10" y="12" width="40" height="68" fill="${paper}"/><text x="30" y="44" font-size="${rank.length > 1 ? 24 : 30}" text-anchor="middle" fill="${ink}">${rank}</text>${suit(kind, 18, 50, 24, ink, paper)}`;
  const middle = joker ? suit('dice', 90, 140, 70, NAVY, paper) : suit(kind, 100, 150, 50, ink, paper);
  return `<svg viewBox="0 0 250 350" font-family="Montserrat, 'Century Gothic', Arial, sans-serif" aria-hidden="true"><rect width="250" height="350" rx="16" fill="${paper}"/><rect x="25" y="25" width="200" height="300" rx="14" fill="none" stroke="${ink}" stroke-width="1.6" opacity=".75"/>${corner}<g transform="rotate(180 125 175)">${corner}</g>${middle}</svg>`;
}
const FACES = [
  ...[['2', 'spade', RED], ['4', 'club', NAVY], ['5', 'heart', WHITE], ['7', 'spade', RED], ['10', 'club', NAVY], ['JOKER', '', WHITE], ['Q', 'spade', RED], ['A', 'dice', YELLOW]].map((c) => face(...c)),
  '<img src="assets/games/double/ace.webp" alt="" loading="lazy">',
];
// the question side of a card, drawn so the writing stays sharp
const BACK = '<svg viewBox="0 0 600 848" aria-hidden="true"><rect width="600" height="848" fill="#17163b"/><circle cx="-12" cy="-8" r="268" fill="#e8483f"/><circle cx="628" cy="880" r="316" fill="#f8c40c"/><path fill="#f4f1ea" d="M-4 121L222 78V348C262 292 322 262 394 262C512 262 598 350 598 470C598 636 460 782 292 782C240 782 198 770 160 750C118 728 96 740 54 776L50 330C48 244 30 180 -4 121Z"/><path fill="#17163b" d="M161 537H478C478 625 407 692 320 692C232 692 161 625 161 537Z"/></svg>';

const QUESTIONS = [
  'لو هتقعد ساعه مع اي شخص تختاره هيكون مين ؟',
  'ايه اغرب حاجه كنت مصدقها و اتصدمت انها غلط او مش حقيقية ؟',
  'ايه اول impression اخدته عن اليوم ؟',
  'لو هتغير عادة واحده من حياتك هتغير عادة ايه ؟',
  'إيه الحاجة اللي كل الناس بتحبها وإنت شايفها Overrated؟',
];
const VALUES = ['citizen', 'safety', 'how-to', 'boldness', 'tokens', 'excellence', 'credibility'];

// esc is passed in, so everything typed in the dashboard is escaped the same way as the rest of the site
const SCENES = {
  double: {
    label: 'Double Game: cards that turn to their questions',
    mini: '<img src="assets/games/double/box.webp" alt="">',
    make(game, esc) {
      const asked = String(game.questions || '').split('\n').map((q) => q.trim()).filter(Boolean);
      const questions = asked.length ? asked : QUESTIONS;
      const cards = FACES.map((front, i) => {
        const t = i / (FACES.length - 1);
        return `<div class="card" data-i="${i}" style="--f:${i * 70}ms;--fan:${(-44 + t * 88).toFixed(1)}deg;--d:${i * 45}ms"><span class="inner"><span class="cf">${front}</span><span class="cb">${BACK}<p dir="auto">${esc(questions[i % questions.length])}</p></span></span></div>`;
      }).join('');
      return `<div class="deck" data-questions="${esc(JSON.stringify(questions))}">${cards}<img class="box" src="assets/games/double/box.webp" alt="${esc(game.name)}"></div>`;
    },
  },
  last7: {
    label: 'The Last 7: the box comes down and the value cards fan out on both sides',
    mini: '<img class="shutmini" src="assets/games/last7/box-closed.webp" alt="">',
    make(game, esc) {
      // k runs from -3 (far left) to 3 (far right): how far each card slides out, how high and how much it leans
      const cards = VALUES.map((name, i) => {
        const k = i - 3;
        return `<img class="v" src="assets/games/last7/card-${name}.webp" alt="" loading="lazy" style="--x:${k * 6.8}cqw;--y:${-24 + Math.abs(k) * 3}cqw;--a:${k * 13}deg;--d:${Math.abs(k) * 70}ms">`;
      }).join('');
      return `<div class="ground"></div>${cards}<div class="pbox"><img class="shut" src="assets/games/last7/box-closed.webp" alt="${esc(game.name)}"></div>`;
    },
  },
};

module.exports = { SCENES };
