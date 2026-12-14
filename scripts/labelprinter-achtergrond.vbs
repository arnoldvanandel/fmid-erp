' Start labelprinter.mjs verborgen (voor Windows-taak bij inloggen).
' Zoekt Node via register, Program Files of PATH. Na herstart: korte pauze
' voor USB-COM; labelprinter.mjs wacht zelf ook tot 45 s op de ingestelde poort.
Option Explicit

Dim shell, fso, map, repo, nodePad, scriptPad, logMap, logPad, opdracht
Dim tijdelijk, stream, regel

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

map = fso.GetParentFolderName(WScript.ScriptFullName)
repo = fso.GetParentFolderName(map)
scriptPad = map & "\labelprinter.mjs"
If Not fso.FileExists(scriptPad) Then WScript.Quit 1

nodePad = ""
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
If Not fso.FileExists(nodePad) Then
  tijdelijk = shell.ExpandEnvironmentStrings("%TEMP%\fmid-node-where.txt")
  shell.Run "cmd /c where node > """ & tijdelijk & """ 2>nul", 0, True
  If fso.FileExists(tijdelijk) Then
    Set stream = fso.OpenTextFile(tijdelijk, 1)
    If Not stream.AtEndOfStream Then regel = Trim(stream.ReadLine)
    stream.Close
    On Error Resume Next
    fso.DeleteFile tijdelijk, True
    On Error GoTo 0
    If regel <> "" And fso.FileExists(regel) Then nodePad = regel
  End If
End If
If Not fso.FileExists(nodePad) Then WScript.Quit 1

logMap = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\FMID")
If Not fso.FolderExists(logMap) Then fso.CreateFolder logMap
logPad = logMap & "\labelprinter.log"

' USB-serieel-adapter na herstart even tijd geven.
WScript.Sleep 8000

' Werkmap = repo-root (foto's onder public/labels/foto).
' Draait er al een exemplaar, dan stopt node met EADDRINUSE (exit 0).
opdracht = "cd /d """ & repo & """ && set FMID_AUTOSTART=1&& """ & nodePad & """ """ & scriptPad & """ >> """ & logPad & """ 2>&1"
shell.Run "cmd /c " & opdracht, 0, False
