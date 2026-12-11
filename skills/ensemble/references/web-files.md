---
name: web-files
title: Save files from the web
when: put a paper, PDF or document from a web address into Ensemble Files
tools: hub_save_file, hub_web_search, hub_list_files
requires: hub_save_file
match: \b(papers?|arxiv|cvpr|iccv|eccv|wacv|neurips|icml|iclr|emnlp|naacl|whitepapers?|datasheets?)\b|\b(add|save|put|upload|store)\b[^.?!\n]{0,60}\b(from|off) (the )?(web|internet|site|website|link|url)\b
---
- Already in Files? hub_list_files with the title first; never save a file twice.
- Find the official copy with hub_web_search (the title with its venue or year): CVPR, ICCV and WACV at openaccess.thecvf.com, ACL, EMNLP and NAACL at aclanthology.org, NeurIPS at proceedings.neurips.cc, ICLR at openreview.net, otherwise the publisher or the authors' page. arXiv only when the person allows it.
- hub_save_file with url, the direct file link (it ends in .pdf or downloads the file), and name when a clearer file name helps. A web page instead of a file is refused: find the file's own link and try again.
- Give only the link hub_save_file returned, and call a file saved only when it says so.
