#!/usr/bin/env python3
"""wc_tool: count the lines, words and characters of text files.

Usage: python3 wc_tool.py FILE [FILE ...]

Prints one line per file: its lines, words and characters and its name, separated by
single spaces, then a "total" line when it was given more than one file.
"""
import sys


def count(text):
    """(lines, words, chars) of a text, counted as wc counts them."""
    return text.count("\n"), len(text.split()), len(text)


def read(path):
    with open(path, encoding="utf-8") as handle:
        return handle.read()


def main(argv):
    paths = argv[1:]
    if not paths:
        print("usage: wc_tool.py FILE [FILE ...]", file=sys.stderr)
        return 2
    totals = [0, 0, 0]
    for path in paths:
        lines, words, chars = count(read(path))
        totals = [totals[0] + lines, totals[1] + words, totals[2] + chars]
        print(f"{lines} {words} {chars} {path}")
    if len(paths) > 1:
        print(f"{totals[0]} {totals[1]} {totals[2]} total")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
