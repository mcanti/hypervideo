import base64
import importlib.util
import json
import os
import sys
import threading
import types
import unittest
from unittest import mock
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path

seen = []
def align_file(path, transcript, language):
    with open(path, 'rb') as f:
        seen.append((path, f.read(), transcript, language))
    return [{'text': transcript, 'start': 0.1, 'end': 0.5}]

heard = []
def transcribe_file(path, language=None):
    with open(path, 'rb') as f:
        heard.append((path, f.read(), language))
    return {'language': language or 'en', 'segments': [{'start': 0.0, 'end': 1.5, 'text': 'hello'}]}

sys.modules['align_narration'] = types.SimpleNamespace(align_file=align_file)
sys.modules['transcribe_audio'] = types.SimpleNamespace(transcribe_file=transcribe_file, detect_language=lambda path: 'en')
spec = importlib.util.spec_from_file_location('align_server', Path(__file__).with_name('server.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class WorkerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), module.Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def request(self, payload, path='/align'):
        connection = HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        connection.request('POST', path, json.dumps(payload), {'Content-Type': 'application/json'})
        response = connection.getresponse()
        result = response.status, json.loads(response.read())
        connection.close()
        return result

    def test_transports_audio_and_removes_temporary_file(self):
        status, result = self.request({'audio':base64.b64encode(b'audio').decode(),'transcript':'salut','language':'ro'})
        self.assertEqual(status, 200)
        self.assertEqual(result['words'][0]['text'], 'salut')
        path, audio, transcript, language = seen[-1]
        self.assertEqual((audio, transcript, language), (b'audio', 'salut', 'ro'))
        self.assertFalse(os.path.exists(path))

    def test_recognises_the_language_when_none_is_given(self):
        status, _ = self.request({'audio':base64.b64encode(b'audio').decode(),'transcript':'hello'})
        self.assertEqual(status, 200)
        self.assertEqual(seen[-1][3], 'en')

    def test_ignores_the_port_of_the_web_server(self):
        with mock.patch.dict(os.environ, {'PORT': '3017'}):
            os.environ.pop('ALIGNMENT_PORT', None)
            self.assertEqual(module.listen_port(), 8080)
            os.environ['ALIGNMENT_PORT'] = '9000'
            self.assertEqual(module.listen_port(), 9000)

    def test_transcribes_audio_without_a_given_language(self):
        status, result = self.request({'audio':base64.b64encode(b'speech').decode()}, '/transcribe')
        self.assertEqual(status, 200)
        self.assertEqual(result['segments'][0]['text'], 'hello')
        path, audio, language = heard[-1]
        self.assertEqual((audio, language), (b'speech', None))
        self.assertFalse(os.path.exists(path))
        self.assertEqual(self.request({'audio':'YQ==','language':'../x'}, '/transcribe')[0], 400)
        self.assertEqual(self.request({'audio':''}, '/transcribe')[0], 400)

    def test_rejects_malformed_audio_and_language(self):
        self.assertEqual(self.request({'audio':'%%%','transcript':'test','language':'ro'})[0], 400)
        self.assertEqual(self.request({'audio':'YQ==','transcript':'test','language':'../../bad'})[0], 400)

if __name__ == '__main__':
    unittest.main()
