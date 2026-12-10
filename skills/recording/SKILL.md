---
name: recording
description: Use when your owner asks for a video, a screen recording, a walkthrough or a demo of a task, a site or an app.
license: FSL-1.1-MIT
metadata:
  priority: p1
  audience: node
  keywords: video, videos, record, recording, screen recording, screencast, walkthrough, demo, gif, show me how, capture a video
  tools: browser_record, capture_video
  source: Ensemble. Rehearse first, then record, follows ECC ui-demo (MIT, see THIRD_PARTY_NOTICES).
---
Rehearse first, then record once.

1. Find the real path before you record: open the site or app (in another tab when its opening is to be shown), find the fields and buttons, and note the steps. Deal with sign-ins and pop-ups first.
2. Record only the steps asked for, at a pace a person can follow, with nothing private on screen (no passwords, no unrelated tabs or mail).
3. A web page opening or loading ("a browser opening example.com"): browser_record {action: start, kind: video, url, seconds}. It records from a blank tab, opens the page in it and keeps it on camera; never open the page before you start. With seconds it stops by itself at that length.
4. Only when your owner asks for the desktop, an app, or the browser's own window (its address bar): open the app first and let it settle (desktop_open, then desktop_observe). Then desktop_record {action: start, screen: agent, maxSec: the length asked}, do the step to show (go to the page), wait until the result is on screen (desktop_observe), then save.
5. Keep one recording at a time. Stop and save it cleanly; discard a failed take rather than sending it.
6. Check the file before you deliver it: it plays, it shows the task, and its length is what you expect. A save shows the last frame: if it does not show the result (the page loaded), or it stopped at its length limit, discard it and record again; never send a clip cut off before the result.
7. It comes with your reply when the tool made it; say in one line what it shows.
