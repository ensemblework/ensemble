---
name: papers
title: Papers, their code and repositories
when: find research papers (newest first or by relevance), a paper's official code and its licence, related papers, or a public GitHub repository's facts
tools: hub_search_papers, hub_paper_code, hub_related_papers, hub_github_repo, hub_read_web_page, hub_web_search
match: \b((?<!white[\s-])papers?|preprints?|arxiv|semantic scholar|related (work|papers?)|literature review|citations?|cited by|github (repo|repos|repository|repositories|stars|licen[cs]e)|official (code|repo|repository|implementation)|(?<!(?:driver|driver['’]s|drivers|driving)\s)licen[cs]es?)\b
---
Find papers
- hub_search_papers with the topic words; recent work ("latest", "2025 or 2026") with sort newest and fromYear and toYear, otherwise relevance. A paper's arXiv link is its absUrl and its date is when it was first posted: keep to the years asked.
- One line on a paper's idea comes from its abstract; read its page (hub_read_web_page on the absUrl) for more.

A paper's code
- hub_paper_code with the arXiv id, link or exact title gives a repository, how it was found and a confidence: high (the paper gives it as its code), medium (Hugging Face's page for the paper, a link the paper gives without calling it its code, or a GitHub search whose README says it is the official code or whose owner is an author), low (a name match, or a README that only cites the paper or calls itself unofficial).
- Only high is the official code (official: true). Medium is "likely the code", with how it was found; low is a candidate, named as such. repo null: no official code could be found.
- The repository's licence comes with it (its SPDX id). Any other repository: hub_github_repo with owner/name.

Related papers: hub_related_papers with kind similar (the default), cites or cited_by; a result from an arXiv search says so, so check each is related before citing it.

Every arXiv id, repository and licence comes from these tools, never from memory; say what you could not find. Several papers: a Markdown table (Paper | arXiv | Code | Idea) or one line each. A PDF into Files: hub_how_to web-files.
