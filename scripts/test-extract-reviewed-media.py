import hashlib, importlib.util, json, tempfile, unittest, zipfile
from pathlib import Path
spec=importlib.util.spec_from_file_location("extractor",Path(__file__).with_name("extract-reviewed-media.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class ArtifactLayout(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.archive=self.root/"in.zip";self.dest=self.root/"out"
        self.video=b"fixture mp4, not a real production"
        self.brief=json.dumps({"selectedHook":"paradox","publication":{"approved":False}}).encode()
        self.digest=m.sha(self.video);self.blob=m.git_blob(self.brief)
        self.files={"annotated-short.mp4":self.video,"timeline.json":b"[]","report.json":b"{}","captions.srt":b"test","contact-sheet.jpg":b"image","voice-only.wav":b"voice"}
    def write(self,files):
        with zipfile.ZipFile(self.archive,"w") as z:
            for name,body in files.items():z.writestr(name,body)
    def nested(self):
        return {"brief.json":self.brief,**{"output/paradox/"+k:v for k,v in self.files.items()}}
    def extract(self,**kw):
        return m.extract(self.archive,self.dest,kw.get("sha",self.digest),kw.get("hook","paradox"),kw.get("blob",""),kw.get("mode","delivery"))
    def test_legacy_flat(self):
        self.write(self.files);self.assertEqual(self.extract()["layout"],"flat");self.assertEqual((self.dest/"annotated-short.mp4").read_bytes(),self.video)
    def test_nested_selects_exact_hook(self):
        f=self.nested();f["output/definition/annotated-short.mp4"]=b"wrong alternate";f["../outside.txt"]=b"must not escape";self.write(f)
        self.assertEqual(self.extract(blob=self.blob)["layout"],"selected-hook")
        self.assertFalse((self.root/"outside.txt").exists());self.assertEqual((self.dest/"annotated-short.mp4").read_bytes(),self.video)
    def test_audit(self):
        self.write(self.nested());self.extract(blob=self.blob,mode="audit");self.assertEqual((self.dest/"voice-only.wav").read_bytes(),b"voice")
    def test_wrong_hash(self):
        self.write(self.nested())
        with self.assertRaises(ValueError):self.extract(blob=self.blob,sha="0"*64)
        self.assertFalse(self.dest.exists())
    def test_wrong_brief(self):
        self.write(self.nested())
        with self.assertRaises(ValueError):self.extract(blob="0"*40)
    def test_missing_pin(self):
        self.write(self.nested())
        with self.assertRaises(ValueError):self.extract()
    def test_wrong_hook(self):
        self.write(self.nested())
        with self.assertRaises(ValueError):self.extract(blob=self.blob,hook="definition")
    def test_ambiguous(self):
        self.write({**self.nested(),**self.files})
        with self.assertRaises(ValueError):self.extract(blob=self.blob)
    def test_missing_evidence(self):
        f=self.nested();del f["output/paradox/captions.srt"];self.write(f)
        with self.assertRaises(ValueError):self.extract(blob=self.blob)
    def test_pinned_flat_rejected(self):
        self.write(self.files)
        with self.assertRaises(ValueError):self.extract(blob=self.blob)
    def test_existing_output_refused(self):
        self.write(self.files);self.dest.mkdir();(self.dest/"annotated-short.mp4").write_bytes(b"old")
        with self.assertRaises(ValueError):self.extract()
        self.assertEqual((self.dest/"annotated-short.mp4").read_bytes(),b"old")
if __name__=="__main__":unittest.main()
