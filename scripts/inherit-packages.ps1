param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference='Stop'
$base=[IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'PersonalWorkstation\runtime'))
$dir=Get-Item -Force -LiteralPath $Directory
if($dir.Name -ne 'packages' -or $dir.Parent.Parent.FullName -ne $base -or $dir.Parent.Name -notmatch '^ws-py-(build-[A-Za-z0-9]{6}|science-[0-9a-f]{16})$' -or $dir.LinkType -or $dir.Parent.LinkType){throw 'Unexpected package path'}
foreach($item in Get-ChildItem -LiteralPath $dir.FullName -Force){
 if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link'}
 $acl=[IO.FileSystemAclExtensions]::GetAccessControl($item,[Security.AccessControl.AccessControlSections]::Access)
 if($acl.AreAccessRulesProtected){
  $acl.SetAccessRuleProtection($false,$true)
  [IO.FileSystemAclExtensions]::SetAccessControl($item,$acl)
 }
}
