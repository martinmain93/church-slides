---
name: update-docs
description: Brings the Church Slides help articles (docs/help/, the site at churchslides.app/docs/ and what Ask answers from) up to date with the app. Use after a change people can see, before a release, or when the user asks to update, check or review the help or the docs.
---

# Update the help

The articles in `docs/help/` are the help site and Ask's answers. Read
`docs/help/README.md` first: it says how an article is written, and to write
down what the app does, not trouble we imagine.

## Scope

- **After a change:** this branch against `origin/main`.
- **Before a release:** everything since the last release's tag.

## Steps

1. List the articles whose screens changed, the pictures among them, and
   files on screen that no article covers:

   ```sh
   node scripts/help_for_changes.mjs               # this branch
   node scripts/help_for_changes.mjs --release     # since the last release
   ```

   It goes by each article's `covers`, so it can miss one. Read the
   "Unreleased" lines in `CHANGELOG.md` as well: each is something people
   notice.
2. For each article listed, read it and then the diff of what it covers. Most
   code changes don't change what people see: leave those articles alone.
   Look for what `pnpm test` can't catch: steps in a new order, a button that
   does something else now, a default that changed, a limit that moved.
3. Try the changed steps in the app before writing them down: `pnpm dev`
   opens the interface in a browser with a sample library, and
   `pnpm tauri:dev` is the whole app. Say which steps you couldn't try.
4. Edit the articles. Prefer changing or removing a line to adding one. A new
   article is for something people can do that no article mentions, and it
   goes under a tab in `contents.json`. Correct `covers` when files moved.
5. Retake the pictures of screens that changed, and look at each one:

   ```sh
   pnpm --dir docs-site pictures                   # all, about 15 seconds
   pnpm --dir docs-site pictures start-a-service   # one
   ```

6. Check:

   ```sh
   pnpm vitest run src/__tests__/help
   pnpm --dir docs-site build
   ```

7. Before an X.Y.0 release only, once every article has been read against the
   app: set `reviewedFor` in `docs/help/contents.json` to `X.Y`.
   `scripts/release.sh` refuses the release until it says so.

Older versions of the help are built from their release tags. Never edit one,
and never write articles for versions that had none.

## Report

Which articles changed and why, which you checked and left alone, what people
can do that still has no article, and which steps you couldn't try.
Don't deploy: the help goes out with a release, or when the user asks.
