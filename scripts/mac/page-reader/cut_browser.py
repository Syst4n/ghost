#!/usr/bin/env python3
"""Test only (KHA-148): starts the page browser behind a small forwarder, so a test can cut the reader's connection
to a browser that keeps running. SIGUSR1 cuts every open connection. Used by fault_test.py."""
import os
import re
import signal
import socket
import subprocess
import sys
import threading

OPEN: list[socket.socket] = []


def pump(src: socket.socket, dst: socket.socket) -> None:
    try:
        while data := src.recv(65536):
            dst.sendall(data)
    except OSError:
        pass
    for s in (src, dst):
        try:
            s.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


def serve(listener: socket.socket, port: int) -> None:
    while True:
        a, _ = listener.accept()
        b = socket.create_connection(("127.0.0.1", port))
        OPEN.extend((a, b))
        for pair in ((a, b), (b, a)):
            threading.Thread(target=pump, args=pair, daemon=True).start()


def cut(*_: object) -> None:
    for s in OPEN:
        try:
            s.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
    OPEN.clear()


signal.signal(signal.SIGUSR1, cut)
browser = subprocess.Popen([os.environ["CUT_BROWSER"], *sys.argv[1:]], stderr=subprocess.PIPE, text=True)
for line in browser.stderr:
    if hit := re.search(r"ws://127\.0\.0\.1:(\d+)/", line):
        gate = socket.create_server(("127.0.0.1", 0))
        threading.Thread(target=serve, args=(gate, int(hit[1])), daemon=True).start()
        line = line.replace(f":{hit[1]}/", f":{gate.getsockname()[1]}/")
    try:
        os.write(2, line.encode())
    except OSError:  # the reader stops listening after the address line; browsers go on logging
        pass
browser.wait()
