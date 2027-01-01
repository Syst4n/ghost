"""iPhone photos (HEIC) for apps that can't draw them: Chrome, Edge and the Windows app show a broken picture (Owner, 1 Jan 2027).

The original stays as it is. A JPEG copy is made once, by the computer's own decoder (Windows' picture codecs, `sips` on a Mac), and kept in the hub's
state folder. Without a decoder the original goes out as before."""
from __future__ import annotations

import hashlib
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

EXT = {".heic", ".heif"}
KEEP = 300  # copies kept; the oldest go
_lock = threading.Lock()  # one at a time: a library full of photos must not start twenty decoders

_WINDOWS = r"""
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapEncoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$all=[System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1}
$op=($all|?{$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
$act=($all|?{$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'})[0]
function W($o,$t){$k=$op.MakeGenericMethod($t).Invoke($null,@($o));if(-not $k.Wait(20000)){throw 'slow'};$k.Result}
function A($o){$k=$act.Invoke($null,@($o));if(-not $k.Wait(20000)){throw 'slow'}}
$dst=$env:GROOVE_HEIC_DST
$f=W ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:GROOVE_HEIC_SRC)) ([Windows.Storage.StorageFile])
$in=W ($f.OpenAsync(0)) ([Windows.Storage.Streams.IRandomAccessStream])
$d=W ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($in)) ([Windows.Graphics.Imaging.BitmapDecoder])
$t=New-Object Windows.Graphics.Imaging.BitmapTransform
$k=[Math]::Min(1.0,2560.0/[Math]::Max($d.PixelWidth,$d.PixelHeight))
$t.ScaledWidth=[uint32][Math]::Round($d.PixelWidth*$k);$t.ScaledHeight=[uint32][Math]::Round($d.PixelHeight*$k);$t.InterpolationMode=3
$b=W ($d.GetSoftwareBitmapAsync(87,2,$t,1,1)) ([Windows.Graphics.Imaging.SoftwareBitmap])
$null=New-Item -ItemType File -Force -Path $dst
$o=W ([Windows.Storage.StorageFile]::GetFileFromPathAsync($dst)) ([Windows.Storage.StorageFile])
$out=W ($o.OpenAsync(1)) ([Windows.Storage.Streams.IRandomAccessStream])
$e=W ([Windows.Graphics.Imaging.BitmapEncoder]::CreateAsync([Windows.Graphics.Imaging.BitmapEncoder]::JpegEncoderId,$out)) ([Windows.Graphics.Imaging.BitmapEncoder])
$e.SetSoftwareBitmap($b)
A ($e.FlushAsync())
$out.Dispose();$in.Dispose()
"""


def is_heic(path: Path) -> bool:
    return path.suffix.lower() in EXT


def _convert(src: Path, dst: Path) -> None:
    if sys.platform == "win32":
        exe = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
        # The paths go in as variables, never as part of the script: a file name can hold quotes.
        env = {**os.environ, "GROOVE_HEIC_SRC": str(src), "GROOVE_HEIC_DST": str(dst)}
        subprocess.run([str(exe), "-NoProfile", "-NonInteractive", "-Command", _WINDOWS], env=env, check=True, timeout=45, capture_output=True,
                       creationflags=subprocess.CREATE_NO_WINDOW)
    elif sys.platform == "darwin":
        subprocess.run(["sips", "-s", "format", "jpeg", "-Z", "2560", str(src), "--out", str(dst)], check=True, timeout=45, capture_output=True)
    else:
        raise OSError("no decoder here")


def jpeg(src: Path, folder: Path) -> Path | None:
    """The JPEG copy of one photo, made the first time it is asked for. None when this computer can't read it."""
    try:
        st = src.stat()
        out = folder / (hashlib.sha256(f"{src}|{st.st_mtime_ns}|{st.st_size}".encode()).hexdigest()[:32] + ".jpg")
        with _lock:
            if out.is_file():
                return out
            folder.mkdir(parents=True, exist_ok=True)
            part = out.with_suffix(f".{int(time.time() * 1000)}.part.jpg")
            try:
                _convert(src, part)
                if part.stat().st_size < 200:
                    return None
                part.replace(out)
            finally:
                part.unlink(missing_ok=True)
            for old in sorted(folder.glob("*.jpg"), key=lambda p: p.stat().st_mtime)[:-KEEP]:
                old.unlink(missing_ok=True)
            return out
    except (OSError, subprocess.SubprocessError):
        return None
