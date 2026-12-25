using System;
using System.IO;
using System.Text;
using System.Collections;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Web.Script.Serialization;

internal static class ReleaseVerifier
{
    internal static object Verify()
    {
        string root=Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
        byte[] raw=File.ReadAllBytes(Path.Combine(root,"版本清单.json"));
        byte[] signature=File.ReadAllBytes(Path.Combine(root,"版本签名.sig"));
        if(raw.Length>1024*1024 || signature.Length!=384) throw new InvalidDataException("发行清单格式错误。");
        using(RSACryptoServiceProvider rsa=new RSACryptoServiceProvider())
        {
            rsa.PersistKeyInCsp=false;
            rsa.ImportParameters(new RSAParameters { Modulus=Convert.FromBase64String(BuildSecrets.Modulus), Exponent=Convert.FromBase64String(BuildSecrets.Exponent) });
            if(!rsa.VerifyData(raw,CryptoConfig.MapNameToOID("SHA256"),signature)) throw new InvalidDataException("发行文件清单签名校验失败。");
        }
        var m=new JavaScriptSerializer { MaxJsonLength=1024*1024 }.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(raw));
        if(Convert.ToString(m["runtime"])!="WebView2 Fixed Version 157.0.4341.60 x64" || Convert.ToString(m["appId"])!="org.hwmstudy.thermo.open.win" || Convert.ToString(m["appVersion"])!=BuildSecrets.AppVersion || Convert.ToString(m["contentRevision"])!=BuildSecrets.ContentRevision || Convert.ToString(m["appEdition"])!=BuildSecrets.AppEdition || Convert.ToString(m["contentEdition"])!=BuildSecrets.ContentEdition) throw new InvalidDataException("发行版本不匹配。");
        HashSet<string> seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);int count=0;
        foreach(object item in (IEnumerable)m["files"])
        {
            var f=(Dictionary<string,object>)item;string relative=Convert.ToString(f["path"]);
            if(String.IsNullOrEmpty(relative)||relative.Contains(":")||relative.Contains("\\")||relative.StartsWith("/")||!seen.Add(relative)) throw new InvalidDataException("发行清单包含异常路径。");
            string full=Path.GetFullPath(Path.Combine(root,relative.Replace('/',Path.DirectorySeparatorChar)));
            if(!full.StartsWith(root,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("发行清单路径越界。");
            string at=root;
            foreach(string part in relative.Split('/')) { if(part=="."||part==".."||part.Length==0) throw new InvalidDataException("异常路径段。");at=Path.Combine(at,part);if((File.GetAttributes(at)&FileAttributes.ReparsePoint)!=0) throw new InvalidDataException("发行包不允许链接目录或文件。"); }
            using(FileStream s=new FileStream(full,FileMode.Open,FileAccess.Read,FileShare.Read))
            using(SHA256 h=SHA256.Create())
                if(s.Length!=Convert.ToInt64(f["bytes"])||BitConverter.ToString(h.ComputeHash(s)).Replace("-","").ToLowerInvariant()!=Convert.ToString(f["sha256"])) throw new InvalidDataException("发行文件校验失败："+relative);
            count++;
        }
        if(!seen.Contains("runtime/msedgewebview2.exe") || !seen.Contains("runtime/msedge.dll") || !seen.Contains("runtime/icudtl.dat") || !seen.Contains("runtime/resources.pak") || !seen.Contains("ThermoReader.exe")||!seen.Contains("Microsoft.Web.WebView2.Core.dll") || !seen.Contains("Microsoft.Web.WebView2.WinForms.dll") || !seen.Contains("WebView2Loader.dll")) throw new InvalidDataException("发行清单不完整。");
        return new { status="pass", files=count, signature=true, appEdition=BuildSecrets.AppEdition };
    }
}
