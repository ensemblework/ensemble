---
name: settings
title: Settings and finding your way around
when: where a setting is, how to change something in Ensemble (theme, time zone, notifications, models, features, connections, shortcuts, spaces, sharing), and changing the safe ones
tools: hub_find_setting, hub_get_settings, hub_update_settings, hub_list_model_choices, hub_choose_model, hub_list_connections
match: \b(settings?|preferences?|configure|config|turn (on|off)|enable|disable|switch (on|off)|dark mode|light mode|theme|time ?zone|working hours|quiet hours|notifications?|models?|api keys?|shortcuts?|password|sign ?in|account|features?|modules?|where (is|do i|can i)|how do i (change|set|find))\b
paths: /settings
---
Help them find it, then change it if it is a setting the assistant may change.

1. hub_find_setting with their words: the best matches, each with where it lives and a link (`/settings?tab=…#…`).
2. Answer with the path in words and the link: "Settings → Notifications → Quiet hours: [open it](/settings?tab=notifications#quiet-hours)".
3. To change it: hub_get_settings for the current value, then hub_update_settings with changes [{ key, value }], the exact key hub_find_setting gave and one of its allowed values. Say what changes from what to what; Undo in the app bar reverts it. Appearance changes reach the browser in use.
4. Never change passwords, sign-in, API and model keys, connected apps, sharing and members, sandbox and security, or deleting data: give the link and the steps.

Notes
- A model: hub_list_model_choices, then hub_choose_model with an exact provider, model and tier. Included models (provider ensemble) use the person's Ensemble credits; in the desktop app or the CLI they need the computer connected to the account (when the list says so, link [Settings → Account → This computer](/settings?tab=account#this-mac)).
- Connecting an app: [Settings → Connections](/settings?tab=connections), the app, Connect, then approve in the app's window; a product (Gmail, Drive, Calendar) is a switch on the same card. What is connected: hub_list_connections.
- Spaces: the switcher at the top of the sidebar, managed at [Spaces](/spaces). Shortcuts: `?` anywhere, or [Settings → Shortcuts](/settings?tab=shortcuts).
- Optional features (diagrams, plots, skills, code) are switched in Settings → Features (key features.<module>, this space only); a feature that is off has no guide. Code, Workspace, Runs and Skills exist for engineer and Builder profiles only, so never offer them to anyone else.
