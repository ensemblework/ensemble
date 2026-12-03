/**
 * A coding agent's shell command read the way a shell reads it, closely enough to judge it: the
 * programs it runs, the folder each one runs in (`cd dir && …`), and the files it redirects to.
 * Quotes are honoured before anything is split, so `node -e 'a; b'` is one program and the code
 * inside it is not read as paths. Heredoc bodies, comments and fd duplications (`2>&1`) are skipped;
 * `$(…)`, `${ …; }` and backtick commands are read as commands of their own, also inside double
 * quotes and arithmetic. Where the shell could read the text otherwise than this, nothing is skipped
 * and every segment is marked `unsure`.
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
   */
  unsure?: boolean;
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

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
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
 * folder the command runs in). Other variables stay as written. Quoting is not known here, so a quoted `'~/x'` is
 * expanded too: a check sees the more protected path.
 */
export function expandWord(word: string, home = homedir(), cwd?: string): string {
  let expanded = word.replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, () => home);
  if (cwd !== undefined) expanded = expanded.replace(/\$\{PWD\}|\$PWD(?![A-Za-z0-9_])/g, () => cwd);
  const tilde = /^~([^/\\]*)(?=[/\\]|$)/.exec(expanded);
  if (!tilde) return expanded;
  const name = tilde[1]!;
  const rest = expanded.slice(tilde[0].length);
  if (name === "") return `${home}${rest}`;
  if (name === "+") return cwd === undefined ? expanded : `${cwd}${rest}`;
  if (name === "-" || !/^[A-Za-z0-9._][A-Za-z0-9._-]*$/.test(name)) return expanded;
  return `${accountHome(name, home)}${rest}`;
}

/**
 * Whether the words stripped from in front of a program give it arguments the words do not show: `xargs` or `parallel`
 * anywhere among them, whatever the wrappers' own options and values (`timeout -s KILL 5 xargs …`).
 */
export function fedArguments(front: string[]): boolean {
  return front.some((word) => FEEDERS.has(word.split(/[\\/]/).pop()!));
}

/** The program and its arguments without leading `VAR=value` assignments and wrappers like `env` or `nohup`. */
export function programArgv(words: string[]): string[] {
  let start = 0;
  for (;;) {
    while (start < words.length && ASSIGNMENT.test(words[start]!)) start += 1;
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

/** What one reading of a command shares with the readings of the commands inside it. */
type Reading = { home: string; unsure: boolean };

export function parseShell(command: string, root: string, home = homedir()): ShellSegment[] {
  const reading: Reading = { home, unsure: false };
  const { segments } = readCommands(command, 0, root, reading, null);
  return reading.unsure ? segments.map((segment) => ({ ...segment, unsure: true })) : segments;
}

/**
 * Reads `command` from `start` as commands run in `root`: their segments, then those of the commands found inside
 * them. With `until`, the text is the body of a command substitution (`$(…)`, `${ …; }`) and the reading stops at the
 * `)` or `}` that ends it: `end` is that index, or the text's length when it never comes.
 */
function readCommands(command: string, start: number, root: string, reading: Reading, until: ")" | "}" | null): { segments: ShellSegment[]; end: number } {
  const { home } = reading;
  const segments: ShellSegment[] = [];
  /** The segments of the commands found inside this text (substitutions, `bash -c` scripts), in the order found. */
  const inner: ShellSegment[] = [];
  let cwd = root;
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

  const readText = (text: string, at: string) => inner.push(...readCommands(text, 0, at, reading, null).segments);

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
      const name = argv[0]?.split(/[\\/]/).pop();
      // `bash -c '…'` (or -lc, sh, zsh): the script is shell too, read as commands of its own.
      if (name && SHELLS.has(name)) {
        const flag = argv.findIndex((arg, index) => index > 0 && /^-[a-z]*c[a-z]*$/.test(arg));
        if (flag > 0 && argv[flag + 1]) readText(argv[flag + 1]!, cwd);
      }
      if (name === "cd" || name === "pushd") {
        const target = argv.slice(1).find((arg) => !arg.startsWith("-"));
        if (!target) cwd = home;
        else if (target !== "-") cwd = resolve(cwd, expandWord(target, home, cwd));
      } else if (name === "popd") cwd = root;
    }
    if (words.length) caseWord = words.length === 2 && words[0] === "case";
    words = [];
    patterns = [];
    redirects = [];
  };
  const pushWord = () => {
    if (!inWord) return;
    // `~-` is the folder the shell was in before, which is not known here.
    if (/^~-([\\/]|$)/.test(word)) reading.unsure = true;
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
   * the substitutions in it taken whole, their commands read into `inner`. -1 when it never ends. What arithmetic never
   * holds (a quote, a backslash, `;`, a new line, a comment) may make the shell end it elsewhere: then the command is
   * unsure and the text is read as commands too, so nothing in it is skipped.
   */
  const arithmetic = (from: number, close: ")" | "]", at: string): number => {
    const open = close === ")" ? "(" : "[";
    let depth = 0;
    let odd = false;
    for (let index = from; index < command.length; index += 1) {
      const char = command[index]!;
      if (char === "\\") {
        odd = true;
        index += 1;
        continue;
      }
      if (char === "'") {
        odd = true;
        const end = command.indexOf("'", index + 1);
        if (end < 0) return -1;
        index = end;
        continue;
      }
      if (char === '"') {
        odd = true;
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
      if (char === ";" || char === "\n" || char === "\r" || (char === "#" && !/[A-Za-z0-9_$]/.test(command[index - 1] ?? ""))) odd = true;
      if (char === open) depth += 1;
      else if (char === close) {
        if (depth > 0) {
          depth -= 1;
          continue;
        }
        if (odd) {
          reading.unsure = true;
          readText(command.slice(from, index), at);
        }
        return index;
      }
    }
    return -1;
  };
  /** `${…}` outside double quotes, from `from` (just after `${`) to its `}`: quotes, escapes and the substitutions in it taken whole. -1 when it never ends. */
  const braceEnd = (from: number, at: string): number => {
    for (let index = from; index < command.length; index += 1) {
      const char = command[index]!;
      if (char === "\\") index += 1;
      else if (char === "'") {
        const end = command.indexOf("'", index + 1);
        if (end < 0) return -1;
        index = end;
      } else if (char === '"') index = doubleQuoted(index + 1, at).end;
      else if (char === "$" && command[index + 1] === "'") index = ansiQuoted(command, index + 2).end;
      else if (char === "$" || char === "`") {
        const end = expansion(index, at, false);
        if (end >= 0) index = end;
      } else if (char === "}") return index;
    }
    return -1;
  };
  /**
   * The expansion or command at `index` (`$(…)`, `$((…))`, `$[…]`, `${…}`, `${ …; }`, a backtick command), ended where
   * the shell ends it: the index of its last character, with the commands it runs read into `inner`. -1 when `index`
   * starts none (`$name`, a lone `$`). In double quotes a `${…}` is left as text, so the quote ends at its first `"`.
   */
  const expansion = (index: number, at: string, inQuotes: boolean): number => {
    if (command[index] === "`") {
      let end = index + 1;
      while (end < command.length && command[end] !== "`") end += command[end] === "\\" ? 2 : 1;
      if (end >= command.length) {
        reading.unsure = true;
        end = command.length;
      }
      readText(command.slice(index + 1, end).replace(/\\([$`\\])/g, "$1"), at);
      return end;
    }
    if (command[index] !== "$") return -1;
    const next = command[index + 1];
    if (next === "(") {
      // `$((…))` is arithmetic, unless what closes it is not `))`: `$((a) )` is a command substitution of a subshell.
      if (command[index + 2] === "(") {
        const saved = { inner: inner.length, unsure: reading.unsure };
        const end = arithmetic(index + 3, ")", at);
        if (end >= 0 && command[end + 1] === ")") return end + 1;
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
      return end;
    }
    if (next === "{") {
      // `${ …; }` and `${| …; }` run commands (bash 5.3).
      if (/^[ \t\n|]/.test(command[index + 2] ?? "")) {
        const body = readCommands(command, index + (command[index + 2] === "|" ? 3 : 2), at, reading, "}");
        inner.push(...body.segments);
        return body.end;
      }
      if (inQuotes) return -1;
      const end = braceEnd(index + 2, at);
      if (end < 0) reading.unsure = true;
      return end;
    }
    return -1;
  };

  for (let index = start; index < command.length; index += 1) {
    const char = command[index]!;
    if (char === "'") {
      const end = command.indexOf("'", index + 1);
      if (end < 0) reading.unsure = true;
      const text = command.slice(index + 1, end < 0 ? command.length : end);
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
      word += text;
      pattern += literalGlob(text);
      inWord = true;
      quoted = true;
      index = end;
      continue;
    }
    if (char === '"') {
      const { text, end } = doubleQuoted(index + 1, cwd);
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
      if (command[index + 1] === "(" && !inWord) {
        const saved = { inner: inner.length, unsure: reading.unsure };
        const end = arithmetic(index + 2, ")", cwd);
        if (end >= 0 && command[end + 1] === ")") {
          pushWord();
          words.push("((");
          patterns.push(null);
          index = end + 1;
          continue;
        }
        inner.length = saved.inner;
        reading.unsure = saved.unsure;
      }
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
