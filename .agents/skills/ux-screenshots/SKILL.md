---
name: ux-screenshots
description: Attach before/after screenshots to the Jefecito ticket when a change affects what a user sees (layout, styles, copy, new screens or states). Use before moving a UI ticket to review, or when asked to show how a change looks.
---

# Before/after screenshots on the ticket

People review UI changes in the ticket's **Screens** tab, where before and after shots sit side by side. A UI ticket is not ready for review without them.

## 1. Know the ticket
Use `$JEFECITO_TASK_ID` when you run in a Jefecito ticket terminal; otherwise take the id from the task you claimed (`jefecito.py claim` / `next`).

## 2. Capture "before" first
Before you edit anything, start the app and capture the screens you will change:
- Web apps: Playwright (`page.screenshot({ path, fullPage: true })`) or your browser tool's screenshot.
- Desktop windows: the OS screenshot tool, or the harness's computer-use screenshot.
Crop to the part that changes when the page is large; keep one shot per state (empty, error, filled...).

Attach each one:
```
python cli/jefecito.py shot add $JEFECITO_TASK_ID before-header.png --before --caption "Header, logged out"
```

## 3. Capture "after" with the same framing
Same page, same window size, same data, same order, so the pairs line up row by row:
```
python cli/jefecito.py shot add $JEFECITO_TASK_ID after-header.png --after --caption "Header, logged out"
```

## 4. Check
`python cli/jefecito.py shot list $JEFECITO_TASK_ID` should show matching before/after pairs. Remove a wrong one with `shot rm <SCR-id>`.

## Rules
- PNG, JPEG, GIF or WebP, up to 20 MB each.
- Never capture secrets, tokens, real customer data or personal details: use test accounts and seed data.
- Use "other" (`--other`) for references such as a design mockup.
