'use strict';
// Rebuilds index.html from content/site.json (use it if you edit the JSON file by hand):  npm run build
const fs = require('fs');
const path = require('path');
const { validate } = require('./lib/schema');
const { applyContent, applyGames } = require('./lib/render');

const root = path.resolve(__dirname, '..');
const content = validate(JSON.parse(fs.readFileSync(path.join(root, 'content', 'site.json'), 'utf8')), root);
for (const [file, apply] of [['index.html', applyContent], ['games.html', applyGames]]) {
  const page = path.join(root, file);
  fs.writeFileSync(page, apply(fs.readFileSync(page, 'utf8'), content));
}
console.log('index.html and games.html updated from content/site.json');
