using System;
using System.IO;
using System.IO.Compression;
using System.Collections.Generic;
using System.Collections;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

// Verify the signed encrypted archive as a whole. Its authenticated records are
// independent so an ordinary page read never has to inflate the rest of the book.
internal sealed class BookStore : IDisposable
{
    private Stream data;
    private readonly object gate = new object();
    private sealed class Record {
        internal long offset;
        internal int encryptedBytes;
        internal int length = -1;
        internal string digest;
    }
    private readonly Dictionary<string,Record> records = new Dictionary<string,Record>(StringComparer.Ordinal);
    private readonly Dictionary<string,Record> files = new Dictionary<string,Record>(StringComparer.Ordinal);
    private static readonly string ManifestPath = "content-manifest.json";
    internal string PayloadDigest { get; private set; }

    internal static Stream ResourceStream(string name) {
        Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (stream == null) throw new InvalidDataException("缺少阅读包组件。");
        return stream;
    }
    internal static byte[] Resource(string name) {
        using (Stream s=ResourceStream(name))
        using (MemoryStream output = new MemoryStream()) { s.CopyTo(output); return output.ToArray(); }
    }
    private static string Hex(byte[] hash) { return BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant(); }
    internal static string Sha(byte[] data) { using (SHA256 h=SHA256.Create()) return Hex(h.ComputeHash(data)); }
    private static bool Equal(byte[] a, byte[] b) {
        if (a == null || b == null || a.Length != b.Length) return false;
        int diff = 0; for (int i=0;i<a.Length;i++) diff |= a[i]^b[i]; return diff==0;
    }
    internal static BookStore Load() {
        return LoadStream(ResourceStream("BookPayload"),Resource("BookManifest"),Resource("BookSignature"));
    }
    internal static BookStore LoadStream(Stream input, byte[] manifest, byte[] signature) {
        BookStore store = new BookStore { data = input };
        try { store.Initialize(manifest, signature); return store; }
        catch { store.Dispose(); throw; }
    }
    private void Initialize(byte[] manifest, byte[] signature) {
        if (data == null || !data.CanSeek || data.Length>1024L*1024*1024 || manifest==null || manifest.Length>16384 || signature==null || signature.Length!=384)
            throw new InvalidDataException("阅读包大小或签名格式不正确。");
        using (RSACryptoServiceProvider rsa = new RSACryptoServiceProvider()) {
            rsa.PersistKeyInCsp=false;
            rsa.ImportParameters(new RSAParameters { Modulus=Convert.FromBase64String(BuildSecrets.Modulus), Exponent=Convert.FromBase64String(BuildSecrets.Exponent) });
            if(!rsa.VerifyData(manifest,CryptoConfig.MapNameToOID("SHA256"),signature)) throw new InvalidDataException("内容签名校验失败，阅读包可能已损坏或被替换。");
        }
        JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=16*1024*1024 };
        var m=json.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(manifest));
        if(Convert.ToInt32(m["format"])!=2 || Convert.ToString(m["appId"])!="org.hwmstudy.thermo.open.win" ||
            Convert.ToString(m["appVersion"])!=BuildSecrets.AppVersion || Convert.ToString(m["contentRevision"])!=BuildSecrets.ContentRevision ||
            Convert.ToString(m["appEdition"])!=BuildSecrets.AppEdition || Convert.ToString(m["contentEdition"])!=BuildSecrets.ContentEdition ||
            Convert.ToString(m["crypto"])!="AES-256-CBC+HMAC-SHA256-ETM" || Convert.ToString(m["signature"])!="RSA-3072-PKCS1-SHA256" ||
            Convert.ToInt32(m["resourceCount"])!=BuildSecrets.ExpectedFileCount)
            throw new InvalidDataException("阅读包版本或格式不匹配。");
        data.Position=0;
        using(SHA256 h=SHA256.Create()) PayloadDigest=Hex(h.ComputeHash(data));
        if(Convert.ToInt64(m["payloadBytes"])!=data.Length || PayloadDigest!=Convert.ToString(m["payloadSha256"]))
            throw new InvalidDataException("加密内容校验失败。");
        data.Position=0;
        using(BinaryReader reader = new BinaryReader(data, Encoding.UTF8, true)) {
            if(Encoding.ASCII.GetString(reader.ReadBytes(8))!="HWMBOOK2") throw new InvalidDataException("阅读包格式不正确。");
            while(data.Position<data.Length) {
                string id=Hex(reader.ReadBytes(32));
                int len=reader.ReadInt32();
                if(len<64 || len>160*1024*1024 || len%16!=0 || data.Position+len>data.Length || records.Count>=BuildSecrets.ExpectedFileCount || records.ContainsKey(id))
                    throw new InvalidDataException("阅读包目录校验失败。");
                records.Add(id,new Record { offset=data.Position, encryptedBytes=len });
                data.Position+=len;
            }
        }
        if(records.Count!=BuildSecrets.ExpectedFileCount) throw new InvalidDataException("阅读包内容不完整。");
        Bind(ManifestPath,Convert.ToInt32(m["manifestBytes"]),Convert.ToString(m["manifestSha256"]));
        var list=json.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Read(ManifestPath)));
        IList resources=(IList)list["resources"];
        if(Convert.ToString(list["revision"])!=BuildSecrets.ContentRevision || resources.Count!=records.Count-1)
            throw new InvalidDataException("课程修订与内容清单不一致。");
        foreach(Dictionary<string,object> r in resources)
            Bind(Convert.ToString(r["path"]),Convert.ToInt32(r["bytes"]),Convert.ToString(r["sha256"]));
        if(files.Count!=records.Count || !files.ContainsKey("index.html")) throw new InvalidDataException("缺少阅读包资源。");
    }
    private void Bind(string name,int length,string digest) {
        Record r;
        if(String.IsNullOrEmpty(name)||name.Contains("\\")||name.Contains(":")||name.IndexOf('\0')>=0||name.Split('/').Any(x=>x==""||x=="."||x=="..")||
           length<0||length>128*1024*1024||digest.Length!=64||!records.TryGetValue(Sha(Encoding.UTF8.GetBytes(name)),out r)||r.length!=-1)
            throw new InvalidDataException("课程内容清单异常。");
        r.length=length; r.digest=digest;
        files.Add(name,r);
    }
    private byte[] Decode(string name,Record r) {
        byte[] raw;
        data.Position=r.offset;
        using(BinaryReader reader=new BinaryReader(data,Encoding.UTF8,true)) raw=reader.ReadBytes(r.encryptedBytes);
        if(raw.Length!=r.encryptedBytes) throw new InvalidDataException("加密内容读取不完整。");
        byte[] mask=Convert.FromBase64String(BuildSecrets.Mask),keys=Convert.FromBase64String(BuildSecrets.Masked);
        for(int i=0;i<keys.Length;i++) keys[i]^=mask[i];
        byte[] encKey=keys.Take(32).ToArray(),authKey=keys.Skip(32).ToArray();
        byte[] compressed=null;
        try {
            using(HMACSHA256 h=new HMACSHA256(authKey)) {
                byte[] context=Encoding.UTF8.GetBytes("THERMOOPEN2\0"+name+"\0");
                h.TransformBlock(context,0,context.Length,context,0);
                h.TransformBlock(raw,0,raw.Length-32,raw,0);
                h.TransformFinalBlock(new byte[0],0,0);
                byte[] tag=new byte[32];Buffer.BlockCopy(raw,raw.Length-32,tag,0,32);
                if(!Equal(h.Hash,tag)) throw new InvalidDataException("课程资源认证失败。");
            }
            using(Aes aes=Aes.Create()) {
                aes.KeySize=256;aes.Mode=CipherMode.CBC;aes.Padding=PaddingMode.PKCS7;
                aes.Key=encKey;aes.IV=raw.Take(16).ToArray();
                using(ICryptoTransform d=aes.CreateDecryptor()) compressed=d.TransformFinalBlock(raw,16,raw.Length-48);
            }
            byte[] bytes=new byte[r.length];
            using(MemoryStream memory=new MemoryStream(compressed,false))
            using(GZipStream gzip=new GZipStream(memory,CompressionMode.Decompress)) {
                int offset=0,n;
                while(offset<bytes.Length && (n=gzip.Read(bytes,offset,bytes.Length-offset))>0) offset+=n;
                if(offset!=bytes.Length||gzip.ReadByte()!=-1||Sha(bytes)!=r.digest) throw new InvalidDataException("解密内容的资源指纹不匹配。");
            }
            return bytes;
        } finally {
            Array.Clear(mask,0,mask.Length);Array.Clear(keys,0,keys.Length);Array.Clear(encKey,0,encKey.Length);Array.Clear(authKey,0,authKey.Length);
            if(compressed!=null) Array.Clear(compressed,0,compressed.Length);
        }
    }
    private byte[] font;
    private string fontName;
    internal byte[] Read(string name) {
        lock(gate) {
            if(font!=null&&name==fontName) return font;
            Record r; if(!files.TryGetValue(name,out r))return null;
            byte[] bytes=Decode(name,r);
            if(name.EndsWith(".otf",StringComparison.Ordinal)) {fontName=name;font=bytes;}
            return bytes;
        }
    }
    internal object VerifyEveryResource() {
        foreach(string name in files.Keys) Read(name);
        return new { status="pass",contentRevision=BuildSecrets.ContentRevision,files=files.Count,signature=true,authentication=true,payloadSha256=PayloadDigest };
    }
    public void Dispose() {
        lock(gate) {
            if(data!=null){data.Dispose();data=null;}
            records.Clear();files.Clear();font=null;
        }
    }
}
