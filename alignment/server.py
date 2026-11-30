"""Private WhisperX HTTP worker; no application filesystem paths cross the boundary."""
import base64
import binascii
import json
import os
import re
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from align_narration import align_file
from transcribe_audio import transcribe_file, detect_language

MAX_BODY = 140 * 1024 * 1024
lock = threading.Lock()  # Models are memory hungry; serialize access and model changes.
# Its own lock: a long transcription must not hold back the alignment of a short narration.
transcribe_lock = threading.Lock()
LANGUAGE = '[a-z]{2,3}'

class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            self.reply(200, {'ok': True})
        else:
            self.reply(404, {'error': 'Not found'})

    def do_POST(self):
        if self.path not in ('/align', '/transcribe'):
            self.reply(404, {'error': 'Not found'})
            return
        filename = None
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if size <= 0 or size > MAX_BODY:
                self.reply(413, {'error': 'Request too large or empty'})
                return
            body = json.loads(self.rfile.read(size))
            transcript, language = body.get('transcript'), body.get('language')
            if self.path == '/align':
                if not isinstance(transcript, str) or not transcript.strip() or len(transcript) > 30000:
                    self.reply(400, {'error': 'Invalid transcript'})
                    return
            if language is not None and (not isinstance(language, str) or not re.fullmatch(LANGUAGE, language)):
                self.reply(400, {'error': 'Invalid language'})
                return
            audio = base64.b64decode(body.get('audio', ''), validate=True)
            if not audio or len(audio) > 100 * 1024 * 1024:
                self.reply(400, {'error': 'Invalid audio'})
                return
            with tempfile.NamedTemporaryFile(prefix='alignment-', delete=False) as f:
                filename = f.name
                f.write(audio)
            del audio, body
            if self.path == '/transcribe':
                with transcribe_lock:
                    result = transcribe_file(filename, language)
                self.reply(200, result)
                return
            if language is None:
                with transcribe_lock:
                    language = detect_language(filename)
            with lock:
                words = align_file(filename, transcript, language)
            if not words:
                self.reply(422, {'error': 'No words could be aligned'})
                return
            self.reply(200, {'words': words})
        except (ValueError, TypeError, binascii.Error, json.JSONDecodeError):
            self.reply(400, {'error': 'Invalid request'})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as err:
            print(f'{self.path} failed: {err}', flush=True)
            self.reply(503, {'error': 'Speech processing failed; check worker logs and model availability'})
        finally:
            if filename:
                try:
                    os.unlink(filename)
                except FileNotFoundError:
                    pass

    def log_message(self, format, *args):
        print('%s - %s' % (self.address_string(), format % args), flush=True)

def listen_port():
    # Not `PORT`: platforms such as Coolify give every service of a stack the
    # application's variables, and that one belongs to the web server.
    return int(os.environ.get('ALIGNMENT_PORT') or 8080)

if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', listen_port()), Handler).serve_forever()
