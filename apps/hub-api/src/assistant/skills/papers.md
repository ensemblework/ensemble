---
name: papers
title: Papers, their code and repositories
when: find research papers (newest first or by relevance), a paper's official code and its licence, related papers, or a public GitHub repository's facts
tools: hub_search_papers, hub_paper_code, hub_related_papers, hub_github_repo, hub_read_web_page, hub_web_search
match: \b(papers?|preprints?|arxiv|semantic scholar|related (work|papers?)|literature review|citations?|cited by|github (repo|repos|repository|repositories|stars|licen[cs]e)|official (code|repo|repository|implementation)|licen[cs]es?)\b
---
Find papers
- hub_search_papers with the topic words. Recent work ("latest", "2025 or 2026", "first posted in…"): sort: newest with fromYear and toYear. Otherwise relevance.
- Each paper's arXiv link is its absUrl; its date is when it was first posted. Keep to the years asked: a paper outside them does not count.
- One line on a paper's idea comes from its abstract. Read the paper's page (hub_read_web_page on its absUrl) when more is needed.

A paper's code
- hub_paper_code with the arXiv id or link (or the exact title). It says how it found the repository and its confidence: high (the paper links it), medium (Hugging Face's page for the paper, or a GitHub search whose README names the paper), low (a name match only).
- repo null: say the paper has no official code that could be found. Name a low-confidence candidate only as "possibly", never as official.
- The repository's licence comes with it (license is its SPDX id). For any other repository: hub_github_repo with owner/name.

Related papers
- hub_related_papers: kind similar (the default), cites (its references) or cited_by. A result from an arXiv search says so: check each is related before citing it.

Answer
- Every link from these tools: never write an arXiv id, a repository or a licence yourself. Say what you could not find.
- Several papers: a Markdown table (Paper | arXiv | Code | Idea), or one short line each.
- A PDF the person wants in their Files is the web-files guide's work (hub_how_to web-files).
