import sys

with open('e2e/fixtures/test-red.sixel', 'rb') as f:
    sys.stdout.buffer.write(f.read())
sys.stdout.flush()
