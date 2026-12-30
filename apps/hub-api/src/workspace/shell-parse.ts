/**
 * A coding agent's shell command read the way a shell reads it, closely enough to judge it: the
 * programs it runs, the folders each one may run in (`cd dir && …`), and the files it redirects to.
 * Quotes are honoured before anything is split, so `node -e 'a; b'` is one program and the code
 * inside it is not read as paths. Comments and fd duplications (`2>&1`) are skipped, and so are
 * here-document bodies, but for the substitutions in an unquoted one; `$(…)`, `${ …; }` and backtick
 * commands are read as commands of their own, also inside double quotes, arithmetic and those bodies.
 * Where the shell could read the text otherwise than this, nothing is skipped and every segment is
 * marked `unsure`; where the paths it names cannot be told from its words, every segment is marked
 * `opaque` too. The reading takes time that grows with the command's length, within a budget.
 */
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";

export type ShellSegment = {
  /** The words the program is given, brace lists expanded (`~/{a,b}` is two words), other expansions as written. */
  argv: string[];
  /** The folder the program runs in, after any `cd` earlier in the command, taking each as done. */
  cwd: string;
  /**
   * Every folder the program may run in, `cwd` first, when that is not the only one: a `cd` that may fail or not run
   * (`cd x; …`, `make && cd x; …`) leaves the command where it was, and one the parse does not follow (in a subshell, a
   * pipeline, the background, a body or a group, after `||` or `!`, in `eval`, `bash -c` or `${ …; }`) may leave any
   * segment in any folder the command names. The judges check each relative path from each of them (`atEachPlace`).
   */
  cwds?: string[];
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
   * The shell may read the command otherwise than this parse, or run what its words do not show: it has a here-document,
   * a carriage return outside quotes, a brace list, a redirect to a file named by an expansion or a glob (`< "$f"`), a
   * quoted keyword where a command starts, a `)` or `}` that closes nothing, a case inside a substitution, a function, a
   * `cd` whose folder the parse does not follow (`ShellSegment.cwds`), or text this cannot follow as the shell does
   * (arithmetic holding quotes or `;`, a quote, a substitution, a group or a here-document that never ends). Set on every
   * segment of such a command, so no gate takes any part of it as only reading (workspace/tools.ts `segmentReadsOnly`,
   * engines/judge.ts `quietCommand`, command-kind.ts). A command that sets a variable that changes what later commands
   * run or where they go (`STEERING`: `PATH`, `IFS`, `LD_PRELOAD`, `PAGER`, `NODE_OPTIONS`…) in a form this parse sees
   * (`PATH=.`, `export`, `read`, `printf -v`, `${X:=…}`, arithmetic, `{PATH}>file`) is unsure too.
   */
  unsure?: boolean;
  /**
   * Where the command's paths lead cannot be told from its words: a `cd -`, `popd`, `~-` or `~+1` with no folder of
   * the command's own to go back to, a `cd` or `~` after the command sets CDPATH, HOME, PWD or OLDPWD, or a command too
   * long or too intricate to read in full (`MAX_COMMAND`, the reading's work and nesting limits, brace lists of more than
   * `MAX_BRACE_WORDS` words, more than `MAX_PLACES` folders, `MAX_SEGMENTS` programs or `MAX_CHECKS` path checks). Set on
   * every segment of such a command, with `unsure`; the judges refuse it in every mode (engines/judge.ts), since the hard
   * floor cannot hold the paths it names.
   */
  opaque?: boolean;
  /**
   * The command sets the shell's glob options (`shopt -s extglob`, `globstar`, `dotglob`, `nocaseglob`, `nullglob`,
   * `failglob`, `globskipdots`, or `bash -O` one of them): its glob words may match otherwise than they read, so the
   * judges also hold each to what it could reach (guard.ts `globRefusal`). Set on every segment, with `unsure`.
   */
  globOptions?: boolean;
};

/** A glob pattern's own text for `text` the shell took literally (quoted or escaped): its glob and brace characters escaped. */
const literalGlob = (text: string): string => text.replace(/[\\*?[\]{},]/g, "\\$&");
/** The word a pattern stands for: its escapes taken away. */
const patternText = (pattern: string): string => pattern.replace(/\\([\s\S])/g, "$1");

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

/** Whether a pattern from `parseShell` has an unescaped `*` or `?`, or an unescaped `[` with an unescaped `]` after the character that follows it. */
export function hasGlob(pattern: string): boolean {
  // The first `[` leaves the most room for a `]`: one pass, however many there are.
  let open = -1;
  for (let at = 0; at < pattern.length; at += 1) {
    const char = pattern[at]!;
    if (char === "\\") at += 1;
    else if (char === "*" || char === "?") return true;
    else if (char === "[" && open < 0) open = at;
    else if (char === "]" && open >= 0 && at >= open + 2) return true;
  }
  return false;
}

/** The most words one word's brace lists expand to, and the characters of all of them, before the command is not read in full. */
const MAX_BRACE_WORDS = 1024;
const MAX_BRACE_CHARS = 256 * 1024;
/** A sequence's own text (`1..10`, `a..e`, `0..20..5`). */
const SEQUENCE = /^(?:([+-]?\d{1,9})\.\.([+-]?\d{1,9})|([A-Za-z])\.\.([A-Za-z]))(?:\.\.([+-]?\d{1,9}))?$/;

/** The words of a brace sequence (`{1..3}`, `{01..10}`, `{a..e..2}`), or null when there are too many. */
function sequenceWords(match: RegExpExecArray): string[] | null {
  const step = Math.abs(Number(match[5] ?? 1)) || 1;
  const letters = match[3] !== undefined;
  const from = letters ? match[3]!.charCodeAt(0) : Number(match[1]);
  const to = letters ? match[4]!.charCodeAt(0) : Number(match[2]);
  if (Math.floor(Math.abs(to - from) / step) + 1 > MAX_BRACE_WORDS) return null;
  // `{01..10}` pads every number to the wider end's width.
  const width = !letters && /^[+-]?0\d/.test(match[1]!) || /^[+-]?0\d/.test(match[2] ?? "") ? Math.max(match[1]!.length, match[2]!.length) : 0;
  const words: string[] = [];
  for (let at = from; from <= to ? at <= to : at >= to; at += from <= to ? step : -step) {
    if (letters) words.push(String.fromCharCode(at));
    else words.push(at < 0 ? `-${String(-at).padStart(width - 1, "0")}` : String(at).padStart(width, "0"));
  }
  return words;
}

/**
 * The leftmost brace list of `text` the shell expands, `\\` escaping the character after it: a `{…}` with a `,` of its
 * own (`{a,b}`, nested lists inside) or a sequence (`{1..3}`), not one opened by `${`. Where it starts and ends, and the
 * texts it stands for (still holding their own lists); null when there is none. One pass, however the braces nest.
 */
function braceList(text: string): { start: number; end: number; parts: string[] } | null {
  const open: Array<{ at: number; commas: number[]; dollar: boolean }> = [];
  let best: { start: number; end: number; parts: string[] } | null = null;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (char === "\\") at += 1;
    else if (char === "{") open.push({ at, commas: [], dollar: text[at - 1] === "$" });
    else if (char === "," && open.length) open.at(-1)!.commas.push(at);
    else if (char === "}" && open.length) {
      const list = open.pop()!;
      if (list.dollar || (best && best.start < list.at)) continue;
      const body = text.slice(list.at + 1, at);
      if (list.commas.length) {
        const cuts = [list.at, ...list.commas, at];
        best = { start: list.at, end: at, parts: cuts.slice(1).map((cut, index) => text.slice(cuts[index]! + 1, cut)) };
        continue;
      }
      const sequence = body.length <= 40 ? SEQUENCE.exec(body) : null;
      if (!sequence) continue;
      const parts = sequenceWords(sequence);
      // Too many words: a list of more than the most there may be.
      best = { start: list.at, end: at, parts: parts ?? Array.from({ length: MAX_BRACE_WORDS + 1 }, () => "") };
    }
  }
  return best;
}

/**
 * A word's brace lists expanded as the shell expands them, before anything else (`a{b,c}d` is `abd acd`, `{1..3}` is
 * `1 2 3`, lists nest): the words, as patterns like `ShellSegment.globs` (`\\` escapes what was quoted, which no list
 * splits). Null past `MAX_BRACE_WORDS` words or `MAX_BRACE_CHARS` characters.
 */
export function braceExpand(pattern: string): string[] | null {
  const left = { lists: 64, chars: MAX_BRACE_CHARS };
  const expand = (text: string): string[] | null => {
    const list = braceList(text);
    if (!list) return [text];
    if ((left.lists -= 1) < 0) return null;
    const tails = expand(text.slice(list.end + 1));
    if (!tails) return null;
    const prefix = text.slice(0, list.start);
    const words: string[] = [];
    for (const part of list.parts) {
      const heads = expand(part);
      if (!heads) return null;
      for (const head of heads) {
        for (const tail of tails) {
          const word = prefix + head + tail;
          if (words.length >= MAX_BRACE_WORDS || (left.chars -= word.length) < 0) return null;
          words.push(word);
        }
      }
    }
    return words;
  };
  return expand(pattern);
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
  // `${HOME:0}`, `${HOME%/}` and the like are taken as the folder too: a check sees the more protected path.
  let expanded = word.replace(/\$\{HOME(?:[:#%/^,@][^}]*)?\}|\$HOME(?![A-Za-z0-9_])/g, () => home);
  if (cwd !== undefined) expanded = expanded.replace(/\$\{PWD(?:[:#%/^,@][^}]*)?\}|\$PWD(?![A-Za-z0-9_])/g, () => cwd);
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
export function programArgv(words: string[], splits = 8): string[] {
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
      // Each split string is read again, a few deep: past that the words are taken as they stand (the segment is `fed`).
      if (name === "env" && splits > 0 && (option === "-S" || option.startsWith("--split-string"))) {
        const value = option.includes("=") ? option.slice(option.indexOf("=") + 1) : (words[start + 1] ?? "");
        return programArgv([...value.split(/\s+/).filter(Boolean), ...words.slice(start + (option.includes("=") ? 1 : 2))], splits - 1);
      }
      if (name === "env" && splits > 0 && /^-S./.test(option)) return programArgv([...option.slice(2).split(/\s+/).filter(Boolean), ...words.slice(start + 1)], splits - 1);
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
const STEERING =
  /^(PATH|CDPATH|BASH_ENV|ENV|IFS|HOME|PWD|OLDPWD|TMPDIR|SHELLOPTS|BASHOPTS|PS4|PROMPT_COMMAND|GLOBIGNORE|BASH_XTRACEFD|TEXTDOMAINDIR|EDITOR|VISUAL|PAGER|MANPAGER|LESSOPEN|LESSCLOSE|PYTHONPATH|PYTHONSTARTUP|NODE_OPTIONS|RUBYOPT|PERL5OPT|PERL5LIB|RIPGREP_CONFIG_PATH|LD_\w*|DYLD_\w*|GIT_\w*)$/;
/** Of those, the ones this parse reads itself: CDPATH for `cd name`, HOME for `~` and a bare `cd`, PWD for `~+` and `$PWD`, OLDPWD for `cd -`. */
const FOLDER_VARIABLES = new Set(["CDPATH", "HOME", "PWD", "OLDPWD"]);
/** Builtins that set the variables they name (`export PATH=…`, `declare -x IFS`). */
const DECLARES = new Set(["export", "declare", "typeset", "local", "readonly"]);
/** Options of `read`, `mapfile` and `printf` that take a value: `read -a` and `printf -v` name the variable set. */
const SETTER_VALUES: Record<string, string> = { read: "adinNptu", mapfile: "dnOsuCc", readarray: "dnOsuCc", printf: "v", getopts: "" };
/** Keywords a subshell's `(` may follow (`if (…)`, `! (…)`). */
const BEFORE_SUBSHELL = new Set([...KEYWORDS, "time"]);
/** Words the shell takes as its own only unquoted and where a command starts: quoted there, the shell reads the command otherwise than this parse. */
const RESERVED = new Set([...BEFORE_SUBSHELL, "fi", "done", "case", "esac", "in", "for", "select", "function", "coproc", "{", "}", "[[", "]]"]);
/** Keywords that open a compound command whose body runs when, or as often as, its condition says. */
const COMPOUNDS = new Set(["if", "while", "until", "for", "select"]);

/**
 * The variables arithmetic sets (`x=1`, `x+=2`, `a[i]<<=2`, `x++`, `--x`); `*` where the name is a variable's value or a
 * substitution's output (`$x=1`, `${x}++`). One pass over the text, each name looked at once.
 */
function arithmeticNames(text: string): string[] {
  const names: string[] = [];
  const length = text.length;
  const blank = (at: number) => {
    while (at < length && /\s/.test(text[at]!)) at += 1;
    return at;
  };
  /** An assignment (`=`, `+=`, `<<=`… but not `==`) or `++`/`--` at `at`. */
  const sets = (at: number) => {
    const [char, next] = [text[at], text[at + 1]];
    if (char === "=") return next !== "=";
    if ((char === "+" || char === "-") && next === char) return true;
    if (char !== undefined && "+-*/%&|^".includes(char) && next === "=") return true;
    return (char === "<" || char === ">") && next === char && text[at + 2] === "=";
  };
  /** A `++` or `--` came last, with only blanks after it. */
  let stepped = false;
  for (let at = 0; at < length; ) {
    const char = text[at]!;
    if (/[A-Za-z_$]/.test(char) && (char !== "$" || /[A-Za-z_]/.test(text[at + 1] ?? ""))) {
      let end = at + 1;
      while (end < length && /\w/.test(text[end]!)) end += 1;
      const name = char === "$" ? "*" : text.slice(at, end);
      let after = blank(end);
      // A subscript (`a[i]=1`): its own names are read as the pass goes on. One with brackets inside it (`a[b[0]]`) is
      // not followed to its end, so each name is looked at once: the name counts as set.
      let nested = false;
      if (text[after] === "[") {
        let close = after + 1;
        while (close < length && text[close] !== "]" && text[close] !== "[") close += 1;
        if (text[close] === "]") after = blank(close + 1);
        else nested = text[close] === "[";
      }
      if (stepped || nested || sets(after)) names.push(name);
      stepped = false;
      at = end;
      continue;
    }
    if (/\d/.test(char)) {
      while (at < length && /\w/.test(text[at]!)) at += 1;
      stepped = false;
      continue;
    }
    if ((char === "+" || char === "-") && text[at + 1] === char) {
      stepped = true;
      at += 2;
      continue;
    }
    if ((char === "}" || char === ")") && sets(blank(at + 1))) names.push("*");
    if (!/\s/.test(char)) stepped = false;
    at += 1;
  }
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

/** The variables `unset` empties: its operands (`unset X`, `unset -v X`, `unset 'a[0]'`); none with `-f`, which names functions. */
function unsetNames(argv: string[]): string[] {
  const names: string[] = [];
  let ended = false;
  for (const arg of argv.slice(1)) {
    if (!ended && arg === "--") ended = true;
    else if (!ended && /^-[a-z]+$/.test(arg)) {
      if (arg.includes("f")) return [];
    } else names.push(/^[A-Za-z_]\w*$/.test(arg.split("[")[0]!) ? arg.split("[")[0]! : "*");
  }
  return names;
}

/** The shell options that change what a glob matches (`ShellSegment.globOptions`). */
const GLOB_OPTIONS = new Set(["extglob", "globstar", "dotglob", "nocaseglob", "nullglob", "failglob", "globskipdots", "globasciiranges"]);

/**
 * The script a shell is given with `-c` (`bash -c 'cat x'`, `sh -xc …`, `bash -c -x …`, `sh -c -- …`): the first word
 * after its options, as the shell takes them (`-o name` and `-O name` take the next word, `--` or `-` ends them); null
 * without `-c`. `options` is told each `-O` or `+O` option's name.
 */
function shellScript(argv: readonly string[], options: (name: string) => void): string | null {
  let script = false;
  for (let at = 1; at < argv.length; at += 1) {
    const arg = argv[at]!;
    if (arg === "--" || arg === "-") return script ? (argv[at + 1] ?? null) : null;
    if (/^--./.test(arg)) {
      if (arg === "--rcfile" || arg === "--init-file") at += 1;
      continue;
    }
    if (/^[-+]./.test(arg)) {
      if (arg[0] === "-" && arg.includes("c")) script = true;
      for (const letter of arg.slice(1)) {
        if (letter !== "o" && letter !== "O") continue;
        at += 1;
        if (letter === "O" && argv[at] !== undefined) options(argv[at]!);
      }
      continue;
    }
    return script ? arg : null;
  }
  return null;
}

/** What one reading of a command shares with the readings of the commands inside it. */
type Reading = {
  home: string;
  unsure: boolean;
  opaque: boolean;
  /** Work left (characters looked at, across every nested reading) before the reading stops and the command is opaque. */
  budget: number;
  /** Readings left (the command's own and each one inside it) before the reading stops: each costs time of its own. */
  readings: number;
  /** Substitutions and quotes open around the text being read. */
  depth: number;
  /** For each text read, where a `$((` or `((` turned out not to be arithmetic: read as commands from then on, never tried again. */
  notArithmetic: Map<string, Set<number>>;
  /** Of `FOLDER_VARIABLES`, those the command has set so far; `*` once it sets a variable whose name only shows when it runs. */
  changed: Set<string>;
  /** Every folder the command may run something in: where it starts, and each folder a `cd`, `pushd` or `popd` in any of its readings may lead to. */
  places: string[];
  /**
   * A `cd`, `pushd` or `popd` whose effect on what follows the parse does not follow: in a subshell, a pipeline, the
   * background, a group or function, a loop's or condition's body or a case, after `||` or `!`, behind a wrapper, or in
   * a reading inside the command (`eval`, `bash -c`, `$(…)`, `${ …; }`). Every segment may then run in any of `places`.
   */
  lostFolder: boolean;
  /** The values visible assignments give each variable (`X=a`, `export X=~/b`, `for X in a b`), as the shell holds them. */
  values: Map<string, string[]>;
  /** Variables whose value may be one the words do not show: set by `read`, `$(…)`, arithmetic and the like, or used before a sure assignment (`*`: any). */
  unseen: Set<string>;
  /** Variables a sure assignment has set so far: given there, at the top of the command as given, by a command that always runs. */
  sure: Set<string>;
  /** The command sets the shell's glob options (`ShellSegment.globOptions`). */
  globOptions: boolean;
  /** Variables `declare -l`, `-u` or `-c` recases (`*`: one whose name only shows when it runs): each value they get is changed so. */
  recased: Set<string>;
  /** The characters the values the command gives IFS hold: an unquoted expansion is split at each (`everyValue`). */
  separators: string;
  /** The variables each `declare -n` reference stands for (`declare -n r=X`). */
  references: Map<string, Set<string>>;
};

/** Longer commands are not read: Linux takes no single argument longer (MAX_ARG_STRLEN), and the judges refuse them (`opaque`). */
export const MAX_COMMAND = 128 * 1024;
/** The most work one reading does (about 50 steps a character, at most a million), how deep its substitutions and quotes nest, and how many readings it holds, before it stops. */
const MAX_WORK = 1_000_000;
const MAX_DEPTH = 100;
const MAX_READINGS = 10_000;
/**
 * The most folders a command may move between, programs it may run, and path checks the judges make for it (each word
 * and redirect once for each folder it may run in, and once more for each `/` in it: each check looks at the disk; a
 * glob word as `GLOB_CHECKS`, as it lists folders), past which the command is too intricate to judge (`opaque`).
 */
const MAX_PLACES = 32;
const MAX_SEGMENTS = 500;
const MAX_CHECKS = 10_000;
const GLOB_CHECKS = 50;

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

/** `first`, then each of `more` not in it yet. */
const union = (first: readonly string[], ...more: Array<readonly string[]>): string[] => [...new Set([...first, ...more.flat()])];

/** How many `/` a text has, counted up to `most`. */
function slashes(text: string, most: number): number {
  let count = 0;
  for (let at = text.indexOf("/"); at >= 0 && count <= most; at = text.indexOf("/", at + 1)) count += 1;
  return count;
}

/** Values by variable name (`knownValues`). */
export type Values = Pick<ReadonlyMap<string, readonly string[]>, "size" | "get">;

/** A variable's use in a word: `$X`, `${X}`, and an array's element or elements (`${a[0]}`, `${a[@]}`, `${a[*]}`), any of its values. */
const VALUE_USE = /\$\{([A-Za-z_]\w*)(?:\[[^\]]*\])?\}|\$([A-Za-z_]\w*)/g;

/**
 * A word with the values the command gives its variables put in (`knownValues`), each way, and each also split at
 * blanks as an unquoted expansion is; at most 64, else the word as written.
 */
export function withValues(word: string, known: Values): string[] {
  if (!known.size || !word.includes("$")) return [word];
  let versions = [""];
  let last = 0;
  for (const use of word.matchAll(VALUE_USE)) {
    const values = known.get(use[1] ?? use[2]!);
    if (!values) continue;
    const before = word.slice(last, use.index);
    versions = versions.flatMap((version) => values.map((value) => version + before + value));
    if (versions.length > 64) return [word];
    last = use.index + use[0].length;
  }
  if (!last) return [word];
  const whole = versions.map((version) => version + word.slice(last));
  return [...new Set([...whole, ...whole.flatMap((version) => version.split(/\s+/).filter(Boolean))])];
}

/**
 * How many words the judges make of `text`: as written, and once more for each version the command's own values make
 * of it (`knownValues`), counted up to `most`.
 */
function versions(text: string, known: Values, most: number): number {
  if (!known.size || !text.includes("$")) return 1;
  let count = 1;
  let valued = false;
  for (const use of text.matchAll(VALUE_USE)) {
    const values = known.get(use[1] ?? use[2]!);
    if (!values) continue;
    valued = true;
    if ((count *= values.length) > most) return most + 1;
  }
  // Each version whole and split at blanks, and the word as written.
  return valued ? 2 * count + 1 : 1;
}

/**
 * The path checks the judges make for these segments (`MAX_CHECKS`): each word and redirect, in each version the
 * command's own values make of it, is followed through the disk from each folder its program may run in, one look for
 * each part of that folder and of the word. Counted up to just past the limit.
 */
function pathChecks(segments: readonly ShellSegment[], known: Values): number {
  let checks = 0;
  for (const segment of segments) {
    const texts = [...segment.argv, ...segment.redirects.map((redirect) => redirect.path)];
    let words = 0;
    let parts = 0;
    for (const text of texts) {
      const each = versions(text, known, MAX_CHECKS);
      words += each * (1 + slashes(text, MAX_CHECKS) + (/[*?[]/.test(text) ? GLOB_CHECKS : 0));
      parts += each;
    }
    for (const cwd of segment.cwds ?? [segment.cwd]) checks += words + parts * slashes(cwd, MAX_CHECKS);
    if (checks > MAX_CHECKS) break;
  }
  return checks;
}

/**
 * An expansion whose value the words do not show: a variable (but `$HOME` and `$PWD`, expanded before, and those only ever
 * a number: `$$`, `$?`, `$#`, `$!`, `$RANDOM`…), `${…}`, a command's output (`$(…)`, a backtick command). Arithmetic
 * (`$((…))`, `$[…]`) is a number.
 */
export const UNSEEN = /`|\$(?!\(\(|\[|[$?#!]|(?:RANDOM|SECONDS|LINENO|PPID|UID|EUID|BASHPID|EPOCHSECONDS)(?!\w)|\{(?:RANDOM|SECONDS|LINENO|PPID|UID|EUID|BASHPID|EPOCHSECONDS)\})[\w{(@*-]/;
/**
 * The folder a `cd` leads to when a value the words do not show names it and a `..` after that value would take the
 * name away (`cd $X/..`): unknown, as `UNSEEN` reads it, so the judges never take it for the folder before.
 */
const UNKNOWN_FOLDER = "$(…)";

/** The values a parse saw its command give its variables, by the segments it returned (`knownValues`, `everyValue`). */
const KNOWN = new WeakMap<readonly ShellSegment[], { known: ReadonlyMap<string, readonly string[]>; every: ReadonlyMap<string, readonly string[]> }>();
/**
 * The most values a variable may take and still be known (a `for` loop's words, repeated assignments). Every value is
 * judged, and the command's path checks stay within `MAX_CHECKS` whatever this allows, so it is generous: a loop over a
 * few hundred file names is judged by its names, not refused as unknown (#482).
 */
const MAX_VALUES = 256;

/**
 * The values the command gives a variable where the words show them all (`X=src/a; cat $X`, `for f in *.ts; do wc -l "$f"`):
 * only variables a sure assignment sets before any use, which nothing sets to a value the words do not show.
 */
export function knownValues(segments: readonly ShellSegment[]): ReadonlyMap<string, readonly string[]> {
  return KNOWN.get(segments)?.known ?? new Map();
}

/**
 * Every value the command's words give each variable, for the hard floor, which judges each word as written and with
 * these put in (tools.ts `valuedSegment`): also those of a variable that may hold others too (`X=/n; unset X`), each
 * as `declare -l`, `-u` or `-c` recases it, split where IFS splits it (`IFS=:`), and a `declare -n` reference's.
 */
export function everyValue(segments: readonly ShellSegment[]): ReadonlyMap<string, readonly string[]> {
  return KNOWN.get(segments)?.every ?? new Map();
}

/** `everyValue` from a reading. */
function valuesOf(reading: Reading): Map<string, string[]> {
  const separators = [...new Set(reading.separators.replace(/\s/g, ""))].map((char) => char.replace(/[\\\]^-]/, "\\$&")).join("");
  const split = separators ? new RegExp(`[${separators}]`, "g") : null;
  const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
  const every = new Map<string, string[]>();
  for (const [name, values] of reading.values) {
    const recased = reading.recased.has(name) || reading.recased.has("*");
    const forms = new Set<string>();
    for (const value of values) {
      for (const form of recased ? [value, value.toLowerCase(), value.toUpperCase(), capital(value)] : [value]) {
        forms.add(form);
        if (split) forms.add(form.replace(split, " "));
      }
    }
    every.set(name, [...forms]);
  }
  for (const [reference, targets] of reading.references) {
    const forms = new Set(every.get(reference) ?? []);
    for (const target of targets) for (const value of every.get(target) ?? []) forms.add(value);
    every.set(reference, [...forms]);
  }
  return every;
}

/** Each segment once for every folder it may run in (`ShellSegment.cwds`), with `cwd` that folder: what the path checks judge. */
export function atEachPlace(segments: readonly ShellSegment[]): ShellSegment[] {
  return segments.flatMap((segment) => (segment.cwds ?? [segment.cwd]).map((cwd) => (cwd === segment.cwd ? segment : { ...segment, cwd })));
}

export function parseShell(command: string, root: string, home = homedir()): ShellSegment[] {
  if (command.length > MAX_COMMAND) return [{ argv: [], cwd: root, redirects: [], unsure: true, opaque: true }];
  const reading: Reading = {
    home,
    unsure: false,
    opaque: false,
    budget: Math.min(MAX_WORK, 50 * command.length + 10_000),
    readings: MAX_READINGS,
    depth: 0,
    notArithmetic: new Map(),
    changed: new Set(),
    places: [root],
    lostFolder: false,
    values: new Map(),
    unseen: new Set(),
    sure: new Set(),
    globOptions: false,
    recased: new Set(),
    separators: "",
    references: new Map(),
  };
  let { segments } = readCommands(command, 0, [root], reading, null);
  // Where the parse lost a `cd`, every segment may run in every folder the command may be in.
  if (reading.lostFolder) segments = segments.map((segment) => ({ ...segment, cwds: union([segment.cwd], segment.cwds ?? [], reading.places) }));
  const known = new Map(reading.unseen.has("*") ? [] : [...reading.values].filter(([name]) => !reading.unseen.has(name)));
  const every = valuesOf(reading);
  if (segments.length > MAX_SEGMENTS || pathChecks(segments, every) > MAX_CHECKS) stopReading(reading);
  if (reading.opaque) return (segments.length ? segments : [{ argv: [], cwd: root, redirects: [] }]).map((segment) => ({ ...segment, unsure: true, opaque: true }));
  const result = reading.globOptions ? segments.map((segment) => ({ ...segment, unsure: true, globOptions: true })) : reading.unsure ? segments.map((segment) => ({ ...segment, unsure: true })) : segments;
  KNOWN.set(result, { known, every });
  return result;
}

/** What ends a command: an operator, a subshell's or group's bracket, a case's `in`, `)` or `;;`; a new line is `;`. */
type Ending = "start" | ";" | "&&" | "||" | "|" | "&" | "(" | ")" | "{" | "}" | "in";
/** Endings after which a new list of commands starts. */
const LIST_ENDS: ReadonlySet<Ending> = new Set<Ending>([";", "&", ")", "}", "in"]);
/** `{NAME}>file`, `{NAME}<&0`: the shell opens a new descriptor and sets NAME to its number. */
const NAMED_DESCRIPTOR = /^\{([A-Za-z_]\w*)(?:\[[^\]]*\])?\}$/;

/**
 * Reads `command` from `start` as commands run in the first of `at` (and possibly in the others): their segments, then
 * those of the commands found inside them. With `until`, the text is the body of a command substitution (`$(…)`,
 * `${ …; }`, `<(…)`) and the reading stops at the `)` or `}` that ends it: `end` is that index, or the text's length when
 * it never comes.
 */
function readCommands(command: string, start: number, at: readonly string[], reading: Reading, until: ")" | "}" | null): { segments: ShellSegment[]; end: number } {
  // Each reading costs some work of its own, whatever its length.
  if (reading.depth >= MAX_DEPTH || (reading.readings -= 1) < 0 || spent(reading, 20)) {
    stopReading(reading);
    return { segments: [], end: command.length };
  }
  reading.depth += 1;
  /** The command as given, not one read inside it: only there is a `cd` followed into the commands after it. */
  const outermost = reading.depth === 1;
  const { home } = reading;
  const segments: ShellSegment[] = [];
  /** The segments of the commands found inside this text (substitutions, `bash -c` scripts), in the order found. */
  const inner: ShellSegment[] = [];
  let cwd = at[0]!;
  /** Every folder the next command may run in: `cwd` first, then those a `cd` that failed or did not run leaves it in. */
  let here = union(at);
  /** The folder before the last `cd` (`cd -`) and the folders `pushd` left (`popd`), as far as this text shows them. */
  let oldpwd: string | null = null;
  let stack: string[] = [];
  /** After a `cd` with `&&` behind it: the folders the command was in before it. The rest of that `&&` chain runs only where the `cd` went; what comes after the chain may run in either. */
  let chain: string[] | null = null;
  /** The list being read has a `cd`: sent to the background (`&`), it runs in a subshell, and the folder after it is not known. */
  let listMoves = false;
  /** What ended the command before this one, and what ends this one (`flush` reads both). */
  let before: Ending = "start";
  let ending: Ending = ";";
  let words: string[] = [];
  let redirects: ShellSegment["redirects"] = [];
  let word = "";
  /** The word as a glob pattern (`ShellSegment.globs`); `patterns` keeps it for each of `words` that has a glob. */
  let pattern = "";
  let patterns: Array<string | null> = [];
  let inWord = false;
  /** Part of the word was quoted or escaped: it is no descriptor number or keyword, and as a here-document's delimiter the body is taken as written. */
  let quoted = false;
  let redirect: { write: boolean; dup?: boolean } | "skip" | "heredoc" | null = null;
  const heredocs: Array<{ end: string; tabs: boolean; quoted: boolean }> = [];
  let heredocTabs = false;
  /** Subshells opened here and not closed yet, with where the command was at their `(`: their `)` goes back there, and does not end the substitution being read. */
  const subshells: Array<{ cwd: string; here: string[]; oldpwd: string | null; stack: string[]; chain: string[] | null; listMoves: boolean }> = [];
  /** Groups (`{ …; }`) and compound commands (`if`, `while`, `until`, `for`, `select`) opened here and not closed yet. */
  let braces = 0;
  let compound = 0;
  /** `case … in` statements open here, whether a pattern (which a `)` ends) comes next, and a `case x` waiting for its `in` on the next line. */
  let cases = 0;
  let casePattern = false;
  let caseWord = false;
  /** Where in `words` an unquoted `case` started the command, or -1. */
  let caseAt = -1;
  /** An array being read (`name=(…)`, `name+=(…)`): its name, where its elements start in `words`, and the word that assigns it. */
  let array: { name: string; at: number; word: string } | null = null;
  /** The elements each array the command being read assigns gives it (`flush`). */
  const arrays = new Map<string, string[]>();
  let notArithmetic = reading.notArithmetic.get(command);
  if (!notArithmetic) reading.notArithmetic.set(command, (notArithmetic = new Set()));

  const readText = (text: string, places: readonly string[]) => inner.push(...readCommands(text, 0, places, reading, null).segments);
  /** The paths the command names can no longer be told from its words. */
  const lost = () => {
    reading.opaque = true;
    reading.unsure = true;
  };
  const loseFolder = () => {
    reading.lostFolder = true;
    reading.unsure = true;
  };
  /** Folders a `cd` may lead to, kept for every segment once the parse loses the folder (`Reading.places`). */
  const reach = (targets: readonly string[]) => {
    for (const target of targets) {
      if (reading.places.includes(target)) continue;
      if (reading.places.length >= MAX_PLACES || spent(reading, target.length)) return stopReading(reading);
      reading.places.push(target);
    }
  };
  /**
   * A variable the command sets: one of `STEERING` makes it unsure; one this parse reads itself is no longer known. With
   * the value it is given where the words show it (`Reading.values`), else one they do not show.
   */
  const noteSet = (name: string, value?: string, emptied = false) => {
    if (name === "*" || STEERING.test(name)) reading.unsure = true;
    // An emptied CDPATH or OLDPWD leaves `cd` as plain as it was (`unset CDPATH`); an emptied HOME or PWD does not (`unset HOME`).
    if (name === "*" || (FOLDER_VARIABLES.has(name) && !(emptied && (name === "CDPATH" || name === "OLDPWD")))) reading.changed.add(name);
    // IFS splits every unquoted value at its characters, not at blanks: no value is known as the words show it any more.
    if (name === "IFS") {
      reading.unseen.add("*");
      if (value !== undefined && !UNSEEN.test(value)) reading.separators += value;
    }
    const values = reading.values.get(name) ?? [];
    if (value === undefined || UNSEEN.test(value) || values.length >= MAX_VALUES) reading.unseen.add(name);
    else reading.values.set(name, [...values, value]);
  };
  /** Variables a word uses (`$X`, `${X}`): one no sure assignment has set yet may hold a value from outside the command. */
  const noteUses = (text: string) => {
    if (!text.includes("$")) return;
    for (const use of text.matchAll(/\$\{?([A-Za-z_]\w*)/g)) if (!reading.sure.has(use[1]!)) reading.unseen.add(use[1]!);
  };
  const changed = (name: string) => reading.changed.has(name) || reading.changed.has("*");
  /** The values the command has given its variables so far, where the words show them all (`knownValues`). */
  const valuesHere = { get size() { return reading.unseen.has("*") ? 0 : reading.values.size; }, get: (name: string) => (reading.unseen.has(name) ? undefined : reading.values.get(name)) };
  /** Where a command starts: no word yet, or only keywords that come before one (`then`, `!`, `time`). */
  const commandStarts = () => words.every((each) => BEFORE_SUBSHELL.has(each));
  /**
   * `cd`, `pushd` and `popd` as the shell takes them: the folders the next commands may run in, from each folder the
   * command may be in now (`here`), `cwd` the first. Where the words cannot tell it (`cd -` or `popd` with no earlier
   * folder here, `pushd +1`, `cd name` once the command set CDPATH, a bare `cd` once it set HOME), the command is
   * opaque and null comes back.
   */
  const moveTo = (program: string, args: string[]): string[] | null => {
    let index = 0;
    while (index < args.length && args[index]!.startsWith("-") && args[index] !== "-") {
      index += 1;
      if (args[index - 1] === "--") break;
    }
    const options = args.slice(0, index).filter((arg) => arg !== "--");
    const target = args[index];
    // `cd name` looks in CDPATH's folders first; a path from `/`, `.` or `..` does not. The command's own values are put in
    // (`cd $D`); a folder a value the words do not show names stays unknown (`UNKNOWN_FOLDER`), even where a `..` after
    // it would take its name away (`cd $X/..`).
    const named = (from: string): string[] | null => {
      const to: string[] = [];
      for (const version of withValues(target!, valuesHere)) {
        const expanded = expandWord(version, home, from);
        if (changed("CDPATH") && !/^(\/|\.\.?(\/|$))/.test(expanded)) return null;
        const folder = resolve(from, expanded);
        to.push(UNSEEN.test(expanded) && !UNSEEN.test(folder) ? join(from, UNKNOWN_FOLDER) : folder);
      }
      return to;
    };
    const fromEach = () => {
      const to = here.map(named);
      return to.includes(null) ? null : (to as string[][]).flat();
    };
    // Back to a folder the command was in: the one the words say when only one folder is possible now, else any it has been in.
    const back = (to: string) => [to, ...(here.length > 1 ? reading.places : [])];
    let targets: string[] | null;
    if (program === "popd") targets = args.length || !stack.length ? null : back(stack.pop()!);
    else if (program === "pushd") {
      // Alone it swaps the two folders on top of the stack; `-n`, `+1` and `-1` change the stack in ways not followed here.
      if (options.length || (target !== undefined && /^[+-]\d/.test(target)) || (target === undefined && !stack.length)) targets = null;
      else if (target === undefined) {
        const top = stack.pop()!;
        stack.push(cwd);
        targets = back(top);
      } else {
        targets = fromEach();
        if (targets) stack.push(cwd);
      }
    } else if (target === undefined) targets = changed("HOME") ? null : [home];
    else if (target === "-") targets = oldpwd === null || changed("OLDPWD") ? null : back(oldpwd);
    else targets = fromEach();
    if (!targets) {
      lost();
      return null;
    }
    targets = union(targets);
    oldpwd = cwd;
    cwd = targets[0]!;
    return targets;
  };

  const flush = () => {
    redirect = null;
    const argv = programArgv(words);
    const front = words.slice(0, words.length - argv.length);
    const offset = words.length - argv.length;
    const globs = patterns.flatMap((glob, index) => (glob !== null && index >= offset ? [{ index: index - offset, pattern: glob }] : []));
    const assigned = front.some((word) => ASSIGNMENT.test(word) || word.split(/[\\/]/).pop() === "env");
    // `env -S '…'` splits and expands its string (programArgv reads the words it gives), `xargs` adds what it reads.
    const fed = fedArguments(front) || envSplits(words);
    if (argv.length || redirects.length || assigned) {
      segments.push({ argv, cwd, ...(here.length > 1 ? { cwds: [...here] } : {}), redirects, ...(assigned ? { assigned: true } : {}), ...(fed ? { fed: true } : {}), ...(globs.length ? { globs } : {}) });
      // What it sets counts before what runs with it (`CDPATH=/ cd etc`, `HOME=/x bash -c 'cat ~/y'`), with the values the
      // words show (`X=a`, `export X=~/b`); a bare `export X` changes no value.
      const program = argv[0]?.split(/[\\/]/).pop() ?? "";
      const declares = !argv.length || DECLARES.has(program);
      const given = new Map<string, string>();
      for (const word of declares ? [...front, ...argv.slice(1)] : front) {
        const assignment = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(word);
        if (assignment) given.set(assignment[1]!, expandWord(assignment[2]!, home, cwd));
      }
      const bare = DECLARES.has(program) ? new Set(argv.slice(1).filter((arg) => /^[A-Za-z_]\w*$/.test(arg))) : new Set<string>();
      for (const name of setNames(front, argv)) {
        if (bare.has(name) && !given.has(name)) continue;
        // An array (`a=(x y)`) holds each of its elements.
        const elements = arrays.get(name);
        if (elements) for (const value of elements.length ? elements : [""]) noteSet(name, value);
        else noteSet(name, given.get(name));
      }
      arrays.clear();
      // `unset X` empties X: no value of it is known from here, and a later `$HOME` or `$PWD` cannot be told.
      if (program === "unset") for (const name of unsetNames(argv)) noteSet(name, undefined, true);
      // `declare -l X` (`-u`, `-c`, `-i`) changes every value X is given from here on; `local X` or `declare X` alone
      // empties it in a function. Printing them (`-p`, `-f`) changes nothing.
      if (program === "declare" || program === "typeset" || program === "local") {
        const options = argv.slice(1).filter((arg) => /^[-+]./.test(arg)).map((arg) => arg.slice(1)).join("");
        if (!/[pfF]/.test(options)) {
          for (const name of setNames([], argv)) {
            if (/[luc]/.test(options)) reading.recased.add(name);
            if (/[luci]/.test(options)) reading.unseen.add(name);
            else if (bare.has(name) && !given.has(name)) noteSet(name, undefined, true);
          }
          // `declare -n r=X`: r stands for X.
          if (options.includes("n")) {
            for (const [name, value] of given) if (/^[A-Za-z_]\w*$/.test(value)) reading.references.set(name, new Set([...(reading.references.get(name) ?? []), value]));
          }
        }
      }
      if (program === "shopt" && argv.slice(1).some((arg) => GLOB_OPTIONS.has(arg))) reading.globOptions = true;
      // `for f in a b`: f takes each word. Sure where the command starts at its top, as a `cd` is (below).
      const top = outermost && !subshells.length && !braces && !cases && before !== "||" && before !== "|" && before !== "&&" && ending !== "|" && ending !== "&";
      if ((program === "for" || program === "select") && /^[A-Za-z_]\w*$/.test(argv[1] ?? "")) {
        const loop = argv[1]!;
        // Each word with the values the command gave its variables so far put in (`for d in "${dirs[@]}"`).
        if (argv[2] === "in") for (const value of argv.slice(3)) for (const each of withValues(value, valuesHere)) noteSet(loop, expandWord(each, home, cwd));
        else noteSet(loop);
        if (top && compound === 1) reading.sure.add(loop);
      } else if (top && !compound && declares) {
        for (const name of given.keys()) reading.sure.add(name);
      }
      const name = argv[0]?.split(/[\\/]/).pop();
      // `bash -c '…'` (or -lc, -c -x, sh, zsh): the script is shell too, read as commands of its own.
      if (name && SHELLS.has(name)) {
        const script = shellScript(argv, (option) => {
          if (GLOB_OPTIONS.has(option)) reading.globOptions = true;
        });
        if (script) readText(script, here);
      }
      // `eval` runs its words, joined by spaces, as commands.
      if (name === "eval" && argv.length > 1) readText(argv.slice(1).join(" "), here);
      if (name === "cd" || name === "pushd" || name === "popd") {
        const targets = moveTo(name, argv.slice(1));
        if (targets) {
          reach(targets);
          listMoves = true;
          // Followed into what comes next only in the command as given, run by this shell where the command starts: not in a
          // subshell, pipeline, the background, a group, a body or a case, not after `||` or `|`, nothing but variables in front.
          const followed =
            outermost && !subshells.length && !braces && !compound && !cases && before !== "||" && before !== "|" && ending !== "|" && ending !== "&" && front.every((word) => ASSIGNMENT.test(word));
          if (!followed) loseFolder();
          if (followed && ending === "&&") {
            chain = union(chain ?? [], here);
            here = targets;
          } else here = union(targets, here);
        }
      }
    }
    if (words.length) caseWord = caseAt >= 0 && words.length === caseAt + 2;
    caseAt = -1;
    words = [];
    patterns = [];
    redirects = [];
    arrays.clear();
  };
  const pushWord = () => {
    if (!inWord) return;
    // Brace lists expand first, into words of their own (`~/{.ssh/id_rsa,x}`); a here-document's delimiter is taken as written.
    let texts = [word];
    let globs = [pattern];
    if (redirect !== "heredoc" && pattern.includes("{")) {
      const expanded = braceExpand(pattern);
      if (expanded === null) lost();
      else if (expanded.length !== 1 || expanded[0] !== pattern) {
        // What runs is judged on the words it is given; the words as written are not those.
        reading.unsure = true;
        globs = expanded;
        texts = expanded.map(patternText);
        spent(reading, texts.reduce((sum, text) => sum + text.length, 0));
      }
    }
    if (redirect !== "heredoc") noteUses(word);
    // `~-` (OLDPWD) and `~+1`, `~-1`, `~1` (the directory stack) name folders the words cannot tell; so do `~`, `$HOME`,
    // `~+` and `$PWD` once the command has set HOME or PWD.
    for (const text of texts) {
      if (/(^|[=:])~([+-]?\d|-([\\/:]|$))/.test(text)) lost();
      else if (changed("HOME") && /(^|[=:])~([\\/:]|$)|\$\{?HOME\b/.test(text)) lost();
      else if (changed("PWD") && /(^|[=:])~\+([\\/:]|$)|\$\{?PWD\b/.test(text)) lost();
    }
    if (redirect === "heredoc") heredocs.push({ end: word, tabs: heredocTabs, quoted });
    else if (redirect) {
      // A target the shell expands (a variable, a substitution, a glob) names a file the words do not show for sure.
      if (/[$`]/.test(word) || globs.some(hasGlob)) reading.unsure = true;
      if (redirect !== "skip") {
        for (const text of texts) {
          // After `>&` or `<&`, a number or `-` copies or closes a descriptor (`2>&1`, `>&-`); any other word is a file: `>&out.txt` writes it.
          if (!redirect.dup || !/^(\d+-?|-)$/.test(text)) redirects.push({ path: expandWord(text, home, cwd), write: redirect.write });
        }
      }
    } else {
      // The shell's own words, unquoted where a command starts: groups and bodies open and close. Quoted there, the shell
      // runs a program of that name, which this parse would not read as it does.
      if (!array && texts.length === 1 && commandStarts()) {
        if (quoted && RESERVED.has(word)) reading.unsure = true;
        else if (word === "esac" && cases) {
          cases -= 1;
          casePattern = false;
        } else if (COMPOUNDS.has(word)) compound += 1;
        else if ((word === "fi" || word === "done") && compound) compound -= 1;
        else if (word === "case") caseAt = words.length;
        // A function's body runs when it is called.
        else if (word === "function") reading.unsure = true;
      }
      texts.forEach((text, index) => {
        words.push(text);
        patterns.push(hasGlob(globs[index]!) ? globs[index]! : null);
      });
      // `case x in` (its `in` may start the next line): a pattern comes next, which its `)` ends.
      if (!array && !quoted && word === "in" && ((caseAt >= 0 && words.length === caseAt + 3) || (caseWord && words.length === 1))) {
        if (words.length === 1) words = [];
        cases += 1;
        // In a substitution the shell may end the case's `)` and the substitution's otherwise.
        if (until) reading.unsure = true;
        word = "";
        pattern = "";
        inWord = false;
        quoted = false;
        endWith("in");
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
  /** Ends the command being read with `op`: an `&&` chain a `cd` began ends at `||` or with the list. */
  const endWith = (op: Ending) => {
    ending = op;
    pushWord();
    flush();
    if (chain && (op === "||" || LIST_ENDS.has(op))) {
      here = union(here, chain);
      chain = null;
    }
    if (op === "&" && listMoves) loseFolder();
    if (LIST_ENDS.has(op)) listMoves = false;
    before = op;
  };
  const finish = (end: number) => {
    // A here-document whose body never came, or a subshell, group or compound command never closed: the shell reads what follows otherwise.
    if (heredocs.length || subshells.length || braces || compound || cases) reading.unsure = true;
    reading.depth -= 1;
    return { segments: [...segments, ...inner], end };
  };
  /**
   * The substitutions in an unquoted delimiter's here-document body, from `from` to `to`: they run, as in double quotes,
   * so their commands are read into `inner`. One that runs past the body makes the command unsure.
   */
  const bodySubstitutions = (from: number, to: number) => {
    for (let index = from; index < to; index += 1) {
      if (spent(reading)) return;
      const char = command[index]!;
      if (char === "\\") index += 1;
      else if (char === "$" || char === "`") {
        const end = expansion(index, here, true);
        if (end < 0) continue;
        if (end >= to) {
          reading.unsure = true;
          return;
        }
        index = end;
      }
    }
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
      const body = index;
      let found = false;
      while (index < command.length && !found) {
        const line = index;
        const pieces: string[] = [];
        /** Backslashes ending the line read so far: an odd number joins the next line to it. */
        let trailing = 0;
        let end = command.indexOf("\n", index);
        for (;;) {
          const piece = command.slice(index, end < 0 ? command.length : end);
          if (spent(reading, piece.length + 1)) return from - 1;
          let run = 0;
          while (run < piece.length && piece[piece.length - 1 - run] === "\\") run += 1;
          trailing = run === piece.length ? trailing + run : run;
          if (doc.quoted || end < 0 || trailing % 2 === 0) {
            pieces.push(piece);
            break;
          }
          pieces.push(piece.slice(0, -1));
          trailing -= 1;
          index = end + 1;
          end = command.indexOf("\n", index);
        }
        index = end < 0 ? command.length : end + 1;
        const text = pieces.join("");
        found = (doc.tabs ? text.replace(/^\t+/, "") : text) === doc.end;
        if (found && !doc.quoted) bodySubstitutions(body, line);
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
  const doubleQuoted = (from: number, places: readonly string[]): { text: string; end: number } => {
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
        const end = expansion(index, places, true);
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
  const arithmetic = (from: number, close: ")" | "]", places: readonly string[]): number => {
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
        index = doubleQuoted(index + 1, places).end;
        continue;
      }
      if (char === "$" || char === "`") {
        const end = expansion(index, places, false);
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
  const tookArithmetic = (from: number, to: number, strange: boolean, places: readonly string[]) => {
    if (spent(reading, to - from)) return;
    for (const name of arithmeticNames(command.slice(from, to))) noteSet(name);
    if (!strange) return;
    reading.unsure = true;
    readText(command.slice(from, to), places);
  };
  /**
   * An extended glob's group from its `(` at `open`: the index of the `)` that ends it, quotes, escapes and the
   * substitutions in it taken whole (their commands read into `inner`); -1 when it never ends, or holds a `/`, a new line
   * or an operator, which this does not read as the shell does.
   */
  const extglobEnd = (open: number): number => {
    let depth = 0;
    let slash = false;
    for (let at = open; at < command.length; at += 1) {
      if (spent(reading)) return -1;
      const char = command[at]!;
      if (char === "\\") at += 1;
      else if (char === "'") {
        const end = command.indexOf("'", at + 1);
        if (end < 0) return -1;
        at = end;
      } else if (char === '"') at = doubleQuoted(at + 1, here).end;
      else if (char === "$" || char === "`") {
        const end = expansion(at, here, false);
        if (end >= 0) at = end;
      } else if (char === "(") depth += 1;
      else if (char === ")") {
        if ((depth -= 1) === 0) return slash ? -1 : at;
      } else if (char === "/") slash = true;
      else if (/[\n;&<>]/.test(char)) return -1;
    }
    return -1;
  };
  /** `<(…)` or `>(…)` at `index`: its commands are read into `inner`. The index of its `)`. */
  const processSubstitution = (index: number, places: readonly string[]): number => {
    const body = readCommands(command, index + 2, places, reading, ")");
    inner.push(...body.segments);
    return body.end;
  };
  /**
   * `${…}` from `from` (just after `${`) to its `}`: quotes, escapes and the substitutions in it taken whole, and outside
   * double quotes a `<(…)` or `>(…)` read as commands. -1 when it never ends. In double quotes a quote or a backslash in
   * it makes the command unsure, since bash reads those there by its version and settings (`extquote`).
   */
  const braceEnd = (from: number, places: readonly string[], inQuotes: boolean): number => {
    for (let index = from; index < command.length; index += 1) {
      if (spent(reading)) return -1;
      const char = command[index]!;
      if (inQuotes && (char === "\\" || char === "'" || char === '"')) reading.unsure = true;
      if (char === "\\") index += 1;
      else if (char === "'") {
        const end = command.indexOf("'", index + 1);
        if (end < 0) return -1;
        index = end;
      } else if (char === '"') index = doubleQuoted(index + 1, places).end;
      else if (char === "$" && command[index + 1] === "'") {
        if (inQuotes) reading.unsure = true;
        index = ansiQuoted(command, index + 2).end;
      } else if (char === "$" || char === "`") {
        const end = expansion(index, places, inQuotes);
        if (end >= 0) index = end;
      } else if (!inQuotes && (char === "<" || char === ">") && command[index + 1] === "(") index = processSubstitution(index, places);
      else if (char === "}") return index;
    }
    return -1;
  };
  /**
   * The expansion or command at `index` (`$(…)`, `$((…))`, `$[…]`, `${…}`, `${ …; }`, a backtick command), ended where
   * the shell ends it: the index of its last character, with the commands it runs read into `inner`. -1 when `index`
   * starts none (`$name`, a lone `$`).
   */
  const expansion = (index: number, places: readonly string[], inQuotes: boolean): number => {
    if (reading.depth >= MAX_DEPTH) {
      stopReading(reading);
      return -1;
    }
    reading.depth += 1;
    try {
      return expand(index, places, inQuotes);
    } finally {
      reading.depth -= 1;
    }
  };
  const expand = (index: number, places: readonly string[], inQuotes: boolean): number => {
    if (command[index] === "`") {
      let end = index + 1;
      while (end < command.length && command[end] !== "`") end += command[end] === "\\" ? 2 : 1;
      if (end >= command.length) {
        reading.unsure = true;
        end = command.length;
      }
      if (spent(reading, end - index)) return end;
      const body = command.slice(index + 1, end).replace(/\\([$`\\])/g, "$1");
      if (body.trim()) readText(body, places);
      return end;
    }
    if (command[index] !== "$") return -1;
    const next = command[index + 1];
    if (next === "(") {
      // `$((…))` is arithmetic, unless what closes it is not `))`: `$((a) )` is a command substitution of a subshell.
      // Once it is not, it is read as commands from then on: never tried again, as each try reads all the text inside.
      if (command[index + 2] === "(" && !notArithmetic.has(index)) {
        const saved = { inner: inner.length, unsure: reading.unsure };
        const end = arithmetic(index + 3, ")", places);
        if (end >= 0 && command[end + 1] === ")") {
          tookArithmetic(index + 3, end, odd, places);
          return end + 1;
        }
        notArithmetic.add(index);
        inner.length = saved.inner;
        reading.unsure = saved.unsure;
      }
      const body = readCommands(command, index + 2, places, reading, ")");
      inner.push(...body.segments);
      return body.end;
    }
    if (next === "[") {
      const end = arithmetic(index + 2, "]", places);
      if (end < 0) reading.unsure = true;
      else tookArithmetic(index + 2, end, odd, places);
      return end;
    }
    if (next === "{") {
      // `${ …; }` and `${| …; }` run commands (bash 5.3), in this shell.
      if (/^[ \t\n|]/.test(command[index + 2] ?? "")) {
        const body = readCommands(command, index + (command[index + 2] === "|" ? 3 : 2), places, reading, "}");
        inner.push(...body.segments);
        return body.end;
      }
      // `${X:=…}` and `${X=…}` set X.
      const set = /^(!?)([A-Za-z_]\w*)(?:\[[^\]]*\])?:?=/.exec(command.slice(index + 2, index + 300));
      if (set) noteSet(set[1] ? "*" : set[2]!);
      const end = braceEnd(index + 2, places, inQuotes);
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
      const { text, end } = doubleQuoted(index + (char === "$" ? 2 : 1), here);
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
      const end = expansion(index, here, false);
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
      // An array's elements may go on over lines.
      if (array) {
        pushWord();
        continue;
      }
      endWith(";");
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
      const end = processSubstitution(index, here);
      word += `${char}(…)`;
      pattern += `${char}(…)`;
      inWord = true;
      index = end;
      continue;
    }
    // An operator or a redirect inside an array is a mistake the shell refuses the command for.
    if (array && /[;|&<>]/.test(char)) lost();
    if (char === ">" || char === "<") {
      const descriptor = inWord && !quoted && !redirect ? NAMED_DESCRIPTOR.exec(word) : null;
      // A word of digits right before it is a file descriptor: `2>`. `{NAME}` before it sets NAME to a new descriptor's number.
      if (inWord && !quoted && /^\d+$/.test(word)) {
        word = "";
        pattern = "";
        inWord = false;
      } else if (descriptor) {
        noteSet(descriptor[1]!);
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
        const end = arithmetic(index + 2, ")", here);
        if (end >= 0 && command[end + 1] === ")") {
          tookArithmetic(index + 2, end, odd, here);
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
      // `name=(…)` and `name+=(…)` (alone, after other assignments or in `declare`, `local`…): an array, its elements read as words.
      if (!array && inWord && !quoted && !redirect && /^[A-Za-z_]\w*\+?=$/.test(word) && (words.every((each) => ASSIGNMENT.test(each) || BEFORE_SUBSHELL.has(each)) || DECLARES.has(words[0]!))) {
        array = { name: /^[A-Za-z_]\w*/.exec(word)![0], at: words.length, word };
        word = "";
        pattern = "";
        inWord = false;
        continue;
      }
      // `@(a|b)`, `!(x)`, `*(…)`, `+(…)`, `?(…)`: an extended glob's group (bash reads it so with `extglob` on, and refuses
      // the command without it), taken as `*`, which matches at least what the group does. A `!` alone where a command
      // starts is the keyword: `!(cmd)` runs a subshell.
      if (inWord && /[?*+@!]$/.test(word) && !(word === "!" && commandStarts())) {
        const end = extglobEnd(index);
        if (end < 0) lost();
        else {
          word = `${word.slice(0, -1)}*`;
          pattern = `${pattern.slice(0, -1)}*`;
          reading.unsure = true;
          index = end;
          continue;
        }
      }
      if (array) lost();
      // After a word it opens a function (`f() …`): not read here as the shell reads it.
      if (inWord || words.some((each) => !BEFORE_SUBSHELL.has(each))) reading.unsure = true;
      endWith("(");
      subshells.push({ cwd, here, oldpwd, stack: [...stack], chain, listMoves });
      chain = null;
      listMoves = false;
      before = "start";
      continue;
    }
    if (char === ")") {
      // The word before it first: an `esac` there ends the case.
      pushWord();
      if (array) {
        // The array's elements: what the shell gives the name (`[k]=v` is element k), and the assignment in their place.
        const elements = words.splice(array.at);
        patterns.splice(array.at);
        if (elements.some((element) => /^\[[^\]]*\]\+?=/.test(element))) reading.unsure = true;
        arrays.set(array.name, elements.map((element) => expandWord(element.replace(/^\[[^\]]*\]\+?=/, ""), home, cwd)));
        words.push(array.word);
        patterns.push(null);
        array = null;
        continue;
      }
      if (casePattern) {
        endWith(")");
        casePattern = false;
        continue;
      }
      if (until === ")" && !subshells.length) {
        endWith(")");
        return finish(index);
      }
      endWith(")");
      // A subshell's `)`: its `cd`s are over. One that closes nothing: the shell reads the command otherwise.
      const left = subshells.pop();
      if (left) ({ cwd, here, oldpwd, stack, chain, listMoves } = left);
      else reading.unsure = true;
      continue;
    }
    if (char === ";" || char === "|" || char === "&") {
      const next = command[index + 1];
      // `;;`, `;&` and `;;&` end a case's item: a pattern comes next.
      if (char === ";" && cases && (next === ";" || next === "&")) {
        endWith(";");
        casePattern = true;
        index += next === ";" && command[index + 2] === "&" ? 2 : 1;
        continue;
      }
      if (char === ";") endWith(";");
      else if (char === "|") endWith(next === "|" ? "||" : "|");
      else endWith(next === "&" ? "&&" : "&");
      if (next === char || (char === "|" && next === "&")) index += 1;
      continue;
    }
    if (char === "}" && until === "}" && !inWord && !words.length && !braces) {
      endWith("}");
      return finish(index);
    }
    // `{` and `}` are the shell's own words only unquoted, alone and where a command starts (after `function name` too);
    // anywhere else they are part of a word (`find { cat -fprint x` is one find).
    if ((char === "{" || char === "}") && !array && !inWord && !redirect && (commandStarts() || (char === "{" && words[0] === "function"))) {
      const next = command[index + 1];
      if (next === undefined || /[ \t\n]/.test(next) || (char === "}" && /[;&|)<>]/.test(next))) {
        if (char === "{") braces += 1;
        else if (braces) braces -= 1;
        else reading.unsure = true;
        endWith(char);
        continue;
      }
    }
    word += char;
    pattern += char;
    inWord = true;
  }
  // An array that never ends: the shell refuses the command.
  if (array) lost();
  endWith(";");
  // A substitution that never ends: the rest of the text was read as its commands.
  if (until) reading.unsure = true;
  return finish(command.length);
}
