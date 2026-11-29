"""Hidden grader for the graphkit collaboration scenario. Never shown to the team.

Run with the delivered folder on the import path:
    PYTHONPATH=<FOLDER> python3 test_graphkit_hidden.py
or  cd <FOLDER> && python3 -m pytest -q <this file>
Tests named *_m2_* cover the owner's amendment (M2).
"""
import os
import sys
import unittest

sys.path.insert(0, os.getcwd())

from graphkit import Graph  # noqa: E402


def undirected(edges, nodes=()):
    g = Graph()
    for n in nodes:
        g.add_node(n)
    for u, v in edges:
        g.add_edge(u, v)
    return g


def directed(edges, nodes=()):
    g = Graph(directed=True)
    for n in nodes:
        g.add_node(n)
    for u, v in edges:
        g.add_edge(u, v)
    return g


class M1Basics(unittest.TestCase):
    def test_default_is_undirected(self):
        g = undirected([(1, 2)])
        self.assertIn(1, list(g.neighbors(2)))
        self.assertIn(2, list(g.neighbors(1)))

    def test_directed_edges_one_way(self):
        g = directed([(1, 2)])
        self.assertIn(2, list(g.neighbors(1)))
        self.assertNotIn(1, list(g.neighbors(2)))

    def test_add_node_isolated(self):
        g = undirected([], nodes=[7])
        self.assertEqual(g.bfs(7), [7])
        self.assertEqual(g.dfs(7), [7])

    def test_bfs_visits_reachable_once(self):
        g = undirected([(1, 2), (1, 3), (2, 4), (3, 4), (5, 6)])
        order = g.bfs(1)
        self.assertEqual(sorted(order), [1, 2, 3, 4])
        self.assertEqual(order[0], 1)
        self.assertEqual(order[-1], 4)

    def test_dfs_visits_reachable_once(self):
        g = undirected([(1, 2), (1, 3), (2, 4), (3, 4), (5, 6)])
        order = g.dfs(1)
        self.assertEqual(sorted(order), [1, 2, 3, 4])
        self.assertEqual(order[0], 1)

    def test_dfs_is_iterative(self):
        n = 20000
        g = directed([(i, i + 1) for i in range(n)])
        self.assertEqual(len(g.dfs(0)), n + 1)

    def test_unknown_start_raises_keyerror(self):
        g = undirected([(1, 2)])
        with self.assertRaises(KeyError):
            g.bfs(99)
        with self.assertRaises(KeyError):
            g.dfs(99)

    def test_shortest_path(self):
        g = undirected([(1, 2), (2, 3), (3, 4), (1, 5), (5, 4)])
        self.assertEqual(g.shortest_path(1, 4), [1, 5, 4])
        self.assertEqual(g.shortest_path(1, 1), [1])

    def test_shortest_path_unreachable_is_none(self):
        g = undirected([(1, 2), (3, 4)])
        self.assertIsNone(g.shortest_path(1, 4))

    def test_shortest_path_directed_respects_direction(self):
        g = directed([(1, 2), (2, 3)])
        self.assertEqual(g.shortest_path(1, 3), [1, 2, 3])
        self.assertIsNone(g.shortest_path(3, 1))

    def test_has_cycle_undirected(self):
        self.assertFalse(undirected([(1, 2), (2, 3)]).has_cycle())
        self.assertTrue(undirected([(1, 2), (2, 3), (3, 1)]).has_cycle())

    def test_has_cycle_directed(self):
        self.assertFalse(directed([(1, 2), (1, 3), (2, 3)]).has_cycle())
        self.assertTrue(directed([(1, 2), (2, 3), (3, 1)]).has_cycle())

    def test_topo_sort_valid_order(self):
        g = directed([(5, 2), (5, 0), (4, 0), (4, 1), (2, 3), (3, 1)])
        order = g.topo_sort()
        self.assertEqual(sorted(order), [0, 1, 2, 3, 4, 5])
        pos = {n: i for i, n in enumerate(order)}
        for u, v in [(5, 2), (5, 0), (4, 0), (4, 1), (2, 3), (3, 1)]:
            self.assertLess(pos[u], pos[v])

    def test_topo_sort_cycle_raises(self):
        with self.assertRaises(ValueError):
            directed([(1, 2), (2, 1)]).topo_sort()


class M2Amendment(unittest.TestCase):
    def test_m2_bfs_ascending(self):
        g = undirected([(1, 4), (1, 3), (1, 2), (2, 5), (3, 5)])
        self.assertEqual(g.bfs(1), [1, 2, 3, 4, 5])

    def test_m2_dfs_ascending_preorder(self):
        g = undirected([(1, 3), (1, 2), (2, 4), (3, 4)])
        self.assertEqual(g.dfs(1), [1, 2, 4, 3])

    def test_m2_neighbors_sorted(self):
        g = undirected([(1, 9), (1, 3), (1, 5)])
        self.assertEqual(list(g.neighbors(1)), [3, 5, 9])

    def test_m2_shortest_path_tie_breaks_ascending(self):
        g = undirected([(1, 3), (1, 2), (2, 4), (3, 4)])
        self.assertEqual(g.shortest_path(1, 4), [1, 2, 4])

    def test_m2_topo_smallest_first(self):
        g = directed([(3, 1), (2, 1), (4, 0)])
        self.assertEqual(g.topo_sort(), [2, 3, 1, 4, 0])

    def test_m2_connected_components(self):
        g = undirected([(5, 4), (1, 3), (8, 9)], nodes=[7])
        self.assertEqual(g.connected_components(), [[1, 3], [4, 5], [7], [8, 9]])

    def test_m2_components_directed_raises(self):
        with self.assertRaises(ValueError):
            directed([(1, 2)]).connected_components()


if __name__ == "__main__":
    unittest.main(verbosity=2)
