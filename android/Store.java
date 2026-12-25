package org.hwmstudy.thermo.opensource;

import android.content.res.AssetManager;
import android.util.Base64;
import java.io.*;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.GZIPInputStream;
import javax.crypto.*;
import javax.crypto.spec.*;
import org.json.*;

final class Store {
    private final AssetManager assets;
    private final Map<String, Entry> files = new LinkedHashMap<>();
    private final SecretKeySpec aes = new SecretKeySpec(Base64.decode(Keys.KEY, Base64.DEFAULT),"AES");
    static final String APP = Keys.APP_ID;
    static final class Entry {
        final String path, hash, name;
        final int length, cipherLength;
        final byte[] nonce;
        Entry(JSONObject obj, int id) throws Exception {
            path=obj.getString("p"); hash=obj.getString("h"); length=obj.getInt("s");
            cipherLength=obj.getInt("c"); nonce=Base64.decode(obj.getString("n"),Base64.DEFAULT);
            name=String.format(Locale.ROOT,"b/%05d",id);
            if(path.isEmpty() || path.startsWith("/") || path.contains("\\") ||
                Arrays.asList(path.split("/")).contains("..") || nonce.length!=12 ||
                !hash.matches("[0-9a-f]{64}") || length<0 || length>(96<<20) ||
                cipherLength<16 || cipherLength>(96<<20)) throw new IOException("资源记录损坏");
        }
    }
    Store(AssetManager assets) throws Exception {
        this.assets=assets;
        byte[] index, signature;
        try(InputStream a=assets.open("catalog"); InputStream b=assets.open("signature")) {
            index=read(a,16<<20); signature=read(b,4096);
        }
        Signature rsa=Signature.getInstance("SHA256withRSA");
        rsa.initVerify(KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(Base64.decode(Keys.PUB,0))));
        rsa.update(index);
        if(!rsa.verify(signature)) throw new GeneralSecurityException("内容签名不符");
        JSONObject manifest=new JSONObject(new String(index,StandardCharsets.UTF_8));
        if(manifest.getInt("format")!=1 || !APP.equals(manifest.getString("appId")) ||
            !Keys.REV.equals(manifest.getString("revision"))) throw new IOException("产品或修订号不符");
        JSONArray entries=manifest.getJSONArray("files");
        for(int i=0;i<entries.length();i++) {
            Entry e=new Entry(entries.getJSONObject(i),i);
            if(files.put(e.path,e)!=null) throw new IOException("资源重名");
        }
        if(!files.containsKey("index.html") || !files.containsKey("content-manifest.json")) throw new IOException("缺少入口或内容清单");
    }
    static byte[] read(InputStream is,int limit) throws IOException {
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        byte[] buf=new byte[32768]; int n;
        while((n=is.read(buf))!=-1) {
            if(n>limit-out.size()) throw new IOException("资源长度不符");
            out.write(buf,0,n);
        }
        return out.toByteArray();
    }
    boolean contains(String path){return files.containsKey(path);}
    int count(){return files.size();}
    void validateManifest() throws Exception {
        JSONObject manifest=new JSONObject(new String(get("content-manifest.json"),StandardCharsets.UTF_8));
        if(!Keys.REV.equals(manifest.getString("revision"))) throw new IOException("站点修订不符");
        JSONArray resources=manifest.getJSONArray("resources");
        Set<String> outstanding=new HashSet<>(files.keySet());outstanding.remove("content-manifest.json");
        for(int i=0;i<resources.length();i++){
            JSONObject row=resources.getJSONObject(i);String path=row.getString("path");Entry e=files.get(path);
            if(e==null||!outstanding.remove(path)||!e.hash.equals(row.getString("sha256"))||e.length!=row.getInt("bytes"))
                throw new IOException("站点内容清单不符");
        }
        if(!outstanding.isEmpty())throw new IOException("清单缺项");
    }
    void verifyAll() throws Exception {for(Entry e:files.values()) decode(e);}
    byte[] get(String path) throws Exception {
        Entry e=files.get(path);
        if(e==null) throw new FileNotFoundException(path);
        return decode(e);
    }
    private byte[] decode(Entry e) throws Exception {
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,aes,new GCMParameterSpec(128,e.nonce));
        cipher.updateAAD((APP+"\n"+Keys.REV+"\n"+e.path+"\n"+e.hash).getBytes(StandardCharsets.UTF_8));
        byte[] compressed;
        try(InputStream in=assets.open(e.name)) {
            byte[] encoded=exact(in,e.cipherLength);
            compressed=cipher.doFinal(encoded);
        }
        byte[] result;
        try(InputStream in=new GZIPInputStream(new ByteArrayInputStream(compressed))) {result=exact(in,e.length);}
        byte[] expected=new byte[32];
        for(int i=0;i<32;i++) expected[i]=(byte)Integer.parseInt(e.hash.substring(i*2,i*2+2),16);
        if(result.length!=e.length || !MessageDigest.isEqual(expected,MessageDigest.getInstance("SHA-256").digest(result)))
            throw new GeneralSecurityException("资源指纹不符");
        return result;
    }
    private static byte[] exact(InputStream in,int size) throws IOException{
        byte[] result=new byte[size];new DataInputStream(in).readFully(result);
        if(in.read()!=-1)throw new IOException("长度不符");
        return result;
    }
}
