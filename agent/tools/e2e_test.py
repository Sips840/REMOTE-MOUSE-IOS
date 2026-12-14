"""End to end test for the Linux agent: starts the published `remotepad` in a throwaway HOME and talks to it like
the phone does, over the control port and the data port. Python 3 standard library only.

    python3 agent/tools/e2e_test.py --bin <path to remotepad> [--port 50605] [--work <dir>]

Desktop tools that aren't installed (pactl, xclip, wmctrl...) and the missing /dev/uinput permission are expected:
those commands must come back as a clean `err` with a readable message, which is what gets checked.
"""
import argparse
import glob
import json
import os
import queue
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

PERMISSION = "RemotePad needs permission to control the mouse and keyboard. Run: remotepad --install (it sets this up)"

failures = []


def check(ok, what, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}  {what}" + (f"  ->  {detail}" if detail else ""))
    if not ok:
        failures.append(what)
    return ok


def short(msg, n=160):
    s = json.dumps(msg, ensure_ascii=False)
    return s if len(s) <= n else s[:n] + "..."


class Conn:
    """One control connection; a thread reads lines so pushes (stats, file.offer) never get lost."""

    def __init__(self, port):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=5)
        self.sock.settimeout(None)  # the reader waits as long as the agent is quiet
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.q = queue.Queue()
        self.held = []
        self.rid = 0
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        buf = b""
        try:
            while True:
                data = self.sock.recv(65536)
                if not data:
                    break
                buf += data
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    if line.strip():
                        self.q.put(json.loads(line))
        except OSError:
            pass
        self.q.put(None)

    def send(self, msg):
        self.sock.sendall((json.dumps(msg) + "\n").encode())

    def ask(self, msg, timeout=10):
        """Sends msg with a fresh rid and returns the message that refers to it."""
        self.rid += 1
        rid = f"r{self.rid}"
        self.send(dict(msg, rid=rid))
        return self.wait(lambda m: m.get("ref") == rid, timeout)

    def wait(self, pred, timeout=10):
        for i, m in enumerate(self.held):
            if pred(m):
                return self.held.pop(i)
        end = time.time() + timeout
        while time.time() < end:
            try:
                m = self.q.get(timeout=max(0.05, end - time.time()))
            except queue.Empty:
                break
            if m is None:
                return None
            if pred(m):
                return m
            self.held.append(m)
        return None

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def data_request(port, header, body=b""):
    """One data connection: header line, optional body; returns (reply header, payload bytes)."""
    s = socket.create_connection(("127.0.0.1", port), timeout=10)
    s.sendall((json.dumps(header) + "\n").encode() + body)
    f = s.makefile("rb")
    line = f.readline()
    reply = json.loads(line) if line else None
    payload = b""
    if reply and reply.get("t") == "get.ok":
        payload = f.read(reply["size"])
    s.close()
    return reply, payload


def log_text(home):
    return "".join(open(p, encoding="utf-8").read() for p in sorted(glob.glob(os.path.join(home, ".local/state/RemotePad/logs/*.log"))))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bin", required=True, help="the published remotepad binary")
    ap.add_argument("--port", type=int, default=50605)
    ap.add_argument("--work", help="folder for the throwaway HOME (default: a new temp folder)")
    a = ap.parse_args()

    work = a.work or tempfile.mkdtemp(prefix="remotepad-e2e-")
    home = os.path.join(work, "home")
    run = os.path.join(work, "run")
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(home)
    os.makedirs(run, mode=0o700)
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": home, "XDG_RUNTIME_DIR": run, "LANG": "C.UTF-8"}
    port, dport = a.port, a.port + 1
    print(f"Work folder {work}, ports {port}/{dport}")

    out = open(os.path.join(work, "agent-output.txt"), "wb")
    agent = subprocess.Popen([a.bin, "--portable", "--port", str(port)], env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT)
    try:
        for _ in range(100):
            try:
                socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
                break
            except OSError:
                time.sleep(0.1)
        run_tests(a, env, home, port, dport)
    finally:
        agent.send_signal(signal.SIGTERM)
        try:
            code = agent.wait(10)
        except subprocess.TimeoutExpired:
            agent.kill()
            code = "killed"
        out.close()
        check(code == 0 and "Shutting down" in log_text(home), "SIGTERM shuts down cleanly", f"exit {code}")

    print()
    print(f"{len(failures)} failure(s)" if failures else "All checks passed")
    for f in failures:
        print(f"  failed: {f}")
    sys.exit(1 if failures else 0)


def run_tests(a, env, home, port, dport):
    # Pairing
    c = Conn(port)
    w = c.ask({"t": "hello", "name": "e2e phone", "v": 2})
    check(w and w.get("t") == "welcome" and w.get("paired") is False and w.get("v") == 2
          and all(k in w for k in ("host", "id", "os", "user")), "hello -> welcome paired:false", short(w))
    time.sleep(0.3)
    pins = re.findall(r"PIN (\d{6})", log_text(home))
    check(bool(pins), "PIN shows up in the log", pins[-1] if pins else "no PIN line")
    pin = pins[-1] if pins else "000000"

    early = c.ask({"t": "info.get"})
    check(early and early.get("t") == "err" and early.get("msg") == "not paired", "info.get before pairing -> err not paired", short(early))

    wrong = "111111" if pin != "111111" else "222222"
    f = c.ask({"t": "pair", "pin": wrong})
    check(f and f.get("t") == "pair.fail" and f.get("left") == 2, "wrong PIN -> pair.fail left 2", short(f))

    ok = c.ask({"t": "pair", "pin": pin})
    token = ok.get("token") if ok else None
    check(ok and ok.get("t") == "pair.ok" and token, "right PIN -> pair.ok with token", short(ok))

    p = c.ask({"t": "ping"})
    check(p and p.get("t") == "pong", "ping -> pong", short(p))

    # Info and stats
    info = c.ask({"t": "info.get"}, timeout=20)
    need = ("host", "os", "user", "cpu", "cores", "ram", "audio", "monitors", "brightness", "media")
    audio = (info or {}).get("audio", {})
    check(info and info.get("t") == "info" and all(k in info for k in need)
          and all(k in audio for k in ("device", "volume", "muted", "outputs", "devices")),
          "info.get -> info with every field", short(info, 400))

    c.send({"t": "sub", "topics": ["stats", "alerts"]})
    st = c.wait(lambda m: m.get("t") == "stats", 6)
    stat_keys = ("cpu", "cores", "ramUsed", "ramTotal", "temp", "disks", "battery", "up", "down", "uptime", "procs", "top")
    check(st and all(k in st for k in stat_keys) and st["ramTotal"] > 0 and st["procs"] > 0, "sub stats -> stats arrives", short(st, 400))
    st2 = c.wait(lambda m: m.get("t") == "stats", 6)
    check(st2 is not None and isinstance(st2.get("cpu"), (int, float)), "second stats push (cpu delta)", f"cpu {st2 and st2.get('cpu')}")
    c.send({"t": "sub", "topics": []})
    time.sleep(1.6)
    while c.wait(lambda m: m.get("t") == "stats", 0.1):
        pass

    # Apps, URLs
    apps = c.ask({"t": "apps.list", "force": True}, timeout=20)
    check(apps and apps.get("t") == "apps" and isinstance(apps.get("items"), list) and "updated" in apps,
          "apps.list -> apps (may be empty here)", f"{len((apps or {}).get('items', []))} apps")
    fake = c.ask({"t": "apps.launch", "id": "not-a-real-app.desktop"})
    check(fake and fake.get("t") == "err", "apps.launch fake id -> err", short(fake))
    ftp = c.ask({"t": "url.open", "u": "ftp://example.com/x"})
    check(ftp and ftp.get("t") == "err" and "http" in ftp.get("msg", ""), "url.open ftp:// -> err", short(ftp))

    # Input without uinput access
    c.send({"t": "move", "dx": 10, "dy": 5})
    mv = c.wait(lambda m: m.get("t") == "err" and "ref" not in m, 5)
    check(mv and mv.get("msg") == PERMISSION, "move without uinput -> err with the install hint", short(mv))
    for msg in ({"t": "click", "b": "left", "n": 1}, {"t": "key", "k": "enter"}, {"t": "keystate", "k": "alt", "state": "down"},
                {"t": "scroll", "dx": 0, "dy": 1.5}):
        r = c.ask(msg)
        check(r and r.get("t") == "err" and r.get("msg") == PERMISSION, f"{msg['t']} without uinput -> err", short(r))
    bad = c.ask({"t": "key", "k": "notakey"})
    check(bad and bad.get("t") == "err" and "Unknown key" in bad.get("msg", ""), "unknown key name -> err", short(bad))

    # Everything else answers with ok or a clean, readable err; nothing hangs or crashes the session.
    for msg in ({"t": "text", "s": "hello"}, {"t": "media", "a": "play_pause"}, {"t": "vol.set", "v": 0.4}, {"t": "vol.mute", "on": True},
                {"t": "bright.set", "v": 50}, {"t": "media.seek", "pos": 10}, {"t": "mix.list"}, {"t": "mix.set", "id": "999", "v": 0.5},
                {"t": "audio.set", "id": "nope"}, {"t": "win.list"}, {"t": "win.focus", "id": "0x1"}, {"t": "clip.get"},
                {"t": "clip.set", "s": "x"}, {"t": "screen.shot"}, {"t": "laser", "on": True, "x": 0.5, "y": 0.5},
                {"t": "cursor.find"}, {"t": "blank", "on": True}, {"t": "power", "a": "abort"}, {"t": "power", "a": "warp"}):
        r = c.ask(msg, timeout=25)
        fine = r is not None and (r.get("t") in ("ok", "mix") or (r.get("t") == "err" and len(r.get("msg", "")) > 5
                                                                   and not r["msg"].startswith("Something went wrong")))
        check(fine, f"{msg['t']} -> clean reply", short(r))

    roots = c.ask({"t": "fs.roots"})
    check(roots and any(i["id"] == "received" for i in roots.get("items", [])), "fs.roots has received", short(roots))

    # Data port
    payload = os.urandom(70_000) + "naïve ünïcode\n".encode()
    put, _ = data_request(dport, {"t": "put", "token": token, "name": "../../evil/test file.bin", "size": len(payload)}, payload)
    name = (put or {}).get("name", "")
    check(put and put.get("t") == "put.ok" and put.get("root") == "received" and name == "test file.bin",
          "data put -> put.ok, name reduced to a plain file name", short(put))
    received = os.path.join(home, "Downloads", "RemotePad", name)
    check(os.path.isfile(received) and open(received, "rb").read() == payload, "uploaded file is in Downloads/RemotePad with the same bytes", received)

    got, body = data_request(dport, {"t": "get", "token": token, "root": "received", "path": name})
    check(got and got.get("t") == "get.ok" and body == payload, "data get root=received -> same bytes", short(got))

    lst = c.ask({"t": "fs.list", "root": "received", "path": ""})
    check(lst and any(i["name"] == name and i["size"] == len(payload) for i in lst.get("items", [])), "fs.list received shows it", short(lst))

    trav, _ = data_request(dport, {"t": "get", "token": token, "root": "received", "path": "../../.bashrc"})
    check(trav and trav.get("t") == "err", "path traversal (..) -> err", short(trav))
    trav2 = c.ask({"t": "fs.list", "root": "received", "path": "../.."})
    check(trav2 and trav2.get("t") == "err", "fs.list with .. -> err", short(trav2))
    absol, _ = data_request(dport, {"t": "get", "token": token, "root": "received", "path": "/etc/passwd"})
    check(absol and absol.get("t") == "err", "absolute path -> err", short(absol))

    badtok, _ = data_request(dport, {"t": "get", "token": "nope", "root": "received", "path": name})
    check(badtok and badtok.get("t") == "err" and badtok.get("msg") == "not paired", "bad token on the data port -> err", short(badtok))

    clipimg, _ = data_request(dport, {"t": "get", "token": token, "clip": True})
    check(clipimg and clipimg.get("t") == "err", "clipboard image get without tools -> err", short(clipimg))

    # Send to through the running agent
    send_file = os.path.join(home, "offer me.txt")
    with open(send_file, "wb") as fh:
        fh.write(b"sent from the file manager\n")
    r = subprocess.run([a.bin, "--send", send_file], env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=20)
    check(r.returncode == 0, "--send exits 0", (r.stdout + r.stderr).decode().strip())
    offer = c.wait(lambda m: m.get("t") == "file.offer", 5)
    check(offer and offer.get("name") == "offer me.txt" and offer.get("size") == 27, "--send -> file.offer on the control connection", short(offer))
    if offer:
        og, ob = data_request(dport, {"t": "get", "token": token, "offer": offer["id"]})
        check(og and og.get("t") == "get.ok" and ob == b"sent from the file manager\n", "data get of the offer -> the file", short(og))

    stat = subprocess.run([a.bin, "--status"], env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=20).stdout.decode()
    check("Running: yes, connected to e2e phone" in stat and "Paired phones: 1 (e2e phone)" in stat, "--status sees the running agent", stat.splitlines()[1] if stat else "")

    again = subprocess.run([a.bin, "--portable", "--port", str(port)], env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=20)
    check(again.returncode == 0, "second start leaves the first one running (single instance)", f"exit {again.returncode}")

    # Unpaired connection
    u = Conn(port)
    u.send({"t": "move", "dx": 1, "dy": 1})
    um = u.wait(lambda m: m.get("t") == "err", 5)
    check(um and um.get("msg") == "not paired", "unpaired connection sending move -> err not paired", short(um))
    u.close()

    # Reconnect with the token: the new connection takes over, the old one gets bye
    c2 = Conn(port)
    w2 = c2.ask({"t": "hello", "name": "e2e phone", "token": token, "v": 2})
    check(w2 and w2.get("t") == "welcome" and w2.get("paired") is True, "second hello with the token -> welcome paired:true", short(w2))
    bye = c.wait(lambda m: m.get("t") == "bye", 5)
    check(bye is not None, "first connection gets bye", short(bye))
    p2 = c2.ask({"t": "ping"})
    check(p2 and p2.get("t") == "pong", "token session works", short(p2))
    c2.close()
    c.close()


if __name__ == "__main__":
    main()
