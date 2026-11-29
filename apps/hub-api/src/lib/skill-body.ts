/**
 * A skill body's instructions without a leading YAML front matter block. Skills made before the
 * Skills page started new ones plain kept such a block (and person-written ones may still have one);
 * agents get the instructions, and Ensemble writes the front matter coding agents read itself
 * (`workspace/engines/skill-folders.ts`).
 */
export function skillInstructions(body: string): string {
  const fence = /^﻿?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(body);
  return fence ? body.slice(fence[0].length).replace(/^\s*\n/, "") : body;
}
