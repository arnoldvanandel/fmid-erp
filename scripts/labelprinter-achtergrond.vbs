' Start labelprinter.mjs verborgen (voor Windows-taak bij inloggen).
Option Explicit

Dim shell, fso, map, nodePad, scriptPad, logMap, logPad, opdracht
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

map = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPad = map & "\labelprinter.mjs"
If Not fso.FileExists(scriptPad) Then WScript.Quit 1

On Error Resume Next
nodePad = shell.RegRead("HKLM\SOFTWARE\Node.js\InstallPath")
If Err.Number = 0 And nodePad <> "" Then
  If Right(nodePad, 1) <> "\" Then nodePad = nodePad & "\"
  nodePad = nodePad & "node.exe"
End If
Err.Clear
On Error GoTo 0

If nodePad = "" Or Not fso.FileExists(nodePad) Then
  nodePad = shell.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
End If
If Not fso.FileExists(nodePad) Then
  nodePad = shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%\nodejs\node.exe")
End If
If Not fso.FileExists(nodePad) Then WScript.Quit 1

logMap = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\FMID")
If Not fso.FolderExists(logMap) Then fso.CreateFolder logMap
logPad = logMap & "\labelprinter.log"

opdracht = """" & nodePad & """ """ & scriptPad & """ >> """ & logPad & """ 2>&1"
shell.Run "cmd /c " & opdracht, 0, False
