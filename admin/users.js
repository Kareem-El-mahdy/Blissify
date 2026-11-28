'use strict';
// npm run users                      create an account (or change its password); you type the password here
// npm run users -- --list            show the usernames
// npm run users -- --remove NAME     delete an account
const path = require('path');
const readline = require('readline');
const users = require('./lib/users');

const root = path.resolve(process.env.SITE_DIR || path.join(__dirname, '..'));

async function main(args) {
  if (args[0] === '--list') return console.log(users.list(root).map((u) => u.username).join('\n') || 'No accounts yet.');
  if (args[0] === '--remove') return console.log(users.remove(root, args[1]) ? `Removed ${args[1]}.` : 'No such username.');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let hidden = false;
  const write = rl._writeToOutput.bind(rl);
  rl._writeToOutput = (text) => { if (!hidden) write(text); };      // what you type as a password is not shown
  const ask = (question, secret) => new Promise((resolve) => {
    rl.question(question, (answer) => { if (secret) process.stdout.write('\n'); hidden = false; resolve(answer); });
    hidden = !!secret;
  });
  try {
    const now = users.list(root).map((u) => u.username);
    console.log(now.length ? `\nAccounts now: ${now.join(', ')}\n` : '\nNo accounts yet. Create the first one.\n');
    const username = await ask('Username: ');
    const password = await ask(`Password (${users.MIN_PASSWORD} characters or more, hidden while you type): `, true);
    const again = await ask('Same password again: ', true);
    if (password !== again) throw new Error('The two passwords are not the same');
    const done = await users.add(root, username, password);
    console.log(`\n${done.changed ? 'Password changed' : 'Account created'} for "${done.username}". You can sign in to the dashboard now.\n`);
  } finally { rl.close(); }
  return undefined;
}

main(process.argv.slice(2)).catch((e) => { console.error(`\nNot saved: ${e.message}\n`); process.exitCode = 1; });
