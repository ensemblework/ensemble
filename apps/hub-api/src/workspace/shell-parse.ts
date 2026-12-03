/**
 * A coding agent's shell command read the way a shell reads it, closely enough to judge it: the
 * programs it runs, the folder each one runs in (`cd dir && …`), and the files it redirects to.
 * Quotes are honoured before anything is split, so `node -e 'a; b'` is one program and the code
 * inside it is not read as paths. Heredoc bodies, comments and fd duplications (`2>&1`) are skipped;
 * `$(…)`, `${ …; }` and backtick commands are read as commands of their own, also inside double
 * quotes and arithmetic. Where the shell could read the text otherwise than this, nothing is skipped
 * and every segment is marked `unsure`; where the paths it names cannot be told from its words, every
 * segment is marked `opaque` too.
 */
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";

export type ShellSegment = {
  argv: string[];
  /** The folder the program runs in, after any `cd` earlier in the command. */
  cwd: string;
  redirects: Array<{ path: string; write: boolean }>;
  /** `VAR=value` or `env` before the program (or alone): it changes what the program loads or runs (`LD_PRELOAD`, `PAGER`). */
  assigned?: boolean;
  /**
   * A wrapper in front adds arguments the words do not show: `xargs` reads them from its input or a file, `env -S`
   * expands `${VAR}` in its string. What the program will be given cannot be judged from the command.
   */
  fed?: boolean;
  /**
   * The words of `argv` with an unquoted `*`, `?` or `[…]`, as glob patterns: quoted characters escaped with `\`, so
   * `"*"x*` is `\*x*`. The shell expands each to the names it matches, so a name such as `-Osh` in the folder can
   * become an option of the program (workspace/tools.ts `segmentReadsOnly` looks).
   */
  globs?: Array<{ index: number; pattern: string }>;
  /**
   * The shell may read the command otherwise than this parse: it has a here-document, a carriage return outside
   * quotes, a `~-`, or text this cannot follow as the shell does (arithmetic holding quotes or `;`, a quote, a
   * substitution or a here-document that never ends). Set on every segment of such a command, so no gate takes any
   * part of it as only reading (workspace/tools.ts `segmentReadsOnly`, engines/judge.ts `quietCommand`, command-kind.ts).
   * A command that sets a variable that changes what later commands run or where they go (`STEERING`: `PATH`, `IFS`,
   * `LD_PRELOAD`…), in any form (`PATH=.`, `export`, `read`, `printf -v`, `${X:=…}`, arithmetic), is unsure too.
   */
  unsure?: boolean;
  /**
   * Where the command's paths lead cannot be told from its words: a `cd -`, `popd`, `~-` or `~+1` with no folder of
   * the command's own to go back to, a `cd` or `~` after the command sets CDPATH, HOME, PWD or OLDPWD, or a command too
   * long or too intricate to read in full (`MAX_COMMAND`, the reading's work and nesting limits). Set on every segment
   * of such a command, with `unsure`; the judges refuse it in every mode (engines/judge.ts), since the hard floor cannot
   * hold the paths it names.
   */
  opaque?: boolean;
};

/** A glob pattern's own text for `text` the shell took literally (quoted or escaped): its glob characters escaped. */
const literalGlob = (text: string): string => text.replace(/[\\*?[\]]/g, "\\$&");

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A regular expression for one path component of a glob pattern (`*`, `?`, `[…]` with `!` or `^`, `\x` taken as
 * `x`), in any case and taking dot names too, so it matches at least what the shell matches; null for a bracket form
 * this does not read (`[[:alpha:]]`), which callers take as matching anything.
 */
export function globRegex(component: string): RegExp | null {
  let source = "";
  for (let at = 0; at < component.length; at += 1) {
    const char = component[at]!;
    if (char === "\\") source += escapeRegex(component[(at += 1)] ?? "\\");
    else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else if (char === "[") {
      let end = at + 1;
      if (component[end] === "!" || component[end] === "^") end += 1;
      if (component[end] === "]") end += 1;
      while (end < component.length && component[end] !== "]") end += component[end] === "\\" ? 2 : 1;
      if (end >= component.length) {
        source += "\\[";
        continue;
      }
      let body = component.slice(at + 1, end);
      if (/\[[:=.]/.test(body)) return null;
      const negate = body[0] === "!" || body[0] === "^";
      if (negate) body = body.slice(1);
      let set = "";
      for (let index = 0; index < body.length; index += 1) {
        let member = body[index]!;
        if (member === "\\" && index + 1 < body.length) member = body[(index += 1)]!;
        else if (member === "-" && index > 0 && index < body.length - 1) {
          set += "-";
          continue;
        }
        set += /[\\\][^-]/.test(member) ? `\\${member}` : member;
      }
      source += `[${negate ? "^/" : ""}${set}]`;
      at = end;
    } else source += escapeRegex(char);
  }
  try {
    return new RegExp(`^${source}$`, "i");
  } catch {
    return null;
  }
}

/** The part of a glob pattern before its first unescaped `/`: what the start of each name it expands to is matched against. */
export function firstGlobComponent(pattern: string): string {
  for (let at = 0; at < pattern.length; at += 1) {
    if (pattern[at] === "\\") at += 1;
    else if (pattern[at] === "/") return pattern.slice(0, at);
  }
  return pattern;
}

/** Whether a pattern from `parseShell` has an unescaped `*` or `?`, or an unescaped `[` with a `]` after it. */
export function hasGlob(pattern: string): boolean {
  for (let at = 0; at < pattern.length; at += 1) {
    const char = pattern[at]!;
    if (char === "\\") at += 1;
    else if (char === "*" || char === "?") return true;
    else if (char === "[" && /(^|[^\\])\]/.test(pattern.slice(at + 2))) return true;
  }
  return false;
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
/** Words in front of the real program that change how it runs; `xargs` also gives it more arguments (`FEEDERS`). */
const WRAPPERS = new Set(["time", "nice", "nohup", "command", "builtin", "exec", "stdbuf", "timeout", "caffeinate", "xargs", "setsid", "ionice", "chrt", "taskset", "unbuffer"]);
/** Programs that add arguments of their own at run time, from the input or a file: anywhere in front of the program, the words cannot say what runs. */
const FEEDERS = new Set(["xargs", "parallel"]);
/** A wrapper's options that take the next word as their value. */
const VALUE_OPTIONS: Record<string, ReadonlySet<string>> = {
  env: new Set(["-u", "--unset", "-C", "--chdir"]),
  timeout: new Set(["-s", "--signal", "-k", "--kill-after"]),
  nice: new Set(["-n", "--adjustment"]),
  stdbuf: new Set(["-i", "-o", "-e"]),
  ionice: new Set(["-c", "--class", "-n", "--classdata"]),
  xargs: new Set(["-I", "-L", "-n", "-P", "-s", "-d", "-E", "-a", "--arg-file", "--delimiter", "--max-args", "--max-lines", "--max-procs", "--max-chars", "--eof"]),
};
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
/** Keywords in front of a command (`if cmd`, `then cmd`, `! cmd`): the program is the word after them. */
const KEYWORDS = new Set(["if", "then", "else", "elif", "while", "until", "do", "!"]);

/** This account's name, for `~name`; null where the system has none for it. */
const ACCOUNT = (() => {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
})();

/** The home folder `~name` names: this account's own, else the folder beside it that would hold that account's. */
function accountHome(name: string, home: string): string {
  if (name === ACCOUNT) return home;
  if (name === "root") return process.platform === "darwin" ? "/var/root" : "/root";
  return join(dirname(home), name);
}

/**
 * The home and working folders in a word, as the shell expands them: `$HOME` and `${HOME}` anywhere, and `$PWD` and
 * `${PWD}` when `cwd` is given; a leading `~` (the home folder), `~name` (that account's home folder) or `~+` (the
 * folder the command runs in), and in a word shaped like an assignment (`if=~/x`, `a=b:~/c`) also right after the `=`
 * and after each `:`. Other variables stay as written. Quoting is not known here, so a quoted `'~/x'` is expanded too: a
 * check sees the more protected path.
 */
export function expandWord(word: string, home = homedir(), cwd?: string): string {
  let expanded = word.replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, () => home);
  if (cwd !== undefined) expanded = expanded.replace(/\$\{PWD\}|\$PWD(?![A-Za-z0-9_])/g, () => cwd);
  const assignment = ASSIGNMENT.exec(expanded);
  if (!assignment) return leadingTilde(expanded, home, cwd);
  const value = expanded.slice(assignment[0].length);
  return assignment[0] + value.split(":").map((part) => leadingTilde(part, home, cwd)).join(":");
}

/** A leading `~`, `~name` or `~+` expanded (`expandWord`); `~-` and the directory stack's `~+1` are left as written. */
function leadingTilde(text: string, home: string, cwd?: string): string {
  const tilde = /^~([^/\\]*)(?=[/\\]|$)/.exec(text);
  if (!tilde) return text;
  const name = tilde[1]!;
  const rest = text.slice(tilde[0].length);
  if (name === "") return `${home}${rest}`;
  if (name === "+") return cwd === undefined ? text : `${cwd}${rest}`;
  if (name === "-" || !/^[A-Za-z0-9._][A-Za-z0-9._-]*$/.test(name)) return text;
  return `${accountHome(name, home)}${rest}`;
}

/**
 * Whether the words stripped from in front of a program give it arguments the words do not show: `xargs` or `parallel`
 * anywhere among them, whatever the wrappers' own options and values (`timeout -s KILL 5 xargs …`).
 */
export function fedArguments(front: string[]): boolean {
  return front.some((word) => FEEDERS.has(word.split(/[\\/]/).pop()!));
}

/** The program and its arguments without leading keywords (`then`, `!`), `VAR=value` assignments and wrappers like `env` or `nohup`. */
export function programArgv(words: string[]): string[] {
  let start = 0;
  for (;;) {
    while (start < words.length && (ASSIGNMENT.test(words[start]!) || KEYWORDS.has(words[start]!))) start += 1;
    const word = words[start];
    if (word === undefined) return [];
    const name = word.split(/[\\/]/).pop()!;
    if (name !== "env" && !WRAPPERS.has(name)) return words.slice(start);
    const takesValue = VALUE_OPTIONS[name] ?? new Set<string>();
    start += 1;
    // env -u X cmd, env -S 'cmd args', timeout -s KILL 30 cmd, nice -n 5 cmd, stdbuf -oL cmd, xargs -n 1 cmd
    while (start < words.length) {
      const option = words[start]!;
      if (name === "env" && (option === "-S" || option.startsWith("--split-string"))) {
        const value = option.includes("=") ? option.slice(option.indexOf("=") + 1) : (words[start + 1] ?? "");
        return programArgv([...value.split(/\s+/).filter(Boolean), ...words.slice(start + (option.includes("=") ? 1 : 2))]);
      }
      if (name === "env" && /^-S./.test(option)) return programArgv([...option.slice(2).split(/\s+/).filter(Boolean), ...words.slice(start + 1)]);
      if (takesValue.has(option)) start += 2;
      else if (option.startsWith("-") || (name === "env" && ASSIGNMENT.test(option)) || /^\d+(\.\d+)?[smhd]?$/.test(option)) start += 1;
      else break;
    }
  }
}

/** `env -S`/`--split-string` in front of the program: its string is split and its `${VAR}` expanded by env, unseen here. */
function envSplits(words: string[]): boolean {
  const at = words.findIndex((word) => word.split(/[\\/]/).pop() === "env");
  return at >= 0 && words.slice(at + 1).some((word) => word === "-S" || /^-S./.test(word) || word.startsWith("--split-string"));
}


/** The escapes of `$'…'` that stand for one character. */
const ANSI_ESCAPES: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };

/**
 * `$'…'` from `from` (just after its `'`): the text with its escapes decoded as bash decodes them (`\n`, `\x41`, `\101`,
 * `\u00e9`, `\cA`, `\'`), cut at a NUL as the shell cuts it, and the index of its closing `'` (the text's length when
 * it never comes).
 */
function ansiQuoted(command: string, from: number): { text: string; end: number } {
  let text = "";
  let at = from;
  for (; at < command.length && command[at] !== "'"; at += 1) {
    const char = command[at]!;
    if (char !== "\\" || at + 1 >= command.length) {
      text += char;
      continue;
    }
    const next = command[(at += 1)]!;
    if (next in ANSI_ESCAPES) text += ANSI_ESCAPES[next];
    else if (/[0-7]/.test(next)) {
      const more = /^[0-7]{0,2}/.exec(command.slice(at + 1, at + 3))![0];
      at += more.length;
      text += String.fromCharCode(parseInt(next + more, 8) & 0xff);
    } else if (next === "x" || next === "u" || next === "U") {
      const hex = /^[0-9A-Fa-f]*/.exec(command.slice(at + 1, at + 1 + (next === "x" ? 2 : next === "u" ? 4 : 8)))![0];
      at += hex.length;
      const code = hex ? parseInt(hex, 16) : -1;
      text += code < 0 ? `\\${next}` : code <= 0x10ffff ? String.fromCodePoint(code) : "";
    } else if (next === "c" && at + 1 < command.length) text += String.fromCharCode(command[(at += 1)]!.charCodeAt(0) & 0x1f);
    else text += `\\${next}`;
  }
  const nul = text.indexOf("\0");
  return { text: nul < 0 ? text : text.slice(0, nul), end: at };
}

/**
 * Variables that change what later commands run or where they go: a command that sets one is unsure
 * (`ShellSegment.unsure`), so none of it is taken as only reading and no answer's kind covers it.
 */
const STEERING = /^(PATH|CDPATH|BASH_ENV|ENV|IFS|HOME|PWD|OLDPWD|SHELLOPTS|BASHOPTS|PS4|PROMPT_COMMAND|GLOBIGNORE|LD_\w*|DYLD_\w*|GIT_\w*)$/;
/** Of those, the ones this parse reads itself: CDPATH for `cd name`, HOME for `~` and a bare `cd`, PWD for `~+` and `$PWD`, OLDPWD for `cd -`. */
const FOLDER_VARIABLES = new Set(["CDPATH", "HOME", "PWD", "OLDPWD"]);
/** Builtins that set the variables they name (`export PATH=…`, `declare -x IFS`). */
const DECLARES = new Set(["export", "declare", "typeset", "local", "readonly"]);
/** Options of `read`, `mapfile` and `printf` that take a value: `read -a` and `printf -v` name the variable set. */
const SETTER_VALUES: Record<string, string> = { read: "adinNptu", mapfile: "dnOsuCc", readarray: "dnOsuCc", printf: "v", getopts: "" };
/** Keywords a subshell's `(` may follow (`if (…)`, `! (…)`). */
const BEFORE_SUBSHELL = new Set([...KEYWORDS, "time"]);
/** A variable set in arithmetic: `x=1`, `x+=1`, `a[i]<<=2`, `--x`, `x++`. */
const ARITHMETIC_SETS = /([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*(?:[-+*/%&|^]|<<|>>)?=(?!=)|(?:\+\+|--)\s*([A-Za-z_]\w*)|([A-Za-z_]\w*)\s*(?:\+\+|--)/g;

/** The variables arithmetic sets (`x=1`, `x+=2`, `x++`); `*` where the name is a variable's value or a substitution's output (`$x=1`). */
function arithmeticNames(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(ARITHMETIC_SETS)) names.push(text[match.index - 1] === "$" ? "*" : (match[1] ?? match[2] ?? match[3])!);
  if (/[})]\s*(?:(?:[-+*/%&|^]|<<|>>)?=(?!=)|\+\+|--)|(?:\+\+|--)\s*\$/.test(text)) names.push("*");
  return names;
}

/**
 * The variables a command's words set, as the shell sets them: `NAME=value` in front of it or alone (`a[0]=…` too), and
 * what `export`, `declare` and the like, `read`, `mapfile`, `printf -v`, `getopts` and `let` set. `*` for a name only
 * known when it runs (`declare "$x=…"`, `printf -v "$x"`, a `declare -n` reference).
 */
function setNames(front: string[], argv: string[]): string[] {
  const names: string[] = [];
  const nameOf = (text: string) => (/^[A-Za-z_]\w*$/.test(text) ? text : "*");
  for (const word of front) {
    const name = /^([A-Za-z_]\w*)\+?=/.exec(word)?.[1];
    if (name) names.push(name);
  }
  const first = argv[0] ?? "";
  const indexed = /^([A-Za-z_]\w*)\[[^\]]*\]\+?=/.exec(first)?.[1];
  if (indexed) names.push(indexed);
  const program = first.split(/[\\/]/).pop()!;
  const args = argv.slice(1);
  if (DECLARES.has(program)) {
    for (const arg of args) {
      if (/^[-+]/.test(arg)) {
        // `declare -n ref=PATH` makes `ref` stand for the variable its value names.
        if (program !== "export" && /^-[a-zA-Z]*n/.test(arg)) names.push("*");
        continue;
      }
      names.push(nameOf(arg.split(/\+?=|\[/)[0]!));
    }
  } else if (program === "let") {
    for (const arg of args) names.push(...arithmeticNames(arg));
  } else if (program in SETTER_VALUES) {
    const values = SETTER_VALUES[program]!;
    let at = 0;
    for (; at < args.length; at += 1) {
      const arg = args[at]!;
      if (arg === "--") {
        at += 1;
        break;
      }
      if (!arg.startsWith("-") || arg === "-") break;
      for (let letter = 1; letter < arg.length; letter += 1) {
        if (!values.includes(arg[letter]!)) continue;
        const value = letter + 1 < arg.length ? arg.slice(letter + 1) : (args[(at += 1)] ?? "");
        if ((program === "read" && arg[letter] === "a") || (program === "printf" && arg[letter] === "v")) names.push(nameOf(value));
        break;
      }
    }
    const operands = args.slice(at);
    if (program === "read") names.push(...operands.map(nameOf));
    else if ((program === "mapfile" || program === "readarray") && operands[0] !== undefined) names.push(nameOf(operands[0]));
    else if (program === "getopts" && operands[1] !== undefined) names.push(nameOf(operands[1]));
  }
  return names;
}

/** What one reading of a command shares with the readings of the commands inside it. */
type Reading = {
  home: string;
  unsure: boolean;
  opaque: boolean;
  /** Work left (characters looked at, across every nested reading) before the reading stops and the command is opaque. */
  budget: number;
  /** Substitutions and quotes open around the text being read. */
  depth: number;
  /** For each text read, where a `$((` or `((` turned out not to be arithmetic: read as commands from then on, never tried again. */
  notArithmetic: Map<string, Set<number>>;
  /** Of `FOLDER_VARIABLES`, those the command has set so far; `*` once it sets a variable whose name only shows when it runs. */
  changed: Set<string>;
};

/** Longer commands are not read: Linux takes no single argument longer (MAX_ARG_STRLEN), and the judges refuse them (`opaque`). */
export const MAX_COMMAND = 128 * 1024;
/** The most work one reading does (about 50 steps a character, at most a million) and how deep its substitutions and quotes nest, before it stops. */
const MAX_WORK = 1_000_000;
const MAX_DEPTH = 100;

/** The reading stops where it is: the rest of the command is not read, and the judges refuse it (`ShellSegment.opaque`). */
function stopReading(reading: Reading): void {
  reading.budget = -1;
  reading.opaque = true;
  reading.unsure = true;
}

/** Counts `steps` of work: true once the budget is spent and the reading has stopped. */
function spent(reading: Reading, steps = 1): boolean {
  if ((reading.budget -= steps) >= 0) return false;
  stopReading(reading);
  return true;
}

export function parseShell(command: string, root: string, home = homedir()): ShellSegment[] {
  if (command.length > MAX_COMMAND) return [{ argv: [], cwd: root, redirects: [], unsure: true, opaque: true }];
  const reading: Reading = { home, unsure: false, opaque: false, budget: Math.min(MAX_WORK, 50 * command.length + 10_000), depth: 0, notArithmetic: new Map(), changed: new Set() };
  const { segments } = readCommands(command, 0, root, reading, null);
  if (reading.opaque) return (segments.length ? segments : [{ argv: [], cwd: root, redirects: [] }]).map((segment) => ({ ...segment, unsure: true, opaque: true }));
  return reading.unsure ? segments.map((segment) => ({ ...segment, unsure: true })) : segments;
}

/**
 * Reads `command` from `start` as commands run in `root`: their segments, then those of the commands found inside
 * them. With `until`, the text is the body of a command substitution (`$(…)`, `${ …; }`, `<(…)`) and the reading stops at
 * the `)` or `}` that ends it: `end` is that index, or the text's length when it never comes.
 */
function readCommands(command: string, start: number, root: string, reading: Reading, until: ")" | "}" | null): { segments: ShellSegment[]; end: number } {
  // Each reading costs some work of its own, whatever its length.
  if (reading.depth >= MAX_DEPTH || spent(reading, 20)) {
    stopReading(reading);
    return { segments: [], end: command.length };
  }
  reading.depth += 1;
  const { home } = reading;
  const segments: ShellSegment[] = [];
  /** The segments of the commands found inside this text (substitutions, `bash -c` scripts), in the order found. */
  const inner: ShellSegment[] = [];
  let cwd = root;
  /** The folder before the last `cd` (`cd -`) and the folders `pushd` left (`popd`), as far as this text shows them. */
  let oldpwd: string | null = null;
  const stack: string[] = [];
  let words: string[] = [];
  let redirects: ShellSegment["redirects"] = [];
  let word = "";
  /** The word as a glob pattern (`ShellSegment.globs`); `patterns` keeps it for each of `words` that has a glob. */
  let pattern = "";
  let patterns: Array<string | null> = [];
  let inWord = false;
  /** Part of the word was quoted or escaped: it is no descriptor number, and as a here-document's delimiter the body is taken as written. */
  let quoted = false;
  let redirect: { write: boolean; dup?: boolean } | "skip" | "heredoc" | null = null;
  const heredocs: Array<{ end: string; tabs: boolean; quoted: boolean }> = [];
  let heredocTabs = false;
  /** Subshells and groups opened here and not closed yet: their `)` or `}` does not end the substitution being read. */
  let parens = 0;
  let braces = 0;
  /** `case … in` statements open here, whether a pattern (which a `)` ends) comes next, and a `case x` waiting for its `in` on the next line. */
  let cases = 0;
  let casePattern = false;
  let caseWord = false;
  let notArithmetic = reading.notArithmetic.get(command);
  if (!notArithmetic) reading.notArithmetic.set(command, (notArithmetic = new Set()));

  const readText = (text: string, at: string) => inner.push(...readCommands(text, 0, at, reading, null).segments);
  /** The paths the command names can no longer be told from its words. */
  const lost = () => {
    reading.opaque = true;
    reading.unsure = true;
  };
  /** A variable the command sets: one of `STEERING` makes it unsure; one this parse reads itself is no longer known. */
  const noteSet = (name: string) => {
    if (name === "*" || STEERING.test(name)) reading.unsure = true;
    if (name === "*" || FOLDER_VARIABLES.has(name)) reading.changed.add(name);
  };
  const changed = (name: string) => reading.changed.has(name) || reading.changed.has("*");
  /**
   * `cd`, `pushd` and `popd` as the shell takes them: the folder the next commands run in. Where the words cannot tell
   * it (`cd -` or `popd` with no earlier folder here, `pushd +1`, `cd name` once the command set CDPATH, a bare `cd` once
   * it set HOME), the command is opaque.
   */
  const moveTo = (program: string, args: string[]) => {
    let at = 0;
    while (at < args.length && args[at]!.startsWith("-") && args[at] !== "-") {
      at += 1;
      if (args[at - 1] === "--") break;
    }
    const options = args.slice(0, at).filter((arg) => arg !== "--");
    const target = args[at];
    const go = (to: string) => {
      oldpwd = cwd;
      cwd = to;
    };
    // `cd name` looks in CDPATH's folders first; a path from `/`, `.` or `..` does not.
    const named = (word: string) => (changed("CDPATH") && !/^(\/|\.\.?(\/|$))/.test(expandWord(word, home, cwd)) ? null : resolve(cwd, expandWord(word, home, cwd)));
    if (program === "popd") {
      if (args.length || !stack.length) return lost();
      return go(stack.pop()!);
    }
    if (program === "pushd") {
      // Alone it swaps the two folders on top of the stack; `-n`, `+1` and `-1` change the stack in ways not followed here.
      if (options.length || (target !== undefined && /^[+-]\d/.test(target)) || (target === undefined && !stack.length)) return lost();
      if (target === undefined) {
        const top = stack.pop()!;
        stack.push(cwd);
        return go(top);
      }
      const to = named(target);
      if (to === null) return lost();
      stack.push(cwd);
      return go(to);
    }
    if (target === undefined) return changed("HOME") ? lost() : go(home);
    if (target === "-") return oldpwd === null || changed("OLDPWD") ? lost() : go(oldpwd);
    const to = named(target);
    return to === null ? lost() : go(to);
  };

  const flush = () => {
    redirect = null;
    const argv = programArgv(words);
    const front = words.slice(0, words.length - argv.length);
    const offset = words.length - argv.length;
    const globs = patterns.flatMap((glob, at) => (glob !== null && at >= offset ? [{ index: at - offset, pattern: glob }] : []));
    const assigned = front.some((word) => ASSIGNMENT.test(word) || word.split(/[\\/]/).pop() === "env");
    // `env -S '…'` splits and expands its string (programArgv reads the words it gives), `xargs` adds what it reads.
    const fed = fedArguments(front) || envSplits(words);
    if (argv.length || redirects.length || assigned) {
      segments.push({ argv, cwd, redirects, ...(assigned ? { assigned: true } : {}), ...(fed ? { fed: true } : {}), ...(globs.length ? { globs } : {}) });
      // What it sets counts before what runs with it (`CDPATH=/ cd etc`, `HOME=/x bash -c 'cat ~/y'`).
      for (const name of setNames(front, argv)) noteSet(name);
      const name = argv[0]?.split(/[\\/]/).pop();
      // `bash -c '…'` (or -lc, sh, zsh): the script is shell too, read as commands of its own.
      if (name && SHELLS.has(name)) {
        const flag = argv.findIndex((arg, index) => index > 0 && /^-[a-z]*c[a-z]*$/.test(arg));
        if (flag > 0 && argv[flag + 1]) readText(argv[flag + 1]!, cwd);
      }
      // `eval` runs its words, joined by spaces, as commands.
      if (name === "eval" && argv.length > 1) readText(argv.slice(1).join(" "), cwd);
      if (name === "cd" || name === "pushd" || name === "popd") moveTo(name, argv.slice(1));
    }
    if (words.length) caseWord = words.length === 2 && words[0] === "case";
    words = [];
    patterns = [];
    redirects = [];
  };
  const pushWord = () => {
    if (!inWord) return;
    // `~-` (OLDPWD) and `~+1`, `~-1`, `~1` (the directory stack) name folders the words cannot tell; so do `~`, `$HOME`,
    // `~+` and `$PWD` once the command has set HOME or PWD.
    if (/(^|[=:])~([+-]?\d|-([\\/:]|$))/.test(word)) lost();
    else if (changed("HOME") && /(^|[=:])~([\\/:]|$)|\$\{?HOME\b/.test(word)) lost();
    else if (changed("PWD") && /(^|[=:])~\+([\\/:]|$)|\$\{?PWD\b/.test(word)) lost();
    if (redirect === "heredoc") heredocs.push({ end: word, tabs: heredocTabs, quoted });
    else if (redirect && redirect !== "skip") {
      // After `>&` or `<&`, a number or `-` copies or closes a descriptor (`2>&1`, `>&-`); any other word is a file: `>&out.txt` writes it.
      if (!redirect.dup || !/^(\d+-?|-)$/.test(word)) redirects.push({ path: expandWord(word, home, cwd), write: redirect.write });
    } else if (!redirect) {
      if (!words.length && word === "esac" && cases) {
        cases -= 1;
        casePattern = false;
      }
      words.push(word);
      patterns.push(hasGlob(pattern) ? pattern : null);
      // `case x in` (its `in` may start the next line): a pattern comes next, which its `)` ends.
      if ((words.length === 3 && words[0] === "case" && word === "in") || (caseWord && words.length === 1 && word === "in")) {
        if (words.length === 1) words = [];
        cases += 1;
        word = "";
        pattern = "";
        inWord = false;
        quoted = false;
        flush();
        casePattern = true;
        return;
      }
    }
    redirect = null;
    word = "";
    pattern = "";
    inWord = false;
    quoted = false;
  };
  const endSegment = () => {
    pushWord();
    flush();
  };
  const finish = (end: number) => {
    // A here-document whose body never came: the shell reads what follows otherwise.
    if (heredocs.length) reading.unsure = true;
    reading.depth -= 1;
    return { segments: [...segments, ...inner], end };
  };
  /**
   * Past the bodies of the here-documents the line just ended started, from `from`: the index before what follows them.
   * A line of an unquoted delimiter's body that ends in an unescaped backslash goes on into the next, as the shell reads
   * it (`EO\` and `F` end a body as `EOF`). When a body never ends, nothing is skipped: the text after the line is read as
   * commands, and the command is unsure.
   */
  const skipHeredocs = (from: number): number => {
    let index = from;
    for (const doc of heredocs) {
      let found = false;
      while (index < command.length && !found) {
        let end = command.indexOf("\n", index);
        let line = command.slice(index, end < 0 ? command.length : end);
        while (!doc.quoted && end >= 0 && /(^|[^\\])(\\\\)*\\$/.test(line)) {
          const next = command.indexOf("\n", end + 1);
          line = line.slice(0, -1) + command.slice(end + 1, next < 0 ? command.length : next);
          end = next;
        }
        if (spent(reading, line.length + 1)) return from - 1;
        index = end < 0 ? command.length : end + 1;
        found = (doc.tabs ? line.replace(/^\t+/, "") : line) === doc.end;
      }
      if (!found) {
        heredocs.length = 0;
        reading.unsure = true;
        return from - 1;
      }
    }
    heredocs.length = 0;
    return index - 1;
  };
  /**
   * Double-quoted text from `from` (just after its `"`): the text the shell makes of it, and the index of its closing `"`
   * (the text's length when it never comes). Substitutions in it still run: their commands are read into `inner`.
   */
  const doubleQuoted = (from: number, at: string): { text: string; end: number } => {
    let text = "";
    let index = from;
    while (index < command.length && command[index] !== '"') {
      if (spent(reading)) break;
      const char = command[index]!;
      if (char === "\\" && index + 1 < command.length && '"\\$`\n'.includes(command[index + 1]!)) {
        if (command[index + 1] !== "\n") text += command[index + 1];
        index += 2;
        continue;
      }
      if (char === "$" || char === "`") {
        const end = expansion(index, at, true);
        if (end >= 0) {
          text += char === "`" ? "`…`" : command.slice(index, end + 1);
          index = end + 1;
          continue;
        }
      }
      text += char;
      index += 1;
    }
    if (index >= command.length) reading.unsure = true;
    return { text, end: Math.min(index, command.length) };
  };
  /**
   * Arithmetic from `from` to the `)` (the first of `))`) or `]` that ends it, as the shell finds it: quotes, escapes and
   * the substitutions in it taken whole, their commands read into `inner`. -1 when it never ends. `odd` is left saying
   * whether it holds what arithmetic never holds (a quote, a backslash, `;`, a new line, a comment), which may make the
   * shell end it elsewhere: the caller that takes it as arithmetic then reads it as commands too (`tookArithmetic`).
   */
  let odd = false;
  const arithmetic = (from: number, close: ")" | "]", at: string): number => {
    const open = close === ")" ? "(" : "[";
    let depth = 0;
    let strange = false;
    for (let index = from; index < command.length; index += 1) {
      if (spent(reading)) return -1;
      const char = command[index]!;
      if (char === "\\") {
        strange = true;
        index += 1;
        continue;
      }
      if (char === "'") {
        strange = true;
        const end = command.indexOf("'", index + 1);
        if (end < 0) return -1;
        index = end;
        continue;
      }
      if (char === '"') {
        strange = true;
        index = doubleQuoted(index + 1, at).end;
        continue;
      }
      if (char === "$" || char === "`") {
        const end = expansion(index, at, false);
        if (end >= 0) {
          index = end;
          continue;
        }
      }
      if (char === ";" || char === "\n" || char === "\r" || (char === "#" && !/[A-Za-z0-9_$]/.test(command[index - 1] ?? ""))) strange = true;
      if (char === open) depth += 1;
      else if (char === close) {
        if (depth > 0) {
          depth -= 1;
          continue;
        }
        odd = strange;
        return index;
      }
    }
    odd = false;
    return -1;
  };
  /**
   * Arithmetic taken as such, from `from` to `to`: the variables it sets, and when it was `odd` (the value `arithmetic`
   * left), the command is unsure and the text is read as commands too, so nothing in it is skipped.
   */
  const tookArithmetic = (from: number, to: number, strange: boolean, at: string) => {
    for (const name of arithmeticNames(command.slice(from, to))) noteSet(name);
    if (!strange) return;
    reading.unsure = true;
    readText(command.slice(from, to), at);
  };
  /** `<(…)` or `>(…)` at `index`: its commands are read into `inner`. The index of its `)`. */
  const processSubstitution = (index: number, at: string): number => {
    const body = readCommands(command, index + 2, at, reading, ")");
    inner.push(...body.segments);
    return body.end;
  };
  /**
   * `${…}` from `from` (just after `${`) to its `}`: quotes, escapes and the substitutions in it taken whole, and outside
   * double quotes a `<(…)` or `>(…)` read as commands. -1 when it never ends. In double quotes a quote or a backslash in
   * it makes the command unsure, since bash reads those there by its version and settings (`extquote`).
   */
  const braceEnd = (from: number, at: string, inQuotes: boolean): number => {
    for (let index = from; index < command.length; index += 1) {
      if (spent(reading)) return -1;
      const char = command[index]!;
      if (inQuotes && (char === "\\" || char === "'" || char === '"')) reading.unsure = true;
      if (char === "\\") index += 1;
      else if (char === "'") {
        const end = command.indexOf("'", index + 1);
        if (end < 0) return -1;
        index = end;
      } else if (char === '"') index = doubleQuoted(index + 1, at).end;
      else if (char === "$" && command[index + 1] === "'") {
        if (inQuotes) reading.unsure = true;
        index = ansiQuoted(command, index + 2).end;
      } else if (char === "$" || char === "`") {
        const end = expansion(index, at, inQuotes);
        if (end >= 0) index = end;
      } else if (!inQuotes && (char === "<" || char === ">") && command[index + 1] === "(") index = processSubstitution(index, at);
      else if (char === "}") return index;
    }
    return -1;
  };
  /**
   * The expansion or command at `index` (`$(…)`, `$((…))`, `$[…]`, `${…}`, `${ …; }`, a backtick command), ended where
   * the shell ends it: the index of its last character, with the commands it runs read into `inner`. -1 when `index`
   * starts none (`$name`, a lone `$`).
   */
  const expansion = (index: number, at: string, inQuotes: boolean): number => {
    if (reading.depth >= MAX_DEPTH) {
      stopReading(reading);
      return -1;
    }
    reading.depth += 1;
    try {
      return expand(index, at, inQuotes);
    } finally {
      reading.depth -= 1;
    }
  };
  const expand = (index: number, at: string, inQuotes: boolean): number => {
    if (command[index] === "`") {
      let end = index + 1;
      while (end < command.length && command[end] !== "`") end += command[end] === "\\" ? 2 : 1;
      if (end >= command.length) {
        reading.unsure = true;
        end = command.length;
      }
      if (spent(reading, end - index)) return end;
      readText(command.slice(index + 1, end).replace(/\\([$`\\])/g, "$1"), at);
      return end;
    }
    if (command[index] !== "$") return -1;
    const next = command[index + 1];
    if (next === "(") {
      // `$((…))` is arithmetic, unless what closes it is not `))`: `$((a) )` is a command substitution of a subshell.
      // Once it is not, it is read as commands from then on: never tried again, as each try reads all the text inside.
      if (command[index + 2] === "(" && !notArithmetic.has(index)) {
        const saved = { inner: inner.length, unsure: reading.unsure };
        const end = arithmetic(index + 3, ")", at);
        if (end >= 0 && command[end + 1] === ")") {
          tookArithmetic(index + 3, end, odd, at);
          return end + 1;
        }
        notArithmetic.add(index);
        inner.length = saved.inner;
        reading.unsure = saved.unsure;
      }
      const body = readCommands(command, index + 2, at, reading, ")");
      inner.push(...body.segments);
      return body.end;
    }
    if (next === "[") {
      const end = arithmetic(index + 2, "]", at);
      if (end < 0) reading.unsure = true;
      else tookArithmetic(index + 2, end, odd, at);
      return end;
    }
    if (next === "{") {
      // `${ …; }` and `${| …; }` run commands (bash 5.3).
      if (/^[ \t\n|]/.test(command[index + 2] ?? "")) {
        const body = readCommands(command, index + (command[index + 2] === "|" ? 3 : 2), at, reading, "}");
        inner.push(...body.segments);
        return body.end;
      }
      // `${X:=…}` and `${X=…}` set X.
      const set = /^(!?)([A-Za-z_]\w*)(?:\[[^\]]*\])?:?=/.exec(command.slice(index + 2, index + 300));
      if (set) noteSet(set[1] ? "*" : set[2]!);
      const end = braceEnd(index + 2, at, inQuotes);
      if (end < 0) reading.unsure = true;
      return end;
    }
    return -1;
  };

  for (let index = start; index < command.length; index += 1) {
    if (spent(reading)) break;
    const char = command[index]!;
    if (char === "'") {
      const end = command.indexOf("'", index + 1);
      if (end < 0) reading.unsure = true;
      const text = command.slice(index + 1, end < 0 ? command.length : end);
      if (spent(reading, text.length)) break;
      word += text;
      pattern += literalGlob(text);
      inWord = true;
      quoted = true;
      index = end < 0 ? command.length : end;
      continue;
    }
    if (char === "$" && command[index + 1] === "'") {
      const { text, end } = ansiQuoted(command, index + 2);
      if (end >= command.length) reading.unsure = true;
      if (spent(reading, end - index)) break;
      word += text;
      pattern += literalGlob(text);
      inWord = true;
      quoted = true;
      index = end;
      continue;
    }
    // `$"…"` is a double-quoted string the shell may translate.
    if (char === '"' || (char === "$" && command[index + 1] === '"')) {
      const { text, end } = doubleQuoted(index + (char === "$" ? 2 : 1), cwd);
      word += text;
      pattern += literalGlob(text);
      inWord = true;
      quoted = true;
      index = end;
      continue;
    }
    if (char === "\\" && index + 1 < command.length) {
      if (command[index + 1] !== "\n") {
        word += command[index + 1];
        pattern += literalGlob(command[index + 1]!);
        inWord = true;
        quoted = true;
      }
      index += 1;
      continue;
    }
    if (char === "$" || char === "`") {
      const end = expansion(index, cwd, false);
      if (end >= 0) {
        const text = char === "`" ? "`…`" : command.slice(index, end + 1);
        word += text;
        pattern += literalGlob(text);
        inWord = true;
        index = end;
        continue;
      }
    }
    if (char === "#" && !inWord) {
      const end = command.indexOf("\n", index);
      index = (end < 0 ? command.length : end) - 1;
      continue;
    }
    if (char === "\n") {
      endSegment();
      if (heredocs.length) index = skipHeredocs(index + 1);
      continue;
    }
    if (char === " " || char === "\t") {
      pushWord();
      continue;
    }
    // A carriage return is part of a word to the shell, not a space: `ls\r` runs a program named so.
    if (char === "\r") reading.unsure = true;
    // `<(…)` and `>(…)` run their commands and stand for a file name in the word (`diff <(sort a) <(sort b)`, `2>(x)` too).
    if ((char === "<" || char === ">") && command[index + 1] === "(") {
      const end = processSubstitution(index, cwd);
      word += `${char}(…)`;
      pattern += `${char}(…)`;
      inWord = true;
      index = end;
      continue;
    }
    if (char === ">" || char === "<") {
      // A word of digits right before it is a file descriptor: `2>`.
      if (inWord && !quoted && /^\d+$/.test(word)) {
        word = "";
        pattern = "";
        inWord = false;
      } else pushWord();
      if (char === "<" && command[index + 1] === "<") {
        if (command[index + 2] === "<") {
          index += 2;
          redirect = "skip";
        } else {
          index += 1;
          heredocTabs = command[index + 1] === "-";
          if (heredocTabs) index += 1;
          redirect = "heredoc";
          // A reader never needs one, and its body is text the shell skips: no gate takes the command as only reading.
          reading.unsure = true;
        }
        continue;
      }
      // `<>` opens the file to read and write, making it when it is missing.
      if (char === "<" && command[index + 1] === ">") {
        index += 1;
        redirect = { write: true };
        continue;
      }
      const write = char === ">";
      if (write && (command[index + 1] === ">" || command[index + 1] === "|")) index += 1;
      if (command[index + 1] === "&") {
        index += 1;
        redirect = { write, dup: true };
        continue;
      }
      redirect = { write };
      continue;
    }
    if (char === "&" && command[index + 1] === ">") {
      pushWord();
      index += command[index + 2] === ">" ? 2 : 1;
      redirect = { write: true };
      continue;
    }
    if (char === "(") {
      // A case pattern's optional `(`.
      if (casePattern && !inWord && !words.length) continue;
      // `((…))` is arithmetic, where `<<` shifts and starts no here-document; `((a) )` is two subshells.
      if (command[index + 1] === "(" && !inWord && !notArithmetic.has(index)) {
        const saved = { inner: inner.length, unsure: reading.unsure };
        const end = arithmetic(index + 2, ")", cwd);
        if (end >= 0 && command[end + 1] === ")") {
          tookArithmetic(index + 2, end, odd, cwd);
          pushWord();
          words.push("((");
          patterns.push(null);
          index = end + 1;
          continue;
        }
        notArithmetic.add(index);
        inner.length = saved.inner;
        reading.unsure = saved.unsure;
      }
      // After a word it opens an array (`a=(x y)`), an extended glob (`@(a|b)`) or a function (`f() …`): not read here as the shell reads it.
      if (inWord || words.some((each) => !BEFORE_SUBSHELL.has(each))) reading.unsure = true;
      parens += 1;
      endSegment();
      continue;
    }
    if (char === ")") {
      // The word before it first: an `esac` there ends the case.
      pushWord();
      if (casePattern) {
        endSegment();
        casePattern = false;
        continue;
      }
      if (until === ")" && !parens) {
        endSegment();
        return finish(index);
      }
      if (parens) parens -= 1;
      endSegment();
      continue;
    }
    if (char === ";" || char === "|" || char === "&") {
      endSegment();
      // `;;`, `;&` and `;;&` end a case's item: a pattern comes next.
      if (char === ";" && cases && (command[index + 1] === ";" || command[index + 1] === "&")) {
        casePattern = true;
        index += command[index + 1] === ";" && command[index + 2] === "&" ? 2 : 1;
        continue;
      }
      if (command[index + 1] === char) index += 1;
      else if (char === "|" && command[index + 1] === "&") index += 1;
      continue;
    }
    if (char === "}" && until === "}" && !inWord && !words.length && !braces) {
      endSegment();
      return finish(index);
    }
    if ((char === "{" || char === "}") && !inWord && (index + 1 >= command.length || /[ \t\n]/.test(command[index + 1]!))) {
      if (!words.length) braces = Math.max(0, braces + (char === "{" ? 1 : -1));
      endSegment();
      continue;
    }
    word += char;
    pattern += char;
    inWord = true;
  }
  endSegment();
  // A substitution that never ends: the rest of the text was read as its commands.
  if (until) reading.unsure = true;
  return finish(command.length);
}
