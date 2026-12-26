"""List the visible windows of running SolidWorks processes, with the text of any dialog.

Used as a watchdog: when sw_extract.py stops making progress, this shows whether SolidWorks is
waiting on a message box. It only reads; it never clicks or closes anything.

usage: python sw_windows.py          (Windows only, like SolidWorks)
"""
import ctypes
import subprocess
import sys
from ctypes import wintypes

if sys.platform != "win32":
    sys.exit("sw_windows: SolidWorks runs on Windows only")

user32 = ctypes.WinDLL("user32", use_last_error=True)
WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def pids():
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq SLDWORKS.exe", "/FO", "CSV", "/NH"],
                         capture_output=True, text=True).stdout
    res = []
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) > 1 and parts[0].lower() == "sldworks.exe":
            res.append(int(parts[1]))
    return res


def text(hwnd):
    n = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(n + 2)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    return buf.value


def cls(hwnd):
    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, buf, 255)
    return buf.value


def main():
    mine = set(pids())
    print("SLDWORKS pids:", sorted(mine) or "none")
    tops = []

    @WNDENUMPROC
    def on_top(hwnd, _):
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in mine and user32.IsWindowVisible(hwnd):
            tops.append(hwnd)
        return True

    user32.EnumWindows(on_top, 0)
    for h in tops:
        c = cls(h)
        print("WINDOW class=%s title=%r" % (c, text(h)))
        if c == "#32770":   # a dialog: show what it says
            kids = []

            @WNDENUMPROC
            def on_child(ch, _):
                t = text(ch)
                if t:
                    kids.append("   %s: %r" % (cls(ch), t[:300]))
                return True

            user32.EnumChildWindows(h, on_child, 0)
            print("\n".join(kids))
    if not tops:
        print("no visible windows")


if __name__ == "__main__":
    main()
