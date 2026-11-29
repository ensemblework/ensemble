import unittest

from textkit import title_case, truncate, word_count


class WordCountTest(unittest.TestCase):
    def test_counts_words(self):
        self.assertEqual(word_count("one two  three"), 3)

    def test_empty(self):
        self.assertEqual(word_count(""), 0)


class TitleCaseTest(unittest.TestCase):
    def test_title_case(self):
        self.assertEqual(title_case("hello wORLD"), "Hello World")


class TruncateTest(unittest.TestCase):
    def test_short_text_unchanged(self):
        self.assertEqual(truncate("short", 10), "short")

    def test_cut_with_marker(self):
        self.assertEqual(truncate("abcdefghij", 6), "abc...")


if __name__ == "__main__":
    unittest.main()
