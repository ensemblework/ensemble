---
name: web-files
title: Save files from the web
when: put a paper, PDF or document from a web address into Ensemble Files
tools: hub_save_file, hub_web_search, hub_list_files
requires: hub_save_file
match: \b(papers?|arxiv|cvpr|iccv|eccv|wacv|neurips|icml|iclr|emnlp|naacl|whitepapers?|datasheets?)\b|\b(add|save|put|upload|store)\b[^.?!\n]{0,60}\b(from|off) (the )?(web|internet|site|website|link|url)\b
include: web-files
---
