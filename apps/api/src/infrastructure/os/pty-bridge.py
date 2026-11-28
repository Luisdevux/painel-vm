#!/usr/bin/env python3
"""
Ponte PTY leve em Python 3 stdlib para terminal interativo real no Linux
sem dependência de módulos nativos C++ (node-gyp).

Protocolo stdin (Node -> Bridge): linhas JSON
  {"t": "i", "d": "<base64 bytes>"}   -> escreve no master_fd do PTY
  {"t": "r", "c": 120, "r": 36}       -> redimensiona PTY via TIOCSWINSZ
stdout (Bridge -> Node): bytes brutos do PTY.
"""
import base64
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios


def set_winsize(fd: int, rows: int, cols: int) -> None:
    rows = max(5, min(200, int(rows)))
    cols = max(20, min(500, int(cols)))
    winsize = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)


def main() -> None:
    shell = sys.argv[1] if len(sys.argv) > 1 else "/bin/bash"
    cols = int(sys.argv[2]) if len(sys.argv) > 2 else 120
    rows = int(sys.argv[3]) if len(sys.argv) > 3 else 32

    pid, master_fd = pty.fork()
    if pid == 0:
        os.environ["TERM"] = "xterm-256color"
        os.environ["COLORTERM"] = "truecolor"
        try:
            os.execvp(shell, [shell, "-l"])
        except Exception:
            os.execvp("/bin/sh", ["/bin/sh"])
        os._exit(1)

    try:
        set_winsize(master_fd, rows, cols)
    except Exception:
        pass

    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()
    buf = b""

    def cleanup(_sig=None, _frame=None):
        try:
            os.kill(pid, signal.SIGHUP)
        except Exception:
            pass
        try:
            os.close(master_fd)
        except Exception:
            pass
        os._exit(0)

    signal.signal(signal.SIGTERM, cleanup)
    signal.signal(signal.SIGHUP, cleanup)

    while True:
        try:
            rlist, _, _ = select.select([master_fd, stdin_fd], [], [], 1.0)
        except (InterruptedError, ValueError):
            break

        if master_fd in rlist:
            try:
                data = os.read(master_fd, 8192)
                if not data:
                    break
                os.write(stdout_fd, data)
            except OSError:
                break

        if stdin_fd in rlist:
            try:
                chunk = os.read(stdin_fd, 8192)
                if not chunk:
                    break
                buf += chunk
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    if not line:
                        continue
                    try:
                        msg = json.loads(line.decode("utf-8"))
                        mtype = msg.get("t")
                        if mtype == "i":
                            raw = base64.b64decode(msg.get("d", ""))
                            if raw:
                                os.write(master_fd, raw)
                        elif mtype == "r":
                            set_winsize(master_fd, msg.get("r", 32), msg.get("c", 120))
                    except Exception:
                        pass
            except OSError:
                break

    try:
        os.kill(pid, signal.SIGHUP)
    except Exception:
        pass
    try:
        _, status = os.waitpid(pid, os.WNOHANG)
        code = os.waitstatus_to_exitcode(status) if status else 0
    except Exception:
        code = 0
    sys.exit(code)


if __name__ == "__main__":
    main()
