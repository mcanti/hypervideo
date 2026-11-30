#!/usr/bin/env python3
"""Local speech to text with faster-whisper, the engine WhisperX transcribes with."""
import os
import sys
from contextlib import redirect_stdout

# The worker serializes access. The CPU model stays loaded.
_model = None


def _load(device):
    from faster_whisper import WhisperModel
    # int8_float32 is the compact format that older cards (Pascal) can run too.
    compute = os.environ.get('WHISPER_COMPUTE_TYPE') or 'int8_float32' if device == 'cuda' else 'int8'
    return WhisperModel(os.environ.get('WHISPER_MODEL') or 'small', device=device, compute_type=compute,
                        cpu_threads=int(os.environ.get('WHISPER_THREADS') or min(os.cpu_count() or 4, 4)))


def _run(model, audio_path, language, device):
    # The voice detector skips silence and music, which otherwise invite invented words.
    segments, info = model.transcribe(audio_path, language=language, vad_filter=True, beam_size=1)
    # The work happens while the segments are read.
    result = [{'start': round(item.start, 2), 'end': round(item.end, 2), 'text': item.text.strip()} for item in segments if item.text.strip()]
    return {'language': info.language, 'segments': result, 'device': device}


def _use(action):
    """Run `action(model, device)` on the card if there is one, otherwise on the CPU."""
    global _model
    with redirect_stdout(sys.stderr):
        if os.environ.get('WHISPER_DEVICE') == 'cuda':
            try:
                # Not kept: the card may also drive the screen, so its memory is freed at once.
                return action(_load('cuda'), 'cuda')
            except Exception as err:
                print(f'GPU speech recognition failed, using the CPU: {err}', file=sys.stderr, flush=True)
        if _model is None:
            _model = _load('cpu')
        return action(_model, 'cpu')


def transcribe_file(audio_path, language=None):
    """Timed segments of an audio file; the language is detected when not given."""
    return _use(lambda model, device: _run(model, audio_path, language, device))


def detect_language(audio_path):
    """The language spoken at the start of the speech; the rest is not decoded."""
    return _use(lambda model, device: model.transcribe(audio_path, vad_filter=True, beam_size=1)[1].language)
