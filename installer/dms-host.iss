[Setup]
AppId=RCIDG-4A-DMS-Host
AppName=RCIDG 4A DMS Host
AppVersion={#DmsVersion}
DefaultDirName={localappdata}\Programs\RCIDG-4A-DMS-Host
DefaultGroupName=RCIDG 4A DMS Host
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=DMS-Host-Setup-x64
Compression=lzma2
SolidCompression=yes
CloseApplications=no
RestartApplications=no

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Start DMS Host"; Filename: "{app}\host.cmd"; WorkingDir: "{app}"
Name: "{group}\Configure ZeroTier Address"; Filename: "{app}\host.cmd"; Parameters: "configure"; WorkingDir: "{app}"
Name: "{group}\Set Up First MC Account"; Filename: "{app}\host.cmd"; Parameters: "bootstrap"; WorkingDir: "{app}"
Name: "{group}\Recover Last MC Account"; Filename: "{app}\host.cmd"; Parameters: "recover"; WorkingDir: "{app}"

[Run]
Filename: "{app}\host.cmd"; Parameters: "configure"; Description: "Configure this host’s ZeroTier address"; Flags: postinstall shellexec skipifsilent unchecked

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Locator, Services, Processes, Process: Variant;
  InstalledNode: String;
  Index: Integer;
begin
  Result := '';
  InstalledNode := ExpandConstant('{app}\node.exe');
  if not FileExists(InstalledNode) then
    Exit;

  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Services := Locator.ConnectServer('.', 'root\cimv2');
    Processes := Services.ExecQuery('SELECT ExecutablePath FROM Win32_Process WHERE Name = ''node.exe''');
    for Index := 0 to Processes.Count - 1 do
    begin
      Process := Processes.ItemIndex(Index);
      if not VarIsNull(Process.ExecutablePath) then
        if CompareText(Process.ExecutablePath, InstalledNode) = 0 then
        begin
          Result := 'Stop the DMS host with Ctrl+C and close its console before installing this update.';
          Exit;
        end;
    end;
  except
    Result := 'Setup could not verify that DMS is stopped. Close the host and ask the maintenance team to check Windows Management Instrumentation.';
  end;
end;
