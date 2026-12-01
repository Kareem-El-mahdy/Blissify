// The Games page: choosing a game, replaying its animation, turning the question cards and the pictures.
(function () {
  var show = document.querySelector('.show');
  if (!show) return;
  var games = Array.prototype.slice.call(show.querySelectorAll('.game'));
  if (!games.length) return;
  var disc = show.querySelector('.show-disc'), viewer = show.querySelector('.viewer');
  var calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var current = null, colour = '', swapTimer, starter, turner;

  function sceneOf(game) { return show.querySelector('.scene[data-for="' + game.id + '"]'); }
  function press(buttons, chosen) { buttons.forEach(function (b) { b.setAttribute('aria-pressed', String(b === chosen)); }); }

  // Double Game: after the cards are out they keep turning between their faces and their questions
  function stopTurning() {
    clearTimeout(starter); clearInterval(turner);
    show.querySelectorAll('.deck.turned').forEach(function (d) { d.classList.remove('turned'); });
  }
  function startTurning(scene) {
    stopTurning();
    var deck = scene.querySelector('.deck');
    if (!deck || calm) return;
    var questions = [], shift = 0;
    try { questions = JSON.parse(deck.getAttribute('data-questions')); } catch (e) {}
    function turn() {
      if (deck.classList.toggle('turned')) return;
      // while the faces are showing, put the next question on each card
      setTimeout(function () {
        shift += 1;
        deck.querySelectorAll('.card').forEach(function (c) {
          if (questions.length) c.querySelector('.cb p').textContent = questions[(Number(c.getAttribute('data-i')) + shift) % questions.length];
        });
      }, 1100);
    }
    starter = setTimeout(function () { turn(); turner = setInterval(turn, 4200); }, 2300);
  }

  // closed at once, then the animation plays again
  function replay(scene) {
    scene.classList.add('reset'); scene.classList.remove('on', 'off'); void scene.offsetWidth;
    scene.classList.remove('reset'); void scene.offsetWidth; scene.classList.add('on');
    startTurning(scene);
  }

  // a chosen picture replaces the animation; an empty one brings the animation back
  function photo(src) {
    if (src) viewer.src = src;
    viewer.classList.toggle('show-it', !!src);
    viewer.parentNode.classList.toggle('is-photo', !!src);
  }

  function reset(game) {
    var buttons = game.querySelectorAll('.game__thumbs button');
    if (buttons.length) press(buttons, buttons[0]);
    photo('');
    var plain = sceneOf(game).querySelector('.plain');
    if (plain) plain.src = plain.getAttribute('data-first');
  }

  function open(game) {
    var first = !current, same = current === game;
    if (current && !same) { var old = sceneOf(current); old.classList.remove('on'); old.classList.add('off'); }
    reset(game);
    replay(sceneOf(game));
    press(show.querySelectorAll('.dock button'), show.querySelector('.dock button[data-game="' + game.id + '"]'));
    if (same) return;
    current = game;
    // the new colour sweeps round the big circle
    var next = game.getAttribute('data-colour'), ink = game.getAttribute('data-ink');
    disc.style.setProperty('--from', colour || next); disc.style.setProperty('--to', next); colour = next;
    disc.classList.remove('go'); void disc.offsetWidth; if (!first) disc.classList.add('go');
    function swap() {
      games.forEach(function (g) { g.classList.toggle('active', g === game); });
      show.style.setProperty('--ink', ink);
      show.classList.remove('is-swapping');
    }
    clearTimeout(swapTimer);
    if (first) swap(); else { show.classList.add('is-swapping'); swapTimer = setTimeout(swap, 340); }
  }

  show.addEventListener('click', function (e) {
    var pick = e.target.closest('.dock button');
    if (pick) { open(document.getElementById(pick.getAttribute('data-game'))); return; }
    var thumb = e.target.closest('.game__thumbs button');
    if (thumb) {
      var game = thumb.closest('.game'), scene = sceneOf(game), plain = scene.querySelector('.plain'), src = thumb.getAttribute('data-photo');
      press(game.querySelectorAll('.game__thumbs button'), thumb);
      if (plain) { plain.src = src; return; }
      if (src) { photo(src); stopTurning(); } else { photo(''); replay(scene); }
      return;
    }
    if (e.target.closest('.deck .box, .pbox')) replay(sceneOf(current));
  });

  show.classList.add('is-live');
  var wanted = location.hash && document.getElementById(location.hash.slice(1));
  open(wanted && wanted.classList.contains('game') ? wanted : games[0]);
})();
