// Reads commands from standard input, one per line: "add <title>", "done <id>", "list".
const fs = require('fs');
const { Store } = require('./store');

const store = new Store();
const lines = fs
  .readFileSync(0, 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean);
for (const line of lines) {
  const [command, ...rest] = line.split(' ');
  if (command === 'add') {
    if (rest[0] === '--priority') store.add(rest.slice(2).join(' '), rest[1]);
    else store.add(rest.join(' '));
  }
  else if (command === 'done') store.complete(Number(rest[0]));
  else if (command === 'list') {
    for (const item of store.list()) console.log(`[${item.done ? 'x' : ' '}] ${item.id} (${item.priority}) ${item.title}`);
  } else console.error(`Unknown command: ${command}`);
}
