using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32.SafeHandles;

// This class only manages temporary, owned sessions for this reader.
internal static class RuntimeSupport
{
    private const string SessionMagic = "HWM-THERMOReader-Open-Session-v1";
    private const string OwnerFile = "owner.pid";
    private static readonly object Gate = new object();
    private static readonly Dictionary<string, SessionOwner> OwnedSessions =
        new Dictionary<string, SessionOwner>(StringComparer.OrdinalIgnoreCase);
    internal static string CreateSession()
    {
        lock (Gate)
        {
            string temporary = CanonicalDirectory(Path.GetTempPath());
            string root = SessionRoot();
            using (DirectoryChain tempChain = DirectoryChain.Open(temporary))
            {
                if (!Directory.Exists(root))
                {
                    if (!NativeCreateDirectory(root, IntPtr.Zero) && Marshal.GetLastWin32Error() != 183)
                        throw new Win32Exception(Marshal.GetLastWin32Error(), "无法建立阅读器临时会话目录。");
                }
                using (DirectoryChain rootChain = DirectoryChain.Open(root))
                {
                    for (int attempt = 0; attempt < 8; attempt++)
                    {
                        string id = Guid.NewGuid().ToString("D");
                        string folder = Path.Combine(root, id);
                        ValidateSessionPath(folder);
                        if (!NativeCreateDirectory(folder, IntPtr.Zero))
                        {
                            int error = Marshal.GetLastWin32Error();
                            if (error == 183) continue;
                            throw new Win32Exception(error, "无法建立独立阅读会话。");
                        }
                        FileStream marker = null;
                        try
                        {
                            using (DirectoryChain sessionChain = DirectoryChain.Open(folder))
                            using (Process current = Process.GetCurrentProcess())
                            {
                                SessionOwner owner = new SessionOwner();
                                owner.Pid = current.Id;
                                owner.StartTicks = current.StartTime.ToUniversalTime().Ticks;
                                owner.CreatedTicks = DateTime.UtcNow.Ticks;
                                owner.AppIdentity = AppIdentity();
                                owner.SessionId = id;
                                owner.Nonce = Guid.NewGuid().ToString("N");
                                marker = new FileStream(Path.Combine(folder, OwnerFile), FileMode.CreateNew,
                                    FileAccess.ReadWrite, FileShare.Read);
                                byte[] bytes = Encoding.UTF8.GetBytes(owner.Serialize());
                                marker.Write(bytes, 0, bytes.Length);
                                marker.Flush(true);
                                owner.Marker = marker; // Keep a live owner lock until explicit cleanup.
                                OwnedSessions.Add(folder, owner);
                                return folder;
                            }
                        }
                        catch
                        {
                            if (marker != null) marker.Dispose();
                            // This is a newly and atomically created GUID directory only.
                            try { DeleteOwnedTree(folder); } catch { }
                            throw;
                        }
                    }
                }
            }
            throw new IOException("无法建立唯一的阅读会话，请稍后重试。");
        }
    }

    // Call only after closing this session's WebView2 and waiting for its processes.
    internal static void CleanupSession(string session)
    {
        lock (Gate)
        {
            string folder = ValidateSessionPath(session);
            SessionOwner owner;
            if (!OwnedSessions.TryGetValue(folder, out owner))
                throw new InvalidOperationException("拒绝清理：该目录不是本进程创建的阅读会话。");
            if (owner.Marker != null) { owner.Marker.Dispose(); owner.Marker = null; }
            if (Directory.Exists(folder))
            {
                using (DirectoryChain chain = DirectoryChain.Open(folder))
                {
                    SessionOwner recorded = ReadOwner(folder);
                    if (recorded == null || recorded.Serialize() != owner.Serialize())
                        throw new IOException("拒绝清理：阅读会话的归属记录不一致。");
                }
                try { DeleteOwnedTree(folder); }
                catch (Exception e)
                {
                    if (!IsExpectedFileError(e)) throw;
                    throw new IOException("阅读会话尚未能安全清理。请等待阅读窗口及其运行进程退出；程序不会删除其他目录。原因：" + e.Message, e);
                }
            }
            else if (File.Exists(folder)) throw new IOException("拒绝清理：会话目录已被替换。");
            OwnedSessions.Remove(folder);
        }
    }

    internal static void CleanupOldSessions()
    {
        lock (Gate)
        {
            string root = SessionRoot();
            if (!Directory.Exists(root)) return;
            try
            {
                using (DirectoryChain chain = DirectoryChain.Open(root))
                {
                    foreach (string candidate in Directory.GetDirectories(root))
                    {
                        try
                        {
                            string folder = ValidateSessionPath(candidate);
                            if (OwnedSessions.ContainsKey(folder)) continue;
                            using (DirectoryChain sessionChain = DirectoryChain.Open(folder))
                            {
                                SessionOwner owner = ReadOwner(folder);
                                if (owner == null || owner.AppIdentity != AppIdentity()) continue;
                                if (!MarkerTimeIsPlausible(folder, owner)) continue;
                                if (!DefinitelyNoProcess(owner.Pid)) continue;
                                WalkTree(folder, folder, null, null);
                                // PID reuse or an inspection failure always means skip.
                                if (!DefinitelyNoProcess(owner.Pid)) continue;
                            }
                            DeleteOwnedTree(folder);
                        }
                        catch (Exception e) { if (!IsExpectedFileError(e)) throw; }
                    }
                }
            }
            catch (Exception e) { if (!IsExpectedFileError(e)) throw; }
        }
    }

    private static string SessionRoot()
    {
        string temporary = CanonicalDirectory(Path.GetTempPath());
        string root = CanonicalDirectory(Path.Combine(temporary, "HWM-THERMOReader-Open"));
        RequireChild(root, temporary);
        return root;
    }

    private static string ValidateSessionPath(string value)
    {
        string folder = CanonicalDirectory(value);
        string root = SessionRoot();
        Guid id;
        RequireChild(folder, root);
        if (!String.Equals(Path.GetDirectoryName(folder), root, StringComparison.OrdinalIgnoreCase) ||
            !Guid.TryParseExact(Path.GetFileName(folder), "D", out id) || id == Guid.Empty)
            throw new IOException("拒绝操作：仅允许清理阅读器临时根目录内的直接 GUID 会话目录。");
        return folder;
    }

    private static string CanonicalDirectory(string value)
    {
        if (String.IsNullOrWhiteSpace(value) || !Path.IsPathRooted(value) ||
            value.StartsWith(@"\\", StringComparison.Ordinal) || value.IndexOf('\0') >= 0)
            throw new IOException("拒绝相对路径、网络路径和设备路径。");
        string full = Path.GetFullPath(value).Replace('/', '\\');
        if (full.Length < 3 || full[1] != ':' || full[2] != '\\' ||
            full.IndexOf(':', 2) >= 0 || !Char.IsLetter(full[0]))
            throw new IOException("拒绝非本地磁盘路径。");
        string[] parts = full.Substring(3).Split(new[] { '\\' }, StringSplitOptions.RemoveEmptyEntries);
        foreach (string part in parts)
            if (part.EndsWith(".", StringComparison.Ordinal) || part.EndsWith(" ", StringComparison.Ordinal))
                throw new IOException("拒绝含歧义的目录名称。");
        return full.Length == 3 ? full : full.TrimEnd('\\');
    }

    private static void RequireChild(string child, string parent)
    {
        string prefix = parent.EndsWith(@"\", StringComparison.Ordinal) ? parent : parent + @"\";
        if (!child.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || child.Length <= prefix.Length)
            throw new IOException("目录超出了阅读器允许操作的范围。");
    }

    private static FileAttributes SafeAttributes(string path)
    {
        FileAttributes attributes = File.GetAttributes(path);
        if ((attributes & FileAttributes.ReparsePoint) != 0)
            throw new IOException("拒绝操作符号链接、目录联接或其他重解析点：" + Path.GetFileName(path));
        return attributes;
    }

    private static void RequireDirectory(string path)
    {
        if ((SafeAttributes(path) & FileAttributes.Directory) == 0)
            throw new IOException("预期的目录不存在：" + Path.GetFileName(path));
    }

    private static void RequireRegularFile(string path)
    {
        if ((SafeAttributes(path) & FileAttributes.Directory) != 0 || new FileInfo(path).Length == 0)
            throw new IOException("缺少完整的运行文件：" + Path.GetFileName(path));
    }

    private static void WalkTree(string path, string boundary, Action<string> directoryAction, Action<string> fileAction)
    {
        if (!String.Equals(path, boundary, StringComparison.OrdinalIgnoreCase)) RequireChild(path, boundary);
        using (DirectoryChain directory = DirectoryChain.Open(path))
        {
            if (directoryAction != null) directoryAction(path);
            foreach (string entry in Directory.GetFileSystemEntries(path))
            {
                RequireChild(entry, boundary);
                FileAttributes attributes = SafeAttributes(entry);
                if ((attributes & FileAttributes.Directory) != 0) WalkTree(entry, boundary, directoryAction, fileAction);
                else if (fileAction != null) fileAction(entry);
            }
        }
    }

    private static string AppIdentity()
    {
        string executable;
        using (Process current = Process.GetCurrentProcess()) executable = Path.GetFullPath(current.MainModule.FileName);
        using (SHA256 hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(executable.ToUpperInvariant()))).Replace("-", "").ToLowerInvariant();
    }

    private static SessionOwner ReadOwner(string folder)
    {
        string marker = Path.Combine(folder, OwnerFile);
        RequireRegularFile(marker);
        using (FileStream stream = new FileStream(marker, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            if (stream.Length > 2048) return null;
            using (StreamReader reader = new StreamReader(stream, new UTF8Encoding(false, true)))
            {
                string[] lines = reader.ReadToEnd().Replace("\r", "").Split('\n');
                if (lines.Length != 8 || lines[0] != SessionMagic || lines[7] != "") return null;
                SessionOwner owner = new SessionOwner();
                if (!Int32.TryParse(lines[1], NumberStyles.None, CultureInfo.InvariantCulture, out owner.Pid) || owner.Pid <= 0 ||
                    !Int64.TryParse(lines[2], NumberStyles.None, CultureInfo.InvariantCulture, out owner.StartTicks) ||
                    !Int64.TryParse(lines[3], NumberStyles.None, CultureInfo.InvariantCulture, out owner.CreatedTicks)) return null;
                Guid id, nonce;
                if (!Guid.TryParseExact(lines[5], "D", out id) || id == Guid.Empty ||
                    !Guid.TryParseExact(lines[6], "N", out nonce) || nonce == Guid.Empty ||
                    !String.Equals(lines[5], Path.GetFileName(folder), StringComparison.OrdinalIgnoreCase)) return null;
                owner.AppIdentity = lines[4]; owner.SessionId = lines[5]; owner.Nonce = lines[6];
                return owner;
            }
        }
    }

    private static bool MarkerTimeIsPlausible(string folder, SessionOwner owner)
    {
        long now = DateTime.UtcNow.Ticks;
        if (owner.StartTicks < new DateTime(2000, 1, 1).Ticks || owner.CreatedTicks < owner.StartTicks ||
            owner.CreatedTicks > now || now - owner.CreatedTicks < TimeSpan.FromHours(1).Ticks) return false;
        long actual = Directory.GetCreationTimeUtc(folder).Ticks;
        return Math.Abs(actual - owner.CreatedTicks) <= TimeSpan.FromMinutes(2).Ticks;
    }

    private static bool DefinitelyNoProcess(int pid)
    {
        try { using (Process process = Process.GetProcessById(pid)) { return false; } }
        catch (ArgumentException) { return true; }
        catch (Win32Exception) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    private static void DeleteOwnedTree(string folder)
    {
        folder = ValidateSessionPath(folder);
        for (int attempt = 0; ; attempt++)
        {
            try { DeleteOwnedTreeOnce(folder); return; }
            catch (Exception e)
            {
                // Brief, bounded retries let exiting renderers release their handles.
                // The total delay is 450 ms; persistent failures remain recoverable.
                int error = e is Win32Exception ? ((Win32Exception)e).NativeErrorCode : (e.HResult & 0xffff);
                if (attempt >= 3 || (!(e is IOException) && !(e is Win32Exception)) ||
                    (error != 32 && error != 33 && error != 145)) throw;
                System.Threading.Thread.Sleep(75 * (attempt + 1));
            }
        }
    }

    private static void DeleteOwnedTreeOnce(string folder)
    {
        using (DirectoryChain parent = DirectoryChain.Open(SessionRoot()))
        {
            // A preflight refuses a linked descendant before any content is deleted.
            WalkTree(folder, folder, null, null);
            DeleteTreeContents(folder, folder);
            string marker = Path.Combine(folder, OwnerFile);
            SessionOwner owner = null;
            NativeFileInfo identity;
            using (DirectoryChain session = DirectoryChain.Open(folder))
            {
                identity = session.LastInfo;
                if (File.Exists(marker))
                {
                    owner = ReadOwner(folder);
                    SafeAttributes(marker);
                    File.Delete(marker); // Only after every profile descendant was removed.
                }
            }
            try
            {
                RequireDirectory(folder);
                Directory.Delete(folder, false); // Never use recursive Delete/Remove.
            }
            catch
            {
                // A newly created child or a directory lock can still prevent rmdir.
                // Restore the exact owner only to the same verified directory object.
                if (owner != null && Directory.Exists(folder))
                {
                    try
                    {
                        using (DirectoryChain session = DirectoryChain.Open(folder))
                        {
                            NativeFileInfo current = session.LastInfo;
                            if (current.Volume == identity.Volume && current.IndexHigh == identity.IndexHigh &&
                                current.IndexLow == identity.IndexLow && current.Creation.dwHighDateTime == identity.Creation.dwHighDateTime &&
                                current.Creation.dwLowDateTime == identity.Creation.dwLowDateTime && !File.Exists(marker))
                            {
                                using (FileStream stream = new FileStream(marker, FileMode.CreateNew, FileAccess.Write, FileShare.Read))
                                {
                                    byte[] bytes = Encoding.UTF8.GetBytes(owner.Serialize());
                                    stream.Write(bytes, 0, bytes.Length); stream.Flush(true);
                                }
                            }
                        }
                    }
                    catch (Exception restoreError) { if (!IsExpectedFileError(restoreError)) throw; }
                }
                throw;
            }
        }
    }

    private static void DeleteTreeContents(string folder, string boundary)
    {
        using (DirectoryChain chain = DirectoryChain.Open(folder))
        {
            foreach (string entry in Directory.GetFileSystemEntries(folder))
            {
                RequireChild(entry, boundary);
                FileAttributes attributes = SafeAttributes(entry);
                if (String.Equals(folder, boundary, StringComparison.OrdinalIgnoreCase) &&
                    String.Equals(Path.GetFileName(entry), OwnerFile, StringComparison.OrdinalIgnoreCase)) continue;
                if ((attributes & FileAttributes.Directory) != 0)
                {
                    DeleteTreeContents(entry, boundary);
                    RequireDirectory(entry);
                    Directory.Delete(entry, false);
                }
                else { SafeAttributes(entry); File.Delete(entry); }
            }
        }
    }

    private static bool IsExpectedFileError(Exception e)
    {
        return e is IOException || e is UnauthorizedAccessException || e is Win32Exception ||
            e is System.Security.SecurityException || e is ArgumentException || e is DecoderFallbackException;
    }

    private sealed class SessionOwner
    {
        internal int Pid;
        internal long StartTicks, CreatedTicks;
        internal string AppIdentity, SessionId, Nonce;
        internal FileStream Marker;
        internal string Serialize()
        {
            return SessionMagic + "\n" + Pid.ToString(CultureInfo.InvariantCulture) + "\n" +
                StartTicks.ToString(CultureInfo.InvariantCulture) + "\n" + CreatedTicks.ToString(CultureInfo.InvariantCulture) + "\n" +
                AppIdentity + "\n" + SessionId + "\n" + Nonce + "\n";
        }
    }

    // Hold every ancestor without write/delete sharing during inspection/mutation.
    // OPEN_REPARSE_POINT opens the link itself; handle attributes are checked before use.
    private sealed class DirectoryChain : IDisposable
    {
        private readonly List<SafeFileHandle> handles = new List<SafeFileHandle>();
        internal NativeFileInfo LastInfo;
        internal static DirectoryChain Open(string path)
        {
            path = CanonicalDirectory(path);
            DirectoryChain result = new DirectoryChain();
            try
            {
                string current = Path.GetPathRoot(path);
                result.Add(current);
                foreach (string piece in path.Substring(current.Length).Split(new[] { '\\' }, StringSplitOptions.RemoveEmptyEntries))
                {
                    current = Path.Combine(current, piece);
                    result.Add(current);
                }
                return result;
            }
            catch { result.Dispose(); throw; }
        }
        private void Add(string path)
        {
            SafeFileHandle handle = NativeCreateFile(path, 0x80, 1, IntPtr.Zero, 3, 0x02000000 | 0x00200000, IntPtr.Zero);
            if (handle.IsInvalid)
            {
                int error = Marshal.GetLastWin32Error(); handle.Dispose();
                throw new Win32Exception(error, "无法锁定并核验本地目录：" + path);
            }
            NativeFileInfo info;
            if (!GetFileInformationByHandle(handle, out info))
            {
                int error = Marshal.GetLastWin32Error(); handle.Dispose(); throw new Win32Exception(error);
            }
            if ((info.Attributes & (uint)FileAttributes.ReparsePoint) != 0 || (info.Attributes & (uint)FileAttributes.Directory) == 0)
            {
                handle.Dispose(); throw new IOException("拒绝重解析点或非目录路径：" + path);
            }
            handles.Add(handle);
            LastInfo = info;
        }
        public void Dispose()
        {
            for (int i = handles.Count - 1; i >= 0; i--) handles[i].Dispose();
            handles.Clear();
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeFileInfo
    {
        internal uint Attributes;
        internal System.Runtime.InteropServices.ComTypes.FILETIME Creation, Access, Write;
        internal uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CreateFileW")]
    private static extern SafeFileHandle NativeCreateFile(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle file, out NativeFileInfo info);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CreateDirectoryW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool NativeCreateDirectory(string path, IntPtr security);
}
