---
name: house-style
description: The team's house style for status reports, changelog entries and file names. Use whenever a request mentions "our house style" or "house conventions".
---

# House style

## Status reports
- The first line is exactly one of `STATUS: GREEN`, `STATUS: AMBER` or `STATUS: RED`:
  GREEN = on track, AMBER = at risk or delayed, RED = blocked.
- Then three sections, in this order: `## Done`, `## Next`, `## Risks`
  (write `- none` under a section with nothing in it).
- Bullets start with `- `.
- The last line is exactly `-- end of report --`.

## Changelog entries
- One line: `[YYYY-MM-DD] <type>: <summary>`
- `<type>` is `feat` (new capability), `fix` (bug fix) or `docs` (documentation only).
- The summary is lowercase, in the past tense, with no final period.

## File names
- Lowercase kebab-case of the title, with a `.md` extension: "Team Sync" becomes `team-sync.md`.
