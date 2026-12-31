using System;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.IO;
using System.Text.RegularExpressions;

partial class JobHost {
    [StructLayout(LayoutKind.Sequential)] struct Capabilities {
        public IntPtr sid,capabilities;
        public int count,reserved;
    }
    [StructLayout(LayoutKind.Sequential)] struct Extended {
        public Startup startup;
        public IntPtr attributes;
    }
    [DllImport("userenv.dll", CharSet=CharSet.Unicode)]
    static extern int CreateAppContainerProfile(string name,string title,string description,IntPtr caps,int count,out IntPtr sid);
    [DllImport("userenv.dll", CharSet=CharSet.Unicode)]
    static extern int DeleteAppContainerProfile(string name);
    static string profile;
    static string grantedRuntime;
    static SecurityIdentifier grantedSid;
    static bool ReleaseRuntime(){
        if(grantedRuntime==null)return true;
        try{
            DirectorySecurity acl=Directory.GetAccessControl(grantedRuntime);
            acl.PurgeAccessRules(grantedSid);
            Directory.SetAccessControl(grantedRuntime,acl);
            return true;
        }catch{return false;}
    }
    [DllImport("advapi32.dll")] static extern IntPtr FreeSid(IntPtr sid);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr handle,uint mask,out IntPtr token);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int type,out int result,int len,out int written);
    [DllImport(Kernel,SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr bytes);
    [DllImport(Kernel,SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,int flags,IntPtr key,IntPtr ptr,IntPtr bytes,IntPtr prev,IntPtr size);
    [DllImport(Kernel)] static extern void DeleteProcThreadAttributeList(IntPtr ptr);
    [DllImport(Kernel,CharSet=CharSet.Unicode,SetLastError=true,EntryPoint="CreateProcessW")]
    static extern bool CreateBox(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref Extended si,out Info pi);

    static void Grant(string dir,SecurityIdentifier sid,FileSystemRights rights){
        if((File.GetAttributes(dir)&FileAttributes.ReparsePoint)!=0)throw new IOException("Unexpected link");
        DirectorySecurity acl=Directory.GetAccessControl(dir);
        acl.AddAccessRule(new FileSystemAccessRule(sid,rights,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
        Directory.SetAccessControl(dir,acl);
    }
    static void StartContainer(string exe,StringBuilder cmd,Startup si,out Info pi){
        string work=Directory.GetCurrentDirectory(),runtime=Path.GetDirectoryName(exe);
        if(!Regex.IsMatch(Path.GetFileName(work),@"^ws-copy-[a-zA-Z0-9]{6}$") ||
           !Regex.IsMatch(Path.GetFileName(runtime),@"^ws-py-(standard|science)-[a-f0-9]{16}$") ||
           !String.Equals(Path.GetDirectoryName(runtime),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PersonalWorkstation","runtime"),StringComparison.OrdinalIgnoreCase) ||
           Path.GetFileName(exe)!="python.exe")throw new IOException("Invalid sandbox paths");
        IntPtr sid=IntPtr.Zero,attrs=IntPtr.Zero,cap=IntPtr.Zero,size=IntPtr.Zero;
        bool initialized=false;
        try{
            string name="Workstation."+Guid.NewGuid().ToString("N");
            Marshal.ThrowExceptionForHR(CreateAppContainerProfile(name,name,"Temporary workstation Python",IntPtr.Zero,0,out sid));
            profile=name;
            SecurityIdentifier identity=new SecurityIdentifier(sid);
            grantedRuntime=runtime;grantedSid=identity;
            Grant(runtime,identity,FileSystemRights.ReadAndExecute);
            Grant(work,identity,FileSystemRights.ReadAndExecute);
            Grant(Path.Combine(work,"outputs"),identity,FileSystemRights.Modify);
            InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);
            attrs=Marshal.AllocHGlobal(size);
            Need(InitializeProcThreadAttributeList(attrs,1,0,ref size));initialized=true;
            int len=Marshal.SizeOf(typeof(Capabilities));
            cap=Marshal.AllocHGlobal(len);
            Marshal.StructureToPtr(new Capabilities{sid=sid},cap,false);
            Need(UpdateProcThreadAttribute(attrs,0,new IntPtr(0x20009),cap,new IntPtr(len),IntPtr.Zero,IntPtr.Zero));
            Extended info=new Extended{startup=si,attributes=attrs};
            info.startup.size=Marshal.SizeOf(typeof(Extended));
            Need(CreateBox(exe,cmd,IntPtr.Zero,IntPtr.Zero,true,0x08080004,IntPtr.Zero,null,ref info,out pi));
            IntPtr token=IntPtr.Zero;
            try{
                int enabled,written;
                Need(OpenProcessToken(pi.process,8,out token));
                Need(GetTokenInformation(token,29,out enabled,4,out written));
                if(enabled!=1)throw new IOException("AppContainer token required");
            }catch{TerminateProcess(pi.process,126);throw;}
            finally{if(token!=IntPtr.Zero)CloseHandle(token);}
        }finally{
            if(initialized)DeleteProcThreadAttributeList(attrs);
            if(attrs!=IntPtr.Zero)Marshal.FreeHGlobal(attrs);
            if(cap!=IntPtr.Zero)Marshal.FreeHGlobal(cap);
            if(sid!=IntPtr.Zero)FreeSid(sid);
        }
    }
}
