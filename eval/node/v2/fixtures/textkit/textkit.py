"""Small text helpers."""


def word_count(text: str) -> int:
    """The number of whitespace-separated words in text."""
    return len(text.split())


def title_case(text: str) -> str:
    """Each word with its first letter upper case and the rest lower case."""
    return " ".join(word[:1].upper() + word[1:].lower() for word in text.split())


def truncate(text: str, limit: int, marker: str = "...") -> str:
    """text cut to at most limit characters, ending in marker when it was cut."""
    if len(text) <= limit:
        return text
    return text[: max(0, limit - len(marker))] + marker
