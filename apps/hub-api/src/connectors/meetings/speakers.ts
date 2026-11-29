/** A speaker's name without what a meeting app adds to it: "Mira Chen (Guest)" is Mira Chen. */
export function speakerName(name: string): string {
  return name.replace(/\s*[([][^)\]]*[)\]]\s*$/, "").trim().replace(/\s+/g, " ");
}

/** Not a person: a meeting app's stand-in ("Unknown Speaker", "Guest 1", "Speaker 2") or a room. */
export function placeholderName(name: string): boolean {
  const clean = speakerName(name).toLowerCase();
  return !clean || /^(unknown|unidentified|guest|speaker|participant|attendee|caller|user|anonymous)( (speaker|participant|user|caller))?( ?\d+)?$/.test(clean) || /\b(room|conference|boardroom)\b/.test(clean);
}
