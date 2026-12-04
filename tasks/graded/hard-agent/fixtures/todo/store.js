// A tiny in-memory to-do store.
class Store {
  constructor() {
    this.items = [];
    this.nextId = 1;
  }

  add(title) {
    const item = { id: this.nextId++, title, done: false };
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
    return [...this.items];
  }
}

module.exports = { Store };
