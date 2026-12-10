---
name: research
title: Web research and facts
when: look something up on the live web: facts, news, prices, stock quotes, specs, reviews and comparisons, with the sources cited
tools: hub_web_search, hub_read_web_page, hub_stock_quote, hub_check_links, hub_deep_research, hub_search_papers, hub_paper_code, hub_related_papers, hub_search_work
match: \b(look (it |this |that )?up|search the web|on the web|online|news|latest|newest|research|comparisons?|reviews?|specs|sources?|cite|citations?|release date|(?<!\b(?:in|out of)\s)stocks?|stock (price|quote)s?|share prices?|tickers?|links?|urls?)\b
include: research
---
This assistant reads public pages with hub_read_web_page (focus names the part you need on a long page; a page that sends you elsewhere for the detail, read that link too) and checks several links at once with hub_check_links. A turn makes three searches for a quick question: then read what you found or answer. It has no browser: signing in, clicking, pages that need scripts, screenshots and shopping inside a store are work for an Ensemble Node on a paired computer.
