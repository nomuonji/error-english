#!/usr/bin/env python3
"""Read exact selected media from legacy flat or pinned Studio artifact; never publish."""
import argparse, hashlib, json, re, zipfile
from pathlib import Path

def need(ok, message):
    if not ok: raise ValueError(message)
def sha(data): return hashlib.sha256(data).hexdigest()
def git_blob(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()

def extract(archive, destination, expected, hook, brief_blob="", mode="delivery"):
    need(re.fullmatch(r"[0-9a-f]{64}",expected), "Invalid expected MP4 SHA256")
    need(re.fullmatch(r"[a-zA-Z0-9_-]+",hook), "Invalid selected hook")
    need(mode in ("delivery","audit"), "Invalid extraction mode")
    needed = ["annotated-short.mp4","timeline.json"]
    needed += ["report.json","captions.srt","contact-sheet.jpg"] if mode=="delivery" else ["voice-only.wav"]
    with zipfile.ZipFile(archive) as z:
        names=z.namelist()
        need(len(names)==len(set(names)), "Duplicate ZIP members")
        flat="annotated-short.mp4" in names
        nested="output/"+hook+"/annotated-short.mp4" in names
        need(flat != nested, "Expected exactly one flat or selected-hook MP4")
        if flat:
            need(not brief_blob,"Pinned Studio receipt cannot use legacy flat layout")
            prefix=""
        else:
            need(re.fullmatch(r"[0-9a-f]{40}",brief_blob or ""),"Missing pinned derived brief Git blob")
            need("brief.json" in names,"Missing artifact brief")
            brief=z.read("brief.json")
            need(git_blob(brief)==brief_blob,"Artifact derived brief mismatch")
            need(json.loads(brief)["selectedHook"]==hook,"Artifact selected hook mismatch")
            prefix="output/"+hook+"/"
        data={}
        for name in needed:
            member=prefix+name
            need(member in names and not z.getinfo(member).is_dir(),"Missing selected media evidence: "+name)
            data[name]=z.read(member)
            need(bool(data[name]),"Empty selected media evidence: "+name)
        need(sha(data["annotated-short.mp4"])==expected,"Reviewed MP4 hash mismatch")
        destination.mkdir(parents=True,exist_ok=True)
        need(not any((destination/name).exists() for name in needed),"Destination already contains media evidence")
        for name,content in data.items():
            # Only allowlisted filenames, never arbitrary archive extraction.
            with (destination/name).open("xb") as f:f.write(content)
        return {"layout":"flat" if flat else "selected-hook","hook":hook,"mp4Sha256":expected,"files":needed}

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("archive",type=Path);p.add_argument("destination",type=Path)
    p.add_argument("--sha256",required=True);p.add_argument("--hook",required=True);p.add_argument("--brief-blob",default="");p.add_argument("--mode",choices=["delivery","audit"],required=True)
    a=p.parse_args();print(json.dumps(extract(a.archive,a.destination,a.sha256,a.hook,a.brief_blob,a.mode)))
