import { confirmAction } from "@/components/ask-dialog";

/**
 * Turning off "Let Ensemble's AI read and learn my handwriting" deletes the handwriting the person taught
 * (docs/stylus-drawing-build.md D6), so Settings › Account and Settings › Handwriting ask the same question first.
 * `saved`: a style profile is stored. `unsaved`: letters written on the Teach page that are not saved yet, which
 * the page clears with the switch. With neither, there is nothing to lose and nothing is asked.
 */
export async function confirmHandwritingOff({ saved, unsaved = false }: { saved: boolean; unsaved?: boolean }): Promise<boolean> {
  if (!saved && !unsaved) return true;
  if (!saved) {
    return confirmAction({
      title: "Turn off and clear your letters?",
      body: "Ensemble stops reading and learning your handwriting, and the letters you wrote here, which are not saved yet, are cleared. Your drawings and notes stay as they are.",
      confirm: "Turn off and clear",
      danger: true,
    });
  }
  return confirmAction({
    title: "Turn off and delete your handwriting?",
    body: `Ensemble stops reading and learning your handwriting, and deletes the letters you taught and what was learned${unsaved ? ", with the changes here that are not saved" : ""}. Your drawings and notes stay as they are.`,
    confirm: "Turn off and delete",
    danger: true,
  });
}

/** The toast after the switch went off, saying what went with it. */
export function handwritingOffNote({ saved, unsaved = false }: { saved: boolean; unsaved?: boolean }): string {
  if (saved) return "Turned off. Your handwriting is deleted.";
  return unsaved ? "Turned off. The letters you wrote are cleared." : "Turned off.";
}
