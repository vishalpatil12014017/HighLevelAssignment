// A tiny in-memory to-do store.
const PRIORITIES = ['high', 'normal', 'low'];

class Store {
  constructor() {
    this.items = [];
    this.nextId = 1;
  }

  add(title, priority = 'normal') {
    if (!PRIORITIES.includes(priority)) throw new Error(`Unknown priority: ${priority}`);
    const item = { id: this.nextId++, title, done: false, priority };
    this.items.push(item);
    return item;
  }

  complete(id) {
    const item = this.items.find((i) => i.id === id);
    if (!item) throw new Error(`No item ${id}`);
    item.done = true;
    return item;
  }

  list() {
    // Array.prototype.sort is stable, so items keep their order within a priority.
    return [...this.items].sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority));
  }
}

module.exports = { Store };
