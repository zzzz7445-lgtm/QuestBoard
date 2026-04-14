Set WshShell = CreateObject("WScript.Shell")
myDir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
If WScript.Arguments(0) = "desktop" Then
  target = WshShell.SpecialFolders("Desktop")
Else
  target = WshShell.SpecialFolders("Startup")
End If
Set sc = WshShell.CreateShortcut(target & "QuestBoard.lnk")
sc.TargetPath = myDir & "QuestBoard.exe"
sc.WorkingDirectory = myDir
sc.IconLocation = myDir & "QuestBoard.ico"
sc.Description = "Quest Board"
sc.Save