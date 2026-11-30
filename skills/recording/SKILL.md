---
name: recording
description: Use when your owner asks for a video, a screen recording, a walkthrough or a demo of a task, a site or an app.
license: FSL-1.1-MIT
metadata:
  priority: p1
  keywords: video, videos, record, recording, screen recording, screencast, walkthrough, demo, gif, show me how, capture a video
  tools: browser_record, capture_video
  source: Ensemble. Rehearse first, then record, follows ECC ui-demo (MIT, see THIRD_PARTY_NOTICES).
---
Rehearse first, then record once.

1. Find the real path before you record: open the site or app (in another tab when its opening is to be shown), find the fields and buttons, and note the steps. Deal with sign-ins and pop-ups first.
2. Record only the steps asked for, at a pace a person can follow, with nothing private on screen (no passwords, no unrelated tabs or mail).
3. A page or app opening is part of what was asked: start the recording first, then open it. In the browser, browser_record {action: start, kind: video, url} records from a blank tab and opens the page in it; never open it before you start. A length asked ("about 10 seconds"): add seconds, and it stops by itself at that length.
4. To show the browser itself (its window and address bar), record a screen instead: desktop_record {action: start, screen: agent, maxSec: the length asked}, open the browser there with desktop_open, go to the page, then save.
5. Keep one recording at a time. Stop and save it cleanly; discard a failed take rather than sending it.
6. Check the file before you deliver it: it plays, it shows the task, and its length is what you expect.
7. It comes with your reply when the tool made it; say in one line what it shows.
