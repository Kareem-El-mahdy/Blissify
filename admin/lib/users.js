'use strict';
// Dashboard accounts. Kept in data/users.json (private, never uploaded). Passwords are stored only as scrypt hashes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const MIN_PASSWORD = 10;
const NAME = /^[a-z0-9._@-]{3,60}$/;

const fileOf = (root) => path.join(root, 'data', 'users.json');
const tidy = (name) => String(name == null ? '' : name).trim().toLowerCase();

function list(root) {
  try { return JSON.parse(fs.readFileSync(fileOf(root), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }      // a damaged file must not silently open or empty the accounts
}
function save(root, users) {
  fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true });
  fs.writeFileSync(fileOf(root), JSON.stringify(users, null, 2) + '\n');
}
const exists = (root, name) => list(root).some((u) => u.username === tidy(name));

// creates the account, or changes the password when the username is already there
async function add(root, username, password) {
  const name = tidy(username);
  if (!NAME.test(name)) throw new Error('The username needs 3 or more letters or numbers (no spaces)');
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new Error(`The password needs ${MIN_PASSWORD} characters or more`);
  if (password.length > 200) throw new Error('The password is too long');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scrypt(password, salt, 64)).toString('hex');
  const users = list(root);
  const changed = users.some((u) => u.username === name);
  save(root, [...users.filter((u) => u.username !== name), { username: name, salt, hash }]);
  return { username: name, changed };
}

function remove(root, username) {
  const users = list(root), left = users.filter((u) => u.username !== tidy(username));
  if (left.length === users.length) return false;
  save(root, left);
  return true;
}

// the username when both are right, otherwise null
async function check(root, username, password) {
  const user = list(root).find((u) => u.username === tidy(username));
  // hash even for an unknown username, so the answer takes the same time
  const hash = await scrypt(String(password == null ? '' : password).slice(0, 200), user ? user.salt : 'no-such-user', 64);
  return user && crypto.timingSafeEqual(hash, Buffer.from(user.hash, 'hex')) ? user.username : null;
}

module.exports = { list, exists, add, remove, check, MIN_PASSWORD };
