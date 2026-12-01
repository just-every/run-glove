#!/usr/bin/env python3
"""Run a command under a child subreaper in a Linux container."""

import ctypes
import os
import signal
import sys


def main(command):
    libc = ctypes.CDLL(None, use_errno=True)
    set_child_subreaper = 36
    if libc.prctl(set_child_subreaper, 1, 0, 0, 0):
        raise OSError(ctypes.get_errno(), "Could not become a Linux child subreaper.")

    child = os.fork()
    if child == 0:
        os.execvp(command[0], command)

    def forward(number, _frame):
        try:
            os.kill(child, number)
        except ProcessLookupError:
            pass

    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, forward)

    while True:
        pid, status = os.wait()
        if pid == child:
            code = os.waitstatus_to_exitcode(status)
            return code if code >= 0 else 128 - code


if __name__ == "__main__":
    if sys.platform != "linux" or len(sys.argv) < 2:
        sys.exit("Usage on Linux: python3 scripts/with-child-reaper.py COMMAND [ARG ...]")
    sys.exit(main(sys.argv[1:]))
