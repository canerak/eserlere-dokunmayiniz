"""Checks for the parts of tools/make_pack.py that need no clip. Run: python3 -m unittest tests/test_make_pack.py"""
import importlib.util, json, os, tempfile, unittest

spec = importlib.util.spec_from_file_location('make_pack', os.path.join(os.path.dirname(__file__), '..', 'tools', 'make_pack.py'))
make_pack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(make_pack)


def settings_file(data):
    f = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False)
    json.dump(data, f)
    f.close()
    return f.name


class ReadHotspot(unittest.TestCase):
    def test_numbers_on_the_command_line(self):
        self.assertEqual(make_pack.read_hotspot('0.30,0.46,0.11,0.19', 0.5, None), {'x': 0.3, 'y': 0.46, 'r0': 0.11, 'r1': 0.19, 'reach': 0.5})

    def test_the_file_saved_by_the_preparation_page(self):
        path = settings_file({'hotspot': {'x': 0.31, 'y': 0.66, 'r0': 0.08, 'r1': 0.21, 'reach': 0.7}})
        self.assertEqual(make_pack.read_hotspot(None, 0.55, path), {'x': 0.31, 'y': 0.66, 'r0': 0.08, 'r1': 0.21, 'reach': 0.7})

    def test_the_command_line_wins_over_the_file(self):
        path = settings_file({'hotspot': {'x': 0.31, 'y': 0.66, 'r0': 0.08, 'r1': 0.21, 'reach': 0.7}})
        self.assertEqual(make_pack.read_hotspot('0.5,0.5,0.1,0.2', 0.55, path)['x'], 0.5)

    def test_nothing_given(self):
        self.assertIsNone(make_pack.read_hotspot(None, 0.55, None))

    def test_a_file_without_a_touch_point(self):
        self.assertIsNone(make_pack.read_hotspot(None, 0.55, settings_file({'scale': [440]})))

    def test_wrong_count_of_numbers_stops_with_a_message(self):
        with self.assertRaises(SystemExit) as stop:
            make_pack.read_hotspot('0.3,0.4', 0.55, None)
        self.assertIn('four numbers', str(stop.exception))

    def test_a_file_that_is_not_settings_stops_with_a_message(self):
        f = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False)
        f.write('not json')
        f.close()
        with self.assertRaises(SystemExit) as stop:
            make_pack.read_hotspot(None, 0.55, f.name)
        self.assertIn(f.name, str(stop.exception))


if __name__ == '__main__':
    unittest.main()
