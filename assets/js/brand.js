/* Shows the logo wherever the word "blissify" is written on the page.
   Email addresses and web addresses stay as text. The logo takes the colour of the text around it. */
(function () {
  'use strict';
  var mask = 'url("assets/logos/Main.webp") center / contain no-repeat';
  if (!window.CSS || !(CSS.supports('mask-image', 'url("a.png")') || CSS.supports('-webkit-mask-image', 'url("a.png")'))) return;

  var style = document.createElement('style');
  style.textContent = '.bl-logo{display:inline-block;width:3.78em;height:1em;vertical-align:-0.2em;margin:0 .06em;color:inherit!important;background-color:currentColor;' +
    '-webkit-mask:' + mask + ';mask:' + mask + ';}';
  document.head.appendChild(style);

  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, OPTION: 1, TITLE: 1, NOSCRIPT: 1, svg: 1 };
  var WORD = /blissify/gi;

  function swap(node) {
    var text = node.nodeValue, parent = node.parentElement;
    if (!parent || SKIP[parent.nodeName] || parent.closest('svg,[contenteditable="true"]')) return;
    WORD.lastIndex = 0;
    var found, parts = [], last = 0;
    while ((found = WORD.exec(text))) {
      var before = text.charAt(found.index - 1), after = text.slice(found.index + 8, found.index + 10);
      if (/[\w@\/.]/.test(before) || /^(\w|\.\w)/.test(after)) continue;     // part of an address
      parts.push(document.createTextNode(text.slice(last, found.index)));
      var logo = document.createElement('span');
      logo.className = 'bl-logo';
      logo.setAttribute('role', 'img');
      logo.setAttribute('aria-label', 'blissify');
      parts.push(logo);
      last = found.index + 8;
    }
    if (!parts.length) return;
    parts.push(document.createTextNode(text.slice(last)));
    var box = document.createDocumentFragment();
    parts.forEach(function (p) { box.appendChild(p); });
    node.parentNode.replaceChild(box, node);
  }

  function scan(root) {
    if (root.nodeType === 3) return swap(root);
    if (root.nodeType !== 1 && root.nodeType !== 11) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [], n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(swap);
  }

  scan(document.body);
  // text added later (checkout details, copied testimonial cards)
  if (window.MutationObserver) {
    new MutationObserver(function (changes) {
      changes.forEach(function (c) { Array.prototype.forEach.call(c.addedNodes, scan); });
    }).observe(document.body, { childList: true, subtree: true });
  }
})();
