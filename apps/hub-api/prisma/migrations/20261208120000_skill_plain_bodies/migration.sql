-- New skills used to start with a generated YAML block (id, name, version 1, provenance, an empty
-- scope and a 250-word rule) that nothing read and agents followed. Remove exactly that block, as
-- generated, from skills and their kept versions; a block the person edited is left alone.
UPDATE "skills"
SET "body" = regexp_replace("body", E'^---\nid: [^\n]*\\.declared\nname: [^\n]*\nversion: 1\nprovenance: declared\nscope:\n  taskTypes: \\[\\]\nrules:\n  - max-words: 250\n---\n\n?', '')
WHERE "body" ~ E'^---\nid: [^\n]*\\.declared\nname: [^\n]*\nversion: 1\nprovenance: declared\nscope:\n  taskTypes: \\[\\]\nrules:\n  - max-words: 250\n---\n';

UPDATE "skill_versions"
SET "body" = regexp_replace("body", E'^---\nid: [^\n]*\\.declared\nname: [^\n]*\nversion: 1\nprovenance: declared\nscope:\n  taskTypes: \\[\\]\nrules:\n  - max-words: 250\n---\n\n?', '')
WHERE "body" ~ E'^---\nid: [^\n]*\\.declared\nname: [^\n]*\nversion: 1\nprovenance: declared\nscope:\n  taskTypes: \\[\\]\nrules:\n  - max-words: 250\n---\n';
