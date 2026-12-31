// Windows 进程树监管器。box 模式还要求隔离令牌，失败时不降级。
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.IO;
using System.Collections.Generic;

partial class JobHost {
    const string Kernel="kernel32.dll";
    [DllImport(Kernel)]static extern uint GetConsoleProcessList([Out] uint[] list,uint size);
    [DllImport(Kernel,SetLastError=true)]static extern bool SetConsoleCP(uint cp);
    [DllImport(Kernel,SetLastError=true)]static extern bool SetConsoleOutputCP(uint cp);
    [StructLayout(LayoutKind.Sequential)]
    struct Limits {
        public long processTime, jobTime;
        public uint flags;
        public UIntPtr minWS,maxWS;
        public uint activeLimit;
        public UIntPtr affinity;
        public uint priority, scheduling;
        public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes;
        public UIntPtr processMemory, jobMemory, peakProcess, peakJob;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long user,kernel,periodUser,periodKernel;
        public uint faults,total,active,terminated;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct Startup {
        public int size;
        public IntPtr reserved, desktop,title;
        public uint x,y,width,height,cols,rows,fill,flags;
        public short show,cbReserved;
        public IntPtr reserved2,input,output,error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Info { public IntPtr process,thread; public uint pid,tid; }
    [DllImport(Kernel,CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr CreateJobObject(IntPtr attrs,string name);
    [DllImport(Kernel,CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr OpenJobObject(uint access,bool inherit,string name);
    [DllImport(Kernel,SetLastError=true)]static extern bool SetInformationJobObject(IntPtr h,int type,ref Limits limits,int size);
    [DllImport(Kernel,SetLastError=true)]static extern bool QueryInformationJobObject(IntPtr h,int type,out Accounting info,int size,IntPtr len);
    [DllImport(Kernel,SetLastError=true)]static extern bool AssignProcessToJobObject(IntPtr job,IntPtr proc);
    [DllImport(Kernel,SetLastError=true)]static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport(Kernel,CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref Startup si,out Info pi);
    [DllImport(Kernel,SetLastError=true)]static extern bool SetHandleInformation(IntPtr h,uint mask,uint flags);
    [DllImport(Kernel,SetLastError=true)]static extern IntPtr GetStdHandle(int code);
    [DllImport(Kernel,SetLastError=true)]static extern uint ResumeThread(IntPtr t);
    [DllImport(Kernel,SetLastError=true)]static extern bool TerminateProcess(IntPtr p,uint code);
    [DllImport(Kernel,SetLastError=true)]static extern uint WaitForSingleObject(IntPtr h,uint ms);
    [DllImport(Kernel,SetLastError=true)]static extern bool GetExitCodeProcess(IntPtr p,out uint code);
    [DllImport(Kernel,SetLastError=true)]static extern bool CloseHandle(IntPtr h);
    static void Need(bool ok){if(!ok)throw new Win32Exception(Marshal.GetLastWin32Error());}
    static uint Count(IntPtr job){
        Accounting a;
        Need(QueryInformationJobObject(job,1,out a,Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));
        return a.active;
    }
    static string Quote(string s){
        if(s.Length>0 && s.IndexOfAny(new char[]{' ','\t','"'})<0)return s;
        StringBuilder b=new StringBuilder("\"");
        int n=0;
        foreach(char c in s){
            if(c=='\\'){n++; continue;}
            b.Append('\\',c=='"'?2*n+1:n);n=0;b.Append(c);
        }
        return b.Append('\\',2*n).Append('"').ToString();
    }
    static FileStream OpenReadLock(string path){
        if(path.Length>=248 && path.Length>2 && Char.IsLetter(path[0]) && path[1]==':' && path[2]=='\\'){
            path=@"\\?\"+Path.GetFullPath(path);
        }
        return new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
    }
    static int Main(string[] args){
        // 本机 .NET Framework 默认兼容旧版 MAX_PATH，长路径也必须完整取得只读锁。
        AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling", false);
        AppContext.SetSwitch("Switch.System.IO.BlockLongPaths", false);
        List<FileStream> leases=new List<FileStream>();
        IntPtr job=IntPtr.Zero;
        Info pi=new Info();
        try {
            string name="Local\\PersonalWorkstation-"+Guid.Parse(args[1]).ToString("N");
            if(args[0]=="check"||args[0]=="stop"){
                job=OpenJobObject(args[0]=="check"?4u:12u,false,name);
                if(job==IntPtr.Zero)return Marshal.GetLastWin32Error()==2?0:2;
                if(args[0]=="stop")Need(TerminateJobObject(job,125));
                return Count(job)==0?0:1;
            }
            bool box=args[0]=="box";
            if(!box && args[0]!="run")return 2;
            if(box){
                string expected=Environment.GetEnvironmentVariable("WS_SCRIPT_HASH");
                Environment.SetEnvironmentVariable("WS_SCRIPT_HASH",null);
                FileStream script=OpenReadLock(args[args.Length-1]);
                leases.Add(script);
                using(var sha=System.Security.Cryptography.SHA256.Create()){
                    string actual=BitConverter.ToString(sha.ComputeHash(script)).Replace("-","");
                    if(!String.Equals(actual,expected,StringComparison.OrdinalIgnoreCase))
                        throw new IOException("Approved script changed");
                }
            }
            string lease=Environment.GetEnvironmentVariable("WS_READ_LEASE");
            Environment.SetEnvironmentVariable("WS_READ_LEASE",null);
            if(!String.IsNullOrEmpty(lease)){
                using(var reader=new StreamReader(OpenReadLock(lease),Encoding.UTF8)){
                    string file;
                    while((file=reader.ReadLine())!=null){
                        if(file.Length>0)leases.Add(OpenReadLock(file));
                    }
                }
            }
            using(Process owner=Process.GetProcessById(int.Parse(args[2]))){
                // Keep the owner's native handle open to guard against PID reuse.
                IntPtr parent=owner.Handle;
                job=CreateJobObject(IntPtr.Zero,name);
                Need(job!=IntPtr.Zero && Marshal.GetLastWin32Error()!=183);
                Limits lim=new Limits();lim.flags=0x2000; // KILL_ON_JOB_CLOSE
                Need(SetInformationJobObject(job,9,ref lim,Marshal.SizeOf(typeof(Limits))));
                Startup si=new Startup();si.size=Marshal.SizeOf(typeof(Startup));si.flags=0x100;
                si.input=GetStdHandle(-10);si.output=GetStdHandle(-11);si.error=GetStdHandle(-12);
                foreach(IntPtr h in new IntPtr[]{si.input,si.output,si.error})Need(SetHandleInformation(h,1,1));
                StringBuilder cmd=new StringBuilder();
                for(int i=3;i<args.Length;i++){if(i>3)cmd.Append(' ');cmd.Append(Quote(args[i]));}
                // 仅使用 JobHost 独占的隐藏控制台，不修改用户终端或隔离脚本环境。
                bool utf8=!box && Environment.GetEnvironmentVariable("WS_UTF8_CONSOLE")=="1"
                    && GetConsoleProcessList(new uint[2],2)==1;
                Environment.SetEnvironmentVariable("WS_UTF8_CONSOLE",null);
                if(utf8){Need(SetConsoleCP(65001));Need(SetConsoleOutputCP(65001));}
                if(box)StartContainer(args[3],cmd,si,out pi);
                else Need(CreateProcess(args[3],cmd,IntPtr.Zero,IntPtr.Zero,true,utf8?4u:0x08000004u,IntPtr.Zero,null,ref si,out pi));
                if(!AssignProcessToJobObject(job,pi.process)){
                    int error=Marshal.GetLastWin32Error();
                    TerminateProcess(pi.process,126);
                    throw new Win32Exception(error);
                }
                Need(WaitForSingleObject(parent,0)==258);
                Need(ResumeThread(pi.thread)!=0xffffffff);
                while(WaitForSingleObject(pi.process,50)==258){
                    if(WaitForSingleObject(parent,0)!=258){Need(TerminateJobObject(job,125));break;}
                }
                // Never allow independent background writers to outlive the CLI.
                if(Count(job)!=0)Need(TerminateJobObject(job,125));
                Stopwatch sw=Stopwatch.StartNew();
                while(Count(job)!=0){
                    if(sw.ElapsedMilliseconds>6000)throw new Exception("job not empty");
                    Thread.Sleep(20);
                }
                uint code;Need(GetExitCodeProcess(pi.process,out code));
                return unchecked((int)code);
            }
        }catch(Exception e){Console.Error.WriteLine("JobHost: "+e.ToString());return 126;}
        finally{
            if(pi.thread!=IntPtr.Zero)CloseHandle(pi.thread);
            if(pi.process!=IntPtr.Zero)CloseHandle(pi.process);
            if(job!=IntPtr.Zero)CloseHandle(job);
            foreach(FileStream file in leases)file.Dispose();
            bool released=ReleaseRuntime();
            if(profile!=null && DeleteAppContainerProfile(profile)<0)released=false;
            if(!released){Console.Error.WriteLine("JobHost: container cleanup failed");Environment.Exit(126);}
        }
    }
}
