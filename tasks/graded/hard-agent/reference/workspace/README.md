# Tiny to-do

Reads commands from standard input, one per line, and prints the list.

## Usage

    node todo/cli.js < commands.txt

Commands:

- `add <title>`: add an item
- `add --priority <high|normal|low> <title>`: add an item with a priority (default: normal)
- `done <id>`: mark an item as done
- `list`: print all items, for example `[ ] 1 (normal) Buy milk`, sorted by priority (high, normal, low)
