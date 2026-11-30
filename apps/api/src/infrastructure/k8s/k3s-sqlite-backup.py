#!/usr/bin/env python3
"""Online-safe SQLite backup helper for K3s datastore (WAL-safe via sqlite3.backup)."""
import os
import sqlite3
import sys

def main():
    if len(sys.argv) != 3:
        sys.stderr.write("Usage: k3s-sqlite-backup.py <src_db> <dst_db>\n")
        sys.exit(2)
    src_path, dst_path = sys.argv[1], sys.argv[2]
    if not os.path.isfile(src_path):
        sys.stderr.write(f"Source database not found: {src_path}\n")
        sys.exit(1)
    # Garante permissão 0600 desde a criação do arquivo de backup (sem janela de leitura por terceiros)
    os.umask(0o077)
    src = sqlite3.connect(f"file:{src_path}?mode=ro", uri=True, timeout=30.0)
    dst = sqlite3.connect(dst_path)
    try:
        with dst:
            src.backup(dst)
    finally:
        dst.close()
        src.close()
    os.chmod(dst_path, 0o600)
    sudo_uid = os.environ.get("SUDO_UID")
    sudo_gid = os.environ.get("SUDO_GID")
    if sudo_uid and sudo_gid:
        os.chown(dst_path, int(sudo_uid), int(sudo_gid))

if __name__ == "__main__":
    main()
