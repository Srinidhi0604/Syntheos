import hashlib
import struct
from pathlib import Path

import pytest

from tools import install_ollama_runtime as mod


def entry(name, size=3, crc=7, offset=100, method=0):
    n = name.encode()
    head = struct.pack('<4s6H3L5H2L', b'PK\x01\x02', 20, 20, 0, method, 0, 0, crc, size, size, len(n), 0, 0, 0, 0, 0, offset)
    return head + n


def test_safe_target_accepts(tmp_path):
    assert mod.safe_target(tmp_path, 'ollama.exe') == tmp_path / 'ollama.exe'
    assert mod.safe_target(tmp_path, 'lib/ollama/ggml.dll').name == 'ggml.dll'


@pytest.mark.parametrize('name', ['../x', 'a/../../x', '/etc/x', 'C:\\x', '\\\\host\\share\\x', 'a\\..\\..\\x', 'x\x00y', ''])
def test_safe_target_rejects(tmp_path, name):
    with pytest.raises(ValueError):
        mod.safe_target(tmp_path, name)


def test_parse_central_directory():
    central = entry('ollama.exe') + entry('lib/') + entry('lib/ollama/cuda_v12/a.dll') + entry('lib/b.dll', size=5, crc=9, offset=200, method=8)
    assert mod.parse_central_directory(central) == [('ollama.exe', 3, 7, 100, 0), ('lib/b.dll', 5, 9, 200, 8)]


def test_hostile_entry_aborts_before_fetch(tmp_path):
    def boom(a, b):
        raise AssertionError('fetch called')
    with pytest.raises(RuntimeError, match='../evil'):
        mod.install_all(entry('ollama.exe') + entry('../evil'), tmp_path, fetch=boom)


def test_unpinned_central_refuses(tmp_path):
    with pytest.raises(RuntimeError):
        mod.load_central(tmp_path, None, fetch=lambda: pytest.fail('fetched'))


def test_cache_mismatch_rejected_and_refetched(tmp_path):
    good = b'good central'
    digest = hashlib.sha256(good).hexdigest()
    mod.central_cache_path(tmp_path, digest).write_bytes(b'tampered')
    assert mod.load_central(tmp_path, digest, fetch=lambda: good) == good
    assert mod.central_cache_path(tmp_path, digest).read_bytes() == good


def test_fetched_mismatch_fails(tmp_path):
    digest = hashlib.sha256(b'good').hexdigest()
    with pytest.raises(IOError):
        mod.load_central(tmp_path, digest, fetch=lambda: b'evil')
    assert not Path(mod.central_cache_path(tmp_path, digest)).exists()
